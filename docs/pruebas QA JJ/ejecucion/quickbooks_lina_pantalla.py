"""QuickBooks con las reglas de Lina (16 dic 2026), en pantalla: el mapeo trae el
campo nuevo «artículo de equipos (Ventas)», se guarda y se ve igual en computador
y en celular (390 px, sin desborde). La vuelta de Intuit (`/quickbooks?connected=1`)
abre la pantalla sin errores. Requiere la conexión local a la sandbox activa."""
import re

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"


def estado():
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS["admin"], "password": CLAVE}, verify=False, timeout=60)
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return httpx.get(f"{API}/quickbooks/status", headers=h, verify=False, timeout=60).json()


with sync_playwright() as p:
    nav = p.chromium.launch()
    antes = estado()
    for vista, et, valor in ((ESCRITORIO, "computador", "20"), (CELULAR, "celular", antes.get("equipment_item_id") or "20")):
        esc(f"QBO-MAPEO-{et.upper()}")
        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir("/quickbooks?connected=1", 4000)
        campo = pg.locator("input[name=equipment_item_id]")
        campo.wait_for(timeout=30000)
        chk("el campo de equipos está en el mapeo", campo.count() == 1)
        etiqueta = pg.locator("label", has=campo).inner_text()
        chk("la etiqueta dice que es la cuenta Ventas", bool(re.search(r"Ventas|Sales", etiqueta)), etiqueta)
        chk("muestra lo guardado", campo.input_value() == (antes.get("equipment_item_id") or ""), campo.input_value())
        servicios = pg.locator("input[name=default_item_id]")
        chk("el de servicios sigue", servicios.count() == 1 and re.search(r"Servicios|Services",
                                                                           pg.locator("label", has=servicios).inner_text()) is not None)
        campo.fill("")
        campo.fill(valor)
        pg.get_by_role("button", name=re.compile(r"Guardar mapeo|Save mapping", re.I)).click()
        pg.wait_for_timeout(2500)
        chk("se guarda", estado().get("equipment_item_id") == valor, estado().get("equipment_item_id"))
        ancho = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        chk("sin desborde horizontal", ancho <= 1, ancho)
        errores = [e for e in s.errores if "ServiceWorker" not in e]  # certificado local autofirmado
        chk("sin errores de la página", not errores, errores)
        foto(pg, f"quickbooks_mapeo_{et}", completa=True)
        s.cerrar()
    nav.close()
guardar("quickbooks_lina_pantalla")
