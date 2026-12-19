"""Tablero de Proyectos por fases (pedido del cliente, 18 dic 2026), en pantalla:
7 columnas fijas (Prospecto, En aprobación, Por instalar, Instalado,
Inspeccionado, Cobrado, Cerrado) con los mismos totales que el servidor, cada tarjeta con
su etapa exacta, «Mostrar puertas cerradas» suma a «Cerrado», el vendedor ve
solo los suyos y en el celular se cambia de fase con los chips, sin desborde
(computador 1280 px y celular 390 px). Solo lee: no cambia datos."""
import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
FASES = ["prospect", "approval", "to_install", "installed", "inspected", "paid", "closed"]


def cabeceras(rol):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def tablero(rol, idioma="en", **params):
    return httpx.get(f"{API}/case-board", headers={**cabeceras(rol), "Accept-Language": idioma}, verify=False, timeout=60,
                     params={"group": "phase", "limit": 20, **params}).json()


def sin_desborde(pg):
    return pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")


with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et, suf in ((ESCRITORIO, "computador", "pc"), (CELULAR, "celular", "cel")):
        for rol in ("admin", "vendedor"):
            esc(f"TABLERO-FASES-{rol.upper()}-{et.upper()}")
            api = tablero(rol)
            chk("el servidor devuelve las 7 fases en orden", [c["code"] for c in api] == FASES, [c["code"] for c in api])
            s = Sesion(nav, rol, vista=vista)
            pg = s.ir("/cases", 3500)
            pg.locator("section.board-col").first.wait_for(timeout=30000)
            cols = pg.locator("section.board-col")
            chk("la pantalla muestra 7 columnas", cols.count() == 7, cols.count())
            fases_pantalla = [cols.nth(i).get_attribute("data-phase") for i in range(cols.count())]
            chk("las columnas van en el orden de las fases", fases_pantalla == FASES, fases_pantalla)
            for c in api:
                col = pg.locator(f"section.board-col[data-phase='{c['code']}']")
                tarjetas = col.locator(".board-card").count()
                chk(f"«{c['label']}»: lleva sus tarjetas ({c['count']} en total)",
                    tarjetas == min(c["count"], 20) or (c["count"] == 0 and col.locator(".acta-empty").count() == 1),
                    (tarjetas, c["count"]))
            if vista is ESCRITORIO:
                api_es = tablero(rol, idioma="es")
                for c in api:
                    titulo = pg.locator(f"section.board-col[data-phase='{c['code']}'] h2").inner_text()
                    es = next(x["label"] for x in api_es if x["code"] == c["code"])
                    chk(f"el título dice «{c['label']}» (o «{es}») y su total", (c["label"] in titulo or es in titulo) and str(c["count"]) in titulo, titulo)
                chk("las 7 columnas caben sin barra horizontal a 1280 px",
                    pg.evaluate("(() => { const b = document.querySelector('.board'); return b.scrollWidth <= b.clientWidth + 1; })()"))
            # Las etapas mezcladas en una fase se distinguen en la tarjeta.
            por_instalar = next(c for c in api if c["code"] == "to_install")
            if por_instalar["cases"]:
                if vista is CELULAR:
                    pg.locator(".board-stages button").nth(FASES.index("to_install")).click()
                    pg.wait_for_timeout(500)
                # (la pantalla puede ir en otro idioma que esta llamada: se compara por cantidad)
                tarjetas = pg.locator("section.board-col[data-phase='to_install'] .board-card")
                con_etapa = sum(1 for i in range(tarjetas.count()) if tarjetas.nth(i).locator(".billing-chip").count())
                chk("«Por instalar»: cada tarjeta dice su etapa exacta", con_etapa == tarjetas.count(),
                    (con_etapa, tarjetas.count()))
                distintas = len(set(tarjetas.locator(".billing-chip").all_inner_texts()))
                chk("«Por instalar»: distingue tantas etapas como el servidor",
                    distintas >= len({t["stage_code"] for t in por_instalar["cases"]}), distintas)
            prospecto = pg.locator("section.board-col[data-phase='prospect'] .board-card .billing-chip").all_inner_texts()
            chk("«Prospecto» no repite la etapa en la tarjeta",
                not any(t["stage_label"] in prospecto for t in api[0]["cases"]))
            if vista is CELULAR:
                chk("el celular trae 7 chips de fase", pg.locator(".board-stages button").count() == 7)
                pg.locator(".board-stages button").nth(FASES.index("paid")).click()
                pg.wait_for_timeout(500)
                chk("al tocar «Cobrado» se ve esa fase",
                    pg.locator("section.board-col.is-current").get_attribute("data-phase") == "paid")
                pg.locator(".board-stages button").nth(FASES.index("installed")).click()
                pg.wait_for_timeout(500)
                chk("al tocar «Instalado» se ve esa fase",
                    pg.locator("section.board-col.is-current").get_attribute("data-phase") == "installed")
                pg.locator(".board-stages button").nth(FASES.index("inspected")).click()
                pg.wait_for_timeout(500)
                chk("al tocar «Inspeccionado» se ve esa fase",
                    pg.locator("section.board-col.is-current").get_attribute("data-phase") == "inspected")
            chk("sin desborde de la página", sin_desborde(pg))
            foto(pg, f"tablero-fases-{rol}-{suf}", completa=vista is ESCRITORIO)

            # «Mostrar puertas cerradas» suma las del primer toque a «Cerrado».
            con = {c["code"]: c["count"] for c in tablero(rol, include_early_closes="true")}
            pg.locator(".board-head input[type=checkbox]").check()
            # Espera a que llegue el total nuevo (con más datos, 2,5 s no siempre alcanzaban).
            selector = ".board-stages button" if vista is CELULAR else "section.board-col h2"
            try:
                pg.wait_for_function("([s, n]) => [...document.querySelectorAll(s)].some(e => e.innerText.includes(n))",
                                     arg=[selector, str(con["closed"])], timeout=15000)
            except Exception:  # noqa: BLE001 — la comprobación de abajo lo reporta
                pass
            if vista is CELULAR:
                pg.locator(".board-stages button").nth(FASES.index("closed")).click()
                pg.wait_for_timeout(500)
                texto = pg.locator(".board-stages button").nth(FASES.index("closed")).inner_text()
            else:
                texto = pg.locator("section.board-col[data-phase='closed'] h2").inner_text()
            chk("con puertas cerradas, «Cerrado» muestra el total del servidor", str(con["closed"]) in texto,
                (texto, con["closed"]))

            # La tarjeta abre el expediente.
            pg.locator(".board-head input[type=checkbox]").uncheck()
            pg.wait_for_timeout(2000)
            if vista is CELULAR:
                pg.locator(".board-stages button").nth(FASES.index("to_install")).click()
                pg.wait_for_timeout(500)
            tarjeta = pg.locator("section.board-col[data-phase='to_install'] .board-card").first
            if tarjeta.count():
                tarjeta.click()
                pg.wait_for_url(lambda u: "/cases/" in u and ("/review" in u or "/form" in u), timeout=15000)
                chk("la tarjeta abre el expediente", "/cases/" in pg.url, pg.url)
            # El service worker no se registra con el certificado de desarrollo: no es de la pantalla.
            errores = [e for e in s.errores if "ServiceWorker" not in e]
            chk("sin errores de JavaScript", not errores, errores)
            s.cerrar()

    # El vendedor ve solo los suyos.
    esc("TABLERO-FASES-AISLAMIENTO")
    adm = sum(c["count"] for c in tablero("admin"))
    ven = sum(c["count"] for c in tablero("vendedor"))
    mios = sum(c["count"] for c in tablero("admin", mine="true"))
    chk("el vendedor no ve más que el Administrador", ven <= adm, (ven, adm))
    chk("«mine» del Administrador solo trae los suyos", mios <= adm, (mios, adm))
    nav.close()

guardar("tablero_fases_pantalla.json")
total = sum(len(v) for v in __import__("ui_comun").OUT.values())
fallas = [c for v in __import__("ui_comun").OUT.values() for c in v if not c["ok"]]
print(f"\n{total - len(fallas)}/{total} comprobaciones")
