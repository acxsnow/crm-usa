"""El listado de obras muestra el nombre del cliente y se busca por él
(pedido de Administración, 3 dic 2026)."""
from tests.field_helpers import approved_case_with_project, headers_for

API = "/api/v1"


async def test_la_obra_trae_el_nombre_del_cliente_y_se_busca_por_el(
        app_client, db, seeded_org, active_admin_user):
    case, project = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)

    lista = (await app_client.get(f"{API}/projects", headers=admin)).json()
    fila = next(p for p in lista if p["id"] == str(project.id))
    assert fila["customer_name"] == "Marge Simpson"
    assert fila["case_number"] == case.case_number

    detalle = (await app_client.get(f"{API}/projects/{project.id}", headers=admin)).json()
    assert detalle["customer_name"] == "Marge Simpson"

    encontradas = (await app_client.get(f"{API}/projects", headers=admin, params={"q": "simpson"})).json()
    assert [p["id"] for p in encontradas] == [str(project.id)]
    assert (await app_client.get(f"{API}/projects", headers=admin, params={"q": "flanders"})).json() == []
