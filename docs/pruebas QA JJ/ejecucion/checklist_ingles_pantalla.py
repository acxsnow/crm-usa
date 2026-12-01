"""Un técnico en inglés ve el checklist de la obra en inglés (1 dic 2026),
en computador y celular. Carlos Ramírez tiene el idioma en inglés."""
import re

from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, ESCRITORIO, Sesion, chk, esc, foto, guardar, limpiar

OBRA = "eccf876b-9f15-48e8-aca2-f49afa41011f"  # CASE-2026-0029, Carlos va en el equipo

limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"CHECKLIST-INGLES-{et.upper()}")
        s = Sesion(nav, "carlos", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/projects/{OBRA}")
        pg.wait_for_selector("li.acta-item", timeout=40000)
        texto = s.texto()
        chk(f"[{et}] Las líneas salen en inglés", all(x in texto for x in (
            "Photo of the outdoor unit", "Hand-signed paperwork (utilities)", "Confirm the home layout")), texto[:300])
        chk(f"[{et}] Ya no salen en español", not re.search("Foto de la unidad exterior|Papelería firmada a mano", texto))
        chk(f"[{et}] La sección sale en inglés", "General requirements" in texto or "Installation and closeout" in texto)
        ext = pg.locator("li.acta-item").filter(has_text="Photo of the outdoor unit").first
        ext.scroll_into_view_if_needed()
        foto(pg, f"1-{et}-checklist-en-ingles")
        s.cerrar()
    nav.close()
guardar("checklist_ingles_pantalla.json")
