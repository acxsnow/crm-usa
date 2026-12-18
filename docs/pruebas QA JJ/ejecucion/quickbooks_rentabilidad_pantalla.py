"""QuickBooks como fuente del dinero (17 dic 2026), en pantalla: el mapeo trae las
cuentas nuevas (contratistas, gastos de campo, reembolsos y tarjeta), muestra lo
guardado y se guarda, en computador y en celular (390 px, sin desborde).
Requiere la conexión local a la sandbox activa."""
import re

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
CAMPOS = {
    "expense_account_id": r"materiales|Materials",
    "contractor_account_id": r"contratistas|Contract labor",
    "field_expense_account_id": r"gastos de campo|Field expenses",
    "expense_cash_account_id": r"dinero propio|own money",
    "expense_card_account_id": r"tarjeta|credit card",
}


def estado():
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS["admin"], "password": CLAVE}, verify=False, timeout=60)
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return httpx.get(f"{API}/quickbooks/status", headers=h, verify=False, timeout=60).json()


with sync_playwright() as p:
    nav = p.chromium.launch()
    antes = estado()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"QBO-RENTABILIDAD-{et.upper()}")
        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir("/quickbooks", 4000)
        pg.locator("input[name=contractor_account_id]").wait_for(timeout=30000)
        for campo, texto in CAMPOS.items():
            caja = pg.locator(f"input[name={campo}]")
            etiqueta = pg.locator("label", has=caja).inner_text() if caja.count() == 1 else ""
            chk(f"{campo}: está y su etiqueta lo explica", bool(re.search(texto, etiqueta, re.I)), etiqueta)
            chk(f"{campo}: muestra lo guardado", caja.input_value() == (antes.get(campo) or ""), caja.input_value())
        tarjeta = pg.locator("input[name=expense_card_account_id]")
        tarjeta.fill("42" if et == "computador" else (antes.get("expense_card_account_id") or "41"))
        valor = tarjeta.input_value()
        pg.get_by_role("button", name=re.compile(r"Guardar mapeo|Save mapping", re.I)).click()
        pg.wait_for_timeout(2500)
        despues = estado()
        chk("se guarda la cuenta de la tarjeta", despues.get("expense_card_account_id") == valor,
            despues.get("expense_card_account_id"))
        chk("las demás cuentas no cambian", all(despues.get(c) == antes.get(c) for c in CAMPOS
                                                if c != "expense_card_account_id"))
        antes = despues
        ancho = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        chk("sin desborde horizontal", ancho <= 1, ancho)
        errores = [e for e in s.errores if "ServiceWorker" not in e]  # certificado local autofirmado
        chk("sin errores de la página", not errores, errores)
        foto(pg, f"quickbooks_rentabilidad_{et}", completa=True)
        s.cerrar()
    nav.close()
guardar("quickbooks_rentabilidad_pantalla")
