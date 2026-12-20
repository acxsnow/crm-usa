"""Permiso municipal solo con documentos (respuestas de Mariana del 20 dic 2026),
en pantalla, en computador y en celular a 390 px, como Administración:

1. El paso «Permiso municipal» ya no tiene formulario para registrar a mano:
   tres casillas (permiso radicado, formulario de radicación y permiso firmado).
2. Subir el permiso radicado pasa el expediente de «Aprobado» a «Listo para
   instalar» (por «Permiso en trámite») y la frase de arriba lo dice.
3. Subir el permiso firmado lo da por aprobado: se va el aviso rojo de la obra.
4. «Vence el» es opcional: se guarda y se quita.
5. El rechazo va en una nota: el paso lo explica.
6. Sin desborde horizontal.

Usa obras locales en «Aprobado» sin permiso (cada corrida toma otras).
"""
import io
import re
import time

import httpx
from playwright.sync_api import sync_playwright
from reportlab.pdfgen import canvas

from ui_comun import B, CELULAR, CLAVE, ESCRITORIO, USUARIOS, Sesion, chk, esc, foto, guardar, limpiar


def pdf(nombre):
    buf = io.BytesIO()
    hoja = canvas.Canvas(buf)
    hoja.drawString(72, 720, f"{nombre} - prueba")
    hoja.showPage()
    hoja.save()
    return {"name": f"{nombre}.pdf", "mimeType": "application/pdf", "buffer": buf.getvalue()}


def api():
    cli = httpx.Client(base_url=f"{B}/api/v1", verify=False, timeout=60)
    tok = cli.post("/auth/login", json={"email": USUARIOS["adm"], "password": CLAVE}).json()["access_token"]
    cli.headers["Authorization"] = f"Bearer {tok}"
    return cli


def obras_sin_permiso(cli, cuantas):
    """Obras de un expediente en «Aprobado» sin permiso ni documentos del permiso."""
    halladas = []
    for pagina in range(0, 1000, 100):
        lista = cli.get("/projects", params={"limit": 100, "offset": pagina}).json()
        if not lista:
            break
        for p in lista:
            if p.get("case_stage_code") != "approved" or p.get("status") == "cancelled":
                continue
            estado = cli.get(f"/projects/{p['id']}/permit-status").json()
            if not estado["has_any"] and not estado["has_documents"]:
                halladas.append(p["id"])
                if len(halladas) == cuantas:
                    return halladas
    return halladas


def etapa(cli, obra):
    return cli.get(f"/projects/{obra}").json().get("case_stage_code")


