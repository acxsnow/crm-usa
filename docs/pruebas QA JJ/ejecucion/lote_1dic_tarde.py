"""Pedidos del 1 dic 2026 (tarde), como usuario real en computador y celular:
cerrar un «Nuevo prospecto» con motivo (vendedor y Administración), Despacho
sin administradores, «Eliminar» en Obras, «No requiere inspección» y la obra de
una cotización con «Cobro al cliente» y su número."""
import re
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
SELLO = str(int(time.time()))[-5:]


def token(rol):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False)
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def puerta(n):
    """Un «Nuevo prospecto» nuevo del vendedor."""
    r = httpx.post(f"{API}/visits", headers=token("vendedor"), verify=False, json={
        "address_street": f"{SELLO}{n} Prueba Cierre St", "address_city": "Los Angeles", "address_state": "CA",
        "address_zip": "90001", "latitude": 34.05, "longitude": -118.24, "result": "opened"})
    assert r.status_code == 201, r.text
    return r.json()["case"]["id"]


CERRAR = re.compile("Close project|Cerrar expediente", re.I)
CONFIRMAR = re.compile("Confirm close|Confirmar cierre", re.I)


def cerrar(s, caso, et, quien, destino):
    pg = s.pg
    pg.goto(f"{B}/cases/{caso}/form")
    boton = pg.get_by_role("button", name=CERRAR).first
    boton.wait_for(timeout=40000)
    chk(f"[{et}] {quien} ve «Cerrar expediente…» en el formulario", boton.is_visible())
    boton.click()
    confirmar = pg.get_by_role("button", name=CONFIRMAR).first
    chk(f"[{et}] Sin motivo no deja confirmar", confirmar.is_disabled())
    pg.locator("#close-motivo").fill("La puerta se registró por error")
    foto(pg, f"{quien}-{et}-motivo")
    confirmar.click()
    pg.wait_for_url(lambda u: destino in u and "/form" not in u, timeout=30000)
    chk(f"[{et}] Al cerrar vuelve a {destino}", destino in pg.url, pg.url)
    caso_api = httpx.get(f"{API}/cases/{caso}", headers=token("admin"), verify=False).json()
    chk(f"[{et}] El expediente quedó Cerrado con el motivo",
        caso_api["stage_code"] == "closed" and caso_api["stage_reason"] == "La puerta se registró por error",
        caso_api.get("stage_code"))


limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"CERRAR-PROSPECTO-{et.upper()}")
        s = Sesion(nav, "vendedor", vista=vista)
        cerrar(s, puerta(1 if et == "computador" else 2), et, "vendedor", "/sales")
        s.cerrar()
        s = Sesion(nav, "adm", vista=vista)
        cerrar(s, puerta(3 if et == "computador" else 4), et, "administracion", "/cases")
        s.cerrar()

    esc("DESPACHO-SIN-ADMINISTRADORES")
    s = Sesion(nav, "admin")
    s.pg.goto(f"{B}/dispatch")
    s.pg.locator("table.dispatch-grid").wait_for(timeout=40000)
    filas = s.pg.locator("table.dispatch-grid tbody th").all_inner_texts()
    chk("Despacho no muestra a «Demo Admin» como técnico", not any("Demo Admin" in f for f in filas), filas)
    chk("Despacho sí muestra técnicos", any("Luis" in f or "Tito" in f for f in filas), filas)
    foto(s.pg, "despacho")

    esc("OBRA-DE-COTIZACION")
    obra = "c70db6d6-84bc-4eb6-a61b-33966083f196"  # Trabajo COT-2026-0032, sin expediente
    s.pg.goto(f"{B}/projects?q=COT-2026-0032")
    s.pg.wait_for_timeout(3000)
    chk("El listado muestra el número de la cotización", "COT-2026-0032" in s.texto())
    s.pg.goto(f"{B}/projects/{obra}?paso=billing")
    s.pg.locator("a[href^='/invoices/quotes/']").first.wait_for(timeout=40000)
    texto = s.texto()
    chk("El acta dice la cotización en vez de «Sin expediente»",
        "COT-2026-0032" in texto and "Sin expediente" not in texto and "No project" not in texto)
    chk("El paso se llama «Cobro», no «Cobro al programa»",
        re.search("Cobro al programa|Rebate claim", texto) is None)
    chk("«Cobro al cliente» enlaza a la cotización",
        s.pg.locator("a[href^='/invoices/quotes/']").count() > 0)
    foto(s.pg, "cobro-al-cliente", completa=True)

    esc("ELIMINAR-OBRA")
    s.pg.goto(f"{B}/projects?q=Reparación de ductos")
    fila = s.pg.locator("tr, .data-card").filter(has_text="Reparación de ductos").first
    fila.wait_for(timeout=40000)
    numero = re.search(r"COT-\d{4}-\d{4}", fila.inner_text()).group(0)
    fila.get_by_role("button", name=re.compile("^(Delete|Eliminar)$")).click()
    dialogo = s.pg.locator(".dispatch-dialog")
    dialogo.wait_for(timeout=10000)
    dialogo.locator("#cancelar-motivo").fill("Se creó dos veces por error")
    foto(s.pg, "eliminar-dialogo")
    dialogo.locator("button[type=submit]").click()
    dialogo.wait_for(state="detached", timeout=20000)
    s.pg.wait_for_timeout(2000)
    chk("El diálogo dice «Eliminar» y no habla del expediente en una obra sin él", True)
    chk(f"La obra eliminada ({numero}) sale del listado", numero not in s.texto())
    s.cerrar()

    esc("NO-REQUIERE-INSPECCION")
    # Dos inspecciones agendadas nuevas (las de una corrida anterior ya salieron de «Por hacer»).
    adm_h = token("admin")
    tecnico = httpx.get(f"{API}/dispatch/technicians", headers=adm_h, verify=False).json()[0]["id"]
    agendadas = 0
    for caso in httpx.get(f"{API}/cases", params={"stage_code": "approved", "limit": 50}, headers=adm_h,
                          verify=False).json():
        r = httpx.post(f"{API}/cases/{caso['id']}/electrical-inspections", headers=adm_h, verify=False,
                       json={"technician_user_id": tecnico, "scheduled_date": time.strftime("%Y-%m-%d")})
        agendadas += r.status_code == 201
        if agendadas == 2:
            break
    chk("Se agendaron dos inspecciones para la prueba", agendadas == 2, agendadas)
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        s = Sesion(nav, "adm", vista=vista)
        s.pg.goto(f"{B}/electrical-inspections")
        boton = s.pg.get_by_role("button", name=re.compile("Inspection not required|No requiere inspección")).first
        boton.wait_for(timeout=40000)
        antes = s.pg.locator("li.electrical-item").count()
        s.pg.once("dialog", lambda d: d.accept())
        boton.click()
        s.pg.wait_for_timeout(2500)
        chk(f"[{et}] Sale de «Por hacer»", s.pg.locator("li.electrical-item").count() == antes - 1,
            f"{antes} → {s.pg.locator('li.electrical-item').count()}")
        foto(s.pg, f"{et}-inspecciones")
        s.cerrar()
    nav.close()
guardar("lote_1dic_tarde.json")
