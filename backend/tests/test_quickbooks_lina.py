"""QuickBooks con las reglas de Lina, la contadora (reunión del 16 dic 2026).

- El cliente que ya está en QuickBooks (lo subió Housecall Pro) se enlaza, no
  se duplica.
- El borrador no viaja; la factura viaja al emitirse y se anula allá si se anula
  aquí.
- Con equipo → artículo de equipos (Ventas); sin equipo → servicios. El rebate
  resta.
- La factura lleva la obra como sub-cliente, la dirección y la nota.
- Lo que Lina cambie en QuickBooks no se pisa al volver a mandar.
- El cobro a un programa se le factura al proyecto (con el programa en la
  descripción) y su pago va a la cuenta puente.
- El catálogo de bodega no se sube.

QuickBooks se simula en memoria: Intuit nunca se llama en las pruebas.
"""
import re
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.modules.billing import case_hooks as billing_hooks
from app.modules.cases import stages
from app.modules.crm.models import Customer
from app.modules.field_ops import case_hooks
from app.modules.quickbooks import client, crypto, service
from app.modules.quickbooks.models import QuickBooksConnection, QuickBooksLink, QuickBooksSyncJob
from app.shared import events as domain_events
from app.shared.errors import ExternalServiceError
from tests.field_helpers import headers_for

API = "/api/v1"


@pytest.fixture(autouse=True)
def _registries():
    billing_hooks.register()
    yield
    stages.clear_guards()
    stages.clear_effects()
    case_hooks._reset_for_tests()
    billing_hooks._reset_for_tests()
    domain_events.clear_subscribers()


class FakeQBO:
    """QuickBooks en memoria: clientes, facturas, estimados y pagos."""

    ENTITIES = {"customer": "Customer", "invoice": "Invoice", "estimate": "Estimate", "payment": "Payment"}

    def __init__(self):
        self.store = {name: {} for name in self.ENTITIES.values()}
        self.calls = []
        self._next = 100

    def add(self, entity, **data):
        self._next += 1
        obj = {"Id": str(self._next), "SyncToken": "0", **data}
        self.store[entity][obj["Id"]] = obj
        return obj

    def posts(self, entity):
        return [c for c in self.calls if c[0] == "POST" and c[1] == f"/{entity.lower()}"]

    def creates(self, entity):
        """Los altas (sin Id): una por documento, aunque luego se actualice."""
        return [c[2] for c in self.posts(entity) if "Id" not in c[2]]

    async def api(self, method, path, *, access_token=None, realm_id=None, environment=None,
                  json=None, params=None, request_id=None):
        self.calls.append((method, path, json, params))
        if path == "/query":
            query = params["query"]
            entity = re.search(r"from (\w+)", query).group(1)
            rows = list(self.store[entity].values())
            name = re.search(r"DisplayName = '((?:[^'\\]|\\.)*)'", query)
            email = re.search(r"PrimaryEmailAddr = '((?:[^'\\]|\\.)*)'", query)
            if name:
                wanted = name.group(1).replace("\\'", "'")
                rows = [r for r in rows if r.get("DisplayName") == wanted]
            if email:
                rows = [r for r in rows if (r.get("PrimaryEmailAddr") or {}).get("Address") == email.group(1)]
            return {"QueryResponse": {entity: rows} if rows else {}}
        kind, _, ident = path.strip("/").partition("/")
        entity = self.ENTITIES[kind]
        if method == "GET":
            return {entity: dict(self.store[entity][ident])}
        if params and params.get("operation") == "void":
            obj = self.store[entity][json["Id"]]
            obj.update(voided=True, SyncToken=str(int(obj["SyncToken"]) + 1))
            return {entity: dict(obj)}
        if "Id" in json:
            obj = self.store[entity][json["Id"]]
            assert json["SyncToken"] == obj["SyncToken"], "SyncToken desactualizado"
            obj.update({k: v for k, v in json.items() if k not in ("sparse", "SyncToken")})
            obj["SyncToken"] = str(int(obj["SyncToken"]) + 1)
            return {entity: dict(obj)}
        if entity == "Customer" and any(c.get("DisplayName") == json["DisplayName"]
                                        for c in self.store["Customer"].values()):
            error = ExternalServiceError("QuickBooks rechazó la solicitud.", code="quickbooks_api_error",
                                         params={"status": 400})
            error.status, error.qbo_code, error.qbo_detail = 400, "6240", "Duplicate Name Exists Error"
            raise error
        return {entity: dict(self.add(entity, **json))}


