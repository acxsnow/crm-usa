"""Connection lifecycle and synchronization bookkeeping for QuickBooks."""
import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.modules.quickbooks import client, crypto
from app.modules.quickbooks.models import (QuickBooksConnection, QuickBooksLink, QuickBooksOAuthState,
                                           QuickBooksRemoteRecord, QuickBooksSyncJob, QuickBooksSyncLog)
from app.modules.crm.models import Customer
from app.modules.billing.models import Invoice, InvoicePayment, Quote
from app.modules.field_ops.models import Project
from app.modules.warehouse.models import WarehouseItem
from app.shared.datetime_utils import as_utc
from app.shared.errors import ConflictError, InvalidInputError, NotFoundError


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def begin_connection(db: AsyncSession, *, organization_id, user_id) -> tuple[str, datetime]:
    if not client.configured():
        raise InvalidInputError(
            "QuickBooks no está configurado: el administrador debe completar las credenciales de Intuit.",
            code="quickbooks_not_configured",
        )
    raw_state = secrets.token_urlsafe(32)
    expires_at = _now() + timedelta(minutes=10)
    db.add(QuickBooksOAuthState(
        organization_id=organization_id,
        user_id=user_id,
        state_hash=hashlib.sha256(raw_state.encode()).hexdigest(),
        expires_at=expires_at,
    ))
    await db.commit()
    return client.authorization_url(raw_state), expires_at


async def complete_connection(db: AsyncSession, *, code: str, state: str, realm_id: str) -> QuickBooksConnection:
    if not code or not state or not realm_id:
        raise InvalidInputError("La respuesta de QuickBooks está incompleta.", code="quickbooks_oauth_incomplete")
    state_hash = hashlib.sha256(state.encode()).hexdigest()
    result = await db.execute(select(QuickBooksOAuthState).where(
        QuickBooksOAuthState.state_hash == state_hash,
        QuickBooksOAuthState.used_at.is_(None),
        QuickBooksOAuthState.expires_at > _now(),
    ))
    oauth_state = result.scalar_one_or_none()
    if oauth_state is None:
        raise InvalidInputError("La conexión de QuickBooks ya venció o no es válida.", code="quickbooks_invalid_state")

    token = await client.exchange_code(code)
    access_token = token.get("access_token")
    refresh_token = token.get("refresh_token")
    if not access_token or not refresh_token:
        raise InvalidInputError("Intuit no devolvió los tokens de QuickBooks.", code="quickbooks_oauth_incomplete")

    result = await db.execute(select(QuickBooksConnection).where(
        QuickBooksConnection.organization_id == oauth_state.organization_id,
    ))
    connection = result.scalar_one_or_none()
    if connection is None:
        connection = QuickBooksConnection(
            organization_id=oauth_state.organization_id,
            realm_id=realm_id,
            environment=get_settings().QBO_ENVIRONMENT,
            access_token_encrypted=crypto.encrypt(access_token),
            refresh_token_encrypted=crypto.encrypt(refresh_token),
            access_token_expires_at=client.token_expiry(token.get("expires_in")),
            refresh_token_expires_at=client.token_expiry(token.get("x_refresh_token_expires_in", 8_640_000)),
            status="active",
            connected_by_user_id=oauth_state.user_id,
        )
        db.add(connection)
    else:
        connection.realm_id = realm_id
        connection.environment = get_settings().QBO_ENVIRONMENT
        connection.access_token_encrypted = crypto.encrypt(access_token)
        connection.refresh_token_encrypted = crypto.encrypt(refresh_token)
        connection.access_token_expires_at = client.token_expiry(token.get("expires_in"))
        connection.refresh_token_expires_at = client.token_expiry(token.get("x_refresh_token_expires_in", 8_640_000))
        connection.status = "active"
        connection.last_error = None
        connection.connected_by_user_id = oauth_state.user_id
    oauth_state.used_at = _now()
    await db.commit()
    await db.refresh(connection)
    return connection


async def get_connection(db: AsyncSession, organization_id) -> QuickBooksConnection | None:
    result = await db.execute(select(QuickBooksConnection).where(QuickBooksConnection.organization_id == organization_id))
    return result.scalar_one_or_none()


