"""Reasignar el vendedor de un expediente (pedido de Mariana, 18 dic 2026), en
pantalla: la Administradora abre un expediente (queda a su nombre), desde el
formulario lo pasa al vendedor con «Cambiar», el vendedor lo ve en su tablero y
Administración lo devuelve desde la revisión; el vendedor no ve «Cambiar».
Computador y celular (390 px). Crea sus expedientes y los cierra al terminar."""
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"


def cab(rol):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def yo(rol):
    return httpx.get(f"{API}/auth/me", headers=cab(rol), verify=False, timeout=60).json()


creados = []
try:
    with sync_playwright() as p:
        nav = p.chromium.launch()
        vendedor = yo("vendedor")
        admin = yo("admin")
        for vista, et, suf in ((ESCRITORIO, "computador", "pc"), (CELULAR, "celular", "cel")):
            esc(f"REASIGNAR-VENDEDOR-{et.upper()}")
            calle = f"{int(time.time()) % 100000} QA Reasignar St"
            programas = httpx.get(f"{API}/programs", headers=cab("admin"), verify=False, timeout=60).json()
            tech = next(x for x in programas if x["code"] == "TECH_CLEAN_CA")
            visita = httpx.post(f"{API}/visits", headers=cab("admin"), verify=False, timeout=60, json={
                "result": "opened", "program_id": tech["id"], "address_street": calle, "address_unit": "Spc 1",
                "address_city": "Van Nuys", "address_state": "CA", "address_zip": "91406",
                "latitude": 34.19, "longitude": -118.45})
            caso = visita.json()["case"]
            creados.append(caso["id"])
            chk("el expediente nace a nombre de la Administradora", caso["assigned_salesperson_id"] == admin["id"])

            # 1. La Administradora lo pasa al vendedor desde el formulario.
            s = Sesion(nav, "admin", vista=vista)
            pg = s.ir(f"/cases/{caso['id']}/form", 3500)
            dato = pg.locator(".acta-meta .case-salesperson")
            dato.wait_for(timeout=30000)
            chk("el formulario dice quién es el vendedor", admin["full_name"] in dato.inner_text(), dato.inner_text())
            dato.get_by_role("button").click()
            sel = pg.locator(".case-salesperson-form select")
            sel.wait_for(timeout=15000)
            pg.wait_for_function("document.querySelector('.case-salesperson-form select').options.length > 1", timeout=15000)
            nombres = sel.locator("option").all_inner_texts()
            chk("la lista trae al vendedor", vendedor["full_name"] in nombres, nombres[:6])
            chk("la lista no trae técnicos", not any("Técnico" in n or "tecnico" in n.lower() for n in nombres), nombres)
            chk("explica qué pasa al asignar", pg.locator(".case-salesperson-form .review-hint").count() == 1)
            chk("sin elegir otro, «Asignar» está apagado", pg.locator(".case-salesperson-form button[type=submit]").is_disabled())
            sel.select_option(label=vendedor["full_name"])
            foto(pg, f"reasignar-elegir-{suf}")
            pg.locator(".case-salesperson-form button[type=submit]").click()
            pg.locator(".case-salesperson-form").wait_for(state="detached", timeout=15000)
            pg.wait_for_timeout(800)
            chk("queda el nombre del vendedor nuevo", vendedor["full_name"] in pg.locator(".acta-meta .case-salesperson").inner_text())
            chk("sin desborde (Administradora)", pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
            foto(pg, f"reasignar-hecho-{suf}")
            servidor = httpx.get(f"{API}/cases/{caso['id']}", headers=cab("admin"), verify=False, timeout=60).json()
            chk("el servidor lo guardó", servidor["assigned_salesperson_id"] == vendedor["id"])
            chk("la etapa no cambió", servidor["stage_code"] == "new_prospect")
            s.cerrar()

            # 2. El vendedor lo ve en su tablero y no puede cambiarlo.
            s = Sesion(nav, "vendedor", vista=vista)
            pg = s.ir("/cases", 3500)
            pg.get_by_placeholder("Buscar por expediente, dirección, ciudad o cliente").or_(
                pg.get_by_placeholder("Search by project, address, city or customer")).fill(calle)
            tarjeta = pg.locator(f".board-card[href*='{caso['id']}']")
            tarjeta.wait_for(timeout=15000)
            chk("el vendedor lo ve en su tablero", tarjeta.count() == 1)
            tarjeta.click()
            pg.wait_for_url(lambda u: caso["id"] in u, timeout=15000)
            pg.wait_for_timeout(2500)
            chk("el vendedor abre el expediente", "/form" in pg.url, pg.url)
            chk("el vendedor no ve «Cambiar»", pg.locator(".case-salesperson-change").count() == 0)
            errores = [e for e in s.errores if "ServiceWorker" not in e]
            chk("sin errores de JavaScript (vendedor)", not errores, errores)
            s.cerrar()

            # 3. Administración lo devuelve desde la revisión.
            s = Sesion(nav, "adm", vista=vista)
            pg = s.ir(f"/cases/{caso['id']}/review", 3500)
            dato = pg.locator(".acta-meta .case-salesperson")
            dato.wait_for(timeout=30000)
            chk("la revisión dice el vendedor", vendedor["full_name"] in dato.inner_text(), dato.inner_text())
            dato.get_by_role("button").click()
            pg.wait_for_function("document.querySelector('.case-salesperson-form select').options.length > 1", timeout=15000)
            pg.locator(".case-salesperson-form select").select_option(label=admin["full_name"])
            pg.locator(".case-salesperson-form button[type=submit]").click()
            pg.locator(".case-salesperson-form").wait_for(state="detached", timeout=15000)
            pg.wait_for_timeout(800)
            chk("Administración lo devuelve", admin["full_name"] in pg.locator(".acta-meta .case-salesperson").inner_text())
            chk("sin desborde (Administración)", pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
            errores = [e for e in s.errores if "ServiceWorker" not in e]
            chk("sin errores de JavaScript (Administración)", not errores, errores)
            s.cerrar()
            tablero = httpx.get(f"{API}/case-board", headers=cab("vendedor"), verify=False, timeout=60,
                                params={"group": "phase", "q": calle}).json()
            chk("ya no está en el tablero del vendedor", sum(c["count"] for c in tablero) == 0)
        nav.close()
finally:
    for cid in creados:
        httpx.post(f"{API}/cases/{cid}/transition", headers=cab("admin"), verify=False, timeout=60,
                   json={"to_stage": "closed", "reason": "Prueba de pantalla: reasignar vendedor"})

guardar("reasignar_vendedor_pantalla.json")
import ui_comun  # noqa: E402

total = sum(len(v) for v in ui_comun.OUT.values())
fallas = sum(1 for v in ui_comun.OUT.values() for c in v if not c["ok"])
print(f"\n{total - fallas}/{total} comprobaciones")
