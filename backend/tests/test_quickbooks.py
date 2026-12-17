"""Q1 QuickBooks Online connection lifecycle; Intuit is never called in tests."""
import base64
import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.modules.quickbooks import client, crypto, service
from app.modules.quickbooks.models import QuickBooksConnection, QuickBooksSyncJob
from tests.field_helpers import headers_for

API = "/api/v1"


@pytest.fixture(autouse=True)
def qbo_settings(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "QBO_CLIENT_ID", "client-id")
    monkeypatch.setattr(settings, "QBO_CLIENT_SECRET", "client-secret")
    monkeypatch.setattr(settings, "QBO_REDIRECT_URI", "https://api.example.com/api/v1/quickbooks/callback")
    monkeypatch.setattr(settings, "QBO_ENVIRONMENT", "sandbox")
    monkeypatch.setattr(settings, "QBO_WEBHOOK_VERIFIER_TOKEN", "webhook-secret")


async def test_connect_callback_encrypts_tokens_and_is_single_use(app_client, db, seeded_org, active_admin_user, monkeypatch):
    headers = await headers_for(app_client, active_admin_user.email)
    response = await app_client.post(f"{API}/quickbooks/connect", headers=headers)
    assert response.status_code == 200
    assert "client_id=client-id" in response.json()["authorization_url"]
    state = response.json()["authorization_url"].split("state=", 1)[1]

    async def fake_exchange(code):
        assert code == "oauth-code"
        return {"access_token": "access", "refresh_token": "refresh", "expires_in": 3600,
                "x_refresh_token_expires_in": 8640000}

    monkeypatch.setattr(client, "exchange_code", fake_exchange)
    callback = await app_client.get(f"{API}/quickbooks/callback?code=oauth-code&state={state}&realmId=12345")
    # Vuelve a la pantalla de QuickBooks del CRM en vez de mostrar un JSON.
    assert callback.status_code == 303
    assert callback.headers["location"].endswith("/quickbooks?connected=1")

    # The raw values must never be persisted; the service can decrypt them with
    # the server-only key when it needs to call Intuit.
    from sqlalchemy import select
    stored = (await db.execute(select(QuickBooksConnection))).scalar_one()
    assert "access" not in stored.access_token_encrypted
    assert crypto.decrypt(stored.access_token_encrypted) == "access"
    assert crypto.decrypt(stored.refresh_token_encrypted) == "refresh"

    reused = await app_client.get(f"{API}/quickbooks/callback?code=oauth-code&state={state}&realmId=12345")
    assert (reused.status_code, reused.json()["code"]) == (400, "quickbooks_invalid_state")


async def test_status_disconnect_and_isolation(app_client, seeded_org, active_admin_user, active_salesperson_user):
    admin = await headers_for(app_client, active_admin_user.email)
    salesperson = await headers_for(app_client, active_salesperson_user.email)
    status = await app_client.get(f"{API}/quickbooks/status", headers=admin)
    assert status.status_code == 200 and status.json()["connected"] is False
    assert (await app_client.get(f"{API}/quickbooks/status", headers=salesperson)).status_code == 403
    assert (await app_client.post(f"{API}/quickbooks/disconnect", headers=admin)).status_code == 404