async def disconnect(db: AsyncSession, *, organization_id) -> QuickBooksConnection:
    connection = await get_connection(db, organization_id)
    if connection is None:
        raise NotFoundError("No hay una conexión de QuickBooks.", code="quickbooks_not_connected")
    connection.status = "disconnected"
    connection.last_error = None
    await db.commit()
    await db.refresh(connection)
    return connection


async def list_sync_logs(db: AsyncSession, *, organization_id, limit: int = 50) -> list[QuickBooksSyncLog]:
    result = await db.execute(select(QuickBooksSyncLog).where(
        QuickBooksSyncLog.organization_id == organization_id,
    ).order_by(desc(QuickBooksSyncLog.created_at)).limit(limit))
    return list(result.scalars())


def sync_logs_stmt(organization_id):
    return select(QuickBooksSyncLog).where(
        QuickBooksSyncLog.organization_id == organization_id,
    ).order_by(desc(QuickBooksSyncLog.created_at))


async def access_token(db: AsyncSession, connection: QuickBooksConnection) -> str:
    """Return a usable access token and rotate it when it is near expiry."""
    if connection.status != "active":
        raise InvalidInputError("La conexión de QuickBooks no está activa.", code="quickbooks_not_connected")
    if as_utc(connection.access_token_expires_at) > _now() + timedelta(seconds=120):
        return crypto.decrypt(connection.access_token_encrypted)
    token = await client.refresh_token(crypto.decrypt(connection.refresh_token_encrypted))
    new_access = token.get("access_token")
    new_refresh = token.get("refresh_token")
    if not new_access or not new_refresh:
        connection.status = "needs_reconnect"
        connection.last_error = "Intuit no devolvió un token de renovación completo."
        await db.commit()
        raise InvalidInputError("La conexión de QuickBooks necesita reconectarse.", code="quickbooks_reconnect_required")
    connection.access_token_encrypted = crypto.encrypt(new_access)
    connection.refresh_token_encrypted = crypto.encrypt(new_refresh)
    connection.access_token_expires_at = client.token_expiry(token.get("expires_in"))
    connection.refresh_token_expires_at = client.token_expiry(token.get("x_refresh_token_expires_in", 8_640_000))
    connection.last_error = None
    await db.commit()
    return new_access


def _customer_payload(customer: Customer) -> dict:
    payload = {"DisplayName": customer.legal_name}
    if customer.main_phone:
        payload["PrimaryPhone"] = {"FreeFormNumber": customer.main_phone}
    if customer.email:
        payload["PrimaryEmailAddr"] = {"Address": customer.email}
    if customer.billing_address:
        payload["BillAddr"] = {"Line1": customer.billing_address}
    return payload


