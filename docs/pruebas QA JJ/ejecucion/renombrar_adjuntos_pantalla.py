"""Renombrar adjuntos y la vista «Archivos» de la obra (pedido del cliente, 9 y 16
dic 2026), en pantalla: la vista va cerrada y carga al abrirla, separa documentos,
fotos y lo del expediente con su total, busca por nombre, renombra con el lápiz y
el nombre nuevo se ve también en la tarjeta del paso; en computador y en celular
(390 px, sin desborde). Sube un PDF de prueba a una obra local por la API."""
import re
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"


def cabeceras():
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS["admin"], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def pdf(texto):
    from io import BytesIO

    from reportlab.pdfgen import canvas

    buf = BytesIO()
    hoja = canvas.Canvas(buf)
    hoja.drawString(72, 720, texto)
    hoja.save()
    return buf.getvalue()


h = cabeceras()
obras = httpx.get(f"{API}/projects", params={"limit": 100}, headers=h, verify=False, timeout=60).json()
obra = next(o for o in obras if o.get("case_id") and o.get("status") not in ("cancelled",))

with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"RENOMBRAR-ADJUNTOS-{et.upper()}")
        sello = int(time.time())
        original = f"HCD_MH_527_prueba_{et}_{sello}.pdf"
        h = cabeceras()
        r = httpx.post(f"{API}/projects/{obra['id']}/evidence", headers=h, verify=False, timeout=60,
                       files={"file": (original, pdf("Permiso de prueba"), "application/pdf")},
                       data={"category": "other_document"})
        chk("se sube el PDF de prueba", r.status_code == 201, r.text[:200])
        ev = r.json()

        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir(f"/projects/{obra['id']}", 4000)
        vista_archivos = pg.locator("details.files-view")
        vista_archivos.wait_for(timeout=30000)
        chk("la vista «Archivos» va cerrada al entrar", vista_archivos.get_attribute("open") is None)
        vista_archivos.locator("summary").click()
        vista_archivos.locator(".files-row").first.wait_for(timeout=30000)
        pg.wait_for_function("[...document.querySelectorAll('.files-tabs button')].every(b => /\\(\\d+\\)/.test(b.textContent))",
                             timeout=30000)
        pestanas = vista_archivos.locator(".files-tabs button")
        textos = pestanas.all_inner_texts()
        chk("pestañas Documentos, Fotos y Del expediente con su total",
            len(textos) == 3 and all(re.search(r"\(\d+\)", x) for x in textos), textos)

        vista_archivos.get_by_placeholder(re.compile("Buscar por nombre")).fill(f"prueba_{et}_{sello}")
        pg.wait_for_timeout(2000)
        fila = vista_archivos.locator(".files-row", has_text=original)
        chk("la búsqueda encuentra el PDF por su nombre original", fila.count() == 1, fila.count())

        nuevo = f"Permiso Langdon {et} {sello}"
        fila.get_by_role("button", name=re.compile("Cambiar el nombre")).click()
        caja = vista_archivos.locator(".files-row form.file-name input")
        chk("el lápiz abre el campo con el nombre actual", caja.input_value() == original, caja.input_value())
        caja.fill(nuevo)
        caja.press("Enter")
        aviso = pg.get_by_text("Nombre actualizado")
        try:
            aviso.first.wait_for(timeout=5000)
        except Exception:
            pass
        chk("aparece el aviso «Nombre actualizado»", aviso.count() >= 1)
        pg.wait_for_timeout(1500)
        guardado = httpx.get(f"{API}/projects/{obra['id']}/evidence", params={"q": str(sello)}, headers=h,
                             verify=False, timeout=60).json()
        dato = next((e for e in guardado if e["id"] == ev["id"]), {})
        chk("se guarda el nombre nuevo", dato.get("display_name") == nuevo, dato.get("display_name"))
        chk("la categoría y el archivo original no cambian",
            (dato.get("category"), dato.get("original_filename")) == ("other_document", original), dato)

        vista_archivos.get_by_placeholder(re.compile("Buscar por nombre")).fill("Langdon " + et)
        pg.wait_for_timeout(2000)
        chk("la búsqueda encuentra el nombre nuevo",
            vista_archivos.locator(".files-row", has_text=nuevo).count() == 1)
        # El paso «Evidencias» va cerrado si no es el paso en curso: se abre para ver sus tarjetas.
        paso = pg.locator("button[aria-expanded='false']", has_text=re.compile(r"Evidencias"))
        if paso.count():
            paso.first.click()
            pg.wait_for_timeout(2500)
        tarjetas = pg.locator(".annex-thumb figcaption", has_text=nuevo)
        chk("la tarjeta del paso «Evidencias» muestra el nombre nuevo", tarjetas.count() >= 1, tarjetas.count())

        vista_archivos.locator(".files-tabs button", has_text=re.compile("Del expediente")).click()
        pg.wait_for_timeout(2000)
        vista_archivos.get_by_placeholder(re.compile("Buscar por nombre")).fill("")
        pg.wait_for_timeout(2000)
        filas_caso = vista_archivos.locator(".files-row").count()
        vacio = vista_archivos.get_by_text(re.compile("Todavía no hay archivos")).count()
        chk("la pestaña «Del expediente» carga (archivos o aviso de vacío)", filas_caso > 0 or vacio == 1,
            f"{filas_caso} filas")

        vista_archivos.scroll_into_view_if_needed()
        foto(pg, f"renombrar_adjuntos_archivos_{et}")

        # Inspección eléctrica: el adjunto también se renombra en su página.
        # Se agenda una inspección independiente para la prueba (la base local puede no tener ninguna).
        tecnicos = httpx.get(f"{API}/dispatch/technicians", headers=h, verify=False, timeout=60).json()
        from datetime import date, timedelta

        r = httpx.post(f"{API}/electrical-inspections", headers=h, verify=False, timeout=60, json={
            "technician_user_id": tecnicos[0]["id"], "scheduled_date": (date.today() + timedelta(days=1)).isoformat(),
            "label": f"QA renombrar {et}", "address": "123 Main St, Phoenix"}) if tecnicos else None
        inspecciones = [r.json()] if r is not None and r.status_code == 201 else []
        if inspecciones:
            ins = inspecciones[0]
            nombre_el = f"panel_{et}_{sello}.pdf"
            r = httpx.post(f"{API}/electrical-inspections/{ins['id']}/files", headers=h, verify=False, timeout=60,
                           files={"file": (nombre_el, pdf("Panel"), "application/pdf")})
            chk("se sube el PDF a la inspección eléctrica", r.status_code == 201, r.text[:200])
            archivo = r.json()
            pg = s.ir("/electrical-inspections", 4000)
            tarjeta = pg.locator(".electrical-file", has_text=nombre_el)
            tarjeta.first.wait_for(timeout=30000)
            tarjeta.first.get_by_role("button", name=re.compile("Cambiar el nombre")).click()
            campo = pg.locator(".electrical-file form.file-name input")
            campo.fill(f"Panel 70 A {et}")
            campo.press("Enter")
            pg.wait_for_timeout(2500)
            hechos = httpx.get(f"{API}/electrical-inspections/{ins['id']}/files", params={"limit": 500}, headers=h,
                               verify=False, timeout=60)
            dato = next((f for f in hechos.json() if f["id"] == archivo["id"]), {})
            chk("la inspección eléctrica guarda el nombre nuevo", dato.get("display_name") == f"Panel 70 A {et}",
                dato.get("display_name"))
            chk("la lista de adjuntos de la inspección viene paginada", "x-total-count" in hechos.headers)
            chk("la tarjeta muestra el nombre nuevo",
                pg.locator(".electrical-file", has_text=f"Panel 70 A {et}").count() >= 1)
        else:
            chk("se agenda una inspección eléctrica de prueba", False, r.text[:200] if r is not None else "sin técnicos")

        ancho = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        chk("sin desborde horizontal", ancho <= 1, ancho)
        errores = [e for e in s.errores if "ServiceWorker" not in e]  # certificado local autofirmado
        chk("sin errores de la página", not errores, errores)
        objetivo = pg.locator(".electrical-file").first if pg.locator(".electrical-file").count() else vista_archivos
        objetivo.scroll_into_view_if_needed()
        foto(pg, f"renombrar_adjuntos_{et}")
        s.cerrar()
    nav.close()
guardar("renombrar_adjuntos_pantalla")
