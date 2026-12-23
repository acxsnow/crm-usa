"""Buscar inspecciones eléctricas (22 dic 2026, pedido de Mariana): un buscador
en su pantalla (`GET /electrical-inspections?q=`) y un grupo en el buscador
general de la barra superior, con el mismo recorte de la pantalla (el técnico,
solo las suyas) y nunca con datos de otra organización."""
from datetime import date, timedelta

import pytest

from app.modules.cases import stages
from app.modules.field_ops import case_hooks
from tests.field_helpers import approved_case_with_project, headers_for

API = "/api/v1"
MANANA = (date.today() + timedelta(days=1)).isoformat()


@pytest.fixture(autouse=True)
def _clean_registries():
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()


async def _independiente(app_client, headers, tecnico_id, label, address, notes=None):
    body = {"technician_user_id": str(tecnico_id) if tecnico_id else None, "scheduled_date": MANANA,
            "label": label, "address": address, "notes": notes}
    r = await app_client.post(f"{API}/electrical-inspections", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


async def _ids(app_client, headers, q, **params):
    r = await app_client.get(f"{API}/electrical-inspections", params={"q": q, **params}, headers=headers)
    assert r.status_code == 200, r.text
    return {i["id"] for i in r.json()}, int(r.headers["x-total-count"])


async def _escenario(app_client, db, seeded_org, adm_user, tecnico, vendedor_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)  # Marge Simpson, 742 Evergreen Terrace
    adm = await headers_for(app_client, adm_user.email)
    r = await app_client.post(f"{API}/cases/{case.id}/electrical-inspections", headers=adm,
                              json={"technician_user_id": str(tecnico.id), "scheduled_date": MANANA})
    assert r.status_code == 201, r.text
    con_expediente = r.json()
    ken = await _independiente(app_client, adm, tecnico.id, "Ken Q Ly", "7103 Bothwell Rd Reseda",
                               notes="Portón_azul 50%")
    # Sin técnico: la agenda el vendedor y el técnico no la ve.
    seeded_org["roles"]["salesperson"].permissions.append(
        seeded_org["permissions"]["electrical_inspections.schedule"])
    await db.commit()
    vendedor = await headers_for(app_client, vendedor_user.email)
    sin_tecnico = await _independiente(app_client, vendedor, None, "Casa López", "55 Oak Ave Sylmar")
    return case, adm, con_expediente, ken, sin_tecnico


async def test_la_pantalla_busca_por_direccion_cliente_expediente_y_tecnico(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, active_salesperson_user):
    case, adm, con_exp, ken, lopez = await _escenario(app_client, db, seeded_org, active_admin_staff_user,
                                                     active_technician_user, active_salesperson_user)
    todas = {con_exp["id"], ken["id"], lopez["id"]}
    assert (await _ids(app_client, adm, ""))[0] == todas
    # Lo que escribió Mariana: el número de la casa.
    assert await _ids(app_client, adm, "7103") == ({ken["id"]}, 1)
    # Cada palabra en cualquier dato y en cualquier orden, sin importar mayúsculas.
    assert (await _ids(app_client, adm, "ly KEN"))[0] == {ken["id"]}
    assert (await _ids(app_client, adm, "bothwell reseda"))[0] == {ken["id"]}
    # Las del expediente: por cliente, dirección y número.
    assert (await _ids(app_client, adm, "simpson"))[0] == {con_exp["id"]}
    assert (await _ids(app_client, adm, "evergreen phoenix"))[0] == {con_exp["id"]}
    assert (await _ids(app_client, adm, case.case_number))[0] == {con_exp["id"]}
    # Por técnico: las dos que tiene asignadas.
    assert (await _ids(app_client, adm, active_technician_user.full_name.split()[0]))[0] == {con_exp["id"], ken["id"]}
    # Por notas, con % y _ tal cual (no son comodines).
    assert (await _ids(app_client, adm, "portón_azul"))[0] == {ken["id"]}
    assert (await _ids(app_client, adm, "50%"))[0] == {ken["id"]}
    assert (await _ids(app_client, adm, "%"))[0] == {ken["id"]}
    assert (await _ids(app_client, adm, "_"))[0] == {ken["id"]}
    assert (await _ids(app_client, adm, "noexiste"))[0] == set()
    # Junto con el estado y por páginas.
    assert (await _ids(app_client, adm, "7103", status="cancelled"))[0] == set()
    pagina, total = await _ids(app_client, adm, "", limit=2)
    assert (len(pagina), total) == (2, 3)
    assert (await app_client.get(f"{API}/electrical-inspections", params={"q": "x" * 101},
                                 headers=adm)).status_code == 422


async def test_el_tecnico_busca_solo_en_las_suyas_y_nada_de_otra_empresa(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, second_org_admin_user,
        active_salesperson_user):
    _, _, con_exp, ken, _ = await _escenario(app_client, db, seeded_org, active_admin_staff_user,
                                             active_technician_user, active_salesperson_user)
    tec = await headers_for(app_client, active_technician_user.email)
    assert (await _ids(app_client, tec, "casa"))[0] == set()  # «Casa López» no es suya
    assert (await _ids(app_client, tec, "ken"))[0] == {ken["id"]}
    ajeno = await headers_for(app_client, second_org_admin_user.email)
    assert (await _ids(app_client, ajeno, "ken"))[0] == set()
    assert (await _ids(app_client, ajeno, active_technician_user.full_name.split()[0]))[0] == set()


async def test_el_buscador_general_las_encuentra(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, second_org_admin_user,
        active_salesperson_user):
    case, adm, con_exp, ken, _ = await _escenario(app_client, db, seeded_org, active_admin_staff_user,
                                                  active_technician_user, active_salesperson_user)

    async def grupo(headers, q):
        r = await app_client.get(f"{API}/search", params={"q": q}, headers=headers)
        assert r.status_code == 200, r.text
        return {g["key"]: g for g in r.json()["groups"]}.get("electrical_inspections")

    g = await grupo(adm, "7103")
    assert g["label"] == "Inspecciones eléctricas"
    assert [(x["id"], x["title"]) for x in g["results"]] == [(ken["id"], "Ken Q Ly")]
    assert "7103 Bothwell Rd Reseda" in g["results"][0]["subtitle"]
    assert g["results"][0]["url"] == "/electrical-inspections?status=all&q=Ken%20Q%20Ly"
    assert g["more_url"] == "/electrical-inspections?status=all&q=7103"
    # La del expediente lleva al número del expediente.
    g = await grupo(adm, "evergreen")
    assert g["results"][0]["title"] == "Marge Simpson"
    assert g["results"][0]["url"] == f"/electrical-inspections?status=all&q={case.case_number}"
    # Mismo recorte que la pantalla, y nada de otra empresa.
    tec = await headers_for(app_client, active_technician_user.email)
    assert await grupo(tec, "casa lópez") is None
    assert [x["id"] for x in (await grupo(tec, "ken"))["results"]] == [ken["id"]]
    assert await grupo(await headers_for(app_client, second_org_admin_user.email), "7103") is None


async def test_sin_tildes_y_el_telefono_como_lo_escriban(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, active_salesperson_user):
    """22 dic 2026: «lopez» encuentra «López» (y al revés) y el teléfono del
    cliente se encuentra por sus números, con o sin paréntesis, guiones o +1."""
    from app.modules.crm.models import Customer

    case, adm, con_exp, ken, lopez = await _escenario(app_client, db, seeded_org, active_admin_staff_user,
                                                     active_technician_user, active_salesperson_user)
    cliente = await db.get(Customer, case.customer_id)
    cliente.legal_name = "Marge Núñez"
    cliente.main_phone = "(818) 403-3776"
    cliente.extra_phones = ["602.555.0199"]
    await db.commit()

    # Tildes: da igual cómo se escriban, en lo guardado o en lo buscado.
    assert (await _ids(app_client, adm, "lopez"))[0] == {lopez["id"]}
    assert (await _ids(app_client, adm, "LÓPEZ"))[0] == {lopez["id"]}
    assert (await _ids(app_client, adm, "nunez"))[0] == {con_exp["id"]}
    assert (await _ids(app_client, adm, "porton"))[0] == {ken["id"]}
    assert (await _ids(app_client, adm, "bóthwell"))[0] == {ken["id"]}
    # Teléfono principal, escrito de varias formas, completo o un pedazo.
    for como in ("8184033776", "818-403-3776", "(818) 403-3776", "(818) 403 3776", "+1 818 403 3776",
                 "818403", "3776"):
        assert (await _ids(app_client, adm, como))[0] == {con_exp["id"]}, como
    # Teléfono adicional.
    assert (await _ids(app_client, adm, "6025550199"))[0] == {con_exp["id"]}
    # Con letras o muy corto no es un teléfono: no trae al cliente por su número.
    assert (await _ids(app_client, adm, "818"))[0] == set()
    assert (await _ids(app_client, adm, "403 bothwell"))[0] == set()

    # El buscador general hace lo mismo con el cliente, su expediente y la inspección.
    r = await app_client.get(f"{API}/search", params={"q": "818 403 3776"}, headers=adm)
    grupos = {g["key"]: g for g in r.json()["groups"]}
    assert [x["title"] for x in grupos["customers"]["results"]] == ["Marge Núñez"]
    assert [x["id"] for x in grupos["electrical_inspections"]["results"]] == [con_exp["id"]]
    assert "cases" in grupos
    r = await app_client.get(f"{API}/search", params={"q": "marge nunez"}, headers=adm)
    assert [x["title"] for x in {g["key"]: g for g in r.json()["groups"]}["customers"]["results"]] == ["Marge Núñez"]


async def test_la_tarjeta_trae_el_telefono_del_cliente(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, active_salesperson_user):
    """Al buscar por teléfono se ve por qué salió, y el técnico puede llamar."""
    from app.modules.crm.models import Customer

    case, adm, con_exp, ken, _ = await _escenario(app_client, db, seeded_org, active_admin_staff_user,
                                                  active_technician_user, active_salesperson_user)
    (await db.get(Customer, case.customer_id)).main_phone = "(818) 403-3776"
    await db.commit()
    r = await app_client.get(f"{API}/electrical-inspections", params={"q": "8184033776"}, headers=adm)
    assert [(i["id"], i["customer_phone"]) for i in r.json()] == [(con_exp["id"], "(818) 403-3776")]
    r = await app_client.get(f"{API}/electrical-inspections", params={"q": "7103"}, headers=adm)
    assert [i["customer_phone"] for i in r.json()] == [None]  # la independiente no tiene cliente