async def sync_customer_to_qbo(db: AsyncSession, *, organization_id, customer_id, request_id: str | None = None) -> QuickBooksSyncLog:
    """Create/update one CRM customer in QBO using an idempotent request id."""
    customer = (await db.execute(select(Customer).where(
        Customer.id == customer_id, Customer.organization_id == organization_id,
    ))).scalar_one_or_none()
    if customer is None:
        raise NotFoundError("El cliente no existe.", code="customer_not_found")
    connection = await get_connection(db, organization_id)
    if connection is None or connection.status != "active":
        raise InvalidInputError("Conecta QuickBooks antes de sincronizar clientes.", code="quickbooks_not_connected")
    link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == "customer",
        QuickBooksLink.local_id == str(customer.id),
    ))).scalar_one_or_none()
    request_id = request_id or str(uuid.uuid5(uuid.NAMESPACE_URL, f"crm-usa:qbo:customer:{customer.id}:{customer.updated_at.isoformat()}"))
    operation = "update" if link else "create"
    log = QuickBooksSyncLog(
        organization_id=organization_id, direction="crm_to_qbo", entity_type="Customer",
        local_id=str(customer.id), qbo_id=link.qbo_id if link else None,
        operation=operation, status="running", idempotency_key=request_id, request_id=request_id,
    )
    db.add(log)
    await db.flush()
    try:
        token = await access_token(db, connection)
        payload = _customer_payload(customer)
        if link:
            payload.update({"Id": link.qbo_id, "SyncToken": link.sync_token or "0", "sparse": True})
        response = await client.api_request(
            "POST", "/customer", access_token=token, realm_id=connection.realm_id,
            environment=connection.environment, json=payload, request_id=request_id,
        )
        remote = response.get("Customer", response)
        remote_id = str(remote.get("Id")) if remote.get("Id") is not None else None
        if not remote_id:
            raise InvalidInputError("QuickBooks no devolvió el identificador del cliente.", code="quickbooks_invalid_response")
        if link is None:
            link = QuickBooksLink(
                organization_id=organization_id, local_entity_type="customer", local_id=str(customer.id),
                qbo_entity_type="Customer", qbo_id=remote_id, source_of_truth="crm",
            )
            db.add(link)
        link.qbo_id = remote_id
        link.sync_token = str(remote.get("SyncToken")) if remote.get("SyncToken") is not None else link.sync_token
        link.last_synced_at = _now()
        log.qbo_id = remote_id
        log.status = "succeeded"
        connection.last_error = None
        connection.last_synced_at = _now()
        await db.commit()
        await db.refresh(log)
        return log
    except Exception as exc:
        log.status = "failed"
        log.error_code = getattr(exc, "code", "quickbooks_sync_error")
        log.error_message = str(exc)[:500]
        connection.last_error = log.error_message
        await db.commit()
        raise


async def _sync_remote_entity(db: AsyncSession, *, organization_id, local_entity_type: str, local_id: str,
                              qbo_entity_type: str, qbo_path: str, payload: dict,
                              request_id: str | None = None) -> QuickBooksSyncLog:
    """Shared create/update protocol for Q2 CRM-owned entities."""
    connection = await get_connection(db, organization_id)
    if connection is None or connection.status != "active":
        raise InvalidInputError("Conecta QuickBooks antes de sincronizar.", code="quickbooks_not_connected")
    link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == local_entity_type,
        QuickBooksLink.local_id == local_id,
    ))).scalar_one_or_none()
    request_id = request_id or str(uuid.uuid5(uuid.NAMESPACE_URL, f"crm-usa:qbo:{local_entity_type}:{local_id}"))
    operation = "update" if link else "create"
    log = QuickBooksSyncLog(
        organization_id=organization_id, direction="crm_to_qbo", entity_type=qbo_entity_type,
        local_id=local_id, qbo_id=link.qbo_id if link else None,
        operation=operation, status="running", idempotency_key=request_id, request_id=request_id,
    )
    db.add(log)
    await db.flush()
    try:
        token = await access_token(db, connection)
        if link:
            payload = {**payload, "Id": link.qbo_id, "SyncToken": link.sync_token or "0", "sparse": True}
        response = await client.api_request(
            "POST", qbo_path, access_token=token, realm_id=connection.realm_id,
            environment=connection.environment, json=payload, request_id=request_id,
        )
        remote = response.get(qbo_entity_type, response)
        remote_id = str(remote.get("Id")) if remote.get("Id") is not None else None
        if not remote_id:
            raise InvalidInputError("QuickBooks no devolvió el identificador del documento.", code="quickbooks_invalid_response")
        if link is None:
            link = QuickBooksLink(
                organization_id=organization_id, local_entity_type=local_entity_type, local_id=local_id,
                qbo_entity_type=qbo_entity_type, qbo_id=remote_id, source_of_truth="crm",
            )
            db.add(link)
        link.qbo_id = remote_id
        link.sync_token = str(remote.get("SyncToken")) if remote.get("SyncToken") is not None else link.sync_token
        link.last_synced_at = _now()
        log.qbo_id = remote_id
        log.status = "succeeded"
        connection.last_error = None
        connection.last_synced_at = _now()
        await db.commit()
        await db.refresh(log)
        return log
    except Exception as exc:
        log.status = "failed"
        log.error_code = getattr(exc, "code", "quickbooks_sync_error")
        log.error_message = str(exc)[:500]
        connection.last_error = log.error_message
        await db.commit()
        raise


