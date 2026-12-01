"""Salidas de bodega: cada orden muestra la dirección de la instalación
(pedido del supervisor, 1 dic 2026). En computador y en celular (390 px)."""
import re

from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, ESCRITORIO, Sesion, chk, esc, foto, guardar, limpiar

limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"SAL-DIRECCION-{etiqueta.upper()}")
        s = Sesion(nav, "admin", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/warehouse/releases")
        pg.wait_for_timeout(2500)
        # «Todas las salidas»: ahí están las que tienen obra con dirección.
        pg.get_by_role("tab", name=re.compile(r"Todas|All releases")).first.click()
        pg.wait_for_timeout(2500)
        texto = s.texto()
        chk(f"[{etiqueta}] Las salidas con obra muestran la dirección de la instalación",
            re.search(r"Mobile Park Dr[^\n]*, San Fernando", texto) is not None, texto[:400])
        ancho = pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        chk(f"[{etiqueta}] Sin desborde horizontal", ancho)
        foto(pg, f"1-{etiqueta}-salidas-con-direccion")
        s.cerrar()
    nav.close()

guardar("salidas_direccion_pantalla.json")
