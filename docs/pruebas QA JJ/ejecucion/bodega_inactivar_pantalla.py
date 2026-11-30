"""Bodega: inactivar en vez de borrar y aviso al volver a crear un inactivo
(pedido del cliente, 30 nov 2026). En computador y en celular (390 px)."""
import re
import uuid

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, ESCRITORIO, USUARIOS, CLAVE, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
CL = httpx.Client(verify=False, timeout=60)
INACTIVAR = re.compile(r"^(Inactivar|Deactivate)$")
ACTIVAR = re.compile(r"^(Activar|Activate)$")


def token():
    limpiar()
    r = CL.post(f"{API}/auth/login", json={"email": USUARIOS["admin"], "password": CLAVE})
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


H = token()


def articulo(nombre, existencia=None):
    r = CL.post(f"{API}/warehouse/items", headers=H, json={
        "name": nombre, "sku": f"QA-INA-{uuid.uuid4().hex[:6]}", "category": "other", "unit": "unit",
        "unit_cost": "4.50"})
    r.raise_for_status()
    item = r.json()
    if existencia:
        CL.post(f"{API}/warehouse/movements", headers=H, json={
            "item_id": item["id"], "movement_type": "entrada", "quantity": existencia}).raise_for_status()
    return item


def fila(pg, nombre):
    return pg.locator("tr, .dt-card, li, article").filter(has_text=nombre).last


def abrir(pg, nombre):
    pg.goto(f"{B}/warehouse/items?q={nombre}")
    pg.wait_for_timeout(2500)


limpiar()
with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"BOD-INACTIVAR-{etiqueta.upper()}")
        marca = uuid.uuid4().hex[:5]
        con = articulo(f"QA Con existencia {marca}", existencia="3")
        sin = articulo(f"QA Sin existencia {marca}")
        s = Sesion(nav, "admin", vista=vista)
        pg = s.pg

        abrir(pg, con["name"])
        pg.get_by_role("button", name=INACTIVAR).first.click()
        pg.wait_for_timeout(2000)
        texto = s.texto()
        chk(f"[{etiqueta}] Con existencias no deja inactivar y dice por qué",
            ("todavía tiene" in texto or "still has" in texto), texto[:300])
        foto(pg, f"1-{etiqueta}-con-existencias")
        estado = CL.get(f"{API}/warehouse/items/{con['id']}", headers=H).json()["active"]
        chk(f"[{etiqueta}] El artículo con existencias sigue activo", estado is True, estado)

        abrir(pg, sin["name"])
        pg.get_by_role("button", name=INACTIVAR).first.click()
        pg.wait_for_timeout(2000)
        estado = CL.get(f"{API}/warehouse/items/{sin['id']}", headers=H).json()["active"]
        chk(f"[{etiqueta}] Sin existencias se inactiva con un toque", estado is False, estado)
        chk(f"[{etiqueta}] La fila ofrece volver a Activar", pg.get_by_role("button", name=ACTIVAR).count() > 0)
        foto(pg, f"2-{etiqueta}-inactivo")

        # Lo vuelven a crear con el mismo nombre: la app avisa y ofrece activarlo.
        pg.goto(f"{B}/warehouse/items")
        pg.wait_for_timeout(2000)
        pg.get_by_role("button", name=re.compile(r"Nuevo artículo|New item")).first.click()
        pg.fill("#it-name", sin["name"].upper())
        pg.locator("form button[type=submit]").first.click()
        pg.wait_for_timeout(2000)
        aviso = pg.locator("[role=alertdialog]")
        chk(f"[{etiqueta}] Al crearlo otra vez avisa que ya existe inactivo", aviso.count() == 1,
            s.texto()[:300])
        foto(pg, f"3-{etiqueta}-aviso")
        aviso.get_by_role("button", name=re.compile(r"Sí, activarlo|Yes, activate it")).click()
        pg.wait_for_timeout(2000)
        estado = CL.get(f"{API}/warehouse/items/{sin['id']}", headers=H).json()["active"]
        chk(f"[{etiqueta}] «Sí, activarlo» activa el mismo artículo", estado is True, estado)
        iguales = [i for i in CL.get(f"{API}/warehouse/items", headers=H, params={"q": sin["name"]}).json()
                   if i["name"].lower() == sin["name"].lower()]
        chk(f"[{etiqueta}] No quedó duplicado", len(iguales) == 1, len(iguales))
        ancho = pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        chk(f"[{etiqueta}] Sin desborde horizontal", ancho)
        foto(pg, f"4-{etiqueta}-activado")
        s.cerrar()
    nav.close()

guardar("bodega_inactivar_pantalla.json")
