"""QuickBooks connection endpoints (Q1)."""
import base64
import hashlib
import hmac
import json
from uuid import UUID
from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db, get_organization_id, require_permission
from app.core.config import get_settings
from app.modules.quickbooks import client, service
from app.modules.quickbooks.models import QuickBooksConnection, QuickBooksRemoteRecord
from app.modules.quickbooks.schemas import (QuickBooksBackfillRequest, QuickBooksBackfillResponse,
                                             QuickBooksConnectResponse, QuickBooksMappingSettings,
                                             QuickBooksPayableResponse, QuickBooksRemoteRecordResponse, QuickBooksStatus,
                                             QuickBooksSyncLogResponse)
from app.shared.errors import InvalidInputError
from app.shared.pagination import paginate, pagination_params

router = APIRouter(prefix="/quickbooks", tags=["QuickBooks"])


@router.get("/status", response_model=QuickBooksStatus)
async def status(db: AsyncSession = Depends(get_db), organization_id=Depends(get_organization_id),
                 _user=Depends(require_permission("quickbooks.manage"))):
    connection = await service.get_connection(db, organization_id)
    return QuickBooksStatus(
        configured=client.configured(),
        connected=bool(connection and connection.status == "active"),
        status=connection.status if connection else "disconnected",
        realm_id=connection.realm_id if connection else None,
        environment=connection.environment if connection else None,
        access_token_expires_at=connection.access_token_expires_at if connection else None,
        last_synced_at=connection.last_synced_at if connection else None,
        last_error=connection.last_error if connection else None,
        income_account_id=connection.income_account_id if connection else None,
        expense_account_id=connection.expense_account_id if connection else None,
        tax_code_id=connection.tax_code_id if connection else None,
        deposit_account_id=connection.deposit_account_id if connection else None,
        default_item_id=connection.default_item_id if connection else None,
        equipment_item_id=connection.equipment_item_id if connection else None,
    )


@router.patch("/settings", response_model=QuickBooksMappingSettings)
async def update_settings(payload: QuickBooksMappingSettings, db: AsyncSession = Depends(get_db),
                          organization_id=Depends(get_organization_id),
                          _user=Depends(require_permission("quickbooks.manage"))):
    connection = await service.get_connection(db, organization_id)
    if connection is None:
        raise InvalidInputError("Conecta QuickBooks antes de configurar el mapeo.", code="quickbooks_not_connected")
    for field in ("income_account_id", "expense_account_id", "tax_code_id", "deposit_account_id", "default_item_id",
                  "equipment_item_id"):
        setattr(connection, field, getattr(payload, field))
    await db.commit()
    return payload


@router.post("/backfill", response_model=QuickBooksBackfillResponse)
async def backfill(payload: QuickBooksBackfillRequest, db: AsyncSession = Depends(get_db),
                   organization_id=Depends(get_organization_id),
                   _user=Depends(require_permission("quickbooks.manage"))):
    return await service.backfill_initial_sync(
        db, organization_id=organization_id, entities=payload.entities,
        since=payload.since, limit=payload.limit, execute=payload.execute,
    )


@router.post("/connect", response_model=QuickBooksConnectResponse)
async def connect(db: AsyncSession = Depends(get_db), organization_id=Depends(get_organization_id),
                  current_user=Depends(require_permission("quickbooks.manage"))):
    url, expires_at = await service.begin_connection(db, organization_id=organization_id, user_id=current_user.id)
    return QuickBooksConnectResponse(authorization_url=url, expires_at=expires_at)


@router.get("/callback")
async def callback(code: str | None = None, state: str | None = None, realmId: str | None = Query(None),
                  db: AsyncSession = Depends(get_db)):
    await service.complete_connection(db, code=code or "", state=state or "", realm_id=realmId or "")
    # Intuit trae aquí al navegador de quien conectó: se le devuelve a la
    # pantalla de QuickBooks del CRM en vez de mostrarle un JSON.
    return RedirectResponse(f"{get_settings().FRONTEND_APP_URL.rstrip('/')}/quickbooks?connected=1", status_code=303)


@router.post("/disconnect", response_model=QuickBooksStatus)
async def disconnect(db: AsyncSession = Depends(get_db), organization_id=Depends(get_organization_id),
                     _user=Depends(require_permission("quickbooks.manage"))):
    connection = await service.disconnect(db, organization_id=organization_id)
    return QuickBooksStatus(
        configured=client.configured(), connected=False, status=connection.status,
        realm_id=connection.realm_id, environment=connection.environment,
        access_token_expires_at=connection.access_token_expires_at,
        last_synced_at=connection.last_synced_at, last_error=connection.last_error,
        income_account_id=connection.income_account_id, expense_account_id=connection.expense_account_id,
        tax_code_id=connection.tax_code_id, deposit_account_id=connection.deposit_account_id,
        default_item_id=connection.default_item_id, equipment_item_id=connection.equipment_item_id,
    )


@router.get("/sync-log", response_model=list[QuickBooksSyncLogResponse])
async def sync_log(response: Response, pagination: tuple[int, int] = Depends(pagination_params),
                   db: AsyncSession = Depends(get_db), organization_id=Depends(get_organization_id),
                   _user=Depends(require_permission("quickbooks.manage"))):
    return await paginate(db, service.sync_logs_stmt(organization_id), limit=pagination[0], offset=pagination[1],
                          response=response)


