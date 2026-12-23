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
            "technician_user_id": carlos["id"], "scheduled_date": MANANA, "label": f"QA Busca Peña {n}",
            "address": f"{n} Oak Ave Sylmar"}).json()
        chk("Se crean las dos inspecciones de prueba", bool(suya.get("id") and ajena.get("id")), [suya, ajena])
        # Una de un expediente cuyo cliente tiene teléfono, para buscarla por el teléfono.
        del_cliente = None
        for caso in api("GET", "/cases", "admin", params={"stage_code": "approved", "limit": 50}).json():
            cliente = api("GET", f"/customers/{caso['customer_id']}", "admin").json()
            if not cliente.get("main_phone"):
                continue
            r = api("POST", f"/cases/{caso['id']}/electrical-inspections", "admin",
                    json={"technician_user_id": tecnico["id"], "scheduled_date": MANANA})
            if r.status_code == 201:
                del_cliente = (r.json(), cliente)
                break
        chk("Se agenda una del expediente de un cliente con teléfono", del_cliente is not None)

        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir("/electrical-inspections", 3000)
        caja = pg.locator(".electrical-search")
        chk("La pantalla tiene el buscador", caja.is_visible())
        ayuda = pg.locator("#electrical-search-hint")
        chk("Dice por qué datos se puede buscar", ayuda.is_visible() and all(
            x in ayuda.inner_text() for x in ("dirección", "cliente", "teléfono", "expediente", "técnico", "tildes")),
            ayuda.inner_text() if ayuda.count() else None)
        chk("La caja dice qué escribir", "teléfono" in (caja.get_attribute("placeholder") or ""),
            caja.get_attribute("placeholder"))
        chk("La lista va por páginas de 10", pg.locator(".electrical-list > li").count() <= 10,
            pg.locator(".electrical-list > li").count())
        caja.fill(n)
        titulos = lista(pg)
        chk("Por el número de la casa salen las dos de esa búsqueda", sorted(titulos) == sorted(
            [f"QA Busca Ken {n}", f"QA Busca Peña {n}"]), titulos)
        caja.fill(f"bothwell {n}")
        titulos = lista(pg)
        chk("Con dos palabras, solo la de Bothwell", titulos == [f"QA Busca Ken {n}"], titulos)
        foto(pg, f"pantalla_busqueda_{et.lower()}")
        caja.fill(f"pena {n}")
        titulos = lista(pg)
        chk("Sin tilde encuentra la que tiene tilde («pena» → «Peña»)", titulos == [f"QA Busca Peña {n}"], titulos)
        caja.fill(f"PEÑA {n}")
        chk("Y en mayúsculas con tilde también", lista(pg) == [f"QA Busca Peña {n}"])
        if del_cliente:
            _, cliente = del_cliente
            digitos = "".join(c for c in cliente["main_phone"] if c.isdigit())
            for como in (digitos, f"{digitos[:3]} {digitos[3:6]} {digitos[6:]}", cliente["main_phone"]):
                caja.fill(como)
                titulos = lista(pg)
                chk(f"Por el teléfono escrito «{como}» sale la del cliente",
                    cliente["legal_name"] in titulos, [cliente["legal_name"], titulos])
            tarjeta = pg.locator(".electrical-list > li", has_text=cliente["legal_name"]).first
            chk("La tarjeta muestra el teléfono, para entender por qué salió y llamar",
                tarjeta.locator(f"a[href='tel:{cliente['main_phone']}']").is_visible())
            foto(pg, f"por_telefono_{et.lower()}")
        caja.fill("noexiste-zzz")
        chk("Sin resultados lo dice y sugiere otro dato", lista(pg) == [] and "noexiste-zzz" in s.texto()
            and "teléfono" in s.texto())
        chk("Nada se desborda", not desborda(pg))

        # El buscador de arriba (en el celular se abre con la lupa).
        pg = s.ir("/", 2500)
        if vista is CELULAR:
            pg.locator(".global-search-trigger").click()
        if del_cliente:
            _, cliente = del_cliente
            digitos = "".join(c for c in cliente["main_phone"] if c.isdigit())
            pg.locator(".global-search-box input").fill(f"{digitos[:3]}-{digitos[3:6]}-{digitos[6:]}")
            clientes = pg.locator(".global-search-group[aria-label='Clientes']")
            clientes.wait_for(timeout=15000)
            chk("Arriba, por el teléfono con guiones sale el cliente",
                any(cliente["legal_name"] in o for o in clientes.locator(".global-search-option").all_inner_texts()))
            foto(pg, f"general_telefono_{et.lower()}")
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
        for ins in (suya, ajena) + ((del_cliente[0],) if del_cliente else ()):
            api("POST", f"/electrical-inspections/{ins['id']}/cancel", "admin", json={"reason": "Prueba QA del buscador"})
    nav.close()
guardar("buscar_inspecciones_pantalla.json")
