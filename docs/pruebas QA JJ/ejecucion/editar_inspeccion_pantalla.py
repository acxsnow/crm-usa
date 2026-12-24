"""Corregir nombre y dirección de una inspección independiente (pedido de Mariana
del 24 dic 2026): «por si se equivoca en poner la dirección o el nombre», que la
corrija quien la creó y Administración, en cualquier estado. En computador y
celular: Administración ve «Editar», corrige y la tarjeta cambia; ya hecha la
sigue corrigiendo; el técnico asignado que no la creó no ve «Editar»; la de un
expediente no se edita; el cambio queda en Auditoría con el antes y el después.
Crea inspecciones independientes «QA Edita» y las cancela al final."""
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
        esc(f"EDITAR-INSPECCION-{et}")
        n = str(int(time.time()) % 100000 + 10000)
        # Creada por Administración con el nombre y la dirección mal escritos.
        ins = api("POST", "/electrical-inspections", "adm", json={
            "technician_user_id": tecnico["id"], "scheduled_date": MANANA, "label": f"QA Edita Pérz {n}",
            "address": f"{n} Bothwel Rd Resda"}).json()
        chk("Se crea la inspección con errores de digitación", bool(ins.get("id")), ins)

        s = Sesion(nav, "adm", vista=vista)
        pg = s.ir("/electrical-inspections", 3000)
        tarjeta = buscar(pg, n).first
        boton = tarjeta.locator(".electrical-edit-btn")
        chk("Administración ve «Editar» en la tarjeta", boton.is_visible())
        foto(pg, "1_antes")
        boton.click()
        nombre = tarjeta.locator(f"#eie-nombre-{ins['id']}")
        direccion = tarjeta.locator(f"#eie-direccion-{ins['id']}")
        chk("El formulario trae lo que estaba escrito",
            nombre.input_value() == f"QA Edita Pérz {n}" and direccion.input_value() == f"{n} Bothwel Rd Resda",
            (nombre.input_value(), direccion.input_value()))
        chk("Explica que el cambio queda en Auditoría", "Auditoría" in tarjeta.locator(".electrical-edit").inner_text())
        chk("Nada se desborda con el formulario abierto", not desborda(pg))
        foto(pg, "2_formulario")
        nombre.fill("")
        chk("Sin nombre no deja guardar", tarjeta.get_by_role("button", name="Guardar cambios").is_disabled())
        nombre.fill(f"QA Edita Pérez {n}")
        direccion.fill(f"{n} Bothwell Rd, Reseda")
        tarjeta.get_by_role("button", name="Guardar cambios").click()
        pg.wait_for_timeout(1500)
        tarjeta = buscar(pg, n).first
        titulo = tarjeta.locator("header strong").inner_text()
        texto = tarjeta.locator("header").inner_text()
        chk("La tarjeta muestra el nombre corregido", titulo == f"QA Edita Pérez {n}", titulo)
        chk("La tarjeta muestra la dirección corregida", f"{n} Bothwell Rd, Reseda" in texto, texto)
        chk("El formulario se cierra al guardar", tarjeta.locator(".electrical-edit").count() == 0)
        chk("Sale un solo aviso «Cambios guardados.»", pg.inner_text("body").count("Cambios guardados.") == 1)
        foto(pg, "3_corregida")

        # Ya hecha: la sigue corrigiendo.
        r = api("POST", f"/electrical-inspections/{ins['id']}/result", "tecnico",
                json={"viability": "adequate", "panel_amperage": "100"})
        chk("El técnico registra el resultado", r.status_code == 200, r.text)
        pg = s.ir("/electrical-inspections?status=done", 3000)
        tarjeta = buscar(pg, n).first
        chk("Hecha: sigue con «Editar»", tarjeta.locator(".electrical-edit-btn").is_visible())
        tarjeta.locator(".electrical-edit-btn").click()
        tarjeta.locator(f"#eie-nombre-{ins['id']}").fill(f"QA Edita Pérez Gómez {n}")
        tarjeta.get_by_role("button", name="Guardar cambios").click()
        pg.wait_for_timeout(1500)
        tarjeta = buscar(pg, n).first
        chk("Hecha: guarda el nombre nuevo y sigue «Hecha»",
            tarjeta.locator("header strong").inner_text() == f"QA Edita Pérez Gómez {n}"
            and "Hecha" in tarjeta.locator(".electrical-chip").inner_text(),
            tarjeta.locator("header").inner_text())
        chk("Sin errores de la página (Administración)", not errores(s), errores(s))
        foto(pg, "4_hecha_corregida")
        s.cerrar()

        # El técnico asignado no la creó: no ve «Editar».
        s = Sesion(nav, "tecnico", vista=vista)
        pg = s.ir("/electrical-inspections?status=all", 3000)
        tarjeta = buscar(pg, n).first
        chk("El técnico ve la inspección", tarjeta.count() == 1 and n in tarjeta.inner_text())
        chk("El técnico que no la creó no ve «Editar»", tarjeta.locator(".electrical-edit-btn").count() == 0)
        chk("Nada se desborda (técnico)", not desborda(pg))
        chk("Sin errores de la página (técnico)", not errores(s), errores(s))
        foto(pg, "5_tecnico_sin_editar")
        s.cerrar()

        # Auditoría: dos correcciones con el antes y el después.
        eventos = [e for e in api("GET", "/audit-events", "admin", params={"action": "electrical_inspections.edited",
                                                                           "limit": 20}).json()
                   if e["entity_id"] == ins["id"]]
        chk("Auditoría guarda las dos correcciones", len(eventos) == 2, eventos)
        primera = eventos[-1] if eventos else {}
        chk("Auditoría guarda lo que había antes y lo nuevo",
            (primera.get("before_data") or {}).get("independent_label") == f"QA Edita Pérz {n}"
            and (primera.get("after_data") or {}).get("independent_address") == f"{n} Bothwell Rd, Reseda", primera)
        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir("/audit-log", 3500)
        chk("La pantalla de Auditoría muestra la corrección", "electrical_inspections.edited" in pg.inner_text("body")
            or "inspección" in pg.inner_text("body").lower(), pg.inner_text("body")[:300])
        foto(pg, "6_auditoria")
        s.cerrar()

        # La de un expediente no se edita aquí.
        con_exp = next((i for i in api("GET", "/electrical-inspections", "admin",
                                       params={"status": "", "limit": 100}).json() if i["case_id"]), None)
        if con_exp:
            chk("La de un expediente no trae «Editar»", con_exp["can_edit"] is False, con_exp)
            r = api("PATCH", f"/electrical-inspections/{con_exp['id']}", "admin", json={"label": "x", "address": "y"})
            chk("La de un expediente no se deja editar", r.status_code == 409, r.text)
        api("POST", f"/electrical-inspections/{ins['id']}/not-required", "admin", json={"reason": "Prueba QA"})
    nav.close()
guardar("editar_inspeccion_pantalla.json")