@router.get("/remote-records", response_model=list[QuickBooksRemoteRecordResponse])
async def remote_records(response: Response, entity_type: str | None = Query(None),
                         pagination: tuple[int, int] = Depends(pagination_params),
                         db: AsyncSession = Depends(get_db), organization_id=Depends(get_organization_id),
                         _user=Depends(require_permission("quickbooks.manage"))):
    stmt = select(QuickBooksRemoteRecord).where(
        QuickBooksRemoteRecord.organization_id == organization_id,
    ).order_by(QuickBooksRemoteRecord.updated_at.desc())
    if entity_type:
        stmt = stmt.where(QuickBooksRemoteRecord.entity_type == entity_type)
    return await paginate(db, stmt, limit=pagination[0], offset=pagination[1], response=response)


@router.get("/payables", response_model=list[QuickBooksPayableResponse])
async def payables(response: Response, pagination: tuple[int, int] = Depends(pagination_params),
                   db: AsyncSession = Depends(get_db), organization_id=Depends(get_organization_id),
                   _user=Depends(require_permission("quickbooks.manage"))):
    records = list((await db.execute(select(QuickBooksRemoteRecord).where(
        QuickBooksRemoteRecord.organization_id == organization_id,
        QuickBooksRemoteRecord.entity_type.in_(("Vendor", "Bill", "BillPayment")),
    ).order_by(QuickBooksRemoteRecord.updated_at.desc()))).scalars())
    output = []
    for record in records:
        payload = record.payload or {}
        vendor = payload.get("VendorRef") or payload.get("EntityRef") or {}
        output.append(QuickBooksPayableResponse(
            entity_type=record.entity_type, qbo_id=record.qbo_id,
            vendor_id=str(vendor.get("value")) if vendor.get("value") else None,
            vendor_name=vendor.get("name"), number=payload.get("DocNumber"),
            transaction_date=payload.get("TxnDate") or payload.get("TxnDate"),
            due_date=payload.get("DueDate"),
            total=str(payload["TotalAmt"]) if payload.get("TotalAmt") is not None else None,
            balance=str(payload["Balance"]) if payload.get("Balance") is not None else None,
            status="deleted" if record.deleted_at else ("open" if payload.get("Balance") not in (None, 0, "0") else "paid"),
            deleted=record.deleted_at is not None,
        ))
    limit, offset = pagination
    response.headers["X-Total-Count"] = str(len(output))
    return output[offset:offset + limit]


@router.post("/sync/customers/{customer_id}", response_model=QuickBooksSyncLogResponse)
async def sync_customer(customer_id: UUID, db: AsyncSession = Depends(get_db),
                        organization_id=Depends(get_organization_id),
                        _user=Depends(require_permission("quickbooks.manage"))):
    return await service.sync_customer_to_qbo(
        db, organization_id=organization_id, customer_id=customer_id,
    )


@router.post("/sync/items/{item_id}", response_model=QuickBooksSyncLogResponse)
async def sync_item(item_id: UUID, db: AsyncSession = Depends(get_db),
                    organization_id=Depends(get_organization_id),
                    _user=Depends(require_permission("quickbooks.manage"))):
    return await service.sync_item_to_qbo(db, organization_id=organization_id, item_id=item_id)


@router.post("/sync/invoices/{invoice_id}", response_model=QuickBooksSyncLogResponse)
async def sync_invoice(invoice_id: UUID, db: AsyncSession = Depends(get_db),
                       organization_id=Depends(get_organization_id),
                       _user=Depends(require_permission("quickbooks.manage"))):
    return await service.sync_invoice_to_qbo(db, organization_id=organization_id, invoice_id=invoice_id)


@router.post("/webhooks", status_code=200)
async def webhook(request: Request, db: AsyncSession = Depends(get_db)):
    body = await request.body()
    verifier = get_settings().QBO_WEBHOOK_VERIFIER_TOKEN
    signature = request.headers.get("intuit-signature")
    if not verifier or not signature:
        raise InvalidInputError("Firma de QuickBooks ausente.", code="invalid_signature")
    # Intuit sends the HMAC-SHA256 digest Base64-encoded (not hexadecimal).
    expected = base64.b64encode(hmac.new(verifier.encode(), body, hashlib.sha256).digest()).decode()
    if not hmac.compare_digest(expected, signature):
        raise InvalidInputError("Firma de QuickBooks inválida.", code="invalid_signature")
    try:
        payload = json.loads(body)
    except json.JSONDecodeError:
        raise InvalidInputError("El aviso de QuickBooks no es JSON válido.", code="invalid_webhook") from None
    queued = 0
    for notification in payload.get("eventNotifications", []):
        realm_id = str(notification.get("realmId") or "")
        connection = (await db.execute(select(QuickBooksConnection).where(
            QuickBooksConnection.realm_id == realm_id,
            QuickBooksConnection.status == "active",
        ))).scalar_one_or_none()
        if connection is None:
            continue
        for entity in notification.get("dataChangeEvent", {}).get("entities", []):
            entity_type = str(entity.get("name") or "")
            qbo_id = str(entity.get("id") or "")
            if not entity_type or not qbo_id:
                continue
            dedupe = f"webhook:{realm_id}:{entity_type}:{qbo_id}:{entity.get('lastUpdated') or entity.get('operation') or ''}"
            queued += int(await service.enqueue_incoming_entity(
                db, organization_id=connection.organization_id, entity_type=entity_type,
                qbo_id=qbo_id, dedupe_key=dedupe,
                details={"Id": qbo_id, "operation": entity.get("operation"),
                         "lastUpdated": entity.get("lastUpdated")}, commit=False,
            ))
    await db.commit()
    return {"received": True, "notifications": len(payload.get("eventNotifications", [])), "queued": queued}
