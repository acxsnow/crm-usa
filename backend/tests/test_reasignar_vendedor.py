"""Reasignar el vendedor de un expediente (pedido de Mariana, 18 dic 2026):
Mariana abre los expedientes que le pasan los vendedores y luego se los pasa
para que cada uno vea los suyos."""
from sqlalchemy import select

from app.shared.audit_models import AuditEvent
from app.modules.cases.models import Case, CaseStageEvent
from app.modules.users.models import UserStatus
from tests.conftest import _make_role_user
from tests.test_cases_api import _login, _puerta


async def _caso_de_la_admin(app_client):
    admin = await _login(app_client, "admin@acme-demo.com")
    caso = (await app_client.post("/api/v1/cases", json=_puerta(stage_code="new_prospect"), headers=admin)).json()
    return admin, caso


async def test_administracion_pasa_el_expediente_y_el_vendedor_lo_ve(
    app_client, db, active_admin_user, active_salesperson_user, active_admin_staff_user
):
    id_admin, id_vendedor, nombre_vendedor = active_admin_user.id, active_salesperson_user.id, active_salesperson_user.full_name
    admin, caso = await _caso_de_la_admin(app_client)
    vendedor = await _login(app_client, "vendedor@acme-demo.com")
    assert (await app_client.get(f"/api/v1/cases/{caso['id']}", headers=vendedor)).status_code in (403, 404)

    staff = await _login(app_client, "admin-staff@acme-demo.com")
    opciones = await app_client.get(f"/api/v1/cases/{caso['id']}/salesperson-options", headers=staff)
    assert opciones.status_code == 200, opciones.text
    ids = {o["id"] for o in opciones.json()}
    # Puede abrir expedientes: el vendedor y la Administradora; Administración no.
    assert str(active_salesperson_user.id) in ids and str(active_admin_user.id) in ids
    assert opciones.headers["X-Total-Count"] == str(len(ids))

    eventos_antes = (await db.execute(select(CaseStageEvent).where(CaseStageEvent.case_id == caso["id"]))).scalars().all()
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/salesperson",
                             json={"salesperson_id": str(active_salesperson_user.id)}, headers=staff)
    assert r.status_code == 200, r.text
    assert r.json()["assigned_salesperson_id"] == str(active_salesperson_user.id)
    assert r.json()["stage_code"] == "new_prospect"

    # Ahora el vendedor lo ve, en su tablero y abierto.
    assert (await app_client.get(f"/api/v1/cases/{caso['id']}", headers=vendedor)).status_code == 200
    tablero = (await app_client.get("/api/v1/case-board?group=phase", headers=vendedor)).json()
    assert caso["id"] in {t["id"] for c in tablero for t in c["cases"]}
    actual = (await app_client.get(f"/api/v1/cases/{caso['id']}/salesperson", headers=vendedor)).json()
    assert actual["full_name"] == active_salesperson_user.full_name and actual["active"]

    # El historial de etapas no cambia y queda en la auditoría, con el antes y el después.
    db.expire_all()
    eventos = (await db.execute(select(CaseStageEvent).where(CaseStageEvent.case_id == caso["id"]))).scalars().all()
    assert len(eventos) == len(eventos_antes)
    audit = (await db.execute(select(AuditEvent).where(AuditEvent.action == "cases.salesperson_reassigned",
                                                       AuditEvent.entity_id == caso["id"]))).scalar_one()
    assert audit.before_data["assigned_salesperson_id"] == str(id_admin)
    assert audit.after_data == {"assigned_salesperson_id": str(id_vendedor), "name": nombre_vendedor}

    # Y la Administradora ya no lo tiene en «Mi día».
    mios = (await app_client.get("/api/v1/case-board?mine=true", headers=admin)).json()
    assert caso["id"] not in {t["id"] for c in mios for t in c["cases"]}


async def test_el_vendedor_no_reasigna(app_client, active_admin_user, active_salesperson_user):
    _, caso = await _caso_de_la_admin(app_client)
    vendedor = await _login(app_client, "vendedor@acme-demo.com")
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/salesperson",
                             json={"salesperson_id": str(active_salesperson_user.id)}, headers=vendedor)
    assert r.status_code == 403
    assert (await app_client.get(f"/api/v1/cases/{caso['id']}/salesperson-options", headers=vendedor)).status_code == 403


async def test_no_se_pasa_a_quien_no_puede_o_no_esta_activo(
    app_client, db, seeded_org, active_admin_user, active_technician_user, second_org_admin_user
):
    id_admin = active_admin_user.id
    admin, caso = await _caso_de_la_admin(app_client)
    inactivo = await _make_role_user(db, seeded_org, role_code="salesperson", email="v-inactivo@acme-demo.com",
                                     full_name="Vendedor Inactivo")
    inactivo.status = UserStatus.inactive
    await db.commit()
    for quien in (active_technician_user.id, inactivo.id, second_org_admin_user.id):
        r = await app_client.put(f"/api/v1/cases/{caso['id']}/salesperson",
                                 json={"salesperson_id": str(quien)}, headers=admin)
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "salesperson_not_eligible"
    db.expire_all()
    assert (await db.get(Case, caso["id"])).assigned_salesperson_id == id_admin


async def test_otra_organizacion_no_ve_ni_reasigna(app_client, active_admin_user, second_org_admin_user):
    _, caso = await _caso_de_la_admin(app_client)
    otra = await _login(app_client, second_org_admin_user.email)
    assert (await app_client.get(f"/api/v1/cases/{caso['id']}/salesperson-options", headers=otra)).status_code == 404
    r = await app_client.put(f"/api/v1/cases/{caso['id']}/salesperson",
                             json={"salesperson_id": str(second_org_admin_user.id)}, headers=otra)
    assert r.status_code == 404
