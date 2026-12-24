"""Corregir nombre y dirección de una inspección eléctrica independiente (pedido
de Mariana, 24 dic 2026): quien la creó o Administración, en cualquier estado,
con el antes y el después en la auditoría. Las de un expediente no: su nombre y
su dirección salen del expediente."""
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from app.modules.cases import stages
from app.modules.field_ops import case_hooks
from app.shared.audit_models import AuditEvent
from tests.field_helpers import approved_case_with_project, headers_for

API = "/api/v1"
MANANA = (date.today() + timedelta(days=1)).isoformat()


@pytest.fixture(autouse=True)
def _clean_registries():
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()


async def _crear(app_client, headers, tecnico_id, label="Casa Pérz", address="123 Mian St"):
    r = await app_client.post(f"{API}/electrical-inspections", headers=headers, json={
        "technician_user_id": str(tecnico_id) if tecnico_id else None, "scheduled_date": MANANA,
        "label": label, "address": address})
    assert r.status_code == 201, r.text
    return r.json()


async def _editar(app_client, headers, ins_id, label="Casa Pérez", address="123 Main St, Phoenix"):
    return await app_client.patch(f"{API}/electrical-inspections/{ins_id}", headers=headers,
                                  json={"label": label, "address": address})


async def _vendedor_agenda(db, seeded_org):
    seeded_org["roles"]["salesperson"].permissions.append(
        seeded_org["permissions"]["electrical_inspections.schedule"])
    await db.commit()


async def test_quien_la_creo_y_administracion_la_corrigen_en_cualquier_estado(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, active_salesperson_user):
    await _vendedor_agenda(db, seeded_org)
    vendedor = await headers_for(app_client, active_salesperson_user.email)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    ins = await _crear(app_client, vendedor, None)
    assert ins["can_edit"] is True  # la creó el vendedor
    r = await _editar(app_client, vendedor, ins["id"])
    assert r.status_code == 200, r.text
    assert (r.json()["independent_label"], r.json()["address"]) == ("Casa Pérez", "123 Main St, Phoenix")

    # Ya hecha: Administración la sigue corrigiendo.
    await app_client.post(f"{API}/electrical-inspections/{ins['id']}/assign", headers=adm,
                          json={"technician_user_id": str(active_technician_user.id)})
    tec = await headers_for(app_client, active_technician_user.email)
    r = await app_client.post(f"{API}/electrical-inspections/{ins['id']}/result", headers=tec,
                              json={"viability": "adequate", "panel_amperage": "100"})
    assert r.status_code == 200 and r.json()["status"] == "done", r.text
    r = await _editar(app_client, adm, ins["id"], label="Casa Pérez Gómez")
    assert r.status_code == 200 and r.json()["independent_label"] == "Casa Pérez Gómez", r.text
    assert r.json()["status"] == "done"  # editar no cambia el estado

    # Cancelada: también.
    otra = await _crear(app_client, adm, active_technician_user.id)
    await app_client.post(f"{API}/electrical-inspections/{otra['id']}/cancel", headers=adm,
                          json={"reason": "El cliente no estaba"})
    assert (await _editar(app_client, adm, otra["id"])).status_code == 200


async def test_el_tecnico_asignado_que_no_la_creo_no_la_corrige(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user):
    adm = await headers_for(app_client, active_admin_staff_user.email)
    ins = await _crear(app_client, adm, active_technician_user.id)
    tec = await headers_for(app_client, active_technician_user.email)
    lista = (await app_client.get(f"{API}/electrical-inspections", headers=tec)).json()
    assert [i["can_edit"] for i in lista if i["id"] == ins["id"]] == [False]
    r = await _editar(app_client, tec, ins["id"])
    assert r.status_code == 403 and r.json()["code"] == "electrical_inspection_edit_forbidden", r.text
    # La que el técnico se agenda a sí mismo sí la corrige.
    propia = await _crear(app_client, tec, None)
    assert propia["can_edit"] is True
    assert (await _editar(app_client, tec, propia["id"])).status_code == 200


async def test_la_de_un_expediente_no_se_edita_aqui(app_client, db, seeded_org, active_admin_staff_user,
                                                    active_technician_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    r = await app_client.post(f"{API}/cases/{case.id}/electrical-inspections", headers=adm,
                              json={"technician_user_id": str(active_technician_user.id), "scheduled_date": MANANA})
    con_expediente = r.json()
    assert con_expediente["can_edit"] is False
    r = await _editar(app_client, adm, con_expediente["id"])
    assert r.status_code == 409 and r.json()["code"] == "electrical_inspection_has_case", r.text


async def test_vacios_no_y_la_auditoria_guarda_antes_y_despues(app_client, db, seeded_org, active_admin_staff_user,
                                                              active_technician_user):
    adm = await headers_for(app_client, active_admin_staff_user.email)
    ins = await _crear(app_client, adm, active_technician_user.id)
    r = await _editar(app_client, adm, ins["id"], label="   ")
    assert r.status_code == 400 and r.json()["code"] == "independent_label_required", r.text
    r = await _editar(app_client, adm, ins["id"], address="")
    assert r.status_code == 400 and r.json()["code"] == "independent_address_required", r.text
    assert (await _editar(app_client, adm, ins["id"])).status_code == 200
    # Guardar lo mismo otra vez no deja un evento vacío.
    assert (await _editar(app_client, adm, ins["id"])).status_code == 200
    eventos = (await db.execute(select(AuditEvent).where(
        AuditEvent.action == "electrical_inspections.edited", AuditEvent.entity_id == ins["id"]))).scalars().all()
    assert len(eventos) == 1
    assert eventos[0].before_data == {"independent_label": "Casa Pérz", "independent_address": "123 Mian St"}
    assert eventos[0].after_data == {"independent_label": "Casa Pérez", "independent_address": "123 Main St, Phoenix"}
    assert eventos[0].actor_user_id == active_admin_staff_user.id
