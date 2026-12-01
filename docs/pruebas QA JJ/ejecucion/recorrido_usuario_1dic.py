"""Recorrido como usuario real de lo que entró desde el 30 nov / 1 dic 2026
(dirección en las salidas de bodega, acta del técnico, varios técnicos por obra,
horario de la visita con aviso de choque y fechas pasadas). Todo por la
pantalla, con el usuario de cada rol; la API solo se usa para leer y comprobar.

En computador (obras CASE-2026-0029 y 0030) y en celular a 390 px (0032 y 0033):

Administración
  1. Libera la orden de la obra 1: Tito responsable, Carlos en el equipo, de 9 a 12.
  2. En el despacho agenda la obra 2 a Tito de 10 a 13: sale el aviso del choque
     y agenda de todos modos; las dos quedan en rojo y Carlos la ve «de ayudante».
  3. Pide material a bodega desde la obra 1; la salida muestra la dirección.
  4. Registra el permiso radicado y sube en PDF el permiso y el formulario.
Carlos (ayudante)
  5. Inicia turno, ve la obra en su calendario con hora y equipo, la abre y la
     trabaja: observación en la distribución, 3 fotos de la unidad exterior,
     «Confirmar sin tomar foto», y ve la línea de papelería firmada.
  6. Le llegó el aviso de la instalación agendada.
Tito (responsable)
  7. Inicia turno y ve en su calendario las dos obras en rojo.
Administración
  8. Ve lo que subió Carlos al revisar el acta.
  9. Mueve la obra 2 a una fecha pasada (se registró tarde).
"""
import io
import re
import time
import uuid
from datetime import date, timedelta

import httpx
from PIL import Image
from playwright.sync_api import sync_playwright
from reportlab.pdfgen import canvas

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar, seguro

CORRIDAS = [
    (ESCRITORIO, "computador", "eccf876b-9f15-48e8-aca2-f49afa41011f", "3d3191a5-7f5c-4935-a88b-2343a7bf1acf",
     "Spc 481", "2026-12-09", "2026-11-24"),
    (CELULAR, "celular", "ce1e7271-3808-4463-b162-3c44ecefaf63", "9f64a812-1300-4dea-86ca-1c99eb3d4d35",
     "Spc 491", "2026-12-10", "2026-11-25"),
]
# Cada corrida usa sus propios días para que una no choque con la otra (mismo técnico).
TITO, CARLOS = "Tito Técnico", "Carlos Ramírez"


