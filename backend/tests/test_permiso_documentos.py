"""El permiso municipal con documentos (respuestas de Mariana del 20 dic 2026).

Ya no se registra el permiso a mano: se suben el permiso radicado, el formulario
de radicación y el permiso firmado por el inspector. Respuestas:
1. «Vence el» se deja, opcional, con su aviso.
2. Aprobado = cuando el inspector lo pasa (el permiso firmado subido).
3. Varios permisos por obra: los papeles van juntos en las mismas casillas.
4. El rechazo de la ciudad va en una nota de la obra.

Las reglas aceptan el registro viejo **o** los documentos: las obras con permisos
ya registrados no cambian.
"""
import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.modules.cases import service as case_service
from app.modules.cases import stages
from app.modules.field_ops import case_hooks
from app.modules.field_ops.inspections import has_filed_permit
from app.modules.field_ops.models import Project
from app.modules.field_ops.permits import permit_state
from app.shared.errors import InvalidInputError
from tests.field_helpers import approved_case_with_project, headers_for, pdf_bytes, refreshed_case

API = "/api/v1"
HOY = date.today()


@pytest.fixture(autouse=True)
def _clean_registries():
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()


async def _doc(app_client, headers, project_id, categoria):
    return await app_client.post(f"{API}/projects/{project_id}/permit-documents", headers=headers,
                                 data={"category": categoria},
                                 files={"file": ("permiso.pdf", pdf_bytes(), "application/pdf")})


async def _cerrar(db, case):
    return await case_service.transition(db, case=await refreshed_case(db, case), to_stage="closed",
                                         actor_id=uuid.uuid4(), actor_permissions=stages.SYSTEM_ACTOR)


async def test_el_permiso_radicado_mueve_el_expediente_como_antes_el_registro(
        app_client, db, seeded_org, active_admin_staff_user):
    case, project = await approved_case_with_project(db, seeded_org["org"].id)
    project = SimpleNamespace(id=project.id)  # solo el id: `refreshed_case` vence los objetos de la sesión
    h = await headers_for(app_client, active_admin_staff_user.email)
    estado = (await app_client.get(f"{API}/projects/{project.id}/permit-status", headers=h)).json()
    assert (estado["filed"], estado["approved"], estado["has_any"]) == (False, False, False)
    assert await has_filed_permit(db, project.id) is False

    # El formulario de radicación solo no cuenta como radicado.
    assert (await _doc(app_client, h, project.id, "permit_application")).status_code == 201
    assert (await refreshed_case(db, case)).stage_code == "approved"

    r = await _doc(app_client, h, project.id, "permit_filed")
    assert r.status_code == 201, r.text
    # Con PERMIT_FILED_ALLOWS_INSTALL (por defecto) pasa de una vez a «Listo para instalar».
    assert (await refreshed_case(db, case)).stage_code == "ready_to_install"
    estado = (await app_client.get(f"{API}/projects/{project.id}/permit-status", headers=h)).json()
    assert (estado["filed"], estado["approved"], estado["allows_install"]) == (True, False, True)
    # Y deja agendar la inspección municipal.
    assert await has_filed_permit(db, project.id) is True


async def test_aprobado_es_el_permiso_firmado_por_el_inspector(app_client, db, seeded_org, active_admin_staff_user):
    """Respuesta 2: el expediente no se cierra con el radicado; sí con el firmado."""
    case, project = await approved_case_with_project(db, seeded_org["org"].id)
    project = SimpleNamespace(id=project.id)  # solo el id: `refreshed_case` vence los objetos de la sesión
    h = await headers_for(app_client, active_admin_staff_user.email)
    await _doc(app_client, h, project.id, "permit_filed")
    with pytest.raises(InvalidInputError) as error:
        await _cerrar(db, case)
    assert error.value.code == "permit_required_to_close"

    r = await _doc(app_client, h, project.id, "permit_signed")
    assert (r.status_code, r.json()["category"]) == (201, "permit_signed")
    estado = (await app_client.get(f"{API}/projects/{project.id}/permit-status", headers=h)).json()
    assert estado["approved"] is True
    assert (await _cerrar(db, case)).stage_code == "closed"


