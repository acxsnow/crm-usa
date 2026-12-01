"""Varios técnicos por obra, como en Housecall Pro (cliente, 1 dic 2026), en
pantalla (computador y celular a 390 px):

1. Administración libera la orden con el responsable y un técnico más.
2. El resumen y el encabezado de la obra dicen quiénes van.
3. El despacho muestra la obra en la fila del ayudante («Va de ayudante»).
4. El ayudante la ve en su calendario y la abre para trabajarla (no en solo lectura).
"""
import re
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

OBRA = "8333d34a-9279-4371-a8ef-c9b5f939ab8a"     # CASE-2026-0105, de Tito Técnico
AYUDANTE = "carlos"                               # tecnico03@demo-org.com


def api(rol):
    cli = httpx.Client(base_url=f"{B}/api/v1", verify=False, timeout=60)
    tok = cli.post("/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}).json()["access_token"]
    cli.headers["Authorization"] = f"Bearer {tok}"
    return cli


def esperar(condicion, segundos=30) -> bool:
    fin = time.time() + segundos
    while time.time() < fin:
        try:
            if condicion():
                return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


limpiar()
adm = api("admin")
obra = adm.get(f"/projects/{OBRA}").json()
carlos = api(AYUDANTE)
carlos_id = carlos.get("/auth/me").json()["id"] if carlos.get("/auth/me").status_code == 200 else None
carlos.post("/attendance/events", json={"event_type": "clock_in", "latitude": 33.45, "longitude": -112.07,
                                        "accuracy_m": 10, "location_status": "ok"})
# Punto de partida: sin equipo.
adm.patch(f"/projects/{OBRA}/schedule", json={"technician_user_id": obra["primary_technician_user_id"],
                                             "scheduled_date": obra["scheduled_date"], "helper_user_ids": []})

with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"VARIOS-TECNICOS-{etiqueta.upper()}")
        adm.patch(f"/projects/{OBRA}/schedule", json={"technician_user_id": obra["primary_technician_user_id"],
                                                     "scheduled_date": obra["scheduled_date"], "helper_user_ids": []})
        s = Sesion(nav, "admin", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/projects/{OBRA}")
        pg.wait_for_selector("li.acta-item", timeout=40000)
        cambiar = re.compile("^(Cambiar técnico o fecha|Change technician or date)$")
        if pg.get_by_text(cambiar).count() == 0:
            # El paso «Orden liberada» está hecho y plegado: se abre tocándolo.
            pg.locator("button[aria-expanded]").filter(has_text=re.compile("Orden liberada|Released order")).first.click()
            pg.wait_for_timeout(1500)
            foto(pg, f"0-{etiqueta}-paso-orden-liberada")
        pg.wait_for_selector("text=/Cambiar técnico o fecha|Change technician or date/", timeout=20000)
        pg.get_by_text(re.compile("^(Cambiar técnico o fecha|Change technician or date)$")).first.click()
        equipo = pg.locator(".release-crew")
        chk(f"[{etiqueta}] El formulario ofrece elegir los técnicos que van con el responsable", equipo.count() == 1)
        opcion = equipo.locator(".release-crew-option").filter(has_text=re.compile("Carlos", re.I)).first
        if opcion.count() == 0:
            opcion = equipo.locator(".release-crew-option").first
        nombre = opcion.inner_text().strip()
        opcion.click()
        foto(pg, f"1-{etiqueta}-elegir-equipo")
        pg.locator("form.panel-form button[type=submit]").first.click()
        chk(f"[{etiqueta}] El resumen dice quién va con el responsable",
            esperar(lambda: pg.locator(".release-summary").filter(has_text=nombre).count() > 0, 30), nombre)
        chk(f"[{etiqueta}] El encabezado de la obra muestra el equipo",
            pg.locator(".acta-page").first.inner_text().count(nombre) >= 1)
        foto(pg, f"2-{etiqueta}-resumen-con-equipo")

        pg.goto(f"{B}/dispatch")
        pg.wait_for_selector(".dispatch-grid, .dispatch-tray", timeout=40000)
        # En el celular abre en vista de día (hoy); la obra puede ser de otro día de la semana.
        pg.locator(".dispatch-views button").filter(has_text=re.compile("Semana|Week")).first.click()
        pg.input_value("input[type=date]")
        pg.fill(".dispatch-nav input[type=date]", obra["scheduled_date"])
        fila = pg.locator("tr").filter(has=pg.locator("th", has_text=nombre)).first
        chk(f"[{etiqueta}] En el despacho la obra sale en la fila del ayudante",
            esperar(lambda: fila.locator(".dispatch-job.is-helper").count() > 0, 20), nombre)
        foto(pg, f"3-{etiqueta}-despacho-fila-ayudante")
        s.cerrar()

        # El ayudante (si es Carlos) ve y trabaja la obra.
        if "carlos" in nombre.lower():
            s = Sesion(nav, AYUDANTE, vista=vista)
            pg = s.pg
            pg.goto(f"{B}/works-calendar")
            pg.wait_for_selector(".works-calendar-grid", timeout=40000)
            chk(f"[{etiqueta}] El ayudante ve la obra en su calendario",
                esperar(lambda: pg.locator(".works-chip.is-scheduled").filter(has_text="CASE-2026-0105").count() > 0, 20))
            pg.goto(f"{B}/projects/{OBRA}")
            pg.wait_for_selector("li.acta-item", timeout=40000)
            chk(f"[{etiqueta}] El ayudante la abre para trabajarla, no en solo lectura",
                pg.locator(".read-only-banner").count() == 0
                and pg.get_by_role("button", name=re.compile("Confirmar|Confirm")).count() > 0)
            foto(pg, f"4-{etiqueta}-ayudante-trabaja-la-obra")
            chk(f"[{etiqueta}] Sin desborde horizontal",
                pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
            s.cerrar()
    nav.close()

guardar("varios_tecnicos_pantalla.json")