@pytest.fixture
async def qbo(db, seeded_org, monkeypatch):
    fake = FakeQBO()

    async def fake_token(*args, **kwargs):
        return "token"

    monkeypatch.setattr(service, "access_token", fake_token)
    monkeypatch.setattr(client, "api_request", fake.api)
    db.add(QuickBooksConnection(
        organization_id=seeded_org["org"].id, realm_id="realm-lina", environment="sandbox",
        access_token_encrypted=crypto.encrypt("a"), refresh_token_encrypted=crypto.encrypt("r"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
        default_item_id="SRV", equipment_item_id="EQP", deposit_account_id="UF",
    ))
    await db.commit()
    return fake


SYNCERS = {
    "Customer": (service.sync_customer_to_qbo, "customer_id"),
    "Invoice": (service.sync_invoice_to_qbo, "invoice_id"),
    "Quote": (service.sync_quote_to_qbo, "quote_id"),
    "Project": (service.sync_project_to_qbo, "project_id"),
    "Payment": (service.sync_payment_to_qbo, "payment_id"),
    "Expense": (service.sync_expense_to_qbo, "expense_id"),
}


async def _drain(db):
    """Lo que hace el worker con la cola, en el orden en que entró."""
    jobs = list((await db.execute(select(QuickBooksSyncJob).where(
        QuickBooksSyncJob.status == "queued", QuickBooksSyncJob.direction == "crm_to_qbo",
    ).order_by(QuickBooksSyncJob.created_at))).scalars())
    for job in jobs:
        fn, arg = SYNCERS[job.entity_type]
        await fn(db, organization_id=job.organization_id, **{arg: uuid.UUID(job.local_id)})
        job.status = "succeeded"
        await db.commit()


async def _link(db, kind, local_id):
    return (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.local_entity_type == kind, QuickBooksLink.local_id == str(local_id),
    ))).scalar_one_or_none()


# ---------------------------------------------------------------------------
# Clientes
# ---------------------------------------------------------------------------

async def test_el_cliente_que_ya_esta_en_quickbooks_se_enlaza_y_no_se_duplica(db, seeded_org, qbo):
    org = seeded_org["org"].id
    farmacopia = qbo.add("Customer", DisplayName="Farmacopia")
    luke = qbo.add("Customer", DisplayName="Luke S", PrimaryEmailAddr={"Address": "luke@farmacopia.com"})
    por_nombre = Customer(organization_id=org, legal_name="Farmacopia")
    por_correo = Customer(organization_id=org, legal_name="Luke Smith", email="luke@farmacopia.com")
    nuevo = Customer(organization_id=org, legal_name="Mariana: casa 2")
    db.add_all([por_nombre, por_correo, nuevo])
    await db.commit()

    log = await service.sync_customer_to_qbo(db, organization_id=org, customer_id=por_nombre.id)
    assert (log.qbo_id, log.operation) == (farmacopia["Id"], "link")
    log = await service.sync_customer_to_qbo(db, organization_id=org, customer_id=por_correo.id)
    assert (log.qbo_id, log.operation) == (luke["Id"], "link")
    assert qbo.posts("Customer") == []  # ninguno se creó de nuevo

    # El que no existe se crea, con un nombre válido (sin «:», que separa sub-clientes).
    log = await service.sync_customer_to_qbo(db, organization_id=org, customer_id=nuevo.id)
    assert log.operation == "create"
    assert qbo.store["Customer"][log.qbo_id]["DisplayName"] == "Mariana- casa 2"


async def test_el_rechazo_de_quickbooks_guarda_el_motivo(db, seeded_org, qbo, monkeypatch):
    org = seeded_org["org"].id
    customer = Customer(organization_id=org, legal_name="Rechazado")
    db.add(customer)
    await db.commit()

    async def no_lo_encuentra(*args, **kwargs):
        return None  # p. ej. el duplicado está en otra mayúscula

    monkeypatch.setattr(service, "_find_customer", no_lo_encuentra)
    qbo.add("Customer", DisplayName="Rechazado")
    with pytest.raises(ExternalServiceError):
        await service.sync_customer_to_qbo(db, organization_id=org, customer_id=customer.id)
    connection = (await db.execute(select(QuickBooksConnection))).scalar_one()
    assert "6240" in connection.last_error and "Duplicate Name" in connection.last_error