async def sync_item_to_qbo(db: AsyncSession, *, organization_id, item_id, request_id: str | None = None) -> QuickBooksSyncLog:
    item = (await db.execute(select(WarehouseItem).where(
        WarehouseItem.id == item_id, WarehouseItem.organization_id == organization_id,
    ))).scalar_one_or_none()
    if item is None:
        raise NotFoundError("El artículo no existe.", code="warehouse_item_not_found")
    payload = {
        "Name": item.name,
        "Type": "NonInventory",
        "Active": item.active,
        "UnitPrice": float(item.sale_price or 0),
        "PurchaseCost": float(item.unit_cost or 0),
    }
    if item.sku:
        payload["Sku"] = item.sku
    if item.notes or item.brand or item.manufacturer_part:
        payload["Description"] = " · ".join(x for x in (item.brand, item.manufacturer_part, item.notes) if x)
    connection = await get_connection(db, organization_id)
    if connection and connection.income_account_id:
        payload["IncomeAccountRef"] = {"value": connection.income_account_id}
    if connection and connection.expense_account_id:
        payload["ExpenseAccountRef"] = {"value": connection.expense_account_id}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="warehouse_item", local_id=str(item.id),
        qbo_entity_type="Item", qbo_path="/item", payload=payload, request_id=request_id,
    )


async def sync_invoice_to_qbo(db: AsyncSession, *, organization_id, invoice_id, request_id: str | None = None) -> QuickBooksSyncLog:
    invoice = (await db.execute(select(Invoice).where(
        Invoice.id == invoice_id, Invoice.organization_id == organization_id,
    ))).scalar_one_or_none()
    if invoice is None:
        raise NotFoundError("La factura no existe.", code="invoice_not_found")
    customer_link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == "customer",
        QuickBooksLink.local_id == str(invoice.customer_id),
    ))).scalar_one_or_none()
    if customer_link is None:
        raise InvalidInputError(
            "Sincroniza primero el cliente de la factura con QuickBooks.",
            code="quickbooks_customer_not_linked",
        )
    lines = list(invoice.lines)
    if not lines:
        lines = [None]
    qbo_lines = []
    connection = await get_connection(db, organization_id)
    for line in lines:
        amount = float(line.amount if line is not None else invoice.amount)
        description = line.description if line is not None else f"Invoice {invoice.invoice_number}"
        if connection and connection.default_item_id:
            detail = {
                "Qty": float(line.quantity if line is not None else 1),
                "UnitPrice": float(line.unit_price if line is not None else invoice.amount),
                "ItemRef": {"value": connection.default_item_id},
            }
            qbo_lines.append({"Amount": amount, "DetailType": "SalesItemLineDetail",
                              "Description": description, "SalesItemLineDetail": detail})
        else:
            qbo_lines.append({"Amount": amount, "DetailType": "DescriptionOnly", "Description": description})
    payload = {
        "CustomerRef": {"value": customer_link.qbo_id},
        "DocNumber": invoice.invoice_number,
        "TxnDate": invoice.issue_date.isoformat() if invoice.issue_date else None,
        "DueDate": invoice.due_date.isoformat() if invoice.due_date else None,
        "Line": qbo_lines,
        "PrivateNote": invoice.notes,
    }
    if connection and connection.tax_code_id:
        payload["TxnTaxDetail"] = {"TxnTaxCodeRef": {"value": connection.tax_code_id}}
        for line in qbo_lines:
            if "SalesItemLineDetail" in line:
                line["SalesItemLineDetail"]["TaxCodeRef"] = {"value": connection.tax_code_id}
    payload = {key: value for key, value in payload.items() if value is not None}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="invoice", local_id=str(invoice.id),
        qbo_entity_type="Invoice", qbo_path="/invoice", payload=payload, request_id=request_id,
    )


