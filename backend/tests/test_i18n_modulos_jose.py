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
