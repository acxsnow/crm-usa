"""Buscar inspecciones eléctricas (pedido de Mariana del 22 dic 2026): «poner un
buscador en las inspecciones» y «no aparecen en el buscador principal». En
computador y celular: el buscador de la pantalla encuentra por el número de la
casa, el buscador de arriba muestra el grupo «Inspecciones eléctricas» y lleva a
la inspección, la lista va por páginas de 10 y nada se desborda a 390 px. El
técnico solo encuentra las suyas. Crea inspecciones independientes «QA Busca»."""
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


def lista(pg):
    """Espera la búsqueda (350 ms sin escribir y la respuesta) y da los títulos."""
    pg.wait_for_timeout(700)
    pg.wait_for_selector(".electrical-list[aria-busy=false]", state="attached", timeout=15000)
    return pg.locator(".electrical-list > li header strong").all_inner_texts()


def errores(s):
    """Sin contar el ServiceWorker, que falla por el certificado de desarrollo."""
    return [e for e in s.errores if "ServiceWorker" not in e]


def desborda(pg):
    return pg.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1")


with sync_playwright() as p:
    nav = p.chromium.launch()
    tecnico = api("GET", "/auth/me", "tecnico").json()
    carlos = api("GET", "/auth/me", "carlos").json()
    for vista, et in ((ESCRITORIO, "COMPUTADOR"), (CELULAR, "CELULAR")):
        esc(f"BUSCAR-INSPECCIONES-{et}")
        n = str(int(time.time()) % 100000 + 10000)
        suya = api("POST", "/electrical-inspections", "admin", json={
            "technician_user_id": tecnico["id"], "scheduled_date": MANANA, "label": f"QA Busca Ken {n}",
            "address": f"{n} Bothwell Rd Reseda"}).json()
        ajena = api("POST", "/electrical-inspections", "admin", json={
            "technician_user_id": carlos["id"], "scheduled_date": MANANA, "label": f"QA Busca Otra {n}",
            "address": f"{n} Oak Ave Sylmar"}).json()
        chk("Se crean las dos inspecciones de prueba", bool(suya.get("id") and ajena.get("id")), [suya, ajena])

        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir("/electrical-inspections", 3000)
        caja = pg.locator(".electrical-search")
        chk("La pantalla tiene el buscador", caja.is_visible())
        chk("La lista va por páginas de 10", pg.locator(".electrical-list > li").count() <= 10,
            pg.locator(".electrical-list > li").count())
        caja.fill(n)
        titulos = lista(pg)
        chk("Por el número de la casa salen las dos de esa búsqueda", sorted(titulos) == sorted(
            [f"QA Busca Ken {n}", f"QA Busca Otra {n}"]), titulos)
        caja.fill(f"bothwell {n}")
        titulos = lista(pg)
        chk("Con dos palabras, solo la de Bothwell", titulos == [f"QA Busca Ken {n}"], titulos)
        foto(pg, f"pantalla_busqueda_{et.lower()}")
        caja.fill("noexiste-zzz")
        chk("Sin resultados lo dice", lista(pg) == [] and "noexiste-zzz" in s.texto())
        chk("Nada se desborda", not desborda(pg))

        # El buscador de arriba (en el celular se abre con la lupa).
        pg = s.ir("/", 2500)
        if vista is CELULAR:
            pg.locator(".global-search-trigger").click()
        pg.locator(".global-search-box input").fill(n)
        grupo = pg.locator(".global-search-group[aria-label='Inspecciones eléctricas']")
        grupo.wait_for(timeout=15000)
        opciones = grupo.locator(".global-search-option").all_inner_texts()
        chk("El buscador de arriba muestra «Inspecciones eléctricas»",
            any(f"QA Busca Ken {n}" in o for o in opciones), opciones)
        foto(pg, f"buscador_general_{et.lower()}")
        chk("Nada se desborda con el buscador abierto", not desborda(pg))
        grupo.locator(".global-search-option", has_text=f"QA Busca Ken {n}").click()
        pg.wait_for_url("**/electrical-inspections**", timeout=15000)
        pg.wait_for_timeout(2500)
        titulos = lista(pg)
        chk("Al tocarla abre la pantalla con esa inspección", titulos == [f"QA Busca Ken {n}"], [pg.url, titulos])
        chk("El buscador de la pantalla queda con el texto", pg.locator(".electrical-search").input_value() == f"QA Busca Ken {n}")
        foto(pg, f"desde_buscador_{et.lower()}")
        chk("Sin errores de la página (Administrador)", not errores(s), errores(s))
        s.cerrar()

        # El técnico solo encuentra las suyas.
        s = Sesion(nav, "tecnico", vista=vista)
        pg = s.ir("/electrical-inspections?status=all", 3000)
        pg.locator(".electrical-search").fill(n)
        titulos = lista(pg)
        chk("El técnico solo encuentra la suya", titulos == [f"QA Busca Ken {n}"], titulos)
        chk("Nada se desborda (técnico)", not desborda(pg))
        chk("Sin errores de la página (técnico)", not errores(s), errores(s))
        foto(pg, f"tecnico_{et.lower()}")
        s.cerrar()
        # Se cancelan para no dejar pendientes en «Por hacer».
        for ins in (suya, ajena):
            api("POST", f"/electrical-inspections/{ins['id']}/cancel", "admin", json={"reason": "Prueba QA del buscador"})
    nav.close()
guardar("buscar_inspecciones_pantalla.json")