async def sync_quote_to_qbo(db: AsyncSession, *, organization_id, quote_id, request_id: str | None = None) -> QuickBooksSyncLog:
    quote = (await db.execute(select(Quote).where(
        Quote.id == quote_id, Quote.organization_id == organization_id,
    ))).scalar_one_or_none()
    if quote is None:
        raise NotFoundError("La cotización no existe.", code="quote_not_found")
    customer_link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == "customer",
        QuickBooksLink.local_id == str(quote.customer_id),
    ))).scalar_one_or_none()
    if customer_link is None:
        raise InvalidInputError("Sincroniza primero el cliente de la cotización con QuickBooks.",
                                code="quickbooks_customer_not_linked")
    selected_lines = quote.lines_for(quote.accepted_option)
    connection = await get_connection(db, organization_id)
    item_ids = {str(line.warehouse_item_id) for line in selected_lines if line.warehouse_item_id}
    item_links = {}
    if item_ids:
        item_links = {link.local_id: link.qbo_id for link in (await db.execute(select(QuickBooksLink).where(
            QuickBooksLink.organization_id == organization_id,
            QuickBooksLink.local_entity_type == "warehouse_item",
            QuickBooksLink.local_id.in_(item_ids),
        ))).scalars().all()}
    qbo_lines = []
    for line in selected_lines:
        item_id = item_links.get(str(line.warehouse_item_id)) if line.warehouse_item_id else None
        item_id = item_id or (connection.default_item_id if connection else None)
        if item_id:
            detail = {"Qty": float(line.quantity), "UnitPrice": float(line.unit_price),
                      "ItemRef": {"value": item_id}}
            if connection and connection.tax_code_id:
                detail["TaxCodeRef"] = {"value": connection.tax_code_id}
            qbo_lines.append({"Amount": float(line.amount), "DetailType": "SalesItemLineDetail",
                              "Description": line.description, "SalesItemLineDetail": detail})
        else:
            qbo_lines.append({"Amount": float(line.amount), "DetailType": "DescriptionOnly",
                              "Description": line.description})
    payload = {
        "CustomerRef": {"value": customer_link.qbo_id},
        "DocNumber": quote.quote_number,
        "TxnDate": quote.created_at.date().isoformat(),
        "ExpirationDate": quote.valid_until.isoformat() if quote.valid_until else None,
        "Line": qbo_lines,
        "CustomerMemo": {"value": quote.notes} if quote.notes else None,
    }
    if connection and connection.tax_code_id:
        payload["TxnTaxDetail"] = {"TxnTaxCodeRef": {"value": connection.tax_code_id}}
    payload = {key: value for key, value in payload.items() if value is not None}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="quote", local_id=str(quote.id),
        qbo_entity_type="Estimate", qbo_path="/estimate", payload=payload, request_id=request_id,
    )


async def sync_project_to_qbo(db: AsyncSession, *, organization_id, project_id, request_id: str | None = None) -> QuickBooksSyncLog:
    project = (await db.execute(select(Project).where(
        Project.id == project_id, Project.organization_id == organization_id,
    ))).scalar_one_or_none()
    if project is None:
        raise NotFoundError("La obra no existe.", code="project_not_found")
    customer_link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == "customer",
        QuickBooksLink.local_id == str(project.customer_id),
    ))).scalar_one_or_none()
    if customer_link is None:
        raise InvalidInputError("Sincroniza primero el cliente de la obra con QuickBooks.",
                                code="quickbooks_customer_not_linked")
    payload = {
        "DisplayName": project.title,
        "ParentRef": {"value": customer_link.qbo_id},
        "Job": True,
        "Notes": project.notes,
        "BillAddr": {key: value for key, value in {
            "Line1": project.address_street, "Line2": project.address_unit,
            "City": project.address_city, "CountrySubDivisionCode": project.address_state,
            "PostalCode": project.address_zip,
        }.items() if value},
    }
    payload = {key: value for key, value in payload.items() if value not in (None, {}, "")}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="project", local_id=str(project.id),
        qbo_entity_type="Customer", qbo_path="/customer", payload=payload, request_id=request_id,
    )


