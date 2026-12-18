"""«Datos de la empresa» (pedido del cliente, 17 dic 2026: el acta decía «Demo
Organization»), en pantalla: el Administrador la ve en el menú, guarda nombre,
dirección, teléfono, correo y licencia, sube el logo y lo ve; Administración no
la ve; sin desborde en computador y celular (390 px). Al final deja el nombre y
el logo como estaban (los scripts de QA buscan la organización por su nombre)."""
import io

import httpx
from PIL import Image
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"


def cabeceras(rol="admin"):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def logo_png(ruta):
    # Un logo de prueba (triángulo azul y rojo), no el del cliente.
    img = Image.new("RGBA", (1200, 900), (255, 255, 255, 0))
    from PIL import ImageDraw

    d = ImageDraw.Draw(img)
    d.polygon([(100, 850), (600, 50), (700, 220), (300, 850)], fill=(30, 110, 200, 255))
    d.polygon([(650, 300), (1100, 850), (750, 850), (520, 500)], fill=(210, 40, 40, 255))
    img.save(ruta)


h = cabeceras()
antes = httpx.get(f"{API}/organization/settings", headers=h, verify=False, timeout=60).json()
ruta_logo = "/tmp/logo_prueba.png"
logo_png(ruta_logo)

try:
    with sync_playwright() as p:
        nav = p.chromium.launch()
        for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
            esc(f"DATOS-EMPRESA-{et.upper()}")
            httpx.delete(f"{API}/organization/logo", headers=cabeceras(), verify=False, timeout=60)

            s = Sesion(nav, "admin", vista=vista)
            pg = s.ir("/", 3000)
            if vista is ESCRITORIO:
                chk("el menú tiene «Datos de la empresa»", pg.locator("a[href='/company']").count() >= 1)
            pg = s.ir("/company", 3000)
            pg.get_by_role("heading", name="Datos de la empresa").wait_for(timeout=30000)
            chk("abre la pantalla", True)
            chk("sin logo al empezar", pg.locator(".company-logo-box").inner_text().strip() == "Sin logo")

            pg.fill("#company-name", "Delta HVAC")
            pg.fill("#company-license_number", "1056182")
            pg.fill("#company-primary_address", "12707 Foothill Blvd. Unit G, Sylmar, CA 91342")
            pg.fill("#company-contact_phone", "(818) 403-3776")
            pg.fill("#company-contact_email", "office@example.com")
            pg.get_by_role("button", name="Guardar datos").click()
            pg.get_by_text("Datos de la empresa guardados.").wait_for(timeout=15000)
            chk("guarda los datos (aviso)", True)
            datos = httpx.get(f"{API}/organization/settings", headers=cabeceras(), verify=False, timeout=60).json()
            chk("quedan guardados en el servidor",
                (datos["name"], datos["license_number"], datos["contact_phone"]) == ("Delta HVAC", "1056182", "(818) 403-3776"),
                datos)

            pg.locator(".company-logo input[type=file]").set_input_files(ruta_logo)
            pg.get_by_text("Logo guardado.").wait_for(timeout=20000)
            pg.locator(".company-logo-box img").wait_for(timeout=15000)
            ancho = pg.evaluate("document.querySelector('.company-logo-box img').naturalWidth")
            chk("se ve el logo (reducido a 800 px)", ancho == 800, ancho)
            chk("el botón dice «Cambiar logo»", pg.get_by_role("button", name="Cambiar logo").count() == 1)
            foto(pg, "datos-empresa", completa=True)

            pg.get_by_role("button", name="Quitar logo").click()
            pg.locator(".ui-dialog").get_by_role("button", name="Quitar logo").click()
            pg.get_by_text("Logo quitado.").wait_for(timeout=15000)
            chk("quita el logo", pg.locator(".company-logo-box").inner_text().strip() == "Sin logo")

            desborde = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            chk("sin desborde horizontal", desborde <= 1, desborde)
            s.cerrar()

            s = Sesion(nav, "adm", vista=vista)
            pg = s.ir("/", 3000)
            chk("Administración no la ve en el menú", pg.locator("a[href='/company']").count() == 0)
            pg = s.ir("/company", 3000)
            chk("Administración no entra", pg.get_by_role("heading", name="Datos de la empresa").count() == 0)
            s.cerrar()
        nav.close()
finally:
    # Deja la organización como estaba.
    h = cabeceras()
    httpx.patch(f"{API}/organization/settings", headers=h, verify=False, timeout=60,
                json={k: antes[k] for k in ("name", "primary_address", "contact_email", "contact_phone", "license_number")})
    httpx.delete(f"{API}/organization/logo", headers=h, verify=False, timeout=60)
guardar("datos_empresa_pantalla")
