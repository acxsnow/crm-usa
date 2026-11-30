"""Revisión del tramo de campo (29 nov 2026)."""
import uuid

import pytest

from app.modules.field_ops import service as field_ops_service
from app.modules.field_ops.models import ChecklistTemplate, ChecklistTemplateItem
from tests.field_helpers import headers_for, ready_to_install_case
from tests.test_cases_intake import firma_png

API = "/api/v1"


@pytest.fixture
def correo(monkeypatch):
    async def fake_send_email(*, to, template, context):
        return True

    monkeypatch.setattr(field_ops_service, "send_email", fake_send_email)


async def _orden(app_client, db, seeded_org, tecnico):
    _, project = await ready_to_install_case(db, seeded_org["org"].id, technician_id=tecnico.id)
    return project, await headers_for(app_client, tecnico.email)


async def test_una_firma_danada_es_400_y_no_se_guarda(app_client, db, seeded_org, active_technician_user):
    project, h = await _orden(app_client, db, seeded_org, active_technician_user)
    base = f"{API}/projects/{project.id}/attestation"
    for mala in ("abcdefghijk", "aaaaaaaaaaaa", "data:image/png;base64,iVBORw0KGgo"):
        r = await app_client.post(f"{base}/technician-sign", json={"signature_base64": mala}, headers=h)
        assert (r.status_code, r.json()["code"]) == (400, "invalid_signature"), (mala, r.text)
    r = await app_client.post(f"{base}/technician-sign", json={"signature_base64": firma_png()}, headers=h)
    assert r.status_code == 200, r.text


async def test_en_una_obra_cancelada_no_se_firma_el_acta(app_client, db, seeded_org, active_technician_user,
                                                         active_admin_user, correo):
    project, h = await _orden(app_client, db, seeded_org, active_technician_user)
    oficina = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/projects/{project.id}/cancel", json={"reason": "El cliente desistió"},
                              headers=oficina)
    assert r.status_code == 200, r.text
    base = f"{API}/projects/{project.id}/attestation"
    r = await app_client.post(f"{base}/technician-sign", json={"signature_base64": firma_png()}, headers=oficina)
    assert (r.status_code, r.json()["code"]) == (409, "project_cancelled")
    r = await app_client.post(f"{base}/customer-sign", json={"signature_base64": firma_png(),
                                                             "customer_name": "Marge"}, headers=oficina)
    assert (r.status_code, r.json()["code"]) == (409, "project_cancelled")


async def test_la_plantilla_aplicada_dos_veces_no_duplica(app_client, db, seeded_org, active_technician_user,
                                                          active_admin_user):
    project, _ = await _orden(app_client, db, seeded_org, active_technician_user)
    plantilla = ChecklistTemplate(organization_id=seeded_org["org"].id, name="Extra")
    db.add(plantilla)
    await db.flush()
    db.add(ChecklistTemplateItem(template_id=plantilla.id, label="Revisar drenaje", sort_order=1))
    await db.commit()
    h = await headers_for(app_client, active_admin_user.email)
    url = f"{API}/projects/{project.id}/checklist/apply-template?template_id={plantilla.id}"
    primera = await app_client.post(url, headers=h)
    assert primera.status_code in (200, 201), primera.text
    segunda = await app_client.post(url, headers=h)
    assert segunda.status_code in (200, 201) and segunda.json() == []


async def test_tarea_no_se_asigna_a_alguien_de_otra_empresa(app_client, db, seeded_org, active_technician_user,
                                                            active_admin_user, second_org_admin_user):
    project, _ = await _orden(app_client, db, seeded_org, active_technician_user)
    h = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/projects/{project.id}/tasks", headers=h,
                              json={"title": "Llevar escalera", "assigned_user_id": str(second_org_admin_user.id)})
    assert (r.status_code, r.json()["code"]) == (404, "user_not_found")
    r = await app_client.post(f"{API}/projects/{project.id}/tasks", headers=h, json={"title": "Llevar escalera"})
    assert r.status_code == 201, r.text
    r = await app_client.patch(f"{API}/tasks/{r.json()['id']}", headers=h, json={"title": None})
    assert r.status_code == 422


async def test_evidencia_con_tarea_de_otra_obra_es_400(app_client, db, seeded_org, active_technician_user):
    from tests.field_helpers import jpeg_bytes

    project, h = await _orden(app_client, db, seeded_org, active_technician_user)
    r = await app_client.post(f"{API}/projects/{project.id}/evidence", headers=h,
                              data={"category": "other", "task_id": str(uuid.uuid4())},
                              files={"file": ("f.jpg", jpeg_bytes(), "image/jpeg")})
    assert (r.status_code, r.json().get("code")) == (400, "task_not_in_project"), r.text
