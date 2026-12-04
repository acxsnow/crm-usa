"""Despacho como calendario (pedido del cliente, 3 dic 2026), en computador y celular:

1. Sin filas por técnico ni bandeja «Sin agendar»: solo las obras agendadas por día.
2. La obra con equipo sale una sola vez, con su técnico y su equipo en la tarjeta.
3. Al tocarla se puede «Quitar de la agenda» y desaparece del calendario.
"""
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


limpiar()
adm = api("admin")
obra = adm.get(f"/projects/{OBRA}").json()
carlos_id = api(AYUDANTE).get("/auth/me").json()["id"]
tecnico, fecha = obra["primary_technician_user_id"], obra["scheduled_date"] or "2026-12-10"
numero = obra["case_number"]


def agendar():
    r = adm.patch(f"/projects/{OBRA}/schedule", json={"technician_user_id": tecnico, "scheduled_date": fecha,
                                                     "helper_user_ids": [carlos_id], "allow_conflicts": True})
    assert r.status_code == 200, r.text


with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"DESPACHO-CALENDARIO-{etiqueta.upper()}")
        agendar()
        s = Sesion(nav, "admin", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/dispatch")
        pg.wait_for_selector(".dispatch-calendar", timeout=40000)
        pg.fill("input[type=date]", fecha)
        pg.wait_for_timeout(2500)
        if etiqueta == "celular":
            pg.get_by_role("button", name="Semana").click()
            pg.wait_for_timeout(2000)
        tarjetas = pg.locator(".dispatch-job", has_text=numero)
        tarjetas.first.wait_for(timeout=20000)
        chk(f"[{etiqueta}] La obra con equipo sale una sola vez", tarjetas.count() == 1, str(tarjetas.count()))
        texto = s.texto()
        chk(f"[{etiqueta}] Sin bandeja «Sin agendar» ni «Va de ayudante»",
            "Sin agendar" not in texto and "Va de ayudante" not in texto)
        chk(f"[{etiqueta}] Sin columna de técnicos", pg.locator("table.dispatch-grid").count() == 0)
        chk(f"[{etiqueta}] La tarjeta dice el técnico y el equipo",
            "Técnico:" in tarjetas.first.inner_text() and "Con " in tarjetas.first.inner_text())
        chk(f"[{etiqueta}] Sin página más ancha que la pantalla",
            pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        foto(pg, f"1-{etiqueta}-calendario", completa=True)

        tarjetas.first.click()
        pg.wait_for_selector(".dispatch-dialog", timeout=10000)
        foto(pg, f"2-{etiqueta}-quitar")
        pg.get_by_role("button", name="Quitar de la agenda").click()
        pg.wait_for_timeout(3000)
        chk(f"[{etiqueta}] Quitada: ya no sale en el calendario",
            pg.locator(".dispatch-job", has_text=numero).count() == 0)
        chk(f"[{etiqueta}] Quitada: la obra queda sin fecha y con su equipo",
            (o := adm.get(f"/projects/{OBRA}").json())["scheduled_date"] is None and o["helper_user_ids"] == [carlos_id])
        foto(pg, f"3-{etiqueta}-sin-la-obra", completa=True)
        s.cerrar()
    agendar()
    nav.close()

guardar("despacho_calendario")
