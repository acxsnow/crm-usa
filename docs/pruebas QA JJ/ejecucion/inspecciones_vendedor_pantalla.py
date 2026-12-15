"""El vendedor abre «Inspecciones eléctricas» (reporte del 15 dic 2026: en el celular no abría).
El menú se lo mostraba por el permiso `electrical_inspections.schedule`, pero la ruta no lo aceptaba."""
from playwright.sync_api import sync_playwright

from ui_comun import CELULAR, ESCRITORIO, Sesion, chk, esc, foto, guardar

with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"INSPECCIONES-VENDEDOR-{et.upper()}")
        s = Sesion(nav, "vendedor", vista=vista)
        pg = s.ir("/", 3000)
        if vista is CELULAR:
            pg.get_by_role("button", name="Menú").or_(pg.get_by_role("button", name="Menu")).first.click()
            pg.wait_for_timeout(800)
        enlace = pg.locator("a[href='/electrical-inspections']").first
        chk(f"[{et}] El menú del vendedor trae Inspecciones eléctricas", enlace.count() >= 1)
        enlace.click()
        pg.wait_for_timeout(3000)
        chk(f"[{et}] Al tocarlo abre la pantalla", pg.url.endswith("/electrical-inspections"), pg.url)
        chk(f"[{et}] Se ve la pantalla de inspecciones", "nspec" in s.texto(), s.texto()[:200])
        foto(pg, "inspecciones")
        chk(f"[{et}] Sin errores de la página", not [e for e in s.errores if "ServiceWorker" not in e], s.errores)
        s.cerrar()
    nav.close()
guardar("inspecciones_vendedor_pantalla.json")
