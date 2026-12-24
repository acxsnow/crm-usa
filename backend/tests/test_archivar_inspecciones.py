"""Archivar inspecciones eléctricas (pedido de Mariana del 24 dic 2026): «es solo
limpiar la lista». Administración archiva cualquier inspección, en cualquier
estado; sale de la lista, de «Todas» y del buscador general; se ve en
«Archivadas» y se desarchiva. No cambia el estado ni el expediente."""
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


async def _ids(app_client, headers, **params):
    r = await app_client.get(f"{API}/electrical-inspections", params=params, headers=headers)
    assert r.status_code == 200, r.text
    return {i["id"] for i in r.json()}


async def test_administracion_archiva_cualquiera_y_sale_de_la_lista(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user):
    case, _ = await approved_case_with_project(db, seeded_org["org"].id)
    adm = await headers_for(app_client, active_admin_staff_user.email)
    tec = await headers_for(app_client, active_technician_user.email)
    con_exp = (await app_client.post(f"{API}/cases/{case.id}/electrical-inspections", headers=adm, json={
        "technician_user_id": str(active_technician_user.id), "scheduled_date": MANANA})).json()
    no_viable = (await app_client.post(f"{API}/electrical-inspections", headers=adm, json={
        "technician_user_id": str(active_technician_user.id), "scheduled_date": MANANA,
        "label": "Casa No Viable", "address": "7650 Balboa Blvd"})).json()
    r = await app_client.post(f"{API}/electrical-inspections/{no_viable['id']}/result", headers=tec,
                              json={"viability": "not_viable", "panel_amperage": "50",
                                    "result_notes": "Ya tiene minisplit de programa"})
    assert r.status_code == 200, r.text

    # Hecha (no viable) y agendada de un expediente: las dos se archivan.
    for ins in (no_viable, con_exp):
        r = await app_client.post(f"{API}/electrical-inspections/{ins['id']}/archive", headers=adm)
        assert r.status_code == 200 and r.json()["archived_at"], r.text
    assert r.json()["status"] == "scheduled"  # archivar no cambia el estado
    todas = await _ids(app_client, adm)
    assert no_viable["id"] not in todas and con_exp["id"] not in todas
    assert no_viable["id"] not in await _ids(app_client, adm, status="done")
    assert await _ids(app_client, adm, archived="true") == {no_viable["id"], con_exp["id"]}
    # Tampoco en el buscador general.
    r = await app_client.get(f"{API}/search", params={"q": "Casa No Viable"}, headers=adm)
    assert r.status_code == 200 and no_viable["id"] not in r.text, r.text
    # El expediente no cambia.
    assert (await app_client.get(f"{API}/cases/{case.id}", headers=adm)).json()["stage_code"] == case.stage_code
    # En la revisión del expediente sigue a la vista (archivar solo limpia la lista).
    r = await app_client.get(f"{API}/cases/{case.id}/electrical-inspections", headers=adm)
    assert con_exp["id"] in {i["id"] for i in r.json()}, r.text
    # Agendar otra con la agendada archivada: el mensaje dice dónde está.
    r = await app_client.post(f"{API}/cases/{case.id}/electrical-inspections", headers=adm, json={
        "technician_user_id": str(active_technician_user.id), "scheduled_date": MANANA})
    assert r.status_code == 409 and "Archivadas" in r.text, r.text

    # Desarchivar la devuelve.
    r = await app_client.post(f"{API}/electrical-inspections/{no_viable['id']}/unarchive", headers=adm)
    assert r.status_code == 200 and r.json()["archived_at"] is None, r.text
    assert no_viable["id"] in await _ids(app_client, adm, status="done")
    acciones = (await db.execute(select(AuditEvent.action).where(
        AuditEvent.entity_id == no_viable["id"], AuditEvent.action.like("electrical_inspections.%archived")))
    ).scalars().all()
    assert sorted(acciones) == ["electrical_inspections.archived", "electrical_inspections.unarchived"]


async def test_solo_administracion_archiva(app_client, db, seeded_org, active_admin_staff_user,
                                           active_technician_user, active_salesperson_user):
    adm = await headers_for(app_client, active_admin_staff_user.email)
    ins = (await app_client.post(f"{API}/electrical-inspections", headers=adm, json={
        "technician_user_id": str(active_technician_user.id), "scheduled_date": MANANA,
        "label": "Casa X", "address": "1 Main St"})).json()
    for usuario in (active_technician_user, active_salesperson_user):
        h = await headers_for(app_client, usuario.email)
        r = await app_client.post(f"{API}/electrical-inspections/{ins['id']}/archive", headers=h)
        assert r.status_code == 403, r.text
    # Archivar dos veces no deja dos eventos.
    for _ in range(2):
        assert (await app_client.post(f"{API}/electrical-inspections/{ins['id']}/archive", headers=adm)).status_code == 200
    n = (await db.execute(select(AuditEvent).where(
        AuditEvent.entity_id == ins["id"], AuditEvent.action == "electrical_inspections.archived"))).scalars().all()
    assert len(n) == 1