async def sync_payment_to_qbo(db: AsyncSession, *, organization_id, payment_id, request_id: str | None = None) -> QuickBooksSyncLog:
    payment = (await db.execute(select(InvoicePayment).where(InvoicePayment.id == payment_id))).scalar_one_or_none()
    if payment is None:
        raise NotFoundError("El pago no existe.", code="payment_not_found")
    invoice = (await db.execute(select(Invoice).where(
        Invoice.id == payment.invoice_id, Invoice.organization_id == organization_id,
    ))).scalar_one_or_none()
    if invoice is None:
        raise NotFoundError("La factura del pago no existe.", code="invoice_not_found")
    invoice_link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == "invoice", QuickBooksLink.local_id == str(invoice.id),
    ))).scalar_one_or_none()
    customer_link = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == "customer", QuickBooksLink.local_id == str(invoice.customer_id),
    ))).scalar_one_or_none()
    if invoice_link is None or customer_link is None:
        raise InvalidInputError("Sincroniza primero la factura y el cliente del pago con QuickBooks.",
                                code="quickbooks_payment_dependencies_missing")
    payload = {
        "CustomerRef": {"value": customer_link.qbo_id},
        "TotalAmt": float(payment.amount),
        "TxnDate": payment.paid_at.isoformat(),
        "PrivateNote": payment.reference or payment.notes,
        "Line": [{"Amount": float(payment.amount), "LinkedTxn": [{
            "TxnId": invoice_link.qbo_id, "TxnType": "Invoice",
        }]}],
    }
    connection = await get_connection(db, organization_id)
    if connection and connection.deposit_account_id:
        payload["DepositToAccountRef"] = {"value": connection.deposit_account_id}
    payload = {key: value for key, value in payload.items() if value is not None}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="payment", local_id=str(payment.id),
        qbo_entity_type="Payment", qbo_path="/payment", payload=payload, request_id=request_id,
    )


async def enqueue_customer_sync(db: AsyncSession, *, organization_id, customer_id) -> bool:
    """Enqueue a customer only when this organization has an active QBO link.

    The CRM transaction is already committed when callers invoke this helper.
    The database outbox makes the enqueue atomic and does not contact Redis;
    Celery only drains it later.
    """
    connection = await get_connection(db, organization_id)
    if connection is None or connection.status != "active":
        return False
    customer = (await db.execute(select(Customer).where(
        Customer.id == customer_id, Customer.organization_id == organization_id,
    ))).scalar_one_or_none()
    if customer is None:
        return False
    dedupe_key = f"customer:{customer.id}:{customer.updated_at.isoformat()}"
    existing = (await db.execute(select(QuickBooksSyncJob).where(
        QuickBooksSyncJob.organization_id == organization_id,
        QuickBooksSyncJob.dedupe_key == dedupe_key,
    ))).scalar_one_or_none()
    if existing is not None:
        return False
    db.add(QuickBooksSyncJob(
        organization_id=organization_id,
        entity_type="Customer",
        direction="crm_to_qbo",
        local_id=str(customer.id),
        dedupe_key=dedupe_key,
        status="queued",
        next_attempt_at=_now(),
    ))
    await db.commit()
    return True


async def enqueue_entity_sync(db: AsyncSession, *, organization_id, entity_type: str,
                              local_id, updated_at: datetime | None = None) -> bool:
    """Add a CRM-owned QBO entity to the durable outbox after a committed write."""
    connection = await get_connection(db, organization_id)
    if connection is None or connection.status != "active":
        return False
    updated_marker = (updated_at or _now()).isoformat()
    dedupe_key = f"{entity_type.lower()}:{local_id}:{updated_marker}"
    existing = (await db.execute(select(QuickBooksSyncJob).where(
        QuickBooksSyncJob.organization_id == organization_id,
        QuickBooksSyncJob.dedupe_key == dedupe_key,
    ))).scalar_one_or_none()
    if existing is not None:
        return False
    db.add(QuickBooksSyncJob(
        organization_id=organization_id, entity_type=entity_type, direction="crm_to_qbo",
        local_id=str(local_id), dedupe_key=dedupe_key, status="queued", next_attempt_at=_now(),
    ))
    await db.commit()
    return True


