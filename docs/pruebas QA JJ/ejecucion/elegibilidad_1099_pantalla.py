"""1099 en la elegibilidad de California (pedido del cliente, 17 dic 2026), en
computador y celular: el vendedor abre una visita nueva con TECH Clean
California, en «Elegibilidad» ve la opción 1099 junto a 1040, W-2 y talones, y
al marcarla le pide el documento que demuestra el beneficio, como a las demás."""
import json
import random

from playwright.sync_api import sync_playwright

from ui_comun import CELULAR, ESCRITORIO, Sesion, chk, esc, foto, guardar, limpiar

limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for nombre, vista in (("computador", ESCRITORIO), ("celular", CELULAR)):
        esc(f"ELEGIBILIDAD-1099-{nombre.upper()}")
        s = Sesion(nav, "vendedor", vista=vista)
        boton = s.pg.get_by_role("button", name="INICIAR TURNO")
        if boton.count():
            boton.first.click()
            s.pg.wait_for_timeout(2500)
        pg = s.ir("/sales", 3000)
        if pg.get_by_role("button", name="Español", exact=True).count():
            pg.get_by_role("button", name="Español", exact=True).first.click()  # la vendedora de prueba usa inglés
            pg.wait_for_timeout(1500)
        calle = f"{random.randint(1000, 9999)} QA Laurel Canyon Blvd"
        resp = pg.evaluate("""async (calle) => {
            const tok = (await (await fetch('/api/v1/auth/refresh', {method: 'POST', credentials: 'include'})).json()).access_token;
            const r = await fetch('/api/v1/visits', {method: 'POST', credentials: 'include',
              headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok},
              body: JSON.stringify({result: 'opened', address_street: calle, address_city: 'Pacoima',
                                    address_state: 'CA', address_zip: '91331', latitude: 34.26, longitude: -118.42})});
            return {status: r.status, body: await r.text()}; }""", calle)
        chk("visita nueva creada", resp["status"] in (200, 201), str(resp)[:200])
        caso = json.loads(resp["body"]).get("case", {}) if resp["status"] in (200, 201) else {}
        pg = s.ir(f"/cases/{caso.get('id')}/form", 3500)
        pg.get_by_text("TECH Clean California").first.click()
        pg.wait_for_timeout(3000)
        pg.locator(".sales-steps button", has_text="Elegibilidad").click()
        pg.wait_for_timeout(2500)
        texto = s.texto()
        chk("aparece la opción 1099", "1099" in texto, "")
        chk("siguen 1040, W-2 y talones", all(x in texto for x in ("Taxes (1040)", "W-2", "Talones de cheque")), "")
        documento = pg.get_by_text("Documento que demuestra el beneficio")
        chk("sin marcar nada, no pide el documento", documento.count() == 0, documento.count())
        pg.get_by_label("1099", exact=True).check()
        pg.wait_for_timeout(800)
        chk("al marcar 1099 pide el documento que demuestra el beneficio",
            pg.get_by_text("Documento que demuestra el beneficio").count() >= 1, "")
        foto(pg, "elegibilidad-1099", completa=True)
        ancho = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        chk("sin desborde horizontal", ancho <= 0, ancho)
        s.cerrar()
    nav.close()
guardar("elegibilidad_1099_pantalla")
