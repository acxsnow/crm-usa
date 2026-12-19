"""«Actividad reciente» del Inicio con la dirección (pedido de Mariana, 18 dic
2026): cada fila empieza por la dirección del expediente y la etapa, y debajo
va el cliente y el número; en computador y celular (390 px), sin desborde.
Solo lee: no cambia datos."""
import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"


def actividad(rol):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return httpx.get(f"{API}/cases/activity", headers=h, verify=False, timeout=60).json()


with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et, suf in ((ESCRITORIO, "computador", "pc"), (CELULAR, "celular", "cel")):
        for rol in ("admin", "vendedor"):
            esc(f"INICIO-DIRECCION-{rol.upper()}-{et.upper()}")
            datos = actividad(rol)
            chk("el servidor manda la dirección con la ciudad",
                all(a["address"] is None or a["address"].count(",") >= 1 for a in datos), [a["address"] for a in datos[:3]])
            s = Sesion(nav, rol, vista=vista)
            pg = s.ir("/", 3500)
            filas = pg.locator(".activity-list .activity-item")
            if not datos:
                chk("sin actividad, la lista está vacía", filas.count() == 0)
                s.cerrar()
                continue
            filas.first.wait_for(timeout=30000)
            chk("salen tantas filas como manda el servidor", filas.count() == len(datos), (filas.count(), len(datos)))
            for i, a in enumerate(datos[:4]):
                titulo = filas.nth(i).locator("strong").inner_text()
                debajo = filas.nth(i).locator("p").inner_text()
                if a["address"]:
                    chk(f"fila {i + 1}: empieza por la dirección", titulo.startswith(a["address"]), titulo)
                    chk(f"fila {i + 1}: el número del expediente va debajo", a["case_number"] in debajo
                        and a["case_number"] not in titulo, (titulo, debajo))
                else:
                    chk(f"fila {i + 1}: sin dirección muestra el número", titulo.startswith(a["case_number"]), titulo)
                if a["customer_name"]:
                    chk(f"fila {i + 1}: el cliente va debajo", a["customer_name"] in debajo, debajo)
            chk("sin desborde de la página", pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
            filas.first.scroll_into_view_if_needed()
            foto(pg, f"inicio-direccion-{rol}-{suf}")
            filas.first.click()
            pg.wait_for_url(lambda u: "/cases/" in u, timeout=15000)
            chk("la fila abre el expediente", "/cases/" in pg.url, pg.url)
            errores = [e for e in s.errores if "ServiceWorker" not in e]
            chk("sin errores de JavaScript", not errores, errores)
            s.cerrar()
    nav.close()

guardar("inicio_direccion_pantalla.json")
import ui_comun  # noqa: E402

total = sum(len(v) for v in ui_comun.OUT.values())
fallas = sum(1 for v in ui_comun.OUT.values() for c in v if not c["ok"])
print(f"\n{total - fallas}/{total} comprobaciones")
