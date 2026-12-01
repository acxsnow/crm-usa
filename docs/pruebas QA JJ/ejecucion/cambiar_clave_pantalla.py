"""Administración cambia la contraseña de otra persona desde Usuarios (1 dic
2026), en computador y celular. Al final le devuelve a Luis su clave de
prueba para no dañar las demás pruebas."""
import re

from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

NUEVA = "ClaveDePrueba2026!"
LUIS = USUARIOS["luis"]


def cambiar(pg, clave, et, paso):
    pg.goto(f"{B}/users?q={LUIS}")
    pg.get_by_role("button", name=re.compile("Change password|Cambiar contraseña", re.I)).first.wait_for(timeout=40000)
    chk(f"[{et}] Administración no ve invitar ni desactivar", pg.get_by_role("button", name=re.compile("^(Invite|Invitar|Deactivate|Desactivar|Edit|Editar)$", re.I)).count() == 0)
    boton = pg.get_by_role("button", name=re.compile("Change password|Cambiar contraseña", re.I)).first
    chk(f"[{et}] Administración ve «Cambiar contraseña»", boton.count() > 0)
    boton.click()
    panel = pg.locator("form.user-password-panel")
    panel.wait_for(timeout=10000)
    if paso == 1:
        panel.get_by_placeholder(re.compile("New password|Contraseña nueva")).fill("corta")
        panel.get_by_placeholder(re.compile("Repeat|Repetir")).fill("corta")
        panel.locator("button[type=submit]").click()
        chk(f"[{et}] Clave corta: avisa y no guarda", panel.locator(".warning-banner").count() == 1,
            panel.inner_text())
        panel.get_by_placeholder(re.compile("Repeat|Repetir")).fill(clave + "x")
        panel.get_by_placeholder(re.compile("New password|Contraseña nueva")).fill(clave)
        panel.locator("button[type=submit]").click()
        chk(f"[{et}] Si no coinciden, avisa", re.search("match|coinciden", panel.inner_text()) is not None)
    panel.get_by_placeholder(re.compile("New password|Contraseña nueva")).fill(clave)
    panel.get_by_placeholder(re.compile("Repeat|Repetir")).fill(clave)
    panel.locator("button[type=submit]").click()
    panel.locator(".form-success").wait_for(timeout=15000)
    chk(f"[{et}] Confirma el cambio", panel.locator(".form-success").count() == 1, panel.inner_text())
    foto(pg, f"{paso}-{et}-clave-cambiada")


limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"CAMBIAR-CLAVE-{et.upper()}")
        s = Sesion(nav, "adm", vista=vista)
        cambiar(s.pg, NUEVA, et, 1)
        # Luis entra con la nueva.
        luis = Sesion(nav, vista=vista, correo=LUIS, clave=NUEVA)
        chk(f"[{et}] Luis entra con la contraseña nueva", "/login" not in luis.pg.url, luis.pg.url)
        luis.cerrar()
        cambiar(s.pg, CLAVE, et, 2)  # se le devuelve la de prueba
        s.cerrar()
    # Administración no lo ve en la fila de un Administrador.
    a = Sesion(nav, "adm")
    a.pg.goto(f"{B}/users?q={USUARIOS['admin']}")
    a.pg.get_by_role("button", name=re.compile("View profile|Ver ficha", re.I)).first.wait_for(timeout=40000)
    chk("Administración no ve «Cambiar contraseña» en un Administrador",
        a.pg.get_by_role("button", name=re.compile("Change password|Cambiar contraseña", re.I)).count() == 0)
    a.cerrar()
    # El vendedor no ve el botón.
    v = Sesion(nav, "vendedor")
    v.pg.goto(f"{B}/users")
    v.pg.wait_for_timeout(3000)
    chk("El vendedor no tiene «Cambiar contraseña»",
        v.pg.get_by_role("button", name=re.compile("Change password|Cambiar contraseña", re.I)).count() == 0)
    v.cerrar()
    nav.close()
guardar("cambiar_clave_pantalla.json")
