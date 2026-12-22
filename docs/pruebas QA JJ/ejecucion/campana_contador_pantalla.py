"""Contador de la campana de avisos (reporte del 20 dic 2026: «el número se ve
raro»). Con 1, 2 y 3 cifras («99+») el número va centrado dentro del círculo
rojo, el círculo no se deforma y no tapa la campana; en computador y celular.
El servidor real se reemplaza solo en la ruta del contador para fijar la cifra."""
import json

from playwright.sync_api import sync_playwright

from ui_comun import CELULAR, ESCRITORIO, Sesion, chk, esc, foto, guardar, limpiar

def responder(cuerpo):
    """Un solo parámetro: con dos, Playwright pasa la petición como segundo."""
    return lambda ruta: ruta.fulfill(status=200, content_type="application/json", body=cuerpo)


limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"CAMPANA-{et.upper()}")
        s = Sesion(nav, "admin", vista=vista)
        pg = s.pg
        for cifra, texto in ((7, "7"), (61, "61"), (250, "99+")):
            pg.unroute("**/notifications/unread-count*")
            cuerpo = json.dumps({"unread": cifra})
            pg.route("**/notifications/unread-count*", responder(cuerpo))
            pg = s.ir("/", 3000)
            badge = pg.locator(".notice-badge")
            badge.wait_for(timeout=20000)
            m = badge.evaluate("""b => { const r = b.getBoundingClientRect(), bell = b.parentElement.querySelector('svg').getBoundingClientRect();
                const rango = document.createRange(); rango.selectNodeContents(b); const tx = rango.getBoundingClientRect();
                return { texto: b.textContent, w: r.width, h: r.height,
                  dy: Math.abs((tx.top + tx.bottom) / 2 - (r.top + r.bottom) / 2), dx: Math.abs((tx.left + tx.right) / 2 - (r.left + r.right) / 2),
                  tapa: Math.max(0, Math.min(r.right, bell.right) - Math.max(r.left, bell.left)) * Math.max(0, Math.min(r.bottom, bell.bottom) - Math.max(r.top, bell.top)) / (bell.width * bell.height),
                  cabe: tx.width <= r.width - 4 }; }""")
            chk(f"«{texto}»: el número va centrado en el círculo", m["texto"] == texto and m["dy"] <= 1 and m["dx"] <= 1, m)
            chk(f"«{texto}»: círculo redondo o píldora (alto ≥ 16 px, ancho ≥ alto) y el número cabe",
                m["h"] >= 16 and m["w"] >= m["h"] - 0.5 and m["cabe"], m)
            # «99+» es más ancho y tapa ~29 % en el computador; la campana se sigue viendo (zoom_99mas.png).
            chk(f"«{texto}»: no tapa más de un tercio de la campana", m["tapa"] <= 1 / 3, round(m["tapa"], 2))
            caja = pg.locator(".notice-bell").bounding_box()
            foto(pg, f"campana_{texto.replace('+', 'mas')}_{et}")
            pg.screenshot(clip={"x": caja["x"] - 16, "y": max(0, caja["y"] - 16), "width": caja["width"] + 40, "height": caja["height"] + 32},
                          path=f"/qa/evidencias/pantalla/CAMPANA-{et.upper()}/zoom_{texto.replace('+', 'mas')}.png", scale="device")
        s.cerrar()
    nav.close()
guardar("campana_contador_pantalla.json")
