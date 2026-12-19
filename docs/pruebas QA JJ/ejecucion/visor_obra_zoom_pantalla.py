"""Visor de fotos de la obra (reporte del cliente, 19 dic 2026, con video): «no
se pueden guardar las fotos en el computador» y «el zoom solo deja mover con
las barras y amplía en el medio: no se ven las esquinas». El visor de la obra
ampliaba con `transform: scale` desde el centro; ahora usa el zoom del visor
común (la foto crece de verdad y se arrastra). Además, una foto HEIC convertida
a JPEG en el servidor (nombre original «.heic») se descargaba como .heic.

Sube por la API una foto con nombre «.heic» y esquinas de colores a una obra
local, la abre desde «Archivos» y comprueba zoom, esquinas, arrastre y
descarga, en computador y en celular (390 px)."""
import re
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"


def cabeceras():
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS["admin"], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def foto_esquinas():
    """Foto HEIC real de 4000×3000, como la del celular, con un cuadro de color en cada
    esquina (rojo, verde, amarillo y magenta). Hecha con pillow-heif en el contenedor de la API."""
    with open("visor_obra_esquinas.heic", "rb") as f:
        return f.read()


def estado(pg):
    return pg.evaluate("""() => { const s = document.querySelector('.evidence-viewer .file-viewer-stage'), i = s.querySelector('img');
        const rs = s.getBoundingClientRect(), ri = i.getBoundingClientRect();
        return { nivel: document.querySelector('.evidence-viewer .file-viewer-zoom-level').textContent,
                 ancho: ri.width, sx: s.scrollLeft, sy: s.scrollTop,
                 maxx: s.scrollWidth - s.clientWidth, maxy: s.scrollHeight - s.clientHeight,
                 izq: ri.left - rs.left, arriba: ri.top - rs.top,
                 der: rs.left + s.clientWidth - ri.right, abajo: rs.top + s.clientHeight - ri.bottom }; }""")


def ir_a(pg, x, y):
    pg.evaluate("([x, y]) => { const s = document.querySelector('.evidence-viewer .file-viewer-stage'); s.scrollLeft = x; s.scrollTop = y; }", [x, y])
    pg.wait_for_timeout(150)
    return estado(pg)


h = cabeceras()
obras = httpx.get(f"{API}/projects", params={"limit": 100}, headers=h, verify=False, timeout=60).json()
obra = next(o for o in obras if o.get("case_id") and o.get("status") not in ("cancelled", "completed"))
datos = foto_esquinas()

