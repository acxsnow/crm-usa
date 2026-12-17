"""QuickBooks lleva el dinero y el CRM la rentabilidad de cada obra (17 dic 2026).

- El gasto de campo aprobado viaja a QuickBooks como gasto (Purchase) marcado al
  proyecto: material menor y herramienta a la cuenta de materiales, lo demás a
  la de gastos de campo; sale de la tarjeta de la empresa o de la cuenta de
  reembolsos. Lo que no está aprobado no viaja.
- La rentabilidad lee de QuickBooks, línea por línea, lo que Lina marcó al
  proyecto, separado por cuenta (materiales, contratistas, gastos de campo), y
  no cuenta otra vez lo que mandó el CRM.
- Cuentas por pagar y conciliación bancaria se apagan con su interruptor, sin
  borrar datos.
"""
import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.modules.quickbooks import service
from app.modules.quickbooks.models import QuickBooksConnection, QuickBooksLink, QuickBooksRemoteRecord
from app.modules.warehouse.costing import project_actual_costs, quickbooks_costs
from tests.field_helpers import approved_case_with_project, headers_for
from tests.test_finance import _gasto
from tests.test_quickbooks_lina import _drain, _registries, qbo  # noqa: F401  (fixtures)

API = "/api/v1"


@pytest.fixture(autouse=True)
def _purchase_in_fake(qbo):
    qbo.ENTITIES = {**qbo.ENTITIES, "purchase": "Purchase"}
    qbo.store["Purchase"] = {}


async def _cuentas(db, org, **cuentas):
    connection = (await db.execute(select(QuickBooksConnection).where(
        QuickBooksConnection.organization_id == org))).scalar_one()
    valores = {"expense_account_id": "COGS", "contractor_account_id": "CONTRACT",
               "field_expense_account_id": "FIELD", "expense_cash_account_id": "CASH",
               "expense_card_account_id": "CARD", **cuentas}
    for campo, valor in valores.items():
        setattr(connection, campo, valor)
    await db.commit()


async def test_el_gasto_aprobado_viaja_a_quickbooks_marcado_al_proyecto(
        app_client, db, seeded_org, active_technician_user, active_accounting_user, qbo):
    org = seeded_org["org"].id
    await _cuentas(db, org)
    _, project = await approved_case_with_project(db, org, technician_id=active_technician_user.id)
    tecnico = await headers_for(app_client, active_technician_user.email)
    conta = await headers_for(app_client, active_accounting_user.email)

    gasolina = (await _gasto(app_client, tecnico, monto="60.00", project_id=str(project.id))).json()
    material = (await _gasto(app_client, tecnico, monto="35.00", project_id=str(project.id),
                             category="small_materials", payment_method="company_card")).json()
    rechazado = (await _gasto(app_client, tecnico, monto="99.00", project_id=str(project.id))).json()
    await _drain(db)
    assert qbo.posts("Purchase") == []  # por revisar: no viaja

    for gasto, aprobar in ((gasolina, True), (material, True), (rechazado, False)):
        r = await app_client.post(f"{API}/expenses/{gasto['id']}/review", headers=conta, json={"approve": aprobar, "notes": None if aprobar else "Sin recibo"})
        assert r.status_code == 200, r.text
    await _drain(db)

    enviados = qbo.creates("Purchase")
    assert len(enviados) == 2  # el rechazado no viaja
    por_monto = {p["Line"][0]["Amount"]: p for p in enviados}
    proyecto_qbo = (await db.execute(select(QuickBooksLink.qbo_id).where(
        QuickBooksLink.local_entity_type == "project", QuickBooksLink.local_id == str(project.id)))).scalar_one()

    g = por_monto[60.0]
    assert (g["PaymentType"], g["AccountRef"]) == ("Cash", {"value": "CASH"})
    detalle = g["Line"][0]["AccountBasedExpenseLineDetail"]
    assert detalle["AccountRef"] == {"value": "FIELD"}
    assert detalle["CustomerRef"] == {"value": proyecto_qbo} and detalle["BillableStatus"] == "NotBillable"
    assert "Gasolina" in g["Line"][0]["Description"] and "dinero propio" in g["PrivateNote"]

    m = por_monto[35.0]
    assert (m["PaymentType"], m["AccountRef"]) == ("CreditCard", {"value": "CARD"})
    assert m["Line"][0]["AccountBasedExpenseLineDetail"]["AccountRef"] == {"value": "COGS"}

    # Lo que mandó el CRM vuelve por la lectura de QuickBooks, pero no se cuenta
    # dos veces: el gasto ya suma desde el CRM.
    for p in qbo.store["Purchase"].values():
        db.add(QuickBooksRemoteRecord(organization_id=org, entity_type="Purchase", qbo_id=p["Id"],
                                      payload=p))
    await db.commit()
    costos = (await project_actual_costs(db, org, {project.id}))[project.id]
    assert costos["field_expenses"] == Decimal("60.00") and costos["materials"] == Decimal("35.00")


