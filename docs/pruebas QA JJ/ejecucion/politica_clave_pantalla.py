"""Política de contraseñas en pantalla (2 dic 2026): al activar la cuenta con el
enlace de invitación se escribe dos veces, con el ojo en cada campo y las reglas
marcándose mientras se escribe; el botón solo se habilita si cumple y coincide.
También en «Cambiar contraseña» de Administración. Computador y celular."""
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
SELLO = str(int(time.time()))[-6:]


def admin_h():
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS["admin"], "password": CLAVE}, verify=False, timeout=60)
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def enlace(n):
    h = admin_h()
    r = httpx.post(f"{API}/users", headers=h, verify=False, timeout=60, json={
        "email": f"clave{SELLO}{n}@demo-org.com", "full_name": f"Prueba Clave {n}", "role_codes": ["salesperson"]})
    assert r.status_code == 201, r.text
    uid = r.json()["id"]
    r = httpx.post(f"{API}/users/{uid}/invitation-link", headers=h, verify=False, timeout=60)
    assert r.status_code == 200, r.text
    return r.json()["invite_link"].split("/", 3)[3], r.json()  # ruta relativa


with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, et in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"ACTIVAR-CUENTA-{et.upper()}")
        ruta, _ = enlace(1 if et == "computador" else 2)
        ctx = nav.new_context(viewport=vista, locale="es-CO", ignore_https_errors=True)
        pg = ctx.new_page()
        pg.goto(f"{B}/{ruta}")
        campos = pg.locator(".new-password input")
        campos.first.wait_for(timeout=40000)
        chk(f"[{et}] Dos campos: contraseña y repetirla", campos.count() == 2, campos.count())
        chk(f"[{et}] Ojo en los dos campos", pg.locator(".new-password .password-toggle").count() == 2)
        reglas = pg.locator(".password-rules li")
        chk(f"[{et}] Se ven las 5 reglas", reglas.count() == 5, reglas.all_inner_texts())
        boton = pg.locator("button[type=submit]")
        chk(f"[{et}] Sin escribir, el botón está apagado", boton.is_disabled())
        campos.nth(0).fill("clave")
        chk(f"[{et}] «clave» solo cumple minúscula", pg.locator(".password-rules li.is-ok").count() == 1)
        campos.nth(0).fill("ClaveSegura2026!")
        chk(f"[{et}] «ClaveSegura2026!» cumple las 5", pg.locator(".password-rules li.is-ok").count() == 5)
        campos.nth(1).fill("ClaveSegura2026?")
        chk(f"[{et}] Si no coinciden lo dice y no deja", pg.locator(".password-match.is-bad").is_visible()
            and boton.is_disabled())
        pg.locator(".new-password .password-toggle").first.click()
        chk(f"[{et}] El ojo muestra lo escrito", campos.nth(0).get_attribute("type") == "text")
        foto(pg, "no-coinciden")
        campos.nth(1).fill("ClaveSegura2026!")
        chk(f"[{et}] Al coincidir lo dice y habilita", pg.locator(".password-match.is-ok").is_visible()
            and boton.is_enabled())
        foto(pg, "lista")
        boton.click()
        pg.wait_for_url("**/login**", timeout=30000)
        chk(f"[{et}] Activa la cuenta y va al ingreso", "/login" in pg.url, pg.url)
        ancho = pg.evaluate("document.documentElement.scrollWidth")
        chk(f"[{et}] Sin desborde horizontal", ancho <= vista["width"], ancho)
        ctx.close()

    esc("CAMBIAR-CLAVE-ADMINISTRACION")
    s = Sesion(nav, "admin")
    s.pg.goto(f"{B}/users")
    s.pg.get_by_role("button", name="Cambiar contraseña").first.click()
    panel = s.pg.locator(".user-password-panel")
    panel.wait_for(timeout=20000)
    chk("El panel muestra las reglas", panel.locator(".password-rules li").count() == 5)
    chk("El panel tiene el ojo en los dos campos", panel.locator(".password-toggle").count() == 2)
    panel.locator(".new-password input").nth(0).fill("SinEspecial2026")
    panel.locator(".new-password input").nth(1).fill("SinEspecial2026")
    chk("Sin carácter especial no deja guardar", panel.locator("button[type=submit]").is_disabled())
    foto(s.pg, "panel")
    s.cerrar()
    nav.close()

# El servidor rechaza aunque se salte la pantalla.
ruta, _ = enlace(3)
token = ruta.split("token=")[1]
r = httpx.post(f"{API}/auth/invitations/accept", json={"token": token, "password": "sinmayuscula123!"}, verify=False, timeout=60)
esc("SERVIDOR")
chk("El servidor rechaza la débil con weak_password", r.status_code == 400 and r.json().get("code") == "weak_password",
    r.text)
guardar("politica_clave_pantalla.json")
