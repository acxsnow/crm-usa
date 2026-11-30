"""Pantalla de los arreglos del 29-30 nov que no se podían probar con pruebas del
servidor: turno sin señal, formulario del vendedor guardando con señal lenta y
cerrar sesión en un celular compartido. En celular (390 px)."""
import json
import time
import uuid

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
CL = httpx.Client(verify=False, timeout=60)


def token(correo, clave=CLAVE):
    limpiar()
    r = CL.post(f"{API}/auth/login", json={"email": correo, "password": clave})
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


ADMIN = token(USUARIOS["admin"])
# Los técnicos de corridas anteriores se desactivan: si no, la organización
# llega al límite de usuarios activos del plan y ya no deja invitar.
_lista = CL.get(f"{API}/users", headers=ADMIN, params={"page_size": 200, "q": "qa-rev-"}).json()
for u in (_lista.get("items", []) if isinstance(_lista, dict) else _lista):
    if u.get("email", "").startswith("qa-rev-") and u.get("status") == "active":
        CL.post(f"{API}/users/{u['id']}/deactivate", headers=ADMIN)


def tecnico_nuevo(nombre):
    """Un técnico recién invitado: no ha marcado hoy, así que la app le pide INICIAR TURNO."""
    correo = f"qa-rev-{uuid.uuid4().hex[:6]}@demo-org.com"
    r = CL.post(f"{API}/users", headers=ADMIN, json={"email": correo, "full_name": nombre,
                                                     "role_codes": ["field_technician"]})
    r.raise_for_status()
    tok = r.json()["invite_link"].split("token=")[1]
    clave = "ClaveQA-Revision-2026!"
    CL.post(f"{API}/auth/invitations/accept", json={"token": tok, "password": clave}).raise_for_status()
    return correo, clave


def gate(pg):
    return pg.locator(".att-gate")


limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()

    # -----------------------------------------------------------------------
    esc("REV-TURNO-SIN-SENAL")
    correo, clave = tecnico_nuevo("QA Técnico Sin Señal")
    s = Sesion(nav, correo=correo, clave=clave, vista=CELULAR)
    pg = s.pg
    pg.wait_for_timeout(2500)
    chk("Al entrar aparece la ventana de INICIAR TURNO", gate(pg).count() > 0, s.texto()[:200])
    foto(pg, "1-ventana")
    s.ctx.set_offline(True)
    gate(pg).locator(".att-btn.is-primary").first.click()
    pg.wait_for_timeout(6000)
    cola = pg.evaluate("""() => Object.entries(localStorage).filter(([k]) => k.startsWith('crm.attendance.queue.'))
        .map(([, v]) => JSON.parse(v)).flat().map(e => e.event_type)""")
    chk("Sin señal, el inicio queda en la cola del celular", cola.count("clock_in") == 1, cola)
    chk("Sin señal, la ventana se cierra y deja usar la app", gate(pg).count() == 0, s.texto()[:200])
    foto(pg, "2-sin-senal-app-libre")
    s.ctx.set_offline(False)
    pg.wait_for_timeout(2000)
    pg.evaluate("window.dispatchEvent(new Event('online'))")
    pg.wait_for_timeout(8000)
    cola = pg.evaluate("""() => Object.entries(localStorage).filter(([k]) => k.startsWith('crm.attendance.queue.'))
        .map(([, v]) => JSON.parse(v)).flat().map(e => e.event_type)""")
    chk("Al volver la señal, la cola se vacía", "clock_in" not in cola, cola)
    me = CL.get(f"{API}/attendance/me", headers=token(correo, clave)).json()
    entrada = me.get("entry") or {}
    chk("El servidor recibió UN turno abierto", entrada.get("status") == "open", json.dumps(entrada)[:200])
    chk("Ya no pide iniciar turno", me.get("must_clock_in") is False, me.get("must_clock_in"))
    s.cerrar()

    # -----------------------------------------------------------------------
    esc("REV-FORMULARIO-SENAL-LENTA")
    vend = token(USUARIOS["vendedor"])
    opciones = CL.get(f"{API}/me/program-options", headers=vend).json()
    programa = None
    for o in opciones if isinstance(opciones, list) else opciones.get("programs", []):
        programa = (o.get("program") or o).get("id") or o.get("program_id")
        if programa:
            break
    r = CL.post(f"{API}/visits", headers=vend, json={
        "address_street": f"{uuid.uuid4().hex[:4]} QA Rev Dr", "address_unit": "Spc 9", "address_city": "San Fernando",
        "address_state": "CA", "address_zip": "91340", "latitude": 34.28, "longitude": -118.44, "result": "opened",
        **({"program_id": programa} if programa else {})})
    chk("Se abre una visita para el formulario", r.status_code == 201, r.text[:200])
    caso = r.json()["case"]["id"]
    s = Sesion(nav, "vendedor", vista=CELULAR)
    pg = s.pg

    def lento(route):
        time.sleep(4)  # señal lenta: el guardado tarda 4 s
        route.continue_()

    pg.goto(f"{B}/cases/{caso}/form")
    for _ in range(40):
        if pg.get_by_text("TECH Clean California").count() or pg.locator("input[id^='f-']").count():
            break
        pg.wait_for_timeout(500)
    foto(pg, "0-al-abrir")
    elegir = pg.get_by_text("TECH Clean California")
    if elegir.count():
        elegir.first.click()
        pg.wait_for_selector("input[id^='f-']", timeout=20000)
        pg.wait_for_timeout(1500)
    pg.route("**/api/v1/cases/*/steps/*", lento)
    campos = pg.locator("input[id^='f-'][type=text], input[id^='f-'][type=tel], input[id^='f-'][type=email]")
    n = campos.count()
    chk("El paso abierto tiene campos de texto", n >= 2, n)
    foto(pg, "1-paso")
    if n >= 2:
        primero, segundo = campos.nth(0), campos.nth(1)
        id2 = segundo.get_attribute("id")
        primero.fill("Marge Prueba")
        pg.locator("button.acta-btn.is-primary").first.click()   # Guardar y seguir
        pg.wait_for_timeout(800)
        pg.locator(f"[id='{id2}']").fill("8185550199")              # escribe mientras guarda
        pg.wait_for_timeout(9000)                                   # termina el guardado y recarga
        valor = pg.locator(f"[id='{id2}']").input_value() if pg.locator(f"[id='{id2}']").count() else "(sin campo)"
        chk("Lo escrito mientras se guardaba sigue en pantalla", valor == "8185550199", valor)
        foto(pg, "2-despues-de-guardar")
    # Doble toque en un paso: un solo guardado a la vez.
    llamadas = []
    pg.unroute("**/api/v1/cases/*/steps/*")
    pg.route("**/api/v1/cases/*/steps/*", lambda route: (llamadas.append(1), time.sleep(3), route.continue_()))
    botones = pg.locator("ol.sales-steps button")
    if botones.count() >= 2:
        botones.nth(1).click()
        try:
            botones.nth(1).click(timeout=1500)
        except Exception:  # noqa: BLE001 — deshabilitado: es lo esperado
            pass
        pg.wait_for_timeout(5000)
        chk("Doble toque en un paso: los botones se bloquean mientras guarda", len(llamadas) <= 1, len(llamadas))
    s.cerrar()

    # -----------------------------------------------------------------------
    esc("REV-CELULAR-COMPARTIDO")
    a_correo, a_clave = tecnico_nuevo("QA Técnico Ana")
    b_correo, b_clave = tecnico_nuevo("QA Técnico Beto")
    s = Sesion(nav, correo=a_correo, clave=a_clave, vista=CELULAR)
    pg = s.pg
    pg.wait_for_timeout(2500)
    chk("Ana ve su nombre", "QA Técnico Ana" in s.texto(), s.texto()[:150])
    # Cerrar sesión desde la ventana de turno (Ana no ha iniciado).
    gate(pg).locator(".att-btn.is-link").first.click()
    pg.wait_for_url(lambda u: "/login" in u, timeout=20000)
    pg.wait_for_timeout(1000)
    limpiar()
    pg.fill("input[type=email]", b_correo)
    pg.fill(".password-field input", b_clave)
    pg.click("button[type=submit]")
    pg.wait_for_url(lambda u: "/login" not in u, timeout=30000)
    vistos = []
    for _ in range(6):  # lo primero que se pinta, antes y después de que llegue lo nuevo
        vistos.append(s.texto())
        pg.wait_for_timeout(400)
    chk("Beto nunca ve el nombre de Ana tras cambiar de sesión", not any("QA Técnico Ana" in v for v in vistos),
        [v[:80] for v in vistos if "Ana" in v][:1])
    pg.wait_for_selector(".att-gate h2", timeout=15000)
    chk("A Beto le aparece SU ventana de turno, con su nombre", gate(pg).locator("h2").inner_text() == "QA Técnico Beto",
        gate(pg).locator("h2").inner_text())

    # Si Beto se salta la ventana (novedad o sin señal), a Ana no se le salta al volver.
    s.ctx.set_offline(True)
    gate(pg).locator(".att-btn.is-primary").first.click()
    pg.wait_for_timeout(5000)
    chk("Beto sin señal: su ventana se cierra", gate(pg).count() == 0)
    s.ctx.set_offline(False)
    pg.wait_for_timeout(6000)
    pg.goto(B + "/my-shift")
    pg.wait_for_timeout(2000)
    pg.get_by_role("button", name="Menu").first.click()
    pg.wait_for_timeout(800)
    pg.locator(".menu-account > button").last.click()   # «Sign out / Salir» (Beto tiene turno abierto: pide confirmar)
    pg.wait_for_timeout(1500)
    foto(pg, "2-al-salir")
    if "/login" not in pg.url:
        botones = pg.locator(".att-gate .att-btn")
        if botones.count() >= 2:
            botones.nth(1).click()   # «Salir de todos modos»
    pg.wait_for_timeout(3000)
    foto(pg, "3-despues-de-salir")
    pg.wait_for_url(lambda u: "/login" in u, timeout=20000)
    limpiar()
    pg.fill("input[type=email]", a_correo)
    pg.fill(".password-field input", a_clave)
    pg.click("button[type=submit]")
    pg.wait_for_url(lambda u: "/login" not in u, timeout=30000)
    try:
        pg.wait_for_selector(".att-gate h2", timeout=15000)
        nombre = gate(pg).locator("h2").inner_text()
    except Exception:  # noqa: BLE001
        nombre = "(sin ventana)"
    chk("Ana, que no ha marcado, vuelve a ver SU ventana de turno", nombre == "QA Técnico Ana", nombre)
    foto(pg, "1-beto")
    s.cerrar()
    nav.close()

guardar("revision_29nov_pantalla.json")