# ---------------------------------------------------------------------------
# Trabajo particular: cotización → factura → pago
# ---------------------------------------------------------------------------

async def _cotizacion_aceptada(app_client, headers, lineas):
    cliente = await app_client.post(f"{API}/customers", headers=headers, json={
        "legal_name": f"Cliente {uuid.uuid4().hex[:6]}", "email": "casa@example.com",
        "billing_address": "9060 Winnetka Ave, Los Angeles, CA 91324", "data_consent_accepted": True,
    })
    assert cliente.status_code == 201, cliente.text
    cot = await app_client.post(f"{API}/billing/quotes", headers=headers, json={
        "customer_id": cliente.json()["id"], "title": "Mini split", "lines": lineas,
    })
    assert cot.status_code == 201, cot.text
    qid = cot.json()["id"]
    assert (await app_client.post(f"{API}/billing/quotes/{qid}/send", headers=headers)).status_code == 200
    aceptada = await app_client.post(f"{API}/billing/quotes/{qid}/accept", headers=headers, json={})
    assert aceptada.status_code == 200, aceptada.text
    return aceptada.json()["invoice"]


async def test_la_factura_viaja_al_emitirse_con_equipo_a_ventas_y_la_obra(
        app_client, db, seeded_org, active_admin_user, qbo):
    headers = await headers_for(app_client, active_admin_user.email)
    factura = await _cotizacion_aceptada(app_client, headers, [
        {"kind": "equipment", "description": "Dual zone mini split 18k", "quantity": 1, "unit_price": 2000},
        {"kind": "labor", "description": "Instalación", "quantity": 1, "unit_price": 750},
        {"kind": "rebate", "description": "LADWP rebate", "quantity": 1, "unit_price": 500},
    ])
    await _drain(db)
    assert qbo.posts("Invoice") == []  # el borrador no viaja
    assert await _link(db, "invoice", factura["id"]) is None

    emitida = await app_client.post(f"{API}/invoices/{factura['id']}/issue", headers=headers, json={})
    assert emitida.status_code == 200, emitida.text
    await _drain(db)
    [enviada] = qbo.creates("Invoice")
    assert enviada["DocNumber"] == emitida.json()["invoice_number"] != "BORRADOR"
    # Trae el aire: toda la factura va al artículo de equipos (Ventas); el rebate resta.
    assert [l["SalesItemLineDetail"]["ItemRef"]["value"] for l in enviada["Line"]] == ["EQP"] * 3
    assert [l["Amount"] for l in enviada["Line"]] == [2000, 750, -500]
    # A nombre de la obra (sub-cliente del cliente), con la nota para Lina.
    obra = qbo.store["Customer"][enviada["CustomerRef"]["value"]]
    assert obra["Job"] is True and obra["ParentRef"]["value"] in qbo.store["Customer"]
    assert enviada["PrivateNote"].startswith("CRM")

    pago = await app_client.post(f"{API}/invoices/{factura['id']}/payments", headers=headers,
                                 json={"amount": "2250", "paid_at": "2026-12-16", "method": "check",
                                       "reference": "CHK 1001"})
    assert pago.status_code == 201, pago.text
    await _drain(db)
    [pago_qbo] = qbo.creates("Payment")
    assert pago_qbo["DepositToAccountRef"] == {"value": "UF"}  # Pagos por depositar
    assert pago_qbo["CustomerRef"] == enviada["CustomerRef"]   # el mismo de la factura
    assert pago_qbo["Line"][0]["LinkedTxn"][0]["TxnType"] == "Invoice"


async def test_solo_mano_de_obra_va_a_servicios(app_client, db, seeded_org, active_admin_user, qbo):
    headers = await headers_for(app_client, active_admin_user.email)
    factura = await _cotizacion_aceptada(app_client, headers, [
        {"kind": "labor", "description": "2 dehumidifier replacement - LABOR ONLY", "quantity": 1, "unit_price": 810},
    ])
    await app_client.post(f"{API}/invoices/{factura['id']}/issue", headers=headers, json={})
    await _drain(db)
    [enviada] = qbo.creates("Invoice")
    assert enviada["Line"][0]["SalesItemLineDetail"]["ItemRef"] == {"value": "SRV"}


