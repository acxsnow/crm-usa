"""Horario de la visita y choques (cliente, 1 dic 2026), en pantalla (computador
y celular a 390 px):

1. Al liberar la orden se elige la hora de llegada y la de fin.
2. Si el horario se cruza con otra obra del técnico, sale el aviso con cuál y
   a qué hora; «Agendar de todos modos» la agenda.
3. El resumen de la orden dice el horario.
4. En el despacho y en el calendario las dos obras salen con su hora y en rojo.
5. La fecha ya no tiene mínimo: se agenda en una fecha pasada.
"""
import atexit
import re
import time
from datetime import date, timedelta

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

OBRA_A = "8333d34a-9279-4371-a8ef-c9b5f939ab8a"   # CASE-2026-0105, de Tito Técnico
DIA = (date.today() + timedelta(days=2)).isoformat()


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
a = adm.get(f"/projects/{OBRA_A}").json()
tito = a["primary_technician_user_id"]
original_a = {"technician_user_id": tito, "scheduled_date": a["scheduled_date"],
              "start_time": None, "end_time": None, "allow_conflicts": True}

# Otra obra abierta que se pueda agendar (la B), con su estado para dejarla igual al final.
pendientes = adm.get("/dispatch/agenda", params={"view": "pending", "limit": 100, "date_to": (date.today() + timedelta(days=60)).isoformat()}).json()
if isinstance(pendientes, dict):
    raise SystemExit(f"agenda: {pendientes}")
b = None
for fila in pendientes:
    if fila["project_id"] == OBRA_A or fila["status"] not in ("planning", "scheduled"):
        continue
    detalle = adm.get(f"/projects/{fila['project_id']}").json()
    if detalle.get("primary_technician_user_id") and detalle.get("scheduled_date"):
        b = detalle
        break
assert b, "No encontré otra obra agendada para probar el choque"
OBRA_B = b["id"]
original_b = {"technician_user_id": b["primary_technician_user_id"], "scheduled_date": b["scheduled_date"],
              "helper_user_ids": b.get("helper_user_ids", []), "start_time": None, "end_time": None,
              "allow_conflicts": True}
print("Obra B:", b.get("case_number"), OBRA_B)


def restaurar():
    """Deja las dos obras como estaban, aunque la prueba se caiga a mitad de camino."""
    adm.patch(f"/projects/{OBRA_A}/schedule", json=original_a)
    adm.patch(f"/projects/{OBRA_B}/schedule", json=original_b)


atexit.register(restaurar)

with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"HORARIO-OBRAS-{etiqueta.upper()}")
        # A: Tito de 9:00 a 12:00 ese día. B: sin horario, otro día.
        r = adm.patch(f"/projects/{OBRA_A}/schedule", json={"technician_user_id": tito, "scheduled_date": DIA,
                                                            "start_time": "09:00", "end_time": "12:00",
                                                            "allow_conflicts": True})
        assert r.status_code == 200, r.text
        adm.patch(f"/projects/{OBRA_B}/schedule", json=original_b)

        s = Sesion(nav, "admin", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/projects/{OBRA_B}")
        pg.wait_for_selector("li.acta-item", timeout=40000)
        cambiar = re.compile("^(Cambiar técnico o fecha|Change technician or date)$")
        if pg.get_by_text(cambiar).count() == 0:
            pg.locator("button[aria-expanded]").filter(has_text=re.compile("Orden liberada|Released order")).first.click()
        pg.wait_for_selector("text=/Cambiar técnico o fecha|Change technician or date/", timeout=20000)
        pg.get_by_text(cambiar).first.click()
        chk(f"[{etiqueta}] La fecha ya no tiene mínimo (se agenda en el pasado)",
            pg.locator("#orden-fecha").get_attribute("min") is None)
        chk(f"[{etiqueta}] El formulario pide hora de llegada y de fin",
            pg.locator("#orden-inicio").count() == 1 and pg.locator("#orden-fin").count() == 1)
        pg.select_option("#orden-tecnico", tito)
        pg.fill("#orden-fecha", DIA)
        pg.fill("#orden-inicio", "10:00")
        pg.fill("#orden-fin", "13:00")
        foto(pg, f"1-{etiqueta}-horario")
        pg.locator("form.panel-form button[type=submit]").first.click()
        chk(f"[{etiqueta}] Sale el aviso del choque con la otra obra y su horario",
            esperar(lambda: pg.locator(".schedule-conflicts").count() > 0, 30)
            and bool(re.search(r"9:00", pg.locator(".schedule-conflicts").inner_text())))
        foto(pg, f"2-{etiqueta}-aviso-choque")
        chk(f"[{etiqueta}] Sin confirmar, la obra no cambió de horario",
            adm.get(f"/projects/{OBRA_B}").json()["scheduled_start_time"] is None)
        pg.get_by_role("button", name=re.compile("Agendar de todos modos|Schedule anyway")).click()
        chk(f"[{etiqueta}] «Agendar de todos modos» la agenda con ese horario",
            esperar(lambda: adm.get(f"/projects/{OBRA_B}").json()["scheduled_start_time"] == "10:00:00", 30))
        chk(f"[{etiqueta}] El resumen de la orden dice el horario",
            esperar(lambda: bool(re.search(r"10:00", pg.locator(".release-summary").first.inner_text())), 20))
        foto(pg, f"3-{etiqueta}-resumen-con-horario")

        pg.goto(f"{B}/dispatch")
        pg.wait_for_selector(".dispatch-grid, .dispatch-tray", timeout=40000)
        pg.fill(".dispatch-nav input[type=date]", DIA)
        pg.locator(".dispatch-views button").filter(has_text=re.compile("^(Día|Day)$")).first.click()
        rojas = pg.locator(".dispatch-job.is-conflict")
        chk(f"[{etiqueta}] En el despacho las dos obras salen en rojo con su hora",
            esperar(lambda: rojas.count() >= 2, 20)
            and bool(re.search(r"9:00", rojas.first.inner_text())), rojas.count())
        foto(pg, f"4-{etiqueta}-despacho-choque")
        rojas.first.click()
        chk(f"[{etiqueta}] La ventana del despacho trae las horas y la fecha sin mínimo",
            esperar(lambda: pg.locator("#dispatch-inicio").input_value() != "", 10)
            and pg.locator("#dispatch-fecha").get_attribute("min") is None)
        foto(pg, f"5-{etiqueta}-despacho-ventana")
        pg.get_by_role("button", name=re.compile("^(Cancelar|Cancel)$")).click()

        pg.goto(f"{B}/works-calendar")
        pg.wait_for_selector(".works-calendar-grid", timeout=40000)
        cal = pg.locator(".works-chip.is-scheduled.is-conflict")
        # El calendario abre en la semana de hoy; el día de prueba es en 2 días (puede ser la semana siguiente).
        if not esperar(lambda: cal.count() >= 2, 8):
            pg.get_by_role("button", name=re.compile("Siguiente|Next|›")).first.click()
        chk(f"[{etiqueta}] En el calendario las dos obras salen en rojo con su hora",
            esperar(lambda: cal.count() >= 2, 20), cal.count())
        foto(pg, f"6-{etiqueta}-calendario-choque")
        chk(f"[{etiqueta}] Sin desborde horizontal",
            pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        s.cerrar()
    nav.close()

guardar("horario_obras_pantalla.json")
