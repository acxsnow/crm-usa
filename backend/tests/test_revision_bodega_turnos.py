"""Revisión de bodega, turnos y notificaciones (29 nov 2026)."""
import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.modules.attendance.service import moved_window
from app.modules.notifications.models import MarketingConsent
from tests.field_helpers import approved_case_with_project, headers_for
from tests.test_campaigns import _clientes
from tests.test_project_budgets import _item, _presupuesto

API = "/api/v1"


async def test_borrar_un_borrador_de_presupuesto_con_renglones(app_client, db, seeded_org, active_admin_user):
    admin = await headers_for(app_client, active_admin_user.email)
    _, project = await approved_case_with_project(db, seeded_org["org"].id)
    tubo = await _item(app_client, admin, "Tubo cobre 1/2", sku="CU-12")
    p = await _presupuesto(app_client, admin, project.id,
                           [{"category": "materials", "item_id": tubo["id"], "quantity": "4"}])
    r = await app_client.delete(f"{API}/warehouse/budgets/{p['id']}", headers=admin)
    assert r.status_code in (200, 204), r.text


async def test_movimiento_con_ubicacion_ajena_o_inventada_es_404(app_client, active_admin_user):
    admin = await headers_for(app_client, active_admin_user.email)
    item = await _item(app_client, admin, "Filtro", sku="FIL-1")
    for campo in ("location_id", "to_location_id"):
        cuerpo = {"item_id": item["id"], "movement_type": "traslado" if campo == "to_location_id" else "entrada",
                  "quantity": "1", "unit_cost": "5", campo: str(uuid.uuid4())}
        r = await app_client.post(f"{API}/warehouse/movements", headers=admin, json=cuerpo)
        assert (r.status_code, r.json()["code"]) == (404, "warehouse_location_not_found"), (campo, r.text)


async def test_un_stop_sin_permiso_previo_queda_y_no_se_reactiva(app_client, db, seeded_org, active_admin_user,
                                                                 monkeypatch):
    from app.modules.notifications import campaigns as svc

    marge, _, _ = await _clientes(db, seeded_org["org"].id)
    admin = await headers_for(app_client, active_admin_user.email)
    monkeypatch.setattr(svc.get_settings(), "MASIV_WEBHOOK_TOKEN", "secreto")
    r = await app_client.post(f"{API}/webhooks/masiv/inbound?token=secreto",
                              json={"from": "+18185550101", "message": "STOP"})
    assert r.status_code == 200, r.text
    # Después la oficina carga el permiso de ese cliente: el STOP manda.
    await app_client.post(f"{API}/campaigns/consents", headers=admin,
                          json={"customer_ids": [str(marge.id)], "source": "Firmó en la visita", "confirm": True})
    permiso = (await db.execute(select(MarketingConsent).where(
        MarketingConsent.organization_id == seeded_org["org"].id))).scalars().one()
    await db.refresh(permiso)
    assert permiso.status == "revoked"
    # Un cuerpo que no es objeto no revienta.
    r = await app_client.post(f"{API}/webhooks/masiv/inbound?token=secreto", json=[1, 2])
    assert r.status_code == 200


def test_copiar_la_semana_conserva_la_hora_local_al_cambiar_de_horario():
    zona = ZoneInfo("America/Los_Angeles")
    a = datetime(2026, 10, 26, 15, 0, tzinfo=timezone.utc)  # 8:00 PDT
    b = datetime(2026, 10, 26, 23, 0, tzinfo=timezone.utc)  # 16:00 PDT
    x, y = moved_window(a, b, timedelta(days=7), zona)
    assert (x.astimezone(zona).hour, y.astimezone(zona).hour) == (8, 16)


async def test_una_declaracion_rechazada_deja_declarar_de_nuevo(db, seeded_org, active_technician_user,
                                                                 active_admin_user):
    from decimal import Decimal

    from app.modules.attendance import overtime
    from app.modules.field_ops.clock import org_today

    org = seeded_org["org"].id
    dia = await org_today(db, org) - timedelta(days=1)
    d = await overtime.declare(db, organization_id=org, user=active_technician_user, work_date=dia,
                               hours=Decimal("3"), notes=None)
    await overtime.review(db, organization_id=org, actor=active_admin_user, declaration_id=uuid.UUID(d["id"]),
                          approve=False, value_amount=None, notes="Fueron 2")
    nueva = await overtime.declare(db, organization_id=org, user=active_technician_user, work_date=dia,
                                   hours=Decimal("2"), notes=None)
    assert nueva["status"] == "pending" and nueva["hours"] == "2.00"