async def test_sin_cuentas_configuradas_el_gasto_no_viaja_y_avisa(
        app_client, db, seeded_org, active_technician_user, active_accounting_user, qbo):
    org = seeded_org["org"].id
    _, project = await approved_case_with_project(db, org, technician_id=active_technician_user.id)
    gasto = (await _gasto(app_client, await headers_for(app_client, active_technician_user.email),
                          project_id=str(project.id))).json()
    conta = await headers_for(app_client, active_accounting_user.email)
    assert (await app_client.post(f"{API}/expenses/{gasto['id']}/review", headers=conta,
                                  json={"approve": True})).status_code == 200
    with pytest.raises(Exception) as error:
        await service.sync_expense_to_qbo(db, organization_id=org, expense_id=gasto["id"])
    assert getattr(error.value, "code", None) == "quickbooks_expense_accounts_missing"
    assert qbo.posts("Purchase") == []


async def test_la_rentabilidad_lee_de_quickbooks_lo_marcado_al_proyecto_por_cuenta(
        db, seeded_org, active_technician_user, qbo):
    org = seeded_org["org"].id
    await _cuentas(db, org)
    _, project = await approved_case_with_project(db, org, technician_id=active_technician_user.id)
    _, otro = await approved_case_with_project(db, org, technician_id=active_technician_user.id)
    db.add_all([
        QuickBooksLink(organization_id=org, local_entity_type="project", local_id=str(project.id),
                       qbo_entity_type="Customer", qbo_id="P1", source_of_truth="crm"),
        QuickBooksLink(organization_id=org, local_entity_type="project", local_id=str(otro.id),
                       qbo_entity_type="Customer", qbo_id="P2", source_of_truth="crm"),
    ])

    def linea(monto, cuenta, proyecto):
        return {"Amount": monto, "DetailType": "AccountBasedExpenseLineDetail",
                "AccountBasedExpenseLineDetail": {"AccountRef": {"value": cuenta},
                                                  "CustomerRef": {"value": proyecto}}}

    # Factura del proveedor de los aires: una línea a cada obra; y la del
    # contratista. Otra cuenta cualquiera cae en «Otro».
    db.add_all([
        QuickBooksRemoteRecord(organization_id=org, entity_type="Bill", qbo_id="B1", payload={
            "TotalAmt": 5300, "Line": [linea(3200.0, "COGS", "P1"), linea(2100.55, "COGS", "P2")]}),
        QuickBooksRemoteRecord(organization_id=org, entity_type="Bill", qbo_id="B2", payload={
            "TotalAmt": 900, "Line": [linea(900, "CONTRACT", "P1")]}),
        QuickBooksRemoteRecord(organization_id=org, entity_type="Purchase", qbo_id="C1", payload={
            "TotalAmt": 45, "Line": [linea(45, "OFFICE", "P1")]}),
        QuickBooksRemoteRecord(organization_id=org, entity_type="Bill", qbo_id="B3", payload={
            "TotalAmt": 700, "Line": [linea(700, "COGS", "OTRO-CLIENTE")]}),
        QuickBooksRemoteRecord(organization_id=org, entity_type="Bill", qbo_id="B4", deleted_at=None, payload={
            "TotalAmt": 10, "Line": [{"DetailType": "SubTotalLineDetail"}]}),
    ])
    await db.commit()

    costos = await quickbooks_costs(db, org, {project.id, otro.id})
    assert costos[project.id] == {"materials": Decimal("3200.00"), "contractor": Decimal("900.00"),
                                  "other": Decimal("45.00")}
    assert costos[otro.id] == {"materials": Decimal("2100.55")}

    reales = (await project_actual_costs(db, org, {project.id}))[project.id]
    assert (reales["materials"], reales["contractor"], reales["other"]) == (
        Decimal("3200.00"), Decimal("900.00"), Decimal("45.00"))


