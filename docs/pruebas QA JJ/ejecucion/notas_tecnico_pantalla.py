"""Notas privadas para el técnico en la obra (pedido del cliente, 17 dic 2026; ya
hechas por Mateo el 15 dic en el paso «Alcance y notas»). Se comprueba en
pantalla que la oficina (Administrador y Administración) las escribe, que el
técnico de la obra las ve y que el vendedor no entra a la obra. Computador y
celular. Al final deja la obra sin notas, como estaba."""
import re
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
OBRA = "3d3191a5-7f5c-4935-a88b-2343a7bf1acf"  # obra local agendada de tecnico@demo-org.com


def cabeceras(rol="admin"):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def abrir_paso(pg):
    paso = pg.locator("button[aria-expanded]", has_text="Alcance y notas").first
    paso.wait_for(timeout=30000)
    if paso.get_attribute("aria-expanded") == "false":
        paso.click()
    pg.locator("#project-tech-notes, .acta-body").first.wait_for(timeout=15000)


try:
    with sync_playwright() as p:
        nav = p.chromium.launch()
        for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
            esc(f"NOTAS-TECNICO-{et.upper()}")
            for rol in ("admin", "adm"):
                nota = f"Perro bravo en el patio; llamar antes de llegar ({rol} {int(time.time())})"
                s = Sesion(nav, rol, vista=vista)
                pg = s.ir(f"/projects/{OBRA}", 4000)
                if pg.get_by_role("button", name="Español", exact=True).count():
                    pg.get_by_role("button", name="Español", exact=True).first.click()
                    pg.wait_for_timeout(1500)
                abrir_paso(pg)
                campo = pg.locator("#project-tech-notes")
                chk(f"{rol}: puede escribir las notas internas", campo.count() == 1 and campo.is_editable())
                chk(f"{rol}: dice que son privadas", "no salen en el acta ni las ve el cliente" in s.texto())
                campo.fill(nota)
                pg.locator("form.acta-body").get_by_role("button", name="Guardar").click()
                pg.get_by_text("Guardado.").first.wait_for(timeout=15000)
                obra = httpx.get(f"{API}/projects/{OBRA}", headers=cabeceras(), verify=False, timeout=60).json()
                chk(f"{rol}: quedan guardadas", obra.get("technician_notes") == nota, obra.get("technician_notes"))
                foto(pg, f"notas-{rol}")
                s.cerrar()

            # El técnico marca entrada por la API (si no, la ventana de turno tapa la app).
            r = httpx.post(f"{API}/attendance/events", headers=cabeceras("tecnico"), verify=False, timeout=60,
                           json={"event_type": "clock_in", "latitude": 34.27, "longitude": -118.44, "accuracy_m": 10,
                                 "location_status": "ok"})
            s = Sesion(nav, "tecnico", vista=vista)
            pg = s.ir(f"/projects/{OBRA}", 4000)
            if pg.get_by_role("button", name="Español", exact=True).count():
                pg.get_by_role("button", name="Español", exact=True).first.click()
                pg.wait_for_timeout(1500)

            abrir_paso(pg)
            campo = pg.locator("#project-tech-notes")
            visto = campo.input_value() if campo.count() else s.texto()
            chk("el técnico de la obra ve las notas", "Perro bravo en el patio" in visto, visto[:80])
            desborde = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            chk("sin desborde horizontal", desborde <= 1, desborde)
            foto(pg, "notas-tecnico")
            s.cerrar()

            r = httpx.get(f"{API}/projects/{OBRA}", headers=cabeceras("vendedor"), verify=False, timeout=60)
            chk("el vendedor no ve la obra (ni sus notas)", r.status_code in (403, 404), r.status_code)
        nav.close()
finally:
    httpx.patch(f"{API}/projects/{OBRA}/field-notes", headers=cabeceras(), json={"technician_notes": ""},
                verify=False, timeout=60)
guardar("notas_tecnico_pantalla")
