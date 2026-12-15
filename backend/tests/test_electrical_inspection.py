"""Inspección eléctrica antes de la instalación (cliente, 5 nov 2026)."""
from datetime import date, timedelta

import pytest

from app.modules.cases import stages
from app.modules.field_ops import case_hooks
from tests.field_helpers import approved_case_with_project, headers_for, refreshed_case


@pytest.fixture(autouse=True)
def _clean_registries():
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()


MANANA = (date.today() + timedelta(days=1)).isoformat()


async def _agendar(app_client, headers, case_id, tecnico_id, **extra):
    return await app_client.post(f"/api/v1/cases/{case_id}/electrical-inspections",
                                 json={"technician_user_id": str(tecnico_id), "scheduled_date": MANANA, **extra},
                                 headers=headers)


async def test_administration_schedules_and_the_technician_records_the_result(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    r = await _agendar(app_client, adm, case.id, active_technician_user.id, notes="Llamar antes")
    assert r.status_code == 201, r.text
    ins = r.json()
    assert (ins["status"], ins["technician_name"], ins["case_number"]) == ("scheduled", active_technician_user.full_name,
                                                                           case.case_number)
    # Una abierta a la vez.
    assert (await _agendar(app_client, adm, case.id, active_technician_user.id)).status_code == 409

    tec = await headers_for(app_client, active_technician_user.email)
    mias = (await app_client.get("/api/v1/electrical-inspections", headers=tec)).json()
    assert [i["id"] for i in mias] == [ins["id"]]

    r = await app_client.post(f"/api/v1/electrical-inspections/{ins['id']}/result", headers=tec, json={
        "viability": "adequate", "panel_amperage": "70", "tons": "2.5", "water_heater_eligible": True,
        "induction_eligible": False, "result_notes": "Panel de 70 A, cabe un aire de 2.5 t"})
    assert r.status_code == 200, r.text
    hecho = r.json()
    assert (hecho["status"], hecho["viability_label"], hecho["tons"], hecho["water_heater_eligible"]) == (
        "done", "Adecuada", "2.5", True)
    # No mueve la etapa del expediente.
    assert (await refreshed_case(db, case)).stage_code == "approved"
    lista = (await app_client.get(f"/api/v1/cases/{case.id}/electrical-inspections", headers=adm)).json()
    assert [i["status"] for i in lista] == ["done"]


async def test_not_viable_needs_the_reason(app_client, db, seeded_org, active_admin_staff_user, active_technician_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    ins = (await _agendar(app_client, adm, case.id, active_technician_user.id)).json()
    tec = await headers_for(app_client, active_technician_user.email)
    url = f"/api/v1/electrical-inspections/{ins['id']}/result"
    r = await app_client.post(url, headers=tec, json={"viability": "not_viable"})
    assert r.status_code == 400 and r.json()["code"] == "not_viable_reason_required"
    r = await app_client.post(url, headers=tec, json={"viability": "not_viable", "result_notes": "Panel quemado"})
    assert r.status_code == 200


async def test_rules_of_who_and_when(app_client, db, seeded_org, active_admin_staff_user, active_technician_user,
                                     active_salesperson_user, second_org_admin_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    vendedor = await headers_for(app_client, active_salesperson_user.email)
    # El vendedor no agenda ni ve la lista.
    assert (await _agendar(app_client, vendedor, case.id, active_technician_user.id)).status_code == 403
    assert (await app_client.get("/api/v1/electrical-inspections", headers=vendedor)).status_code == 403
    # Las inspecciones también pueden registrarse con fecha histórica.
    r = await _agendar(app_client, adm, case.id, active_technician_user.id,
                       scheduled_date=(date.today() - timedelta(days=1)).isoformat())
    assert r.status_code == 201, r.text
    ins_pasada = r.json()
    assert ins_pasada["scheduled_date"] == (date.today() - timedelta(days=1)).isoformat()
    assert (await app_client.post(f"/api/v1/electrical-inspections/{ins_pasada['id']}/cancel",
                                  headers=adm, json={"reason": "Prueba de fecha histórica"})).status_code == 200
    r = await _agendar(app_client, adm, case.id, active_salesperson_user.id)
    assert r.status_code == 400 and r.json()["code"] == "user_cannot_install"
    ins = (await _agendar(app_client, adm, case.id, active_technician_user.id)).json()
    # Otra organización no la ve.
    ajeno = await headers_for(app_client, second_org_admin_user.email)
    assert (await app_client.get(f"/api/v1/electrical-inspections/{ins['id']}", headers=ajeno)).status_code == 404
    # Cancelar pide motivo y libera para agendar otra.
    url = f"/api/v1/electrical-inspections/{ins['id']}/cancel"
    assert (await app_client.post(url, headers=adm, json={"reason": "x"})).status_code == 400
    assert (await app_client.post(url, headers=adm, json={"reason": "El cliente no estaba"})).status_code == 200
    assert (await _agendar(app_client, adm, case.id, active_technician_user.id)).status_code == 201


async def test_another_technician_cannot_record_the_result(app_client, db, seeded_org, active_admin_staff_user,
                                                           active_technician_user):
    from tests.conftest import _make_role_user

    otro = await _make_role_user(db, seeded_org, role_code="field_technician", email="otro.tec@acme-demo.com",
                                 full_name="Otro Técnico")
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    ins = (await _agendar(app_client, adm, case.id, active_technician_user.id)).json()
    tec2 = await headers_for(app_client, otro.email)
    r = await app_client.post(f"/api/v1/electrical-inspections/{ins['id']}/result", headers=tec2,
                              json={"viability": "adequate"})
    assert r.status_code == 403
    assert (await app_client.get(f"/api/v1/electrical-inspections/{ins['id']}", headers=tec2)).status_code == 403


async def test_no_requiere_inspeccion_sale_de_por_hacer(app_client, db, seeded_org, active_admin_staff_user,
                                                        active_technician_user):
    """1 dic 2026: la casa no necesita la visita; queda en el historial."""
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    ins = (await _agendar(app_client, adm, case.id, active_technician_user.id)).json()
    url = f"/api/v1/electrical-inspections/{ins['id']}/not-required"

    tec = await headers_for(app_client, active_technician_user.email)
    assert (await app_client.post(url, json={}, headers=tec)).status_code == 403

    r = await app_client.post(url, json={"reason": "Panel nuevo de 200 A"}, headers=adm)
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["cancel_reason"]) == ("not_required", "Panel nuevo de 200 A")
    por_hacer = (await app_client.get("/api/v1/electrical-inspections?status=scheduled", headers=adm)).json()
    assert ins["id"] not in [i["id"] for i in por_hacer]
    # Ya no está agendada: no se repite ni se le registra resultado.
    assert (await app_client.post(url, json={}, headers=adm)).status_code == 409
    # Se puede agendar otra si después sí hace falta.
    assert (await _agendar(app_client, adm, case.id, active_technician_user.id)).status_code == 201


async def _independiente(app_client, headers, tecnico_id, **extra):
    body = {"technician_user_id": str(tecnico_id), "scheduled_date": MANANA, "label": "Casa Pérez",
            "address": "123 Main St, Phoenix", **extra}
    return await app_client.post("/api/v1/electrical-inspections", json=body, headers=headers)


async def test_independent_inspection_lifecycle(app_client, db, seeded_org, active_admin_staff_user,
                                                active_technician_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    con_expediente = (await _agendar(app_client, adm, case.id, active_technician_user.id)).json()
    r = await _independiente(app_client, adm, active_technician_user.id, notes="Portón azul")
    assert r.status_code == 201, r.text
    a = r.json()
    assert (a["case_id"], a["case_number"], a["independent_label"], a["address"], a["status"]) == (
        None, None, "Casa Pérez", "123 Main St, Phoenix", "scheduled")
    # Dos independientes a la vez no chocan (no rige la regla de «una abierta»).
    b = (await _independiente(app_client, adm, active_technician_user.id, label="Casa López")).json()
    lista = (await app_client.get("/api/v1/electrical-inspections", headers=adm)).json()
    assert {i["id"] for i in lista} == {con_expediente["id"], a["id"], b["id"]}
    # Registrar resultado y cancelar.
    tec = await headers_for(app_client, active_technician_user.email)
    r = await app_client.post(f"/api/v1/electrical-inspections/{a['id']}/result", headers=tec,
                              json={"viability": "adequate", "panel_amperage": "100"})
    assert r.status_code == 200 and r.json()["status"] == "done" and r.json()["case_id"] is None
    r = await app_client.post(f"/api/v1/electrical-inspections/{b['id']}/cancel", headers=adm,
                              json={"reason": "El cliente no estaba"})
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
    assert (await app_client.get(f"/api/v1/electrical-inspections/{a['id']}", headers=adm)).status_code == 200


async def test_independent_inspection_validation_and_isolation(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, active_salesperson_user,
        second_org_admin_user):
    adm = await headers_for(app_client, active_admin_staff_user.email)
    r = await _independiente(app_client, adm, active_technician_user.id, label="   ")
    assert r.status_code == 400 and r.json()["code"] == "independent_label_required"
    r = await _independiente(app_client, adm, active_technician_user.id, address="  ")
    assert r.status_code == 400 and r.json()["code"] == "independent_address_required"
    vendedor = await headers_for(app_client, active_salesperson_user.email)
    assert (await _independiente(app_client, vendedor, active_technician_user.id)).status_code == 403
    ins = (await _independiente(app_client, adm, active_technician_user.id)).json()
    ajeno = await headers_for(app_client, second_org_admin_user.email)
    assert (await app_client.get(f"/api/v1/electrical-inspections/{ins['id']}", headers=ajeno)).status_code == 404
    assert ins["id"] not in {i["id"] for i in (await app_client.get("/api/v1/electrical-inspections",
                                                                   headers=ajeno)).json()}


async def test_salesperson_schedules_without_technician_and_dispatch_assigns(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user, active_salesperson_user):
    """El vendedor con `electrical_inspections.schedule` agenda sin técnico; despacho
    lo asigna y ese técnico registra el resultado (15 dic 2026)."""
    # Mateo le dio el permiso al vendedor por la pantalla de Roles/permisos.
    seeded_org["roles"]["salesperson"].permissions.append(
        seeded_org["permissions"]["electrical_inspections.schedule"])
    await db.commit()
    vendedor = await headers_for(app_client, active_salesperson_user.email)

    r = await app_client.post("/api/v1/electrical-inspections", headers=vendedor, json={
        "scheduled_date": MANANA, "label": "Casa Ruiz", "address": "9 Oak St, Mesa"})
    assert r.status_code == 201, r.text
    ins = r.json()
    assert (ins["status"], ins["technician_user_id"], ins["technician_name"]) == ("scheduled", None, None)
    # El vendedor ve la que agendó.
    assert ins["id"] in {i["id"] for i in (await app_client.get("/api/v1/electrical-inspections",
                                                               headers=vendedor)).json()}
    # Pero no registra el resultado.
    url = f"/api/v1/electrical-inspections/{ins['id']}/result"
    assert (await app_client.post(url, headers=vendedor, json={"viability": "adequate"})).status_code == 403

    adm = await headers_for(app_client, active_admin_staff_user.email)
    asignar = f"/api/v1/electrical-inspections/{ins['id']}/assign"
    # No se puede asignar a quien no instala (el propio vendedor).
    r = await app_client.post(asignar, headers=adm, json={"technician_user_id": str(active_salesperson_user.id)})
    assert r.status_code == 400 and r.json()["code"] == "user_cannot_install"
    # Despacho asigna al técnico.
    r = await app_client.post(asignar, headers=adm, json={"technician_user_id": str(active_technician_user.id)})
    assert r.status_code == 200 and r.json()["technician_user_id"] == str(active_technician_user.id)
    # Y el técnico asignado ya registra el resultado.
    tec = await headers_for(app_client, active_technician_user.email)
    r = await app_client.post(url, headers=tec, json={"viability": "adequate", "panel_amperage": "100"})
    assert r.status_code == 200 and r.json()["status"] == "done"
