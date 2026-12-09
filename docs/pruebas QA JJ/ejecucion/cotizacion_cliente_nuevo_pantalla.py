"""Cliente nuevo en una cotización (pedido de Mateo, 9 dic 2026), en computador y celular:

1. La cotización de un cliente recién creado dice su nombre, no «Cliente» (detalle y listado).
2. La obra que nace al aceptarla sale con la dirección del cliente.
3. En Existencias de bodega el nombre del artículo no se parte letra por letra.
"""
import time

import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

limpiar()
adm = httpx.Client(base_url=f"{B}/api/v1", verify=False, timeout=60)
tok = adm.post("/auth/login", json={"email": USUARIOS["admin"], "password": CLAVE}).json()["access_token"]
adm.headers["Authorization"] = f"Bearer {tok}"

sufijo = str(int(time.time()))[-5:]
NOMBRE = f"Leif Prueba {sufijo}"
DIRECCION = f"7560 Woodman Pl, spc {sufijo[-2:]}"
r = adm.post("/customers", json={"legal_name": NOMBRE, "billing_address": DIRECCION, "main_phone": "8185550100",
                                 "data_consent_accepted": True})
assert r.status_code == 201, r.text
cliente = r.json()["id"]
r = adm.post("/billing/quotes", json={"customer_id": cliente, "title": "services heater isn't turning on",
                                      "lines": [{"kind": "labor", "description": "Check Heater", "quantity": 1,
                                                 "unit_price": 180}]})
assert r.status_code == 201, r.text
q = r.json()
assert adm.post(f"/billing/quotes/{q['id']}/send").status_code == 200
r = adm.post(f"/billing/quotes/{q['id']}/accept", json={})
assert r.status_code == 200, r.text
obra = r.json()["quote"]["project_id"]

with sync_playwright() as p:
    nav = p.chromium.launch()
    for vista, etiqueta in ((ESCRITORIO, "computador"), (CELULAR, "celular")):
        esc(f"COTIZACION-CLIENTE-NUEVO-{etiqueta.upper()}")
        s = Sesion(nav, "admin", vista=vista)
        pg = s.ir(f"/invoices/quotes/{q['id']}", 4000)
        texto = s.texto()
        chk(f"[{etiqueta}] El detalle dice el nombre del cliente", NOMBRE in texto, texto[:300])
        foto(pg, "detalle")
        pg = s.ir("/invoices?tab=quotes", 4000)
        chk(f"[{etiqueta}] El listado dice el nombre del cliente", NOMBRE in s.texto())
        foto(pg, "listado")
        pg = s.ir(f"/projects/{obra}", 4000)
        chk(f"[{etiqueta}] La obra sale con la dirección del cliente", DIRECCION in s.texto(), s.texto()[:300])
        foto(pg, "obra")
        pg = s.ir("/warehouse", 5000)
        celdas = pg.locator(".stock-item-text")
        if celdas.count():
            anchos = [celdas.nth(i).bounding_box()["width"] for i in range(min(celdas.count(), 10))]
            chk(f"[{etiqueta}] El nombre del artículo tiene ancho para leerse", min(anchos) >= 120, anchos)
        else:
            chk(f"[{etiqueta}] Hay artículos en Existencias para revisar", False, "sin artículos")
        chk(f"[{etiqueta}] Sin página más ancha que la pantalla",
            pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        foto(pg, "bodega")
        chk(f"[{etiqueta}] Sin errores de la página", not [e for e in s.errores if "ServiceWorker" not in e], s.errores)
        s.cerrar()
    nav.close()

guardar("cotizacion_cliente_nuevo_pantalla.json")