with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"VISOR-OBRA-{et.upper()}")
        sello = int(time.time())
        original = f"39489_{et}_{sello}.heic"
        h = cabeceras()
        r = httpx.post(f"{API}/projects/{obra['id']}/evidence", headers=h, verify=False, timeout=120,
                       files={"file": (original, datos, "image/heic")}, data={"category": "additional_photo"})
        chk("se sube la foto «.heic»", r.status_code == 201, r.text[:200])
        ev = r.json()
        chk("el servidor la guarda como JPEG con el nombre original",
            (ev.get("mime_type"), ev.get("original_filename")) == ("image/jpeg", original), ev)

        s = Sesion(nav, "admin", vista=vista, accept_downloads=True)
        pg = s.ir(f"/projects/{obra['id']}", 4000)
        archivos = pg.locator("details.files-view")
        archivos.wait_for(timeout=30000)
        archivos.locator("summary").click()
        archivos.locator(".files-tabs button", has_text=re.compile("Fotos")).click()
        archivos.get_by_placeholder(re.compile("Buscar por nombre")).fill(f"{et}_{sello}")
        pg.wait_for_timeout(2500)
        archivos.locator(".annex-thumb-img").first.click()
        pg.locator(".evidence-viewer .file-viewer-stage img").wait_for(timeout=30000)
        pg.wait_for_function("document.querySelector('.evidence-viewer .file-viewer-stage img').complete", timeout=30000)
        pg.wait_for_timeout(400)

        e0 = estado(pg)
        chk("abre ajustada, al 100 % y sin barras", e0["nivel"] == "100%" and e0["maxx"] <= 1 and e0["maxy"] <= 1, e0)
        chk("ya no está el zoom viejo (transform)",
            pg.evaluate("getComputedStyle(document.querySelector('.evidence-viewer .file-viewer-stage img')).transform") in ("none", ""))

        boton_mas = pg.locator(".evidence-viewer").get_by_role("button", name="Ampliar")
        boton_mas.click()
        boton_mas.click()
        e1 = estado(pg)
        chk("«+» dos veces amplía a 225 % y la foto crece de verdad",
            e1["nivel"] == "225%" and abs(e1["ancho"] - e0["ancho"] * 2.25) < 4, e1)
        a = ir_a(pg, 0, 0)
        chk("se llega a la esquina superior izquierda (cuadro rojo)", abs(a["izq"]) <= 1 and abs(a["arriba"]) <= 1, a)
        b = ir_a(pg, 10 ** 6, 10 ** 6)
        chk("se llega a la esquina inferior derecha (cuadro magenta)", abs(b["der"]) <= 1 and abs(b["abajo"]) <= 1, b)
        foto(pg, f"visor_obra_esquina_{et}")

        # Arrastrar con el ratón o el dedo mueve la foto (antes solo las barras).
        ir_a(pg, b["maxx"] // 2, b["maxy"] // 2)
        antes = estado(pg)
        caja = pg.locator(".evidence-viewer .file-viewer-stage").bounding_box()
        cx, cy = caja["x"] + caja["width"] / 2, caja["y"] + caja["height"] / 2
        pg.mouse.move(cx, cy)
        pg.mouse.down()
        pg.mouse.move(cx + 120, cy + 60, steps=6)
        pg.mouse.up()
        despues = estado(pg)
        chk("arrastrar mueve la foto hacia donde se arrastra",
            despues["sx"] < antes["sx"] - 50 and despues["sy"] < antes["sy"] - 20, (antes, despues))

        if vista is ESCRITORIO:
            pg.locator(".evidence-viewer").get_by_role("button", name="Ajustar a la pantalla").click()
            st = pg.locator(".evidence-viewer .file-viewer-stage").bounding_box()
            # Doble clic cerca de la esquina superior izquierda: amplía ahí, no en el medio.
            pg.mouse.dblclick(st["x"] + st["width"] * 0.2, st["y"] + st["height"] * 0.2)
            pg.wait_for_timeout(200)
            d = estado(pg)
            chk("el doble clic amplía donde se toca (no en el centro)",
                d["nivel"] == "250%" and d["sx"] < d["maxx"] * 0.35 and d["sy"] < d["maxy"] * 0.35, d)
            pg.locator(".evidence-viewer").get_by_role("button", name="Ajustar a la pantalla").click()
            pg.mouse.move(st["x"] + st["width"] * 0.85, st["y"] + st["height"] * 0.85)
            pg.mouse.wheel(0, -500)
            pg.wait_for_timeout(300)
            w = estado(pg)
            chk("la rueda amplía hacia donde está el ratón",
                int(w["nivel"].rstrip("%")) > 100 and w["sx"] > w["maxx"] * 0.6, w)

        with pg.expect_download(timeout=30000) as descarga:
            pg.locator(".evidence-viewer").get_by_role("button", name="Descargar").click()
        bajado = descarga.value
        nombre = bajado.suggested_filename
        contenido = open(bajado.path(), "rb").read()
        chk("«Descargar» guarda la foto en el computador", len(contenido) > 10000, len(contenido))
        chk("se descarga como .jpg (no .heic) y es un JPEG",
            nombre == f"39489_{et}_{sello}.jpg" and contenido[:2] == b"\xff\xd8", nombre)

        desborde = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        chk("la página no se desborda", desborde <= 1, desborde)
        caja_v = pg.evaluate("(() => { const r = document.querySelector('.evidence-viewer').getBoundingClientRect();"
                             " return [r.left, r.right, innerWidth]; })()")
        chk("el visor cabe entero en la pantalla", caja_v[0] >= 0 and caja_v[1] <= caja_v[2] + 0.5, caja_v)
        bajar = pg.locator(".evidence-viewer").get_by_role("button", name="Descargar")
        chk("«Descargar» se ve claro sobre el fondo oscuro",
            bajar.evaluate("b => getComputedStyle(b).color") == "rgb(255, 255, 255)")
        reales = [e for e in s.errores if "ServiceWorker" not in e]  # el SW local falla por el certificado de desarrollo
        chk("sin errores de la página", not reales, reales)
        pg.locator(".evidence-viewer-close").click()
        chk("«×» cierra el visor", pg.locator(".evidence-viewer").count() == 0)
        s.cerrar()
    nav.close()
guardar("visor_obra_zoom_pantalla")
