"""Horario de la visita y choques (cliente, 1 dic 2026): un técnico puede tener
varias obras el mismo día en horarios distintos; si el horario se cruza con otra
obra suya (como responsable o del equipo) la oficina recibe el aviso y confirma.
Las obras sin hora son «Todo el día» y no chocan. Se agenda también en fechas
pasadas, porque a veces la obra se registra tarde."""
from datetime import date, timedelta

from tests.field_helpers import approved_case_with_project, headers_for
from tests.test_varios_tecnicos import _tecnico

API = "/api/v1"
MANANA = (date.today() + timedelta(days=1)).isoformat()


async def _agendar(app_client, headers, project_id, tecnico_id, **extra):
    datos = {"technician_user_id": str(tecnico_id), "scheduled_date": MANANA, **extra}
    return await app_client.patch(f"{API}/projects/{project_id}/schedule", json=datos, headers=headers)


async def test_varias_obras_el_mismo_dia_en_horarios_distintos_no_chocan(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    org = seeded_org["org"].id
    _, a = await approved_case_with_project(db, org)
    _, b = await approved_case_with_project(db, org)
    admin = await headers_for(app_client, active_admin_user.email)
    r = await _agendar(app_client, admin, a.id, active_technician_user.id, start_time="08:00", end_time="11:00")
    assert r.status_code == 200, r.text
    assert (r.json()["scheduled_start_time"], r.json()["scheduled_end_time"]) == ("08:00:00", "11:00:00")
    # Empieza justo cuando termina la otra: no es choque.
    r = await _agendar(app_client, admin, b.id, active_technician_user.id, start_time="11:00", end_time="14:00")
    assert r.status_code == 200, r.text


async def test_un_horario_que_se_cruza_avisa_y_se_agenda_si_la_oficina_confirma(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    org = seeded_org["org"].id
    _, a = await approved_case_with_project(db, org)
    _, b = await approved_case_with_project(db, org)
    admin = await headers_for(app_client, active_admin_user.email)
    assert (await _agendar(app_client, admin, a.id, active_technician_user.id,
                           start_time="09:00", end_time="12:00")).status_code == 200

    choques = (await app_client.post(f"{API}/projects/{b.id}/schedule/conflicts", headers=admin, json={
        "technician_user_id": str(active_technician_user.id), "scheduled_date": MANANA,
        "start_time": "10:00", "end_time": "13:00"})).json()
    assert [(c["project_id"], c["start_time"], c["end_time"]) for c in choques] == [
        (str(a.id), "09:00:00", "12:00:00")]
    assert choques[0]["user_name"] == active_technician_user.full_name

    r = await _agendar(app_client, admin, b.id, active_technician_user.id, start_time="10:00", end_time="13:00")
    assert (r.status_code, r.json()["code"]) == (409, "schedule_conflict")
    assert "09:00" in r.json()["detail"] and "12:00" in r.json()["detail"]
    r = await _agendar(app_client, admin, b.id, active_technician_user.id, start_time="10:00", end_time="13:00",
                       allow_conflicts=True)
    assert r.status_code == 200, r.text

    # El despacho y el calendario marcan las dos en rojo.
    tablero = (await app_client.get(f"{API}/dispatch/board", headers=admin,
                                    params={"date_from": MANANA, "date_to": MANANA})).json()
    fila = next(t for t in tablero["technicians"] if t["id"] == str(active_technician_user.id))
    assert [(j["start_time"], j["conflict"]) for j in fila["jobs"][MANANA]] == [("09:00", True), ("10:00", True)]
    cal = (await app_client.get(f"{API}/warehouse/calendar", headers=admin,
                                params={"date_from": MANANA, "date_to": MANANA})).json()
    assert {s["project_id"]: s["conflict"] for s in cal["scheduled"]} == {str(a.id): True, str(b.id): True}


async def test_el_choque_cuenta_para_el_equipo(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    org = seeded_org["org"].id
    ayudante = await _tecnico(db, seeded_org, "tech2@acme-demo.com", "Terry Technician")
    _, a = await approved_case_with_project(db, org)
    _, b = await approved_case_with_project(db, org)
    admin = await headers_for(app_client, active_admin_user.email)
    # Terry va de ayudante en A y de responsable en B, a la misma hora.
    assert (await _agendar(app_client, admin, a.id, active_technician_user.id, helper_user_ids=[str(ayudante.id)],
                           start_time="08:00", end_time="12:00")).status_code == 200
    r = await _agendar(app_client, admin, b.id, ayudante.id, start_time="09:00")
    assert (r.status_code, r.json()["code"]) == (409, "schedule_conflict")
    assert "Terry Technician" in r.json()["detail"]


async def test_sin_hora_es_todo_el_dia_y_no_choca(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    org = seeded_org["org"].id
    _, a = await approved_case_with_project(db, org)
    _, b = await approved_case_with_project(db, org)
    admin = await headers_for(app_client, active_admin_user.email)
    assert (await _agendar(app_client, admin, a.id, active_technician_user.id)).status_code == 200
    r = await _agendar(app_client, admin, b.id, active_technician_user.id, start_time="08:00")
    assert r.status_code == 200, r.text
    # Sin hora de fin, la visita dura 3 horas.
    assert r.json()["scheduled_end_time"] == "11:00:00"


async def test_mover_de_dia_conserva_el_horario_y_null_lo_quita(
        app_client, db, seeded_org, active_admin_user, active_technician_user):
    _, a = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    assert (await _agendar(app_client, admin, a.id, active_technician_user.id,
                           start_time="14:00", end_time="16:30")).status_code == 200
    otro_dia = (date.today() + timedelta(days=3)).isoformat()
    r = await _agendar(app_client, admin, a.id, active_technician_user.id, scheduled_date=otro_dia)
    assert (r.json()["scheduled_date"], r.json()["scheduled_start_time"]) == (otro_dia, "14:00:00")
    r = await _agendar(app_client, admin, a.id, active_technician_user.id, start_time=None, end_time=None)
    assert (r.json()["scheduled_start_time"], r.json()["scheduled_end_time"]) == (None, None)


async def test_horario_invalido(app_client, db, seeded_org, active_admin_user, active_technician_user):
    _, a = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    r = await _agendar(app_client, admin, a.id, active_technician_user.id, start_time="12:00", end_time="10:00")
    assert (r.status_code, r.json()["code"]) == (400, "schedule_end_before_start")
    r = await _agendar(app_client, admin, a.id, active_technician_user.id, end_time="10:00")
    assert (r.status_code, r.json()["code"]) == (400, "schedule_start_required")


async def test_se_agenda_en_una_fecha_pasada(app_client, db, seeded_org, active_admin_user, active_technician_user):
    _, a = await approved_case_with_project(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    hace_una_semana = (date.today() - timedelta(days=7)).isoformat()
    r = await _agendar(app_client, admin, a.id, active_technician_user.id, scheduled_date=hace_una_semana,
                       start_time="08:00", end_time="12:00")
    assert r.status_code == 200, r.text
    assert r.json()["scheduled_date"] == hace_una_semana