def esperar(condicion, segundos=40) -> bool:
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
cli = api()
obras = obras_sin_permiso(cli, 2)
print("obras", obras)
with sync_playwright() as p:
    nav = p.chromium.launch()
    for (vista, etiqueta), obra in zip(((ESCRITORIO, "computador"), (CELULAR, "celular")), obras):
        esc(f"PERMISO-DOCS-{etiqueta.upper()}")
        s = Sesion(nav, "adm", vista=vista)
        pg = s.pg
        pg.goto(f"{B}/projects/{obra}")
        pg.wait_for_selector(".acta-steps", timeout=40000)
        pg.wait_for_timeout(1500)
        chk(f"[{etiqueta}] La obra avisa que falta el permiso firmado",
            pg.locator(".permit-missing-banner").filter(has_text=re.compile("firmado por el inspector")).count() == 1,
            s.texto()[:200])
        docs = pg.locator(".permit-docs")
        if docs.count() == 0:
            pg.get_by_text(re.compile("^(Permiso municipal|Municipal permit)$")).first.click()
            esperar(lambda: docs.count() > 0, 15)
        docs.scroll_into_view_if_needed()
        filas = docs.locator(".permit-doc-row")
        chk(f"[{etiqueta}] Tres casillas: radicado, formulario y firmado", filas.count() == 3, docs.inner_text()[:300])
        chk(f"[{etiqueta}] Sin formulario para registrar a mano",
            pg.locator("#permit-jurisdiction").count() == 0 and pg.get_by_text("Registrar permiso").count() == 0)
        chk(f"[{etiqueta}] Dice qué sigue: subir el radicado",
            pg.locator(".permit-next").filter(has_text="Sube el permiso radicado").count() == 1)
        chk(f"[{etiqueta}] Explica que el rechazo va en una nota",
            pg.locator(".permit-reject-hint").filter(has_text="nota de la obra").count() == 1)
        chk(f"[{etiqueta}] Cada casilla deja elegir varios archivos",
            all(filas.nth(i).locator("input[type=file][multiple]").count() == 1 for i in range(filas.count())))
        foto(pg, f"1-{etiqueta}-permiso-vacio")

        # Radicado: el expediente avanza solo.
        filas.nth(0).locator("input[type=file]").set_input_files(pdf("permiso-radicado"))
        avanzo = esperar(lambda: etapa(cli, obra) == "ready_to_install")
        chk(f"[{etiqueta}] Con el radicado el expediente pasa a «Listo para instalar»", avanzo, etapa(cli, obra))
        esperar(lambda: pg.locator(".permit-next").filter(has_text="Permiso radicado").count() == 1, 20)
        chk(f"[{etiqueta}] La frase cambia a «Permiso radicado…»",
            pg.locator(".permit-next").filter(has_text="Permiso radicado").count() == 1,
            pg.locator(".permit-next").inner_text() if pg.locator(".permit-next").count() else "")
        chk(f"[{etiqueta}] El aviso rojo sigue (falta el firmado)", pg.locator(".permit-missing-banner").count() == 1)

        # Firmado: aprobado (cuando la subida anterior liberó los botones).
        esperar(lambda: docs.get_by_text("Subiendo").count() == 0, 30)
        filas.nth(2).locator("input[type=file]").set_input_files(pdf("permiso-firmado"))
        aprobado = esperar(lambda: cli.get(f"/projects/{obra}/permit-status").json()["approved"])
        chk(f"[{etiqueta}] Con el firmado el permiso queda aprobado", aprobado)
        esperar(lambda: pg.locator(".permit-next.is-done").count() == 1, 20)
        chk(f"[{etiqueta}] La pantalla dice «Permiso aprobado»",
            pg.locator(".permit-next.is-done").filter(has_text="Permiso aprobado").count() == 1)
        esperar(lambda: pg.locator(".permit-missing-banner").count() == 0, 20)
        chk(f"[{etiqueta}] Se va el aviso rojo de la obra", pg.locator(".permit-missing-banner").count() == 0)
        chk(f"[{etiqueta}] Cada casilla muestra su PDF",
            filas.nth(0).locator(".annex-thumb").count() == 1 and filas.nth(2).locator(".annex-thumb").count() == 1)

        # «Vence el», opcional.
        campo = pg.locator(".permit-expiry input[type=date]")
        chk(f"[{etiqueta}] «Vence el» al lado del permiso firmado, opcional",
            filas.nth(2).locator(".permit-expiry").count() == 1
            and "opcional" in filas.nth(2).locator(".permit-expiry label").inner_text())
        campo.fill("2027-06-30")
        pg.locator(".permit-expiry button[type=submit]").click()
        guardo = esperar(lambda: cli.get(f"/projects/{obra}/permit-status").json()["expires_on"] == "2027-06-30", 20)
        chk(f"[{etiqueta}] Se guarda la fecha de vencimiento", guardo)
        foto(pg, f"2-{etiqueta}-permiso-aprobado")
        pg.locator(".permit-expiry button", has_text="Quitar fecha").click()
        quito = esperar(lambda: cli.get(f"/projects/{obra}/permit-status").json()["expires_on"] is None, 20)
        chk(f"[{etiqueta}] Y se quita", quito)

        chk(f"[{etiqueta}] Sin desborde horizontal",
            pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
        s.cerrar()
    nav.close()

chk("Había dos obras para probar", len(obras) == 2, str(obras))
guardar("permiso_documentos_pantalla.json")
