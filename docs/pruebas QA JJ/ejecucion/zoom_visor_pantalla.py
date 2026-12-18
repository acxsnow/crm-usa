"""Ampliar las fotos en el visor común (pedido del cliente, 17 dic 2026: «las
fotos no dejan ampliar» en la revisión del expediente). La app bloquea el zoom
del navegador, así que el visor trae el suyo: botones − / + / Ajustar, doble
clic, rueda y pellizco con dos dedos; la foto ampliada se recorre. En
computador y en celular (390 px)."""
import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
CASO = "349f0dff-48fa-4b84-a488-1554caac5f66"  # expediente local aprobado con fotos del formulario


def abrir_foto(pg):
    """Toca «Ver» en las tarjetas hasta dar con una foto (los PDF abren sin zoom)."""
    botones = pg.get_by_role("button", name="Ver", exact=True)
    for i in range(botones.count()):
        botones.nth(i).click()
        visor = pg.locator(".file-viewer")
        visor.wait_for(timeout=20000)
        if pg.locator(".file-viewer-stage img").count():
            pg.wait_for_function("document.querySelector('.file-viewer-stage img').complete", timeout=20000)
            return True
        visor.get_by_role("button", name="Cerrar").click()
    return False


def estado(pg):
    return pg.evaluate("""() => { const s = document.querySelector('.file-viewer-stage'), i = s.querySelector('img');
        return { nivel: document.querySelector('.file-viewer-zoom-level').textContent, ancho: i.getBoundingClientRect().width,
                 scroll: s.scrollWidth - s.clientWidth, caja: s.clientWidth }; }""")


def pellizco(pg, desde, hasta):
    """Dos dedos que se separan (eventos de puntero, como los manda el celular)."""
    pg.evaluate("""([desde, hasta]) => {
        const s = document.querySelector('.file-viewer-stage'), r = s.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const ev = (tipo, id, x) => s.dispatchEvent(new PointerEvent(tipo, { pointerId: id, pointerType: 'touch',
            clientX: x, clientY: cy, bubbles: true }));
        ev('pointerdown', 11, cx - desde); ev('pointerdown', 12, cx + desde);
        for (let k = 1; k <= 5; k++) { const d = desde + (hasta - desde) * k / 5; ev('pointermove', 11, cx - d); ev('pointermove', 12, cx + d); }
        ev('pointerup', 11, cx - hasta); ev('pointerup', 12, cx + hasta);
    }""", [desde, hasta])


limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"ZOOM-VISOR-{et.upper()}")
        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir(f"/cases/{CASO}/review", 4000)
        pg.get_by_role("button", name="Ver", exact=True).first.wait_for(timeout=30000)
        chk("abre una foto en el visor", abrir_foto(pg))
        e0 = estado(pg)
        chk("arranca ajustada a la pantalla (100 %)", e0["nivel"] == "100%" and e0["scroll"] <= 1, e0)
        chk("«Reducir» y «Ajustar» apagados al 100 %",
            pg.get_by_role("button", name="Reducir").is_disabled() and pg.get_by_role("button", name="Ajustar a la pantalla").is_disabled())

        pg.get_by_role("button", name="Ampliar").click()
        e1 = estado(pg)
        chk("«+» amplía a 150 %", e1["nivel"] == "150%" and abs(e1["ancho"] - e0["ancho"] * 1.5) < 3, e1)
        chk("la foto ampliada se puede recorrer", e1["scroll"] > 0 or e0["ancho"] < e0["caja"] / 1.4, e1)
        foto(pg, "foto-ampliada")
        pg.get_by_role("button", name="Ajustar a la pantalla").click()
        chk("«Ajustar» vuelve al 100 %", estado(pg)["nivel"] == "100%")

        if vista is ESCRITORIO:
            pg.locator(".file-viewer-stage img").dblclick()
            chk("doble clic amplía a 250 %", estado(pg)["nivel"] == "250%")
            pg.locator(".file-viewer-stage img").dblclick()
            chk("otro doble clic vuelve al 100 %", estado(pg)["nivel"] == "100%")
            pg.locator(".file-viewer-stage").hover()
            pg.mouse.wheel(0, -400)
            pg.wait_for_timeout(300)
            chk("la rueda amplía", int(estado(pg)["nivel"].rstrip("%")) > 100, estado(pg))
            pg.get_by_role("button", name="Ajustar a la pantalla").click()

        pellizco(pg, 40, 120)
        e2 = estado(pg)
        chk("el pellizco amplía (dos dedos que se separan)", int(e2["nivel"].rstrip("%")) >= 250, e2)
        pellizco(pg, 120, 20)
        chk("el pellizco al revés reduce", int(estado(pg)["nivel"].rstrip("%")) < int(e2["nivel"].rstrip("%")), estado(pg))
        for _ in range(8):
            if pg.get_by_role("button", name="Ampliar").is_disabled():
                break
            pg.get_by_role("button", name="Ampliar").click()
        chk("tope de 500 %", estado(pg)["nivel"] == "500%" and pg.get_by_role("button", name="Ampliar").is_disabled())

        desborde = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        chk("la página no se desborda (solo la foto se recorre)", desborde <= 1, desborde)
        pg.locator(".file-viewer").get_by_role("button", name="Cerrar").click()
        chk("«Cerrar» quita el visor", pg.locator(".file-viewer").count() == 0)
        s.cerrar()
    nav.close()
guardar("zoom_visor_pantalla")
