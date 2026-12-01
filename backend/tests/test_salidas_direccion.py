"""Salidas de bodega: cada orden trae la dirección de la instalación (pedido del
supervisor, 1 dic 2026), para saber adónde va el material sin abrir la obra."""
from tests.test_field_visits import API, _material_entregado, login, obra  # noqa: F401


async def test_la_salida_trae_la_direccion_de_la_obra(app_client, db, login, obra, active_admin_user):  # noqa: F811
    project = obra["project"]
    project.address_street, project.address_unit = "1234 E Main St", "Spc 176"
    project.address_city, project.address_state, project.address_zip = "Mesa", "AZ", "85201"
    await db.commit()
    admin = await login(active_admin_user.email)
    m = await _material_entregado(app_client, admin, obra["oficina"], obra["tecnico"], project.id)

    r = await app_client.get(f"{API}/warehouse/releases", headers=obra["oficina"])
    assert r.status_code == 200, r.text
    fila = next(o for o in r.json() if o["id"] == m["orden"]["id"])
    assert fila["project_address"] == "1234 E Main St Spc 176, Mesa, AZ 85201"

    # Sin calle ni ciudad, no se inventa nada.
    project.address_street = project.address_unit = project.address_city = None
    project.address_state = project.address_zip = None
    await db.commit()
    lista = (await app_client.get(f"{API}/warehouse/releases", headers=obra["oficina"])).json()
    assert next(o for o in lista if o["id"] == m["orden"]["id"])["project_address"] is None
