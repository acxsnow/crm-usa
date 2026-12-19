"""Recorrido real del pedido de Mariana (19 dic 2026), en pantalla y en las dos vistas:
la Administradora abre el expediente, lo pasa al vendedor con «Cambiar», al
vendedor le llega el aviso en la campana, lo toca, cae en el formulario y
sigue llenándolo (guarda un paso). Comprueba también que la Administradora no
recibe aviso por asignárselo a sí misma y que nada se desborda a 390 px.
Crea expedientes de prueba con «QA Aviso» en la dirección."""
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"


def cab(rol):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def api(metodo, ruta, rol, **kw):
    return httpx.request(metodo, f"{API}{ruta}", headers=cab(rol), verify=False, timeout=60, **kw)


with sync_playwright() as p:
    nav = p.chromium.launch()
    vendedor = api("GET", "/auth/me", "vendedor").json()
    admin = api("GET", "/auth/me", "admin").json()
    tech = next(x for x in api("GET", "/programs", "admin").json() if x["code"] == "TECH_CLEAN_CA")
    for vista, et in ((ESCRITORIO, "COMPUTADOR"), (CELULAR, "CELULAR")):
        esc(f"AVISO-REASIGNACION-{et}")
        calle = f"{int(time.time()) % 100000} QA Aviso Ave"
        caso = api("POST", "/visits", "admin", json={
            "result": "opened", "program_id": tech["id"], "address_street": calle, "address_unit": "Spc 7",
            "address_city": "Sylmar", "address_state": "CA", "address_zip": "91342",
            "latitude": 34.3, "longitude": -118.44}).json()["case"]
        # Marca como leído lo que el vendedor tenía, para ver solo el aviso nuevo.
        api("POST", "/notifications/read-all", "vendedor")

        # 1. La Administradora lo pasa al vendedor desde el formulario.
        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir(f"/cases/{caso['id']}/form", 3500)
        pg.locator(".case-salesperson-change").first.click()
        pg.wait_for_timeout(1200)
        pg.locator(".case-salesperson-form select").select_option(vendedor["id"])
        pg.locator(".case-salesperson-form button[type=submit]").click()
        pg.locator(".case-salesperson-change").first.wait_for(timeout=10000)
        chk("la Administradora ve el nombre del vendedor nuevo",
            vendedor["full_name"] in pg.locator(".acta-meta .case-salesperson").inner_text())
        chk("sin errores de JavaScript (Administradora)", not [x for x in s.errores if "ServiceWorker" not in x], s.errores)
        foto(pg, "1-asignado")
        s.cerrar()

        # 2. El aviso llega (Celery) y el vendedor lo ve en la campana.
        llego = False
        for _ in range(20):
            items = api("GET", "/notifications", "vendedor", params={"limit": 20}).json()
            items = items.get("items", items) if isinstance(items, dict) else items
            if any(i["event"] == "case.reassigned" and not i.get("read") and calle.split(" ")[0] in
                   (i.get("title", "") + i.get("body", "")) for i in items):
                llego = True
                break
            time.sleep(1)
        chk("el aviso «Te asignaron un expediente» llega al vendedor con la dirección", llego,
            [(i["event"], i.get("title")) for i in items[:3]])
        s = Sesion(nav, "vendedor", vista=vista)
        pg = s.ir("/", 3500)
        insignia = pg.locator(".notice-badge")
        chk("la campana muestra avisos sin leer", insignia.count() == 1 and insignia.inner_text().strip() != "0",
            insignia.count())
        pg.locator(".notification-button").click()
        pg.wait_for_timeout(1500)
        panel = pg.locator(".notice-panel")
        primero = panel.locator(".notice-list li").first
        texto = primero.inner_text() if primero.count() else ""
        chk("el primer aviso dice la dirección del expediente", calle.split(" ")[0] in texto, texto[:200])
        chk("el panel cabe en la pantalla", pg.evaluate(
            "(() => { const r = document.querySelector('.notice-panel').getBoundingClientRect();"
            " return r.left >= -1 && r.right <= window.innerWidth + 1; })()"))
        foto(pg, "2-campana")
        primero.locator("button").first.click()
        pg.wait_for_timeout(3500)
        chk("tocar el aviso abre el formulario del expediente", f"/cases/{caso['id']}" in pg.url, pg.url)
        chk("el vendedor no ve «Cambiar»", pg.locator(".case-salesperson-change").count() == 0)
        chk("sin desborde (vendedor)", pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        foto(pg, "3-formulario", completa=True)

        # 3. El vendedor sigue: guarda un paso del formulario.
        form = api("GET", f"/cases/{caso['id']}/form", "vendedor")
        chk("el vendedor puede leer el formulario (servidor)", form.status_code == 200, form.status_code)
        paso = next((st for st in form.json()["evaluation"]["steps"]
                     if any(f["key"] == "customer.full_name" for f in st["fields"])), None)
        if paso:
            r = api("PUT", f"/cases/{caso['id']}/steps/{paso['code']}", "vendedor",
                    json={"answers": {"customer.full_name": "QA Aviso Cliente"}, "latitude": 34.3, "longitude": -118.44})
            chk("el vendedor guarda un paso del expediente que le pasaron", r.status_code == 200, r.text[:200])
        chk("sin errores de JavaScript (vendedor)", not [x for x in s.errores if "ServiceWorker" not in x], s.errores)
        s.cerrar()

        # 4. Asignárselo a sí misma no le avisa a la Administradora.
        api("POST", "/notifications/read-all", "admin")
        api("PUT", f"/cases/{caso['id']}/salesperson", "admin", json={"salesperson_id": admin["id"]})
        time.sleep(4)
        items = api("GET", "/notifications", "admin", params={"limit": 10}).json()
        items = items.get("items", items) if isinstance(items, dict) else items
        chk("la Administradora no se avisa a sí misma",
            not any(i["event"] == "case.reassigned" and not i.get("read") for i in items),
            [(i["event"], i.get("read")) for i in items[:3]])
    nav.close()
guardar("aviso_reasignacion_pantalla.json")
