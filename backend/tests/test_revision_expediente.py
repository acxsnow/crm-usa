"""Revisión de clientes, programas y expediente (29 nov 2026)."""
from sqlalchemy import delete

from app.modules.cases.models import CaseTermsAcceptance
from app.modules.crm.models import Customer
from app.modules.programs import engine
from tests.field_helpers import headers_for
from tests.test_cases_intake import _abrir, _clean_registries, _llenar_todo, _tech  # noqa: F401

API = "/api/v1"


async def test_enviar_a_revision_solo_por_enviar(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    h = await headers_for(app_client, active_salesperson_user.email)
    caso = (await _abrir(app_client, h, program_id=tech.id))["case"]
    r = await app_client.post(f"{API}/cases/{caso['id']}/transition", json={"to_stage": "pending_approval"}, headers=h)
    assert (r.status_code, r.json()["code"]) == (409, "use_submit")
    r = await app_client.post(f"{API}/cases/{caso['id']}/substatus", json={"substatus": "pending_review"}, headers=h)
    assert (r.status_code, r.json()["code"]) == (409, "use_submit")


async def test_sin_la_firma_de_los_terminos_no_se_envia(app_client, db, seeded_org, active_salesperson_user):
    tech = await _tech(db, seeded_org["org"].id)
    h = await headers_for(app_client, active_salesperson_user.email)
    caso = (await _abrir(app_client, h, program_id=tech.id))["case"]
    await _llenar_todo(app_client, h, caso["id"])
    await db.execute(delete(CaseTermsAcceptance).where(CaseTermsAcceptance.case_id == caso["id"]))
    await db.commit()
    r = await app_client.post(f"{API}/cases/{caso['id']}/submit", headers=h)
    assert (r.status_code, r.json()["code"]) == (400, "terms_not_signed"), r.text


async def test_expediente_no_toma_cliente_ni_programa_de_otra_empresa(app_client, db, seeded_org, second_org,
                                                                     active_admin_user):
    ajeno = Customer(organization_id=second_org["org"].id, legal_name="De otra empresa")
    db.add(ajeno)
    await db.commit()
    h = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/cases", headers=h, json={"stage_code": "new_prospect",
                                                              "customer_id": str(ajeno.id)})
    assert (r.status_code, r.json()["code"]) == (404, "customer_not_found")
    r = await app_client.post(f"{API}/cases", headers=h, json={"stage_code": "new_prospect", "source": "companycam"})
    assert r.status_code == 422


async def test_la_ficha_del_cliente_no_muestra_expedientes_de_otro_vendedor(
        app_client, db, seeded_org, active_salesperson_user, active_admin_user):
    from app.modules.cases import service as case_service

    org = seeded_org["org"].id
    cliente = Customer(organization_id=org, legal_name="Cliente compartido")
    db.add(cliente)
    await db.flush()
    await case_service.create_case(db, organization_id=org, actor_id=active_admin_user.id, stage_code="new_prospect",
                                   customer_id=cliente.id, assigned_salesperson_id=active_admin_user.id)
    await db.commit()
    hv = await headers_for(app_client, active_salesperson_user.email)
    r = await app_client.get(f"{API}/customers/{cliente.id}/timeline", headers=hv)
    assert r.status_code == 200, r.text
    assert r.json()["cases"] == []
    ha = await headers_for(app_client, active_admin_user.email)
    assert len((await app_client.get(f"{API}/customers/{cliente.id}/timeline", headers=ha)).json()["cases"]) == 1


def test_el_formulario_no_revienta_con_respuestas_raras():
    sel = {"type": "single_select", "options": [{"value": "a", "label": "A"}]}
    multi = {"type": "multi_select", "options": [{"value": "a", "label": "A"}]}
    num = {"type": "decimal", "validation": {"min": 1, "max": 5}}
    texto = {"type": "text"}
    assert engine.validate_value(sel, ["a"]) is not None
    assert engine.validate_value(multi, [{"x": 1}]) is not None
    assert engine.validate_value(num, "NaN") is not None
    assert engine.validate_value(texto, {"a": 1}) is not None
    assert engine.validate_value({"type": "decimal", "validation": {"min": "abc"}}, "3") is None
    assert engine.condition_met({"field": "f", "in": ["a"]}, {"f": {"a": 1}}) is False
    assert engine.condition_met({"field": "f", "in": ["a"]}, {"f": [{"a": 1}]}) is False
    assert engine.condition_met({"field": "f", "in": ["a"]}, {"f": ["a"]}) is True


async def test_cliente_con_telefono_largo_es_422(app_client, active_admin_user):
    h = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/customers", headers=h, json={"legal_name": "X", "main_phone": "1" * 40,
                                                                  "data_consent_accepted": True})
    assert r.status_code == 422
