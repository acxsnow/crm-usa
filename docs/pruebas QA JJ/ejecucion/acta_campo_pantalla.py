"""Pedidos del cliente del 1 dic 2026 sobre el acta de campo, en pantalla
(computador y celular a 390 px):

1. Calendario: la instalación agendada y la ficha de la obra al tocarla.
2. Checklist: distribución que anotó el vendedor y observación por línea.
3. Hasta 10 fotos por línea, varias a la vez; foto de la unidad exterior.
4. «Confirmar sin tomar foto» confirma de verdad.
5. «Papelería firmada a mano (utilidades)» como línea obligatoria.
6. Administración ve todos los adjuntos y observaciones al confirmar el acta.
7. Permiso: documentos de la radicación (foto o PDF).
8. El permiso firmado por el inspector acepta PDF (ver pruebas del backend).
"""
import io
import re
import uuid

from playwright.sync_api import sync_playwright
from PIL import Image
from reportlab.pdfgen import canvas

from ui_comun import B, CELULAR, ESCRITORIO, Sesion, chk, esc, foto, guardar, limpiar

OBRA_TECNICO = "8333d34a-9279-4371-a8ef-c9b5f939ab8a"     # CASE-2026-0105, agendada, de Tito Técnico
OBRA_CERRADA = "eced0949-1b0e-499e-a8e7-7481b8f14868"     # CASE-2026-0117, instalación cerrada


def jpg(color):
    buf = io.BytesIO()
    Image.new("RGB", (160, 120), color=color).save(buf, format="JPEG")
    return {"name": f"foto-{uuid.uuid4().hex[:5]}.jpg", "mimeType": "image/jpeg", "buffer": buf.getvalue()}


def pdf():
    buf = io.BytesIO()
    hoja = canvas.Canvas(buf)
    hoja.drawString(72, 720, "Permiso radicado - prueba")
    hoja.showPage()
    hoja.save()
    return {"name": "permiso-radicado.pdf", "mimeType": "application/pdf", "buffer": buf.getvalue()}


def linea(pg, texto):
    return pg.locator("li.acta-item").filter(has_text=texto).first


def esperar(condicion, segundos=30) -> bool:
    """Espera a que pase algo (la API puede ir lenta) en vez de un tiempo fijo."""
    import time

    fin = time.time() + segundos
    while time.time() < fin:
        try:
            if condicion():
                return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


def iniciar_turno():
    """El técnico marca entrada por la API: si no, la ventana de «Iniciar turno»
    tapa la app (marcación obligatoria) y no deja tocar nada."""
    import httpx

    from ui_comun import CLAVE, USUARIOS

    cli = httpx.Client(base_url=f"{B}/api/v1", verify=False, timeout=60)
    tok = cli.post("/auth/login", json={"email": USUARIOS["tecnico"], "password": CLAVE}).json()["access_token"]
    cli.headers["Authorization"] = f"Bearer {tok}"
    r = cli.post("/attendance/events", json={"event_type": "clock_in", "latitude": 33.45, "longitude": -112.07,
                                             "accuracy_m": 10, "location_status": "ok"})
    print("clock_in", r.status_code, r.text[:120])
    # Las líneas con foto que quedaron confirmadas sin foto en corridas
    # anteriores vuelven a pendiente: así hay dónde probar «Confirmar sin foto».
    fotos = {e["checklist_item_id"] for e in cli.get(f"/projects/{OBRA_TECNICO}/evidence", params={"limit": 200}).json()}
    for item in cli.get(f"/projects/{OBRA_TECNICO}/checklist").json():
        if item["requires_evidence"] and item["is_complete"] and item["id"] not in fotos:
            cli.patch(f"/checklist-items/{item['id']}", json={"is_complete": False})


def documentos_radicados() -> int:
    """Cuántos «permiso radicado» tiene la obra, contado en la API."""
    import httpx

    from ui_comun import CLAVE, USUARIOS

    cli = httpx.Client(base_url=f"{B}/api/v1", verify=False, timeout=60)
    tok = cli.post("/auth/login", json={"email": USUARIOS["adm"], "password": CLAVE}).json()["access_token"]
    lista = cli.get(f"/projects/{OBRA_TECNICO}/evidence", params={"limit": 200},
                    headers={"Authorization": f"Bearer {tok}"}).json()
    return sum(1 for e in lista if e["category"] == "permit_filed")


