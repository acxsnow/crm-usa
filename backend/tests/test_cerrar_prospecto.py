"""Cerrar un «Nuevo prospecto» con motivo desde el formulario (1 dic 2026).

La puerta se registró por error o el cliente no siguió: el vendedor cierra el
suyo mientras es «Nuevo prospecto» y Administración lo cierra desde la misma
vista. Más adelante, cerrar sigue siendo solo de Administración."""
import pytest

from app.modules.cases import stages
from app.modules.field_ops import case_hooks
from app.shared import events as domain_events
from tests.field_helpers import headers_for
from tests.test_cases_intake import _abrir, _llenar_todo, _tech


@pytest.fixture(autouse=True)
def _clean_registries():
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()
    domain_events.clear_subscribers()


async def _cerrar(app_client, headers, case_id, reason="Se registró por error"):
    return await app_client.post(f"/api/v1/cases/{case_id}/transition",
                                 json={"to_stage": "closed", "reason": reason}, headers=headers)


async def test_el_vendedor_cierra_su_nuevo_prospecto_con_motivo(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]

    sin_motivo = await _cerrar(app_client, headers, caso["id"], reason="  ")
    assert (sin_motivo.status_code, sin_motivo.json()["code"]) == (400, "reason_required")

    r = await _cerrar(app_client, headers, caso["id"])
    assert r.status_code == 200, r.text
    assert r.json()["stage_code"] == "closed"
    assert r.json()["stage_reason"] == "Se registró por error"
    eventos = (await app_client.get(f"/api/v1/cases/{caso['id']}/events", headers=headers)).json()
    assert eventos[-1]["to_stage_code"] == "closed" and eventos[-1]["reason"] == "Se registró por error"


async def test_el_vendedor_no_cierra_el_ajeno_ni_despues_de_enviar(app_client, db, seeded_org, active_salesperson_user):
    from tests.conftest import _make_role_user

    tech = await _tech(db, seeded_org["org"].id)
    await _make_role_user(db, seeded_org, role_code="salesperson", email="vendedor2@acme-demo.com", full_name="Otro")
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    otro = await headers_for(app_client, "vendedor2@acme-demo.com")
    assert (await _cerrar(app_client, otro, caso["id"])).status_code == 404

    await _llenar_todo(app_client, headers, caso["id"])
    assert (await app_client.post(f"/api/v1/cases/{caso['id']}/submit", headers=headers)).status_code == 200
    enviado = await _cerrar(app_client, headers, caso["id"])
    assert (enviado.status_code, enviado.json()["code"]) == (403, "stage_not_allowed_for_role")


async def test_administracion_lo_cierra_desde_el_nuevo_prospecto(app_client, db, seeded_org, active_salesperson_user,
                                                                   active_admin_staff_user):
    tech = await _tech(db, seeded_org["org"].id)
    headers = await headers_for(app_client, "vendedor@acme-demo.com")
    caso = (await _abrir(app_client, headers, tech.id))["case"]
    oficina = await headers_for(app_client, active_admin_staff_user.email)
    r = await _cerrar(app_client, oficina, caso["id"], reason="Duplicado")
    assert r.status_code == 200, r.text
    assert r.json()["stage_code"] == "closed"