async def test_cuentas_por_pagar_y_conciliacion_se_apagan_sin_borrar(
        app_client, active_admin_user, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "PAYABLES_MODULE_ENABLED", False)
    monkeypatch.setattr(settings, "RECONCILIATION_MODULE_ENABLED", False)
    headers = await headers_for(app_client, active_admin_user.email)

    features = (await app_client.get(f"{API}/auth/me", headers=headers)).json()["features"]
    assert (features["payables"], features["reconciliation"]) == (False, False)
    assert (await app_client.get(f"{API}/payables/invoices", headers=headers)).status_code == 503
    assert (await app_client.get(f"{API}/payables/suppliers", headers=headers)).status_code == 503
    assert (await app_client.get(f"{API}/reconciliation/summary", headers=headers)).status_code == 503
    # Gastos de campo y rentabilidad siguen.
    assert (await app_client.get(f"{API}/expenses", headers=headers)).status_code == 200
    assert (await app_client.get(f"{API}/finance/profitability", headers=headers)).status_code == 200


async def test_la_lectura_de_cambios_entiende_la_respuesta_real_de_intuit_y_los_borrados(
        db, seeded_org, active_technician_user, qbo, monkeypatch):
    """Intuit responde `CDCResponse → QueryResponse → [{entidad: filas}]`
    (comprobado contra la sandbox el 17 dic 2026). Antes el CRM solo entendía
    la forma plana y no traía nada; y lo borrado en QuickBooks seguía contando."""
    from app.modules.quickbooks import client
    from app.modules.quickbooks.models import QuickBooksSyncJob
    from app.workers.quickbooks_tasks import _apply_incoming_job

    async def _process_queue():
        jobs = (await db.execute(select(QuickBooksSyncJob).where(
            QuickBooksSyncJob.direction == "qbo_to_crm", QuickBooksSyncJob.status == "queued",
        ).order_by(QuickBooksSyncJob.created_at))).scalars().all()
        for job in jobs:
            await _apply_incoming_job(db, job)
            job.status = "succeeded"
        await db.commit()

    org = seeded_org["org"].id
    await _cuentas(db, org)
    _, project = await approved_case_with_project(db, org, technician_id=active_technician_user.id)
    db.add(QuickBooksLink(organization_id=org, local_entity_type="project", local_id=str(project.id),
                          qbo_entity_type="Customer", qbo_id="P1", source_of_truth="crm"))
    await db.commit()
    factura = {"Id": "B9", "TotalAmt": 1200, "MetaData": {"LastUpdatedTime": "2026-12-17T10:00:00Z"},
               "Line": [{"Amount": 1200, "DetailType": "AccountBasedExpenseLineDetail",
                         "AccountBasedExpenseLineDetail": {"AccountRef": {"value": "COGS"},
                                                           "CustomerRef": {"value": "P1"}}}]}
    respuestas = [
        {"CDCResponse": [{"QueryResponse": [{"Bill": [factura], "startPosition": 1, "maxResults": 1},
                                            {"Vendor": [{"Id": "V1", "DisplayName": "Ferguson"}]}]}],
         "time": "2026-12-17T10:01:00Z"},
        {"CDCResponse": [{"QueryResponse": [{"Bill": [{"Id": "B9", "status": "Deleted", "domain": "QBO",
                                                       "MetaData": {"LastUpdatedTime": "2026-12-17T11:00:00Z"}}]}]}]},
    ]

    async def fake_cdc(**kwargs):
        return respuestas.pop(0)

    monkeypatch.setattr(client, "change_data_capture", fake_cdc)
    connection = (await db.execute(select(QuickBooksConnection).where(
        QuickBooksConnection.organization_id == org))).scalar_one()

    assert await service.poll_connection_cdc(db, connection) == 2
    await _process_queue()
    assert (await quickbooks_costs(db, org, {project.id}))[project.id] == {"materials": Decimal("1200.00")}

    assert await service.poll_connection_cdc(db, connection) == 1
    await _process_queue()
    assert (await quickbooks_costs(db, org, {project.id}))[project.id] == {}