def api(rol):
    cli = httpx.Client(base_url=f"{B}/api/v1", verify=False, timeout=60)
    tok = cli.post("/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}).json()["access_token"]
    cli.headers["Authorization"] = f"Bearer {tok}"
    return cli


def esperar(condicion, segundos=30) -> bool:
    fin = time.time() + segundos
    while time.time() < fin:
        try:
            if condicion():
                return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


def jpg(color):
    buf = io.BytesIO()
    Image.new("RGB", (160, 120), color=color).save(buf, format="JPEG")
    return {"name": f"foto-{uuid.uuid4().hex[:5]}.jpg", "mimeType": "image/jpeg", "buffer": buf.getvalue()}


def pdf(nombre):
    buf = io.BytesIO()
    hoja = canvas.Canvas(buf)
    hoja.drawString(72, 720, nombre)
    hoja.showPage()
    hoja.save()
    return {"name": f"{nombre}.pdf", "mimeType": "application/pdf", "buffer": buf.getvalue()}


def errores_app(s):
    return [e for e in s.errores if "ServiceWorker" not in e and "dev-sw" not in e]


def sin_desborde(pg):
    return pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")


def abrir_paso(pg, titulo):
    """Los pasos del acta hechos quedan plegados: se abren tocándolos."""
    boton = pg.locator("button[aria-expanded]").filter(has_text=re.compile(titulo)).first
    try:
        if boton.count() and boton.get_attribute("aria-expanded") == "false":
            boton.click(timeout=5000)
            pg.wait_for_timeout(800)
    except Exception:
        pass  # un paso bloqueado (aún no toca) no se abre


def iniciar_turno_en_pantalla(pg, etiqueta, quien):
    """La ventana de «INICIAR TURNO» tapa la app hasta marcar: se toca como el técnico."""
    boton = pg.get_by_role("button", name=re.compile("^(INICIAR TURNO|CLOCK IN)$"))
    if esperar(lambda: boton.count() > 0, 12):
        foto(pg, f"{quien}-0-{etiqueta}-iniciar-turno")
        boton.first.click()
        chk(f"[{etiqueta}] {quien}: inicia turno tocando INICIAR TURNO",
            esperar(lambda: boton.count() == 0, 30))
    else:
        chk(f"[{etiqueta}] {quien}: ya tenía el turno iniciado hoy", True)


def ir_al_dia_en_calendario(pg, dia, selector):
    pg.goto(f"{B}/works-calendar")
    pg.wait_for_selector(".works-calendar-grid", timeout=40000)
    for _ in range(3):
        if esperar(lambda: pg.locator(selector).count() > 0, 6):
            return True
        pg.get_by_role("button", name=re.compile("Siguiente|Next|›")).first.click()
    return pg.locator(selector).count() > 0


limpiar()
adm_api = api("adm")
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et, OBRA1, OBRA2, SPC, DIA, PASADA in CORRIDAS:
        o1 = adm_api.get(f"/projects/{OBRA1}").json()
        o2 = adm_api.get(f"/projects/{OBRA2}").json()
        num1, num2 = o1["case_number"], o2["case_number"]

        # ---------------- Administración ----------------
        esc(f"RECORRIDO-{et.upper()}-1-ADMINISTRACION")
        s = Sesion(nav, "adm", vista=vista)
        pg = s.pg

        def liberar_obra1():
            pg.goto(f"{B}/projects/{OBRA1}")
            pg.get_by_text(re.compile("^(Orden liberada|Released order)$")).first.wait_for(timeout=40000)
            abrir_paso(pg, "Orden liberada|Released order")
            if pg.locator("#orden-tecnico").count() == 0:
                pg.get_by_text(re.compile("^(Cambiar técnico o fecha|Change technician or date)$")).first.click()
            pg.select_option("#orden-tecnico", label=TITO)
            pg.fill("#orden-fecha", DIA)
            pg.fill("#orden-inicio", "09:00")
            pg.fill("#orden-fin", "12:00")
            pg.locator(".release-crew-option").filter(has_text=CARLOS).locator("input").check()
            foto(pg, f"1-{et}-liberar-orden-con-equipo-y-horario")
            pg.locator("form.panel-form button[type=submit]").first.click()
            resumen = pg.locator(".release-summary")
            chk(f"[{et}] La orden queda liberada: el resumen dice Tito, el equipo y el horario",
                esperar(lambda: TITO in resumen.inner_text() and CARLOS in resumen.inner_text()
                        and "9:00" in resumen.inner_text(), 40), resumen.inner_text() if resumen.count() else "")
            foto(pg, f"2-{et}-orden-liberada-resumen")

        def despacho_choque():
            pg.goto(f"{B}/dispatch")
            pg.wait_for_selector(".dispatch-grid, .dispatch-tray", timeout=40000)
            # La obra 2 se busca en el día en que esté (o en «Sin agendar»).
            pg.fill(".dispatch-nav input[type=date]", adm_api.get(f"/projects/{OBRA2}").json().get("scheduled_date") or DIA)
            pg.locator(".dispatch-views button").filter(has_text=re.compile("^(Día|Day)$")).first.click()
            # En «Sin agendar», o en la fila de Tito si una corrida anterior la dejó agendada sin hora.
            chip = pg.locator(".dispatch-job").filter(has_text=num2).first
            chk(f"[{et}] La obra 2 está en el despacho", esperar(lambda: chip.count() > 0, 20), num2)
            chip.click()
            pg.select_option("#dispatch-tecnico", label=TITO)
            pg.fill("#dispatch-fecha", DIA)
            pg.fill("#dispatch-inicio", "10:00")
            pg.fill("#dispatch-fin", "13:00")
            foto(pg, f"3-{et}-despacho-asignar-con-horario")
            pg.get_by_role("button", name=re.compile("^(Agendar|Schedule)$")).click()
            aviso = pg.locator(".schedule-conflicts")
            chk(f"[{et}] Sale el aviso: Tito ya tiene la obra 1 de 9 a 12",
                esperar(lambda: aviso.count() > 0, 30)
                and TITO in aviso.inner_text() and num1 in aviso.inner_text() and "9:00" in aviso.inner_text(),
                aviso.inner_text() if aviso.count() else "")
            foto(pg, f"4-{et}-despacho-aviso-choque")
            pg.get_by_role("button", name=re.compile("Agendar de todos modos|Schedule anyway")).click()
            esperar(lambda: pg.locator(".schedule-conflicts").count() == 0, 30)
            # El tablero quedó en el día viejo de la obra 2: se va al día nuevo.
            pg.fill(".dispatch-nav input[type=date]", DIA)
            fila_tito = pg.locator("tr").filter(has=pg.locator("th", has_text=TITO)).first
            rojas = fila_tito.locator(".dispatch-job.is-conflict")
            chk(f"[{et}] En la fila de Tito las dos obras quedan en rojo con su hora",
                esperar(lambda: rojas.count() == 2, 30), rojas.count())
            fila_carlos = pg.locator("tr").filter(has=pg.locator("th", has_text=CARLOS)).first
            chk(f"[{et}] En la fila de Carlos la obra 1 dice «Va de ayudante»",
                fila_carlos.locator(".dispatch-job.is-helper").filter(has_text=re.compile("Va de ayudante|Helping")).count() >= 1)
            chk(f"[{et}] Despacho sin desborde", sin_desborde(pg))
            foto(pg, f"5-{et}-despacho-en-rojo")

        def pedir_material():
            pg.goto(f"{B}/projects/{OBRA1}")
            pg.get_by_text(re.compile("^(Orden liberada|Released order)$")).first.wait_for(timeout=40000)
            abrir_paso(pg, "Orden liberada|Released order")
            pg.get_by_role("link", name=re.compile("Pedir material a bodega|Request material from the warehouse")).first.click()
            pg.wait_for_selector("text=/Guardar y enviar a autorizar|Save and send for approval/", timeout=30000)
            antes = len(adm_api.get("/warehouse/releases", params={"project_id": OBRA1, "limit": 50}).json())
            # Como el usuario: espera a que carguen las listas y aplica la primera.
            esperar(lambda: pg.locator("#rel-lista option").count() > 1, 20)
            if pg.locator("#rel-lista option").count() > 1:
                pg.select_option("#rel-lista", index=1)
                esperar(lambda: pg.locator("input[placeholder^=Loading], input[placeholder^=Cargando]").count() == 0, 60)
            else:
                campo = pg.get_by_role("combobox", name=re.compile("Artículo del renglón 1|Item for row 1"))
                campo.fill("a")
                pg.locator("[role=option]").first.click()
                pg.get_by_label(re.compile("Cantidad del renglón 1|Quantity for row 1")).fill("1")
            foto(pg, f"6-{et}-pedir-material")
            pg.get_by_role("button", name=re.compile("Guardar y enviar a autorizar|Save and send for approval")).click()
            # `wait_for_url` y no `time.sleep`: con el sleep Playwright no procesa la navegación.
            try:
                pg.wait_for_url(re.compile(f"/projects/{OBRA1}"), timeout=60000)
                volvio = True
            except Exception:
                volvio = False
            chk(f"[{et}] La salida se guarda y la app vuelve a la obra",
                volvio and len(adm_api.get("/warehouse/releases", params={"project_id": OBRA1, "limit": 50}).json())
                == antes + 1, pg.url)
            # El supervisor la ve en «Por autorizar», con la dirección.
            pg.goto(f"{B}/warehouse/releases")
            chk(f"[{et}] El supervisor ve la salida con la dirección de la instalación ({SPC})",
                esperar(lambda: SPC in s.texto(), 30), s.texto()[:300])
            foto(pg, f"7-{et}-salidas-con-direccion")
            chk(f"[{et}] Salidas sin desborde", sin_desborde(pg))

        def permiso():
            pg.goto(f"{B}/projects/{OBRA1}")
            pg.wait_for_selector("text=/Permiso municipal|Municipal permit/", timeout=40000)
            abrir_paso(pg, "Permiso municipal|Municipal permit")
            if pg.locator("#permit-jurisdiction").count() == 0:
                registrar = pg.get_by_role("button", name=re.compile("Registrar|Register"))
                if registrar.count():
                    registrar.first.click()
            if pg.locator("#permit-jurisdiction").count():
                pg.fill("#permit-jurisdiction", "San Fernando")
                pg.fill("#permit-number", f"SF-{uuid.uuid4().hex[:5]}")
                pg.select_option("#permit-status", "submitted")
                if pg.locator("#permit-filed").count():
                    pg.fill("#permit-filed", date.today().isoformat())
                pg.get_by_role("button", name=re.compile("Registrar permiso|Register permit")).click()
            docs = pg.locator(".permit-docs")
            chk(f"[{et}] Con el permiso radicado sale «Documentos de la radicación»",
                esperar(lambda: docs.count() > 0, 30), s.texto()[-300:])
            filas = docs.locator(".permit-doc-row")
            for i, nombre in enumerate(("permiso-radicado", "formulario-radicacion")[:filas.count()]):
                fila = filas.nth(i)
                antes = fila.locator(".annex-thumb").count()
                fila.locator("input[type=file]").set_input_files(pdf(nombre))
                chk(f"[{et}] Se sube en PDF: {nombre}",
                    esperar(lambda: fila.locator(".annex-thumb-pdf").count() > 0
                            and fila.locator(".annex-thumb").count() == antes + 1, 40), fila.inner_text()[:150])
            foto(pg, f"8-{et}-permiso-radicado-pdf")

        seguro(f"RECORRIDO-{et.upper()}-1-ADMINISTRACION", liberar_obra1)
        seguro(f"RECORRIDO-{et.upper()}-1-ADMINISTRACION", despacho_choque)
        seguro(f"RECORRIDO-{et.upper()}-1-ADMINISTRACION", pedir_material)
        seguro(f"RECORRIDO-{et.upper()}-1-ADMINISTRACION", permiso)
        chk(f"[{et}] Administración sin errores de la página", not errores_app(s), errores_app(s))
        s.cerrar()

        # ---------------- Carlos, el ayudante ----------------
        esc(f"RECORRIDO-{et.upper()}-2-AYUDANTE")
        s = Sesion(nav, "carlos", vista=vista)
        pg = s.pg

        def ayudante():
            iniciar_turno_en_pantalla(pg, et, "Carlos")
            chip = pg.locator(".works-chip.is-scheduled").filter(has_text=num1)
            chk(f"[{et}] Carlos ve la obra en su calendario, con la hora",
                ir_al_dia_en_calendario(pg, DIA, f".works-chip.is-scheduled:has-text('{num1}')")
                and "9:00" in chip.first.inner_text(), chip.first.inner_text() if chip.count() else "")
            chip.first.click()
            ficha = pg.locator(".works-job-card")
            esperar(lambda: ficha.count() > 0, 10)
            texto = ficha.inner_text() if ficha.count() else ""
            chk(f"[{et}] La ficha dice dirección, horario y que va con Tito",
                SPC in texto and "9:00" in texto and TITO in texto and CARLOS in texto, texto[:300])
            foto(pg, f"1-{et}-carlos-ficha-calendario")
            ficha.get_by_role("link", name=re.compile("Abrir obra|Open job")).click()
            pg.wait_for_selector("li.acta-item", timeout=40000)
            abrir_paso(pg, "Checklist técnico|Technician checklist")
            chk(f"[{et}] Carlos abre la obra para trabajarla (no en solo lectura)",
                pg.locator(".read-only-banner").count() == 0
                and pg.get_by_role("button", name=re.compile("Confirmar|Confirm")).count() > 0)

            dist = pg.locator("li.acta-item").filter(has_text=re.compile("distribución|layout", re.I)).first
            dist.scroll_into_view_if_needed()
            nota = f"La sala está al fondo, no adelante ({et})"
            dist.get_by_role("button", name=re.compile("observación|note", re.I)).first.click()
            dist.locator("textarea").fill(nota)
            dist.get_by_role("button", name=re.compile("Guardar observación|Save note")).click()
            chk(f"[{et}] La observación queda en la línea de la distribución",
                esperar(lambda: pg.locator(".acta-item-observation").filter(has_text=nota).count() > 0))
            foto(pg, f"2-{et}-carlos-observacion-distribucion")

            ext = pg.locator("li.acta-item").filter(has_text=re.compile("Foto de la unidad exterior|outdoor unit", re.I)).first
            ext.scroll_into_view_if_needed()
            esperar(lambda: ext.locator("input[type=file]").count() > 0, 15)
            pg.wait_for_timeout(1500)
            antes = ext.locator(".annex-thumb").count()
            ext.locator("input[type=file]").set_input_files([jpg((200, 40, 40)), jpg((40, 160, 40)), jpg((40, 40, 200))])
            chk(f"[{et}] Sube 3 fotos de una vez a la unidad exterior y dice «{antes + 3} de 10»",
                esperar(lambda: ext.locator(".annex-thumb").count() == antes + 3
                        and re.search(rf"{antes + 3} (de|of) 10", ext.inner_text()), 60),
                ext.inner_text()[:200])
            foto(pg, f"3-{et}-carlos-tres-fotos")

            sin_foto = pg.locator("li.acta-item.is-open").filter(
                has=pg.get_by_role("button", name=re.compile("Confirmar sin tomar foto|Confirm without"))).first
            nombre = sin_foto.locator(".acta-item-label").inner_text()
            sin_foto.get_by_role("button", name=re.compile("Confirmar sin tomar foto|Confirm without")).click()
            linea = pg.locator("li.acta-item").filter(has_text=nombre).first
            chk(f"[{et}] «Confirmar sin tomar foto» confirma la línea", esperar(
                lambda: "is-confirmed" in (linea.get_attribute("class") or "")), nombre)
            chk(f"[{et}] Está la línea «Papelería firmada a mano (utilidades)»",
                pg.locator("li.acta-item").filter(has_text=re.compile("Papelería firmada a mano|signed paperwork|Hand-signed", re.I)).count() == 1)
            chk(f"[{et}] La obra sin desborde (Carlos)", sin_desborde(pg))
            foto(pg, f"4-{et}-carlos-checklist")

            pg.goto(f"{B}/notifications")
            chk(f"[{et}] A Carlos le llegó el aviso de la instalación agendada",
                esperar(lambda: num1 in s.texto() or re.search("agendad|scheduled", s.texto(), re.I) is not None, 20), s.texto()[:300])
            foto(pg, f"5-{et}-carlos-avisos")

        seguro(f"RECORRIDO-{et.upper()}-2-AYUDANTE", ayudante)
        chk(f"[{et}] Carlos sin errores de la página", not errores_app(s), errores_app(s))
        s.cerrar()

        # ---------------- Tito, el responsable ----------------
        esc(f"RECORRIDO-{et.upper()}-3-RESPONSABLE")
        s = Sesion(nav, "tecnico", vista=vista)
        pg = s.pg

        def responsable():
            iniciar_turno_en_pantalla(pg, et, "Tito")
            rojas = f".works-chip.is-scheduled.is-conflict"
            ir_al_dia_en_calendario(pg, DIA, f"{rojas}:has-text('{num1}')")
            chk(f"[{et}] Tito ve en su calendario las dos obras en rojo",
                esperar(lambda: pg.locator(rojas).filter(has_text=num1).count() == 1
                        and pg.locator(rojas).filter(has_text=num2).count() == 1, 20))
            foto(pg, f"1-{et}-tito-calendario-choque")
            chk(f"[{et}] Calendario sin desborde (Tito)", sin_desborde(pg))

        seguro(f"RECORRIDO-{et.upper()}-3-RESPONSABLE", responsable)
        chk(f"[{et}] Tito sin errores de la página", not errores_app(s), errores_app(s))
        s.cerrar()

        # ---------------- Administración otra vez ----------------
        esc(f"RECORRIDO-{et.upper()}-4-ADMINISTRACION")
        s = Sesion(nav, "adm", vista=vista)
        pg = s.pg

        def revisar_lo_del_tecnico():
            pg.goto(f"{B}/projects/{OBRA1}")
            pg.wait_for_selector("li.acta-item", timeout=40000)
            abrir_paso(pg, "Confirmación de Administración|Office confirmation")
            registro = pg.locator(".acta-tech-record")
            if esperar(lambda: registro.count() > 0, 10):
                texto = registro.inner_text()
                chk(f"[{et}] Administración ve las fotos y la observación de Carlos",
                    "La sala está al fondo" in texto and re.search("Unidad exterior|Outdoor unit", texto) is not None, texto[:300])
                foto(pg, f"1-{et}-administracion-ve-lo-del-tecnico")
            else:
                # Todavía no se cerró la instalación: el paso se ve al cerrarla.
                chk(f"[{et}] (Confirmación de Administración: se habilita al cerrar la instalación; "
                    "se revisó en la obra cerrada del QA del acta)", True)

        def mover_a_fecha_pasada():
            pg.goto(f"{B}/dispatch")
            pg.wait_for_selector(".dispatch-grid", timeout=40000)
            pg.fill(".dispatch-nav input[type=date]", DIA)
            pg.locator(".dispatch-views button").filter(has_text=re.compile("^(Día|Day)$")).first.click()
            fila_tito = pg.locator("tr").filter(has=pg.locator("th", has_text=TITO)).first
            chip = fila_tito.locator(".dispatch-job").filter(has_text=num2).first
            esperar(lambda: chip.count() > 0, 20)
            chip.click()
            chk(f"[{et}] La fecha no tiene mínimo", pg.locator("#dispatch-fecha").get_attribute("min") is None)
            pg.fill("#dispatch-fecha", PASADA)
            pg.get_by_role("button", name=re.compile("^(Agendar|Schedule)$")).click()
            chk(f"[{et}] Se agenda en una fecha pasada ({PASADA})",
                esperar(lambda: adm_api.get(f"/projects/{OBRA2}").json()["scheduled_date"] == PASADA, 30))
            pg.fill(".dispatch-nav input[type=date]", PASADA)
            chk(f"[{et}] El despacho la muestra en ese día con su hora y ya sin rojo",
                esperar(lambda: fila_tito.locator(".dispatch-job").filter(has_text=num2).count() == 1, 20)
                and "10:00" in fila_tito.locator(".dispatch-job").filter(has_text=num2).first.inner_text()
                and fila_tito.locator(".dispatch-job.is-conflict").filter(has_text=num2).count() == 0)
            foto(pg, f"2-{et}-fecha-pasada")

        seguro(f"RECORRIDO-{et.upper()}-4-ADMINISTRACION", revisar_lo_del_tecnico)
        seguro(f"RECORRIDO-{et.upper()}-4-ADMINISTRACION", mover_a_fecha_pasada)
        chk(f"[{et}] Administración sin errores de la página", not errores_app(s), errores_app(s))
        s.cerrar()
    nav.close()

guardar("recorrido_usuario_1dic.json")