async def test_webhook_requires_valid_intuit_signature(app_client, db, seeded_org):
    db.add(QuickBooksConnection(
        organization_id=seeded_org["org"].id, realm_id="webhook-realm", environment="sandbox",
        access_token_encrypted=crypto.encrypt("access"), refresh_token_encrypted=crypto.encrypt("refresh"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
    ))
    await db.commit()
    body = json.dumps({"eventNotifications": []}).encode()
    signature = base64.b64encode(hmac.new(b"webhook-secret", body, hashlib.sha256).digest()).decode()
    good = await app_client.post(f"{API}/quickbooks/webhooks", content=body,
                                 headers={"intuit-signature": signature, "content-type": "application/json"})
    assert good.status_code == 200 and good.json() == {"received": True, "notifications": 0, "queued": 0}
    bad = await app_client.post(f"{API}/quickbooks/webhooks", content=body,
                                headers={"intuit-signature": "bad"})
    assert bad.status_code == 400 and bad.json()["code"] == "invalid_signature"

    event = {"eventNotifications": [{"realmId": "webhook-realm", "dataChangeEvent": {
        "entities": [{"name": "Vendor", "id": "42", "operation": "Create", "lastUpdated": "2026-11-30T13:00:00Z"}]
    }}]}
    body = json.dumps(event).encode()
    signature = base64.b64encode(hmac.new(b"webhook-secret", body, hashlib.sha256).digest()).decode()
    queued = await app_client.post(f"{API}/quickbooks/webhooks", content=body,
                                   headers={"intuit-signature": signature, "content-type": "application/json"})
    assert queued.status_code == 200 and queued.json()["queued"] == 1
    job = (await db.execute(select(QuickBooksSyncJob))).scalar_one()
    assert (job.direction, job.entity_type, job.qbo_id) == ("qbo_to_crm", "Vendor", "42")


async def test_cdc_enqueues_changes_and_advances_cursor(db, seeded_org, monkeypatch):
    connection = QuickBooksConnection(
        organization_id=seeded_org["org"].id, realm_id="cdc-realm", environment="sandbox",
        access_token_encrypted=crypto.encrypt("access"), refresh_token_encrypted=crypto.encrypt("refresh"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
    )
    db.add(connection)
    await db.commit()

    async def fake_token(*args, **kwargs):
        return "access"

    async def fake_cdc(**kwargs):
        assert kwargs["realm_id"] == "cdc-realm"
        assert "Invoice" in kwargs["entities"]
        return {"QueryResponse": {"Invoice": [{
            "Id": "88", "MetaData": {"LastUpdatedTime": "2026-11-30T13:00:00Z"}
        }]}}

    monkeypatch.setattr(service, "access_token", fake_token)
    monkeypatch.setattr(client, "change_data_capture", fake_cdc)
    assert await service.poll_connection_cdc(db, connection) == 1
    job = (await db.execute(select(QuickBooksSyncJob).where(QuickBooksSyncJob.qbo_id == "88"))).scalar_one()
    assert (job.direction, job.entity_type) == ("qbo_to_crm", "Invoice")
    assert connection.cdc_cursor_at is not None


async def test_incoming_job_is_projected_as_read_only_remote_record(db, seeded_org):
    from app.modules.quickbooks.models import QuickBooksRemoteRecord
    from app.workers.quickbooks_tasks import _apply_incoming_job

    db.add(QuickBooksConnection(
        organization_id=seeded_org["org"].id, realm_id="remote-realm", environment="sandbox",
        access_token_encrypted=crypto.encrypt("access"), refresh_token_encrypted=crypto.encrypt("refresh"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
    ))
    job = QuickBooksSyncJob(
        organization_id=seeded_org["org"].id, entity_type="Vendor", direction="qbo_to_crm",
        local_id="12", qbo_id="12", dedupe_key="remote-vendor-12", status="queued",
        next_attempt_at=datetime.now(timezone.utc), payload={"Id": "12", "DisplayName": "Proveedor QBO"},
    )
    db.add(job)
    await db.commit()
    await _apply_incoming_job(db, job)
    record = (await db.execute(select(QuickBooksRemoteRecord))).scalar_one()
    assert record.payload["DisplayName"] == "Proveedor QBO"


async def test_qbo_payment_marks_linked_invoice_paid(db, seeded_org):
    from app.modules.billing.models import DocumentStatus, Invoice, InvoiceKind
    from app.modules.crm.models import Customer
    from app.modules.quickbooks.models import QuickBooksLink
    from app.workers.quickbooks_tasks import _apply_incoming_job

    customer = Customer(organization_id=seeded_org["org"].id, legal_name="Pago QBO")
    db.add(customer)
    await db.flush()
    invoice = Invoice(
        organization_id=seeded_org["org"].id, customer_id=customer.id, kind=InvoiceKind.particular,
        invoice_number="FAC-QBO-1", amount=100, document_status=DocumentStatus.issued,
    )
    db.add(invoice)
    await db.flush()
    db.add(QuickBooksLink(
        organization_id=seeded_org["org"].id, local_entity_type="invoice", local_id=str(invoice.id),
        qbo_entity_type="Invoice", qbo_id="inv-1", source_of_truth="crm",
    ))
    db.add(QuickBooksConnection(
        organization_id=seeded_org["org"].id, realm_id="payment-realm", environment="sandbox",
        access_token_encrypted=crypto.encrypt("access"), refresh_token_encrypted=crypto.encrypt("refresh"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
    ))
    job = QuickBooksSyncJob(
        organization_id=seeded_org["org"].id, entity_type="Payment", direction="qbo_to_crm",
        local_id="payment-1", qbo_id="payment-1", dedupe_key="remote-payment-1", status="queued",
        next_attempt_at=datetime.now(timezone.utc), payload={
            "Id": "payment-1", "TxnDate": "2026-11-30", "Line": [{
                "Amount": 100, "LinkedTxn": [{"TxnId": "inv-1", "TxnType": "Invoice"}],
            }],
        },
    )
    db.add(job)
    await db.commit()
    await _apply_incoming_job(db, job)
    await db.commit()
    refreshed = (await db.execute(select(Invoice).where(Invoice.id == invoice.id))).scalar_one()
    assert refreshed.paid_amount == 100
    payment_link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.local_entity_type == "payment",
        QuickBooksLink.qbo_id == "payment-1",
    ))).scalar_one()
    assert payment_link.source_of_truth == "quickbooks"


async def test_remote_payables_view_is_read_only(app_client, db, seeded_org, active_admin_user):
    from app.modules.quickbooks.models import QuickBooksRemoteRecord

    org_id = seeded_org["org"].id
    db.add_all([
        QuickBooksRemoteRecord(
            organization_id=org_id, entity_type="Vendor", qbo_id="vendor-1",
            payload={"DisplayName": "Proveedor remoto"},
        ),
        QuickBooksRemoteRecord(
            organization_id=org_id, entity_type="Bill", qbo_id="bill-1",
            payload={"VendorRef": {"value": "vendor-1", "name": "Proveedor remoto"},
                     "DocNumber": "B-1", "TxnDate": "2026-11-30", "DueDate": "2026-12-30",
                     "TotalAmt": 125, "Balance": 125},
        ),
    ])
    await db.commit()
    response = await app_client.get("/api/v1/quickbooks/payables",
                                    headers=await headers_for(app_client, active_admin_user.email))
    assert response.status_code == 200
    rows = response.json()
    assert {row["entity_type"] for row in rows} == {"Vendor", "Bill"}
    bill = next(row for row in rows if row["entity_type"] == "Bill")
    assert bill["vendor_name"] == "Proveedor remoto" and bill["balance"] == "125"


async def test_initial_backfill_is_preview_by_default_and_explicitly_queues(db, seeded_org):
    from app.modules.crm.models import Customer

    org_id = seeded_org["org"].id
    db.add(QuickBooksConnection(
        organization_id=org_id, realm_id="backfill-realm", environment="sandbox",
        access_token_encrypted=crypto.encrypt("access"), refresh_token_encrypted=crypto.encrypt("refresh"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
    ))
    db.add(Customer(organization_id=org_id, legal_name="Carga inicial"))
    await db.commit()
    preview = await service.backfill_initial_sync(
        db, organization_id=org_id, entities=["Customer"], since=None, limit=10, execute=False,
    )
    assert preview == {"dry_run": True, "candidates": 1, "queued": 0, "entity_counts": {"Customer": 1}}
    executed = await service.backfill_initial_sync(
        db, organization_id=org_id, entities=["Customer"], since=None, limit=10, execute=True,
    )
    assert executed["dry_run"] is False and executed["queued"] == 1


async def test_delete_webhook_marks_remote_projection_without_api_fetch(db, seeded_org):
    from app.modules.quickbooks.models import QuickBooksRemoteRecord
    from app.workers.quickbooks_tasks import _apply_incoming_job

    org_id = seeded_org["org"].id
    db.add(QuickBooksConnection(
        organization_id=org_id, realm_id="delete-realm", environment="sandbox",
        access_token_encrypted=crypto.encrypt("access"), refresh_token_encrypted=crypto.encrypt("refresh"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
    ))
    record = QuickBooksRemoteRecord(
        organization_id=org_id, entity_type="Vendor", qbo_id="vendor-delete",
        payload={"Id": "vendor-delete", "DisplayName": "Se elimina"},
    )
    job = QuickBooksSyncJob(
        organization_id=org_id, entity_type="Vendor", direction="qbo_to_crm",
        local_id="vendor-delete", qbo_id="vendor-delete", dedupe_key="delete-vendor",
        status="queued", next_attempt_at=datetime.now(timezone.utc),
        payload={"Id": "vendor-delete", "operation": "Delete"},
    )
    db.add_all([record, job])
    await db.commit()
    await _apply_incoming_job(db, job)
    await db.commit()
    assert record.deleted_at is not None


async def test_invoice_payload_uses_description_or_default_item(db, seeded_org, monkeypatch):
    from app.modules.billing.models import DocumentStatus, Invoice, InvoiceKind
    from app.modules.crm.models import Customer
    from app.modules.quickbooks.models import QuickBooksLink

    org_id = seeded_org["org"].id
    customer = Customer(organization_id=org_id, legal_name="Factura payload")
    db.add(customer)
    await db.flush()
    from app.modules.billing.service import build_lines

    invoice = Invoice(
        organization_id=org_id, customer_id=customer.id, kind=InvoiceKind.particular,
        invoice_number="FAC-PAYLOAD", amount=100, document_status=DocumentStatus.issued,
        lines=build_lines([{"description": "Reparación", "quantity": 1, "unit_price": 100}]),
    )
    db.add(invoice)
    db.add(QuickBooksConnection(
        organization_id=org_id, realm_id="payload-realm", environment="sandbox",
        access_token_encrypted=crypto.encrypt("access"), refresh_token_encrypted=crypto.encrypt("refresh"),
        access_token_expires_at=datetime.now(timezone.utc) + timedelta(hours=1), status="active",
    ))
    db.add(QuickBooksLink(
        organization_id=org_id, local_entity_type="customer", local_id=str(customer.id),
        qbo_entity_type="Customer", qbo_id="customer-1", source_of_truth="crm",
    ))
    await db.commit()
    payloads = []

    async def fake_api(method, path, **kwargs):
        if method == "GET":
            return {"Invoice": {"Id": "invoice-1", "SyncToken": str(len(payloads)), "Line": []}}
        payloads.append(kwargs["json"])
        return {"Invoice": {"Id": "invoice-1", "SyncToken": str(len(payloads))}}

    monkeypatch.setattr(client, "api_request", fake_api)
    await service.sync_invoice_to_qbo(db, organization_id=org_id, invoice_id=invoice.id)
    assert payloads[-1]["Line"][0]["DetailType"] == "DescriptionOnly"
    assert "SalesItemLineDetail" not in payloads[-1]["Line"][0]

    connection = (await db.execute(select(QuickBooksConnection))).scalar_one()
    connection.default_item_id = "service-item-1"
    await db.commit()
    await service.sync_invoice_to_qbo(db, organization_id=org_id, invoice_id=invoice.id)
    detail = payloads[-1]["Line"][0]["SalesItemLineDetail"]
    assert payloads[-1]["Line"][0]["DetailType"] == "SalesItemLineDetail"
    assert detail["ItemRef"]["value"] == "service-item-1"


async def test_sync_customer_creates_link_and_is_idempotent_request(app_client, db, active_admin_user, monkeypatch):
    headers = await headers_for(app_client, active_admin_user.email)
    connect = await app_client.post(f"{API}/quickbooks/connect", headers=headers)
    state = connect.json()["authorization_url"].split("state=", 1)[1]

    async def fake_exchange(code):
        return {"access_token": "access", "refresh_token": "refresh", "expires_in": 3600}

    async def fake_api(method, path, **kwargs):
        if method == "GET" and path == "/query":
            return {"QueryResponse": {}}  # no existe en QuickBooks: se crea
        if method == "GET":
            assert path == "/customer/77"
            return {"Customer": {"Id": "77", "SyncToken": "3"}}
        assert method == "POST" and path == "/customer"
        assert kwargs["request_id"]
        if "Id" in kwargs["json"]:
            # Al actualizar usa el SyncToken vigente de QuickBooks, no el guardado.
            assert kwargs["json"]["SyncToken"] == "3"
        return {"Customer": {"Id": "77", "SyncToken": "0"}}

    monkeypatch.setattr(client, "exchange_code", fake_exchange)
    monkeypatch.setattr(client, "api_request", fake_api)
    assert (await app_client.get(f"{API}/quickbooks/callback?code=x&state={state}&realmId=realm")).status_code == 303

    customer = await app_client.post(
        f"{API}/customers",
        headers=headers,
        json={"legal_name": "Cliente QBO", "email": "qbo@example.com", "data_consent_accepted": True},
    )
    assert customer.status_code == 201
    first = await app_client.post(f"{API}/quickbooks/sync/customers/{customer.json()['id']}", headers=headers)
    assert first.status_code == 200 and first.json()["status"] == "succeeded"
    connection = (await db.execute(select(QuickBooksConnection))).scalar_one()
    assert connection.last_synced_at is not None
    second = await app_client.post(f"{API}/quickbooks/sync/customers/{customer.json()['id']}", headers=headers)
    assert second.status_code == 200 and second.json()["status"] == "succeeded"

    from sqlalchemy import func
    from app.modules.quickbooks.models import QuickBooksLink, QuickBooksSyncLog
    assert (await db.execute(select(func.count()).select_from(QuickBooksLink))).scalar_one() == 1
    assert (await db.execute(select(func.count()).select_from(QuickBooksSyncLog))).scalar_one() == 2
    assert (await db.execute(select(func.count()).select_from(QuickBooksSyncJob))).scalar_one() == 1


async def test_q4_legacy_modules_can_be_disabled_without_deleting_code(app_client, active_admin_user, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "ACCOUNTING_MODULE_ENABLED", False)
    monkeypatch.setattr(settings, "BANKFEEDS_MODULE_ENABLED", False)
    headers = await headers_for(app_client, active_admin_user.email)

    profile = await app_client.get(f"{API}/auth/me", headers=headers)
    assert profile.status_code == 200
    assert profile.json()["features"] == {"accounting": False, "bankfeeds": False, "payables": True,
                                          "reconciliation": True}
    assert (await app_client.get(f"{API}/accounting/accounts", headers=headers)).status_code == 503
    assert (await app_client.get(f"{API}/bank-feeds/connections", headers=headers)).status_code == 503
