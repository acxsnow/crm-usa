"""Archivar inspecciones eléctricas (pedido de Mariana del 24 dic 2026): «es solo
limpiar la lista, que se puedan archivar todas y solo administrativos». En
computador y celular: Administración archiva una no viable desde «Hechas», sale
de la lista y del buscador de arriba, aparece en «Archivadas» y se desarchiva; el
técnico no ve «Archivar» ni el filtro. Crea inspecciones «QA Archiva»."""
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
MANANA = time.strftime("%Y-%m-%d", time.localtime(time.time() + 86400))


def cab(rol):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def api(metodo, ruta, rol, **kw):
    return httpx.request(metodo, f"{API}{ruta}", headers=cab(rol), verify=False, timeout=60, **kw)


def buscar(pg, texto):
    pg.locator(".electrical-search").fill(texto)
    pg.wait_for_timeout(700)
    pg.wait_for_selector(".electrical-list[aria-busy=false]", state="attached", timeout=15000)
    return pg.locator(".electrical-list > li")


def errores(s):
    return [e for e in s.errores if "ServiceWorker" not in e]


def desborda(pg):
    return pg.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1")


with sync_playwright() as p:
    nav = p.chromium.launch()
    tecnico = api("GET", "/auth/me", "tecnico").json()
    for vista, et in ((ESCRITORIO, "COMPUTADOR"), (CELULAR, "CELULAR")):
        esc(f"ARCHIVAR-INSPECCION-{et}")
        n = str(int(time.time()) % 100000 + 10000)
        ins = api("POST", "/electrical-inspections", "adm", json={
            "technician_user_id": tecnico["id"], "scheduled_date": MANANA, "label": f"QA Archiva {n}",
            "address": f"{n} Balboa Blvd Van Nuys"}).json()
        r = api("POST", f"/electrical-inspections/{ins['id']}/result", "tecnico", json={
            "viability": "not_viable", "panel_amperage": "50", "result_notes": "Ya tiene minisplit de programa"})
        chk("Se crea una inspección hecha y no viable", r.status_code == 200, r.text)

        s = Sesion(nav, "adm", vista=vista)
        pg = s.ir("/electrical-inspections?status=done", 3000)
        tarjetas = buscar(pg, n)
        boton = tarjetas.first.get_by_role("button", name="Archivar")
        chk("La no viable sale en «Hechas» con «Archivar»", tarjetas.count() == 1 and boton.is_visible())
        foto(pg, "1_hecha_no_viable")
        boton.click()
        pg.wait_for_timeout(1200)
        cuerpo = pg.inner_text("body")
        chk("Sale el aviso de archivada y dónde encontrarla", "Inspección archivada" in cuerpo and "Archivadas" in cuerpo)
        chk("Un solo aviso (sin «Cambios guardados.» repetido)", "Cambios guardados." not in cuerpo)
        chk("Desaparece de «Hechas»", buscar(pg, n).count() == 0)
        foto(pg, "2_archivada")
        pg.locator("select[aria-label]").first.select_option("")
        chk("Tampoco sale en «Todas»", buscar(pg, n).count() == 0)
        pg.locator("select[aria-label]").first.select_option("archived")
        tarjetas = buscar(pg, n)
        chk("Aparece en «Archivadas» y sigue «Hecha»", tarjetas.count() == 1
            and "Hecha" in tarjetas.first.locator(".electrical-chip").inner_text())
        chk("Nada se desborda en «Archivadas»", not desborda(pg))
        foto(pg, "3_en_archivadas")

        # El buscador de arriba tampoco la muestra.
        r = api("GET", "/search", "adm", params={"q": f"QA Archiva {n}"})
        chk("El buscador general no la muestra", r.status_code == 200 and ins["id"] not in r.text, r.text[:200])

        tarjetas.first.get_by_role("button", name="Desarchivar").click()
        pg.wait_for_timeout(1200)
        chk("Sale el aviso de vuelta en la lista", "Inspección de vuelta en la lista." in pg.inner_text("body"))
        chk("Sale de «Archivadas»", buscar(pg, n).count() == 0)
        pg.locator("select[aria-label]").first.select_option("done")
        chk("Vuelve a «Hechas»", buscar(pg, n).count() == 1)
        chk("Sin errores de la página (Administración)", not errores(s), errores(s))
        foto(pg, "4_desarchivada")

        # Agendada: pide confirmar porque el técnico deja de verla.
        agendada = api("POST", "/electrical-inspections", "adm", json={
            "technician_user_id": tecnico["id"], "scheduled_date": MANANA, "label": f"QA Archiva Agendada {n}",
            "address": f"{n} Sepulveda Blvd"}).json()
        pg.locator("select[aria-label]").first.select_option("scheduled")
        tarjetas = buscar(pg, f"Agendada {n}")
        tarjetas.first.get_by_role("button", name="Archivar").click()
        dialogo = pg.get_by_role("alertdialog")
        chk("Archivar una agendada pide confirmar", dialogo.is_visible()
            and "técnico dejará de verla" in dialogo.inner_text())
        chk("El diálogo cabe en la pantalla", not desborda(pg))
        foto(pg, "4b_confirmar_agendada")
        dialogo.get_by_role("button", name="Cancelar").click()
        pg.wait_for_timeout(800)
        chk("Con «Cancelar» sigue en la lista", buscar(pg, f"Agendada {n}").count() == 1)
        buscar(pg, f"Agendada {n}").first.get_by_role("button", name="Archivar").click()
        pg.get_by_role("alertdialog").get_by_role("button", name="Archivar").click()
        pg.wait_for_timeout(1200)
        chk("Confirmada, sale de la lista", buscar(pg, f"Agendada {n}").count() == 0)
        r = api("GET", f"/electrical-inspections/{agendada['id']}", "adm")
        chk("Sigue «Agendada» (archivar no cambia el estado)", r.json().get("status") == "scheduled", r.text[:200])
        chk("Sin errores de la página (agendada)", not errores(s), errores(s))
        s.cerrar()

        # El técnico no archiva ni ve el filtro.
        s = Sesion(nav, "tecnico", vista=vista)
        pg = s.ir("/electrical-inspections?status=done", 3000)
        tarjetas = buscar(pg, n)
        chk("El técnico ve la inspección", tarjetas.count() == 1)
        chk("El técnico no ve «Archivar»", tarjetas.first.get_by_role("button", name="Archivar").count() == 0)
        opciones = pg.locator("select[aria-label] option").all_inner_texts()
        chk("El técnico no tiene el filtro «Archivadas»", "Archivadas" not in opciones, opciones)
        chk("Nada se desborda (técnico)", not desborda(pg))
        chk("Sin errores de la página (técnico)", not errores(s), errores(s))
        foto(pg, "5_tecnico")
        s.cerrar()
        api("POST", f"/electrical-inspections/{ins['id']}/archive", "adm")  # que no ensucie la lista
    nav.close()
guardar("archivar_inspeccion_pantalla.json")
