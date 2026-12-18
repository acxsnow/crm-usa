"""Hasta 4 correos y 3 teléfonos por cliente (pedido del cliente, 17 dic 2026),
en pantalla: el Administrador edita la ficha, llena «Teléfono 2 y 3» y «Correo 2
a 4», el cambio pide la autorización de datos, se guarda y se ve en el resumen;
el cliente se encuentra en el directorio por un correo y un teléfono adicional;
sin desborde en computador y celular (390 px). Crea su propio cliente y lo
deja sin los datos adicionales al terminar (no se puede borrar: tiene constancias)."""
import httpx
from playwright.sync_api import sync_playwright

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar

API = B + "/api/v1"
NOMBRE = "QA Contactos Adicionales"


def cabeceras(rol="admin"):
    limpiar()
    r = httpx.post(f"{API}/auth/login", json={"email": USUARIOS[rol], "password": CLAVE}, verify=False, timeout=60)
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


h = cabeceras()
existentes = httpx.get(f"{API}/customers", headers=h, params={"q": NOMBRE}, verify=False, timeout=60).json()
if existentes:
    cliente = existentes[0]
else:
    cliente = httpx.post(f"{API}/customers", headers=h, verify=False, timeout=60, json={
        "legal_name": NOMBRE, "customer_type": "individual", "main_phone": "(818) 555-0100",
        "email": "principal@ejemplo.com", "data_consent_accepted": True}).json()
cid = cliente["id"]


def sin_adicionales():
    httpx.patch(f"{API}/customers/{cid}", headers=cabeceras(), verify=False, timeout=60,
                json={"extra_emails": [], "extra_phones": [], "data_consent_accepted": True})


try:
    with sync_playwright() as p:
        nav = p.chromium.launch()
        for vista, et, sufijo in ((ESCRITORIO, "computador", "pc"), (CELULAR, "celular", "cel")):
            esc(f"CLIENTE-CONTACTOS-{et.upper()}")
            sin_adicionales()
            s = Sesion(nav, "admin", vista=vista)
            pg = s.ir(f"/customers/{cid}", 3000)
            pg.get_by_role("heading", name=NOMBRE).wait_for(timeout=30000)
            pg.get_by_role("button", name="Editar cliente").click()
            form = pg.locator("form.edit-card")
            for etiqueta in ("Teléfono 2", "Teléfono 3", "Correo 2", "Correo 3", "Correo 4"):
                chk(f"el formulario tiene «{etiqueta}»", form.get_by_label(etiqueta, exact=True).count() == 1)
            chk("no hay un quinto correo ni un cuarto teléfono",
                form.get_by_label("Correo 5", exact=True).count() == 0 and form.get_by_label("Teléfono 4", exact=True).count() == 0)
            chk("sin cambios no pide autorización", form.locator(".ui-consent-check").count() == 0)

            form.get_by_label("Teléfono 2", exact=True).fill(f"(818) 555-01{sufijo == 'pc' and '21' or '31'}")
            form.get_by_label("Teléfono 3", exact=True).fill("(818) 555-0199")
            form.get_by_label("Correo 2", exact=True).fill(f"oficina.{sufijo}@ejemplo.com")
            form.get_by_label("Correo 4", exact=True).fill("esposa@ejemplo.com")
            chk("el cambio pide la autorización de datos", form.locator(".ui-consent-check").count() == 1)
            guardar_btn = form.get_by_role("button", name="Guardar cambios")
            chk("sin autorización no deja guardar", guardar_btn.is_disabled())
            form.locator(".ui-consent-check input").check()
            guardar_btn.click()
            pg.locator("form.edit-card").wait_for(state="detached", timeout=15000)

            datos = httpx.get(f"{API}/customers/{cid}", headers=cabeceras(), verify=False, timeout=60).json()
            chk("quedan guardados en el servidor (sin la casilla vacía)",
                datos["extra_emails"] == [f"oficina.{sufijo}@ejemplo.com", "esposa@ejemplo.com"]
                and len(datos["extra_phones"]) == 2, (datos["extra_emails"], datos["extra_phones"]))
            resumen = pg.locator(".ui-info-card").inner_text()
            chk("el resumen muestra los correos adicionales",
                f"oficina.{sufijo}@ejemplo.com" in resumen and "esposa@ejemplo.com" in resumen)
            chk("el resumen muestra los teléfonos adicionales", "(818) 555-0199" in resumen)
            chk("el resumen numera «Correo 3» y «Teléfono 3»", "Correo 3" in resumen and "Teléfono 3" in resumen)
            foto(pg, f"cliente-contactos-{sufijo}", completa=True)

            # Correo inválido: el servidor no lo guarda y la pantalla avisa.
            pg.get_by_role("button", name="Editar cliente").click()
            form = pg.locator("form.edit-card")
            form.get_by_label("Correo 3", exact=True).fill("no-es-correo@")
            form.locator(".ui-consent-check input").check()
            form.get_by_role("button", name="Guardar cambios").click()
            chk("un correo inválido no se guarda", form.locator(".form-error").count() == 1
                or form.locator("input:invalid").count() >= 1)
            pg.get_by_role("button", name="Cancelar").click()

            def encuentra(texto):
                # Directorio recién abierto, se busca y se espera a que aparezca el cliente.
                pg = s.ir("/customers", 3000)
                buscador = pg.get_by_placeholder("Nombre, email o teléfono")
                buscador.fill(texto)
                buscador.press("Enter")
                try:
                    pg.locator(f"a[href='/customers/{cid}']").first.wait_for(timeout=20000)
                    return True
                except Exception:
                    return False

            chk("el directorio lo encuentra por un correo adicional", encuentra(f"oficina.{sufijo}"))
            chk("el directorio lo encuentra por un teléfono adicional", encuentra("555-0199"))

            pg = s.ir(f"/customers/{cid}", 3000)
            desborde = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            chk("sin desborde horizontal en la ficha", desborde <= 1, desborde)
            s.cerrar()
        nav.close()
finally:
    sin_adicionales()
guardar("cliente_contactos_pantalla")