async def backfill_initial_sync(db: AsyncSession, *, organization_id, entities: list[str],
                               since: datetime | None, limit: int, execute: bool) -> dict:
    """Preview or enqueue an explicitly requested initial CRM→QBO load."""
    if await get_connection(db, organization_id) is None:
        raise InvalidInputError("Conecta QuickBooks antes de preparar la carga inicial.",
                                code="quickbooks_not_connected")
    sources = {
        "Customer": (Customer, "customer"),
        "Item": (WarehouseItem, "warehouse_item"),
        "Project": (Project, "project"),
        "Quote": (Quote, "quote"),
        "Invoice": (Invoice, "invoice"),
        "Payment": (InvoicePayment, "payment"),
    }
    unknown = set(entities) - set(sources)
    if unknown:
        raise InvalidInputError("Entidad no soportada para carga inicial.", code="quickbooks_invalid_backfill_entity")
    limit = max(1, min(limit, 5000))
    candidates: list[tuple[str, str, datetime]] = []
    for entity_type in entities:
        model, _ = sources[entity_type]
        if entity_type == "Payment":
            stmt = select(model).join(Invoice, Invoice.id == model.invoice_id).where(
                Invoice.organization_id == organization_id,
            )
        else:
            stmt = select(model).where(model.organization_id == organization_id)
        stmt = stmt.order_by(model.created_at).limit(limit)
        if since is not None:
            stmt = stmt.where(model.created_at >= since)
        rows = list((await db.execute(stmt)).scalars())
        candidates.extend((entity_type, str(row.id), row.updated_at or row.created_at) for row in rows)
    counts: dict[str, int] = {}
    queued = 0
    if execute:
        for entity_type, local_id, marker in candidates:
            counts[entity_type] = counts.get(entity_type, 0) + 1
            queued += int(await enqueue_entity_sync(
                db, organization_id=organization_id, entity_type=entity_type,
                local_id=local_id, updated_at=marker,
            ))
    else:
        for entity_type, _, _ in candidates:
            counts[entity_type] = counts.get(entity_type, 0) + 1
    return {"dry_run": not execute, "candidates": len(candidates), "queued": queued, "entity_counts": counts}


async def enqueue_incoming_entity(db: AsyncSession, *, organization_id, entity_type: str,
                                  qbo_id: str, dedupe_key: str, details: dict | None = None,
                                  commit: bool = True) -> bool:
    """Record a webhook/CDC notification without pretending it is reconciled."""
    existing = (await db.execute(select(QuickBooksSyncJob).where(
        QuickBooksSyncJob.organization_id == organization_id,
        QuickBooksSyncJob.dedupe_key == dedupe_key,
    ))).scalar_one_or_none()
    if existing is not None:
        return False
    db.add(QuickBooksSyncJob(
        organization_id=organization_id,
        entity_type=entity_type,
        direction="qbo_to_crm",
        local_id=qbo_id,
        qbo_id=qbo_id,
        dedupe_key=dedupe_key,
        status="queued",
        next_attempt_at=_now(),
        last_error=None,
        payload=details,
    ))
    if commit:
        await db.commit()
    return True


async def poll_connection_cdc(db: AsyncSession, connection: QuickBooksConnection) -> int:
    """Enqueue changed QBO entities without applying remote data yet."""
    if connection.status != "active":
        return 0
    now = _now()
    changed_since = connection.cdc_cursor_at or (now - timedelta(minutes=20))
    token = await access_token(db, connection)
    payload = await client.change_data_capture(
        access_token=token, realm_id=connection.realm_id, environment=connection.environment,
        entities=["Customer", "Item", "Invoice", "Payment", "Vendor", "Bill", "BillPayment",
                  "Purchase", "Deposit", "Transfer", "Account"],
        changed_since=changed_since.isoformat(), request_id=str(uuid.uuid4()),
    )
    queued = 0
    for entity_type, rows in payload.get("QueryResponse", {}).items():
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict) or not row.get("Id"):
                continue
            marker = row.get("MetaData", {}).get("LastUpdatedTime")
            dedupe = f"cdc:{connection.realm_id}:{entity_type}:{row['Id']}:{marker or now.isoformat()}"
            queued += int(await enqueue_incoming_entity(
                db, organization_id=connection.organization_id, entity_type=entity_type,
                qbo_id=str(row["Id"]), dedupe_key=dedupe, details=row,
            ))
    connection.cdc_cursor_at = now
    await db.commit()
    return queued
