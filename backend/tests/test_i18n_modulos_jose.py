"""Idioma de las respuestas en los módulos de José (plan docs/plan-ingles-espanol.md, F3).

Las etiquetas y los errores se guardan en español y se traducen al armar la
respuesta según `Accept-Language`: en inglés con `en`, en español con `es`.
"""
from tests.field_helpers import headers_for

API = "/api/v1"
EN = {"Accept-Language": "en"}
ES = {"Accept-Language": "es"}


async def test_etapas_del_expediente_en_ingles_y_en_espanol(app_client, active_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    en = (await app_client.get(f"{API}/cases/stages", headers={**h, **EN})).json()["stages"]
    es = (await app_client.get(f"{API}/cases/stages", headers={**h, **ES})).json()["stages"]
    assert {s["code"]: s["label"] for s in en}["new_prospect"] == "New lead"
    assert {s["code"]: s["label"] for s in es}["new_prospect"] == "Nuevo prospecto"


async def test_catalogos_de_bodega_traducidos(app_client, active_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    en = (await app_client.get(f"{API}/warehouse/catalogs", headers={**h, **EN})).json()
    es = (await app_client.get(f"{API}/warehouse/catalogs", headers={**h, **ES})).json()
    assert en["units"]["ft"] == "feet (ft)" and es["units"]["ft"] == "pies (ft)"
    assert en["release_statuses"]["por_autorizar"] == "Pending approval"
    assert en["adjustment_reasons"]["lost"] == "Lost or stolen"
    # Las categorías de fábrica salen traducidas; las que crea la organización, tal cual.
    assert en["categories"]["electrical"] == "Electrical" and es["categories"]["electrical"] == "Eléctrico"


async def test_error_de_bodega_con_variables_en_ingles(app_client, active_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/warehouse/items", headers={**h, **EN},
                              json={"name": "Breaker 30A", "unit": "unit", "unit_cost": "5", "sale_price": "-1"})
    assert r.status_code == 400, r.text
    assert r.json()["detail"] == "The sale price can't be negative."
    r = await app_client.post(f"{API}/warehouse/items", headers={**h, **ES},
                              json={"name": "Breaker 30A", "unit": "unit", "unit_cost": "5", "sale_price": "-1"})
    assert r.json()["detail"] == "El precio de venta no puede ser negativo."


async def test_catalogo_de_permisos_y_roles_en_ingles(app_client, active_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    perms = (await app_client.get(f"{API}/permissions", headers={**h, **EN})).json()
    assert {p["code"]: p["description"] for p in perms["permissions"]}["customers.read"] == "View customers"
    roles = (await app_client.get(f"{API}/roles", headers={**h, **EN})).json()
    assert {r["code"]: r["name"] for r in roles}["organization_admin"] == "Administrator"


# --- F5: formularios de los programas y términos en inglés ---------------------

# Lo que se escribe igual en los dos idiomas: nombres de programas y siglas.
_IGUALES = {"100 A", "125 A", "150 A", "200 A", "50 A", "70 A", "ALICE", "Arizona", "CARE", "CalFresh (SNAP)",
            "CalWORKS", "California", "Central", "FDPIR", "FERA", "Head Start", "Housing Improvement Program (HIP)",
            "Housing Opportunities for Persons with AIDS", "LIHEAP", "Lifeline Support for Communications",
            "Medi-Cal", "Medicaid / AHCCCS", "Mini split", "National School Lunch Program (NSLP)", "Nevada",
            "Public Housing", "SNAP", "SSI", "Taxes (1040)", "W-2", "WIC", "ZIP"}


def test_los_textos_de_fabrica_de_los_formularios_estan_en_el_catalogo_ingles():
    import json
    from pathlib import Path

    from app.modules.programs import templates

    en = json.loads((Path(__file__).resolve().parent.parent / "app/locales/en.json").read_text(encoding="utf-8"))
    textos = []
    for _key, label, _tipo, seccion, extras in templates.CATALOG:
        textos += [label, seccion, extras.get("help")] + [o["label"] for o in extras.get("options") or []]
    for p in templates.PROGRAMS:
        textos += [p["terms_title"], p["authorization_text"]] + [s[1] for s in p["steps"]]
    faltan = sorted({x for x in textos if x and x not in en and x not in _IGUALES})
    assert not faltan, faltan


def test_el_formulario_se_muestra_traducido_sin_cambiar_claves_ni_valores():
    from app.modules.programs import engine
    from app.shared.i18n import use_locale

    definicion = {"steps": [{"code": "home", "title": "Vivienda", "fields": [
        {"key": "home.residence_type", "label": "Tipo de vivienda", "type": "single_select", "help": None,
         "options": [{"value": "mobile_home", "label": "Casa móvil (mobile home)"}],
         "requirement": "required"},
        {"key": "home.custom", "label": "Pregunta escrita por el administrador", "type": "text",
         "requirement": "optional"}]}]}
    with use_locale("en"):
        ev = engine.evaluate(definicion, {"home.residence_type": "otra"})
    paso = ev["steps"][0]
    assert paso["title"] == "Home"
    assert paso["fields"][0]["label"] == "Home type"
    assert paso["fields"][0]["options"] == [{"value": "mobile_home", "label": "Mobile home"}]
    assert paso["fields"][0]["error"] == "Choose one of the options."
    assert paso["fields"][1]["label"] == "Pregunta escrita por el administrador"  # lo propio, tal cual
    with use_locale("es"):
        assert engine.evaluate(definicion, {})["steps"][0]["title"] == "Vivienda"


async def test_los_terminos_de_fabrica_tambien_quedan_en_ingles(db, seeded_org):
    from sqlalchemy import select

    from app.modules.programs import service
    from app.modules.programs.client_adjustments import ensure_english_terms
    from app.modules.cases.models import Program
    from app.modules.programs.models import ProgramTerms

    await service.install_defaults(db, organization_id=seeded_org["org"].id)
    assert await ensure_english_terms(db, organization_id=seeded_org["org"].id) > 0
    assert await ensure_english_terms(db, organization_id=seeded_org["org"].id) == 0  # idempotente
    tech = (await db.execute(select(Program).where(Program.organization_id == seeded_org["org"].id,
                                                   Program.code == "TECH_CLEAN_CA"))).scalar_one()
    terminos = {t.language: t for t in (await db.execute(
        select(ProgramTerms).where(ProgramTerms.program_id == tech.id))).scalars()}
    assert terminos["en"].version == terminos["es"].version and terminos["en"].published_at is not None
    assert terminos["en"].title == "Authorization and Terms – TECH Clean California"
    assert terminos["en"].body.startswith("I authorize the use of this information")