limpiar()
iniciar_turno()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"ACTA-CAMPO-{etiqueta.upper()}")

        # --- Técnico ----------------------------------------------------------
        s = Sesion(nav, "tecnico", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/works-calendar")
        pg.wait_for_selector(".works-calendar-grid", timeout=30000)
        pg.wait_for_timeout(1000)
        chip = pg.locator(".works-chip.is-scheduled").first
        chk(f"[{etiqueta}] El calendario muestra la instalación agendada", chip.count() > 0, s.texto()[:300])
        if chip.count():
            chip.click()
            pg.wait_for_timeout(800)
            ficha = pg.locator(".works-job-card")
            texto = ficha.inner_text() if ficha.count() else ""
            chk(f"[{etiqueta}] Al tocarla sale la ficha con dirección, cliente y técnicos",
                ficha.count() == 1 and ("Dirección" in texto or "Address" in texto)
                and ("Técnicos" in texto or "Technicians" in texto), texto[:300])
            foto(pg, f"1-{etiqueta}-calendario-ficha")
            pg.keyboard.press("Escape")
            pg.locator(".works-job-card .evidence-viewer-close").click()

        pg.goto(f"{B}/projects/{OBRA_TECNICO}")
        pg.wait_for_selector("li.acta-item", timeout=30000)
        pg.wait_for_timeout(1500)
        texto = s.texto()
        chk(f"[{etiqueta}] La lista trae «Foto de la unidad exterior»", re.search("Foto de la unidad exterior|Photo of the outdoor unit", texto) is not None)
        chk(f"[{etiqueta}] La lista trae «Papelería firmada a mano (utilidades)» como línea",
            linea(pg, re.compile("Papelería firmada a mano|Hand-signed|signed paperwork", re.I)).count() == 1)

        # Distribución: lo del vendedor (si lo anotó) y la observación.
        dist = linea(pg, re.compile("distribución|layout", re.I))
        dist.scroll_into_view_if_needed()
        enlace = dist.get_by_role("button", name=re.compile("observación|note", re.I))
        foto(pg, f"2a-{etiqueta}-antes-de-la-observacion")
        if enlace.count():
            enlace.first.click(timeout=10000)
            dist.locator("textarea").fill(f"Son 2 habitaciones, no 3 ({etiqueta})")
            dist.get_by_role("button", name=re.compile("Guardar observación|Save note")).click()
        nota = f"Son 2 habitaciones, no 3 ({etiqueta})"
        chk(f"[{etiqueta}] La observación queda escrita en la línea",
            esperar(lambda: pg.locator(".acta-item-observation").filter(has_text=nota).count() > 0))
        foto(pg, f"2-{etiqueta}-distribucion-observacion")

        # Varias fotos en la línea de la unidad exterior.
        ext = linea(pg, re.compile("Foto de la unidad exterior|Photo of the outdoor unit"))
        ext.scroll_into_view_if_needed()
        antes = ext.locator(".annex-thumb").count()
        subir = min(3, 10 - antes)
        if subir > 0:
            ext.locator("input[type=file]").set_input_files([jpg((200, 40, 40)), jpg((40, 160, 40)), jpg((40, 40, 200))][:subir])
            esperar(lambda: ext.locator(".annex-thumb").count() >= antes + subir, 60)
            despues = ext.locator(".annex-thumb").count()
            chk(f"[{etiqueta}] Se suben varias fotos de una vez en la misma línea", despues - antes == subir,
                f"{antes} → {despues}")
        else:
            # Ya tiene 10 (corridas anteriores): la línea deja de ofrecer fotos.
            despues = antes
            chk(f"[{etiqueta}] Con 10 fotos la línea ya no deja subir más",
                ext.locator("input[type=file]").count() == 0, f"{antes} fotos")
        chk(f"[{etiqueta}] La línea dice cuántas lleva de 10", re.search(r"\d+ (de|of) 10", ext.inner_text()) is not None,
            ext.inner_text()[:200])
        chk(f"[{etiqueta}] Con fotos sigue ofreciendo «Agregar foto»",
            ext.get_by_text(re.compile("Agregar foto|Add photo")).count() > 0 or despues >= 10)
        foto(pg, f"3-{etiqueta}-unidad-exterior-varias-fotos")

        # Confirmar sin tomar foto (una línea con foto que siga abierta).
        abierta = pg.locator("li.acta-item.is-open").filter(has=pg.get_by_role("button", name=re.compile("Confirmar sin tomar foto|Confirm without"))).first
        if abierta.count():
            nombre = abierta.locator(".acta-item-label").inner_text()
            abierta.get_by_role("button", name=re.compile("Confirmar sin tomar foto|Confirm without")).click()
            ok = esperar(lambda: "is-confirmed" in (linea(pg, nombre).get_attribute("class") or ""))
            chk(f"[{etiqueta}] «Confirmar sin tomar foto» confirma la línea", ok, nombre)
            foto(pg, f"4-{etiqueta}-confirmada-sin-foto")
        else:
            chk(f"[{etiqueta}] Hay una línea abierta para «Confirmar sin tomar foto»", False, "ninguna abierta")
        chk(f"[{etiqueta}] Sin desborde horizontal (técnico)",
            pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        s.cerrar()

        # --- Administración ----------------------------------------------------
        s = Sesion(nav, "adm", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/projects/{OBRA_CERRADA}")
        registro = pg.locator(".acta-tech-record")
        pg.wait_for_selector("text=/Confirmación de Administración|Office confirmation/", timeout=40000)
        if registro.count() == 0:
            # Si ya está confirmada, el paso queda plegado: se abre tocándolo.
            pg.get_by_text(re.compile("^(Confirmación de Administración|Office confirmation)$")).first.click()
        esperar(lambda: registro.count() > 0 and "(" in registro.inner_text(), 40)
        chk(f"[{etiqueta}] Administración ve todo lo que subió el técnico al confirmar el acta",
            registro.count() == 1 and re.search("Todo lo que subió el técnico|Everything the technician", registro.inner_text()) is not None,
            s.texto()[:200])
        if registro.count():
            registro.scroll_into_view_if_needed()
            chk(f"[{etiqueta}] Y las observaciones del técnico",
                re.search("Observaciones del técnico|Technician notes", registro.inner_text()) is not None)
            foto(pg, f"5-{etiqueta}-administracion-adjuntos", completa=False)

        # Documentos de la radicación del permiso (en la obra del técnico).
        pg.goto(f"{B}/projects/{OBRA_TECNICO}")
        pg.wait_for_selector("li.acta-item", timeout=40000)
        docs = pg.locator(".permit-docs")
        if docs.count() == 0:
            # El paso del permiso está hecho y plegado: se abre tocándolo.
            pg.get_by_text(re.compile("^(Permiso municipal|Municipal permit)$")).first.click()
            esperar(lambda: docs.count() > 0, 15)
        if docs.count() == 0:
            chk(f"[{etiqueta}] El permiso radicado muestra «Documentos de la radicación»", False,
                "la obra no tiene un permiso radicado")
        else:
            docs.scroll_into_view_if_needed()
            fila = docs.locator(".permit-doc-row").first
            antes = documentos_radicados()
            fila.locator("input[type=file]").set_input_files(pdf())
            subio = esperar(lambda: documentos_radicados() == antes + 1, 40)
            chk(f"[{etiqueta}] Se sube el permiso radicado en PDF", subio, f"antes {antes}")
            esperar(lambda: fila.locator(".annex-thumb").count() == antes + 1, 30)
            chk(f"[{etiqueta}] La pantalla lo muestra en la fila del permiso radicado",
                fila.locator(".annex-thumb").count() == antes + 1, fila.inner_text()[:120])
            chk(f"[{etiqueta}] El PDF se ve como PDF", fila.locator(".annex-thumb-pdf").count() > 0)
            foto(pg, f"6-{etiqueta}-permiso-radicacion-pdf")
        chk(f"[{etiqueta}] Sin desborde horizontal (Administración)",
            pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        s.cerrar()
    nav.close()

guardar("acta_campo_pantalla.json")