async def test_borrar_el_firmado_vuelve_a_pedirlo(app_client, db, seeded_org, active_admin_user):
    case, project = await approved_case_with_project(db, seeded_org["org"].id)
    project = SimpleNamespace(id=project.id)  # solo el id: `refreshed_case` vence los objetos de la sesión
    h = await headers_for(app_client, active_admin_user.email)
    firmado = (await _doc(app_client, h, project.id, "permit_signed")).json()
    assert (await app_client.delete(f"{API}/evidence/{firmado['id']}", headers=h)).status_code in (200, 204)
    proyecto = (await db.execute(select(Project).where(Project.id == project.id))).scalar_one()
    assert (await permit_state(db, proyecto, HOY))["approved"] is False


async def test_los_permisos_ya_registrados_siguen_valiendo(app_client, db, seeded_org, active_admin_staff_user):
    """Un permiso registrado a mano y aprobado deja cerrar sin documentos."""
    case, project = await approved_case_with_project(db, seeded_org["org"].id)
    project = SimpleNamespace(id=project.id)  # solo el id: `refreshed_case` vence los objetos de la sesión
    h = await headers_for(app_client, active_admin_staff_user.email)
    r = await app_client.post(f"{API}/projects/{project.id}/permits", headers=h,
                              json={"jurisdiction": "Sylmar", "status": "approved", "approved_on": str(HOY)})
    assert r.status_code == 201, r.text
    estado = (await app_client.get(f"{API}/projects/{project.id}/permit-status", headers=h)).json()
    assert (estado["approved"], estado["legacy_count"], estado["has_documents"]) == (True, 1, False)
    assert (await _cerrar(db, case)).stage_code == "closed"


async def test_solo_los_documentos_del_permiso_y_solo_quien_lleva_el_permiso(
        app_client, db, seeded_org, active_admin_staff_user, active_technician_user):
    _, project = await approved_case_with_project(db, seeded_org["org"].id, technician_id=active_technician_user.id)
    h = await headers_for(app_client, active_admin_staff_user.email)
    r = await _doc(app_client, h, project.id, "facade")
    assert (r.status_code, r.json()["code"]) == (400, "not_a_permit_document")
    tec = await headers_for(app_client, active_technician_user.email)
    assert (await _doc(app_client, tec, project.id, "permit_signed")).status_code == 403
    assert (await app_client.put(f"{API}/projects/{project.id}/permit-expiry", json={"expires_on": str(HOY)},
                                 headers=tec)).status_code == 403


async def test_vence_el_es_opcional_y_avisa(app_client, db, seeded_org, active_admin_staff_user):
    """Respuesta 1: «Vence el» se guarda en la obra, se puede quitar y dispara el aviso una vez."""
    from app.modules.notifications.models import Notification
    from app.modules.notifications.service import daily_alerts

    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    h = await headers_for(app_client, active_admin_staff_user.email)
    vence = HOY + timedelta(days=3)
    r = await app_client.put(f"{API}/projects/{project.id}/permit-expiry", json={"expires_on": str(vence)}, headers=h)
    assert r.status_code == 200, r.text
    assert (r.json()["expires_on"], r.json()["is_expired"]) == (str(vence), False)

    org_id = seeded_org["org"].id
    await daily_alerts(db, org_id)
    await daily_alerts(db, org_id)
    avisos = (await db.execute(select(Notification).where(
        Notification.organization_id == org_id, Notification.event == "permit.expiring",
        Notification.entity_id == str(project.id)))).scalars().all()
    destinatarios = [a.user_id for a in avisos]
    assert active_admin_staff_user.id in destinatarios
    assert len(destinatarios) == len(set(destinatarios)), "un aviso por persona, sin repetir"

    r = await app_client.put(f"{API}/projects/{project.id}/permit-expiry", json={"expires_on": None}, headers=h)
    assert r.json()["expires_on"] is None