async def test_lo_que_lina_cambia_en_quickbooks_no_se_pisa_y_anular_anula(
        app_client, db, seeded_org, active_admin_user, qbo):
    headers = await headers_for(app_client, active_admin_user.email)
    factura = await _cotizacion_aceptada(app_client, headers, [
        {"kind": "service", "description": "Mantenimiento", "quantity": 1, "unit_price": 300},
    ])
    await app_client.post(f"{API}/invoices/{factura['id']}/issue", headers=headers, json={})
    await _drain(db)
    qbo_id = (await _link(db, "invoice", factura["id"])).qbo_id
    # Lina la reclasifica en QuickBooks (otro artículo) y eso sube el SyncToken.
    remota = qbo.store["Invoice"][qbo_id]
    remota["Line"][0]["SalesItemLineDetail"]["ItemRef"] = {"value": "LINA"}
    remota["SyncToken"] = "7"

    cambio = await app_client.patch(f"{API}/invoices/{factura['id']}", headers=headers,
                                    json={"notes": "Cliente pide factura a nombre de la empresa"})
    assert cambio.status_code == 200, cambio.text
    await _drain(db)
    actualizada = qbo.posts("Invoice")[-1][2]
    assert actualizada["Id"] == qbo_id and actualizada["SyncToken"] == "7"
    assert actualizada["Line"][0]["SalesItemLineDetail"]["ItemRef"] == {"value": "LINA"}
    assert "Cliente pide factura" in actualizada["PrivateNote"]

    anulada = await app_client.post(f"{API}/invoices/{factura['id']}/void", headers=headers,
                                    json={"reason": "Se facturó dos veces"})
    assert anulada.status_code == 200, anulada.text
    await _drain(db)
    assert qbo.store["Invoice"][qbo_id].get("voided") is True


async def test_el_catalogo_de_bodega_no_se_sube(db, seeded_org, qbo):
    org = seeded_org["org"].id
    assert await service.enqueue_entity_sync(db, organization_id=org, entity_type="Item",
                                             local_id=uuid.uuid4()) is False
    preview = await service.backfill_initial_sync(db, organization_id=org, entities=["Item"],
                                                  since=None, limit=10, execute=False)
    assert preview["candidates"] == 0


# ---------------------------------------------------------------------------
# Cobro a un programa
# ---------------------------------------------------------------------------

async def test_el_cobro_al_programa_viaja_al_radicarlo_al_proyecto_a_ventas_y_su_pago_a_la_cuenta_puente(
        app_client, db, seeded_org, active_admin_staff_user, active_accounting_user, qbo):
    from tests.test_billing_claims import _crear, _listo_para_cobrar, _programas, _radicar

    org = seeded_org["org"].id
    progs = await _programas(db, org)
    _, project = await _listo_para_cobrar(db, org)
    headers = await headers_for(app_client, active_admin_staff_user.email)
    creado = await _crear(app_client, headers, project.id, progs["TECH"].id)
    assert creado.status_code == 201, creado.text
    await _drain(db)
    assert qbo.posts("Invoice") == []  # por radicar: todavía no se le cobra al programa

    cobro = await _radicar(app_client, headers, creado.json())
    await _drain(db)
    [enviada] = qbo.creates("Invoice")
    # Se factura al proyecto (sub-cliente del dueño de casa) para que el ingreso
    # caiga en la rentabilidad del proyecto; el programa va en la descripción y la nota.
    proyecto = qbo.store["Customer"][enviada["CustomerRef"]["value"]]
    assert proyecto["Job"] is True and proyecto["ParentRef"]["value"] in qbo.store["Customer"]
    assert "TECH Clean California rebate" in enviada["Line"][0]["Description"]
    assert [(l["Amount"], l["SalesItemLineDetail"]["ItemRef"]["value"]) for l in enviada["Line"]] == [(4000, "EQP")]
    assert "TECH Clean California" in enviada["PrivateNote"]

    contabilidad = await headers_for(app_client, active_accounting_user.email)
    pagado = await app_client.post(f"{API}/claims/{cobro['id']}/payment", headers=contabilidad,
                                   json={"amount": 3800, "paid_on": "2026-09-28", "reference": "CHK-889"})
    assert pagado.status_code == 200, pagado.text
    await _drain(db)
    [pago] = qbo.creates("Payment")
    assert (pago["TotalAmt"], pago["Line"][0]["Amount"]) == (3800, 3800)
    assert pago["DepositToAccountRef"] == {"value": "UF"}
    assert pago["CustomerRef"] == enviada["CustomerRef"]

    # El programa ya no se crea como cliente de QuickBooks.
    assert not [c for c in qbo.store["Customer"].values() if c["DisplayName"] == "TECH Clean California"]
