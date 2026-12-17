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


# ---------------------------------------------------------------------------
# CRM → QuickBooks
#
# Decisiones con Lina, la contadora (16 dic 2026):
# - Un cliente que ya existe en QuickBooks (los subió Housecall Pro) se enlaza
#   por nombre o correo; no se crea otro.
# - La factura con equipo y el cobro a un programa van al artículo de equipos
#   (cuenta Ventas); lo demás, al artículo por defecto (Servicios). El detalle
#   va en la descripción: el catálogo de bodega no se sube a QuickBooks.
# - La factura lleva la obra (sub-cliente), la dirección del servicio y una nota
#   con el expediente y el programa, para que Lina no tenga que ir a buscarlos.
# - Lo que Lina cambie en QuickBooks (el artículo de una línea) no se pisa al
#   volver a mandar el documento.
# - El borrador no se manda; la factura viaja al emitirse y se anula allá si se
#   anula aquí.
# ---------------------------------------------------------------------------

def _qbo_name(text, limit: int = 100) -> str:
    """Nombre válido para QuickBooks: sin «:» (separa sub-clientes) ni saltos."""
    clean = " ".join(str(text or "").replace(":", "-").split())
    return clean[:limit] or "Sin nombre"


def _quoted(text: str) -> str:
    return text.replace("\\", "\\\\").replace("'", "\\'")


async def _api_kwargs(db: AsyncSession, connection: QuickBooksConnection) -> dict:
    token = await access_token(db, connection)
    return {"access_token": token, "realm_id": connection.realm_id, "environment": connection.environment}


async def _query(db: AsyncSession, connection: QuickBooksConnection, entity: str, where: str) -> list[dict]:
    response = await client.api_request(
        "GET", "/query", params={"query": f"select * from {entity} where {where} maxresults 10"},
        **(await _api_kwargs(db, connection)),
    )
    return list((response.get("QueryResponse") or {}).get(entity) or [])


async def _find_customer(db: AsyncSession, connection: QuickBooksConnection, *, name: str,
                         email: str | None = None, parent_id: str | None = None) -> dict | None:
    """Un cliente (o sub-cliente) que ya está en QuickBooks, activo o no."""
    rows = await _query(db, connection, "Customer",
                        f"DisplayName = '{_quoted(name)}' and Active in (true, false)")
    if parent_id is not None:
        rows = [r for r in rows if (r.get("ParentRef") or {}).get("value") == parent_id]
    else:
        rows = [r for r in rows if not r.get("Job")]
    if not rows and email and parent_id is None:
        rows = [r for r in await _query(db, connection, "Customer",
                                        f"PrimaryEmailAddr = '{_quoted(email)}' and Active in (true, false)")
                if not r.get("Job")]
    return rows[0] if rows else None


async def _get_link(db: AsyncSession, organization_id, local_entity_type: str, local_id) -> QuickBooksLink | None:
    return (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == local_entity_type,
        QuickBooksLink.local_id == str(local_id),
    ))).scalar_one_or_none()


async def _sync_remote_entity(db: AsyncSession, *, organization_id, local_entity_type: str, local_id: str,
                              qbo_entity_type: str, qbo_path: str, payload: dict,
                              request_id: str | None = None, find_existing=None,
                              merge_remote=None) -> QuickBooksSyncLog:
    """Protocolo común de alta y cambio de lo que manda el CRM.

    - `find_existing()`: antes de crear, busca el registro que ya esté en
      QuickBooks y lo enlaza (no crea un duplicado).
    - Al actualizar se lee la versión vigente de QuickBooks: su `SyncToken`
      (si Lina lo editó, el guardado no falla por desactualizado) y, con
      `merge_remote(payload, remoto)`, se conserva lo que ella cambió.
    """
    connection = await get_connection(db, organization_id)
    if connection is None or connection.status != "active":
        raise InvalidInputError("Conecta QuickBooks antes de sincronizar.", code="quickbooks_not_connected")
    link = await _get_link(db, organization_id, local_entity_type, local_id)
    operation = "update" if link else "create"
    if request_id is None:
        marker = uuid.uuid4().hex if link else "create"
        request_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"crm-usa:qbo:{local_entity_type}:{local_id}:{marker}"))
    log = QuickBooksSyncLog(
        organization_id=organization_id, direction="crm_to_qbo", entity_type=qbo_entity_type,
        local_id=local_id, qbo_id=link.qbo_id if link else None,
        operation=operation, status="running", idempotency_key=request_id, request_id=request_id,
    )
    db.add(log)
    await db.flush()
    try:
        kwargs = await _api_kwargs(db, connection)
        remote = None
        if link is None and find_existing is not None:
            existing = await find_existing()
            if existing:
                remote = existing
                log.operation = "link"
        if remote is None:
            if link:
                current = await client.api_request("GET", f"{qbo_path}/{link.qbo_id}", **kwargs)
                current = current.get(qbo_entity_type, current)
                if merge_remote is not None:
                    payload = merge_remote(payload, current)
                payload = {**payload, "Id": link.qbo_id, "SyncToken": str(current.get("SyncToken") or "0"),
                           "sparse": True}
            response = await client.api_request("POST", qbo_path, json=payload, request_id=request_id, **kwargs)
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
        log.error_message = client.error_text(exc)
        connection.last_error = log.error_message
        await db.commit()
        raise


def _customer_payload(customer: Customer) -> dict:
    payload = {"DisplayName": _qbo_name(customer.legal_name)}
    if customer.main_phone:
        payload["PrimaryPhone"] = {"FreeFormNumber": customer.main_phone}
    if customer.email:
        payload["PrimaryEmailAddr"] = {"Address": customer.email}
    if customer.billing_address:
        payload["BillAddr"] = {"Line1": customer.billing_address}
    return payload


async def sync_customer_to_qbo(db: AsyncSession, *, organization_id, customer_id, request_id: str | None = None) -> QuickBooksSyncLog:
    """Da de alta o actualiza un cliente. Si ya existe en QuickBooks con el
    mismo nombre o correo (lo subió Housecall Pro), se enlaza a ese."""
    customer = (await db.execute(select(Customer).where(
        Customer.id == customer_id, Customer.organization_id == organization_id,
    ))).scalar_one_or_none()
    if customer is None:
        raise NotFoundError("El cliente no existe.", code="customer_not_found")
    connection = await get_connection(db, organization_id)
    if connection is None or connection.status != "active":
        raise InvalidInputError("Conecta QuickBooks antes de sincronizar clientes.", code="quickbooks_not_connected")
    payload = _customer_payload(customer)

    async def existing():
        return await _find_customer(db, connection, name=payload["DisplayName"], email=customer.email)

    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="customer", local_id=str(customer.id),
        qbo_entity_type="Customer", qbo_path="/customer", payload=payload, request_id=request_id,
        find_existing=existing,
    )


async def sync_item_to_qbo(db: AsyncSession, *, organization_id, item_id, request_id: str | None = None) -> QuickBooksSyncLog:
    """Sube un artículo de bodega a mano (ruta de soporte). No es automático:
    las facturas usan los artículos fijos de la configuración."""
    item = (await db.execute(select(WarehouseItem).where(
        WarehouseItem.id == item_id, WarehouseItem.organization_id == organization_id,
    ))).scalar_one_or_none()
    if item is None:
        raise NotFoundError("El artículo no existe.", code="warehouse_item_not_found")
    payload = {
        "Name": _qbo_name(item.name),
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


async def _customer_ref(db: AsyncSession, organization_id, customer_id) -> str:
    """El Id del cliente en QuickBooks; si aún no está, lo sube en el momento."""
    link = await _get_link(db, organization_id, "customer", customer_id)
    if link is None:
        link_log = await sync_customer_to_qbo(db, organization_id=organization_id, customer_id=customer_id)
        return link_log.qbo_id
    return link.qbo_id


async def _project_ref(db: AsyncSession, organization_id, project_id) -> str:
    link = await _get_link(db, organization_id, "project", project_id)
    if link is None:
        return (await sync_project_to_qbo(db, organization_id=organization_id, project_id=project_id)).qbo_id
    return link.qbo_id


def _project_label(project: Project) -> str:
    referencia = project.case_number or str(project.id)[:8]
    return _qbo_name(f"{project.title} - {referencia}")


def _project_address(project: Project | None) -> dict:
    if project is None:
        return {}
    return {key: value for key, value in {
        "Line1": project.address_street, "Line2": project.address_unit,
        "City": project.address_city, "CountrySubDivisionCode": project.address_state,
        "PostalCode": project.address_zip,
    }.items() if value}


def _one_line_address(project: Project | None) -> str:
    return ", ".join(_project_address(project).values())


async def sync_project_to_qbo(db: AsyncSession, *, organization_id, project_id, request_id: str | None = None) -> QuickBooksSyncLog:
    """La obra como sub-cliente («proyecto») del cliente en QuickBooks: ahí
    Lina amarra la compra del aire para que el CRM sepa cuánto costó la obra."""
    project = (await db.execute(select(Project).where(
        Project.id == project_id, Project.organization_id == organization_id,
    ))).scalar_one_or_none()
    if project is None:
        raise NotFoundError("La obra no existe.", code="project_not_found")
    parent_id = await _customer_ref(db, organization_id, project.customer_id)
    connection = await get_connection(db, organization_id)
    payload = {
        "DisplayName": _project_label(project),
        "ParentRef": {"value": parent_id},
        "Job": True,
        "Notes": project.notes,
        "BillAddr": _project_address(project),
        "ShipAddr": _project_address(project),
    }
    payload = {key: value for key, value in payload.items() if value not in (None, {}, "")}

    async def existing():
        return await _find_customer(db, connection, name=payload["DisplayName"], parent_id=parent_id)

    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="project", local_id=str(project.id),
        qbo_entity_type="Customer", qbo_path="/customer", payload=payload, request_id=request_id,
        find_existing=existing,
    )


def _keep_remote_items(payload: dict, remote: dict) -> dict:
    """Conserva el artículo que tenga cada línea en QuickBooks: si Lina pasó
    una línea de Servicios a Ventas, volver a mandar el documento no lo deshace."""
    remote_items = [(line.get("SalesItemLineDetail") or {}).get("ItemRef")
                    for line in remote.get("Line") or [] if line.get("DetailType") == "SalesItemLineDetail"]
    position = 0
    lines = []
    for line in payload.get("Line") or []:
        if line.get("DetailType") == "SalesItemLineDetail":
            if position < len(remote_items) and remote_items[position]:
                detail = {**line["SalesItemLineDetail"], "ItemRef": {"value": remote_items[position]["value"]}}
                line = {**line, "SalesItemLineDetail": detail}
            position += 1
        lines.append(line)
    return {**payload, "Line": lines}


def _sales_lines(lines, connection: QuickBooksConnection | None, *, equipment: bool) -> list[dict]:
    """Líneas de venta. Todo el documento va a un solo artículo: el de equipos
    si incluye equipo (Ventas), si no el de servicios. El rebate resta."""
    item_id = None
    if connection:
        item_id = (connection.equipment_item_id if equipment else None) or connection.default_item_id
    qbo_lines = []
    for line in lines:
        signo = -1 if line.kind == "rebate" else 1
        amount = float(line.amount) * signo
        if item_id:
            detail = {"Qty": float(line.quantity), "UnitPrice": float(line.unit_price) * signo,
                      "ItemRef": {"value": item_id}}
            if connection and connection.tax_code_id:
                detail["TaxCodeRef"] = {"value": connection.tax_code_id}
            qbo_lines.append({"Amount": amount, "DetailType": "SalesItemLineDetail",
                              "Description": line.description, "SalesItemLineDetail": detail})
        else:
            qbo_lines.append({"Amount": amount, "DetailType": "DescriptionOnly", "Description": line.description})
    return qbo_lines


def _has_equipment(lines) -> bool:
    return any(line.kind == "equipment" for line in lines)


def _note(*parts) -> str | None:
    text = " · ".join(p for p in parts if p)
    return text[:4000] or None


async def _void_invoice_in_qbo(db: AsyncSession, *, organization_id, invoice: Invoice, link: QuickBooksLink) -> QuickBooksSyncLog:
    connection = await get_connection(db, organization_id)
    log = QuickBooksSyncLog(
        organization_id=organization_id, direction="crm_to_qbo", entity_type="Invoice",
        local_id=str(invoice.id), qbo_id=link.qbo_id, operation="void", status="running",
        idempotency_key=f"void:{invoice.id}", request_id=str(uuid.uuid5(uuid.NAMESPACE_URL, f"crm-usa:qbo:void:{invoice.id}")),
    )
    db.add(log)
    await db.flush()
    try:
        kwargs = await _api_kwargs(db, connection)
        current = (await client.api_request("GET", f"/invoice/{link.qbo_id}", **kwargs)).get("Invoice", {})
        response = await client.api_request(
            "POST", "/invoice", params={"operation": "void"}, request_id=log.request_id,
            json={"Id": link.qbo_id, "SyncToken": str(current.get("SyncToken") or "0")}, **kwargs,
        )
        remote = response.get("Invoice", response)
        link.sync_token = str(remote.get("SyncToken")) if remote.get("SyncToken") is not None else link.sync_token
        link.last_synced_at = _now()
        log.status = "succeeded"
        await db.commit()
        return log
    except Exception as exc:
        log.status = "failed"
        log.error_code = getattr(exc, "code", "quickbooks_sync_error")
        log.error_message = client.error_text(exc)
        connection.last_error = log.error_message
        await db.commit()
        raise


async def sync_invoice_to_qbo(db: AsyncSession, *, organization_id, invoice_id, request_id: str | None = None) -> QuickBooksSyncLog | None:
    """Manda la factura emitida. El borrador no viaja (no tiene número ni es
    cuenta por cobrar todavía) y la anulada se anula en QuickBooks."""
    from app.modules.billing.models import DocumentStatus, InvoiceKind, RebateClaim

    invoice = (await db.execute(select(Invoice).where(
        Invoice.id == invoice_id, Invoice.organization_id == organization_id,
    ))).scalar_one_or_none()
    if invoice is None:
        raise NotFoundError("La factura no existe.", code="invoice_not_found")
    link = await _get_link(db, organization_id, "invoice", invoice.id)
    if invoice.document_status == DocumentStatus.void:
        if link is None:
            return None
        return await _void_invoice_in_qbo(db, organization_id=organization_id, invoice=invoice, link=link)
    if invoice.document_status != DocumentStatus.issued:
        return None
    connection = await get_connection(db, organization_id)
    project = None
    if invoice.project_id:
        project = (await db.execute(select(Project).where(
            Project.id == invoice.project_id, Project.organization_id == organization_id,
        ))).scalar_one_or_none()
    lines = list(invoice.lines)
    if invoice.kind == InvoiceKind.rebate:
        # El cobro al programa (el subsidio) se factura al proyecto, el
        # sub-cliente del dueño de casa, para que el ingreso caiga en la
        # rentabilidad del proyecto también en QuickBooks (decisión de José,
        # 17 dic 2026). El programa va en la descripción y en la nota; la
        # cuenta es Ventas (artículo de equipos).
        claim = (await db.execute(select(RebateClaim).where(
            RebateClaim.id == invoice.claim_id, RebateClaim.organization_id == organization_id,
        ))).scalar_one_or_none()
        if claim is None:
            raise NotFoundError("El cobro de la factura no existe.", code="claim_not_found")
        programa = invoice.funder_program or (claim.program.name if claim.program else "Programa")
        customer_ref = (await _project_ref(db, organization_id, project.id) if project
                        else await _customer_ref(db, organization_id, invoice.customer_id))
        descripcion = _note(f"{programa} rebate", project.customer_name if project else None,
                            _one_line_address(project) or (project.title if project else None))
        item_id = (connection.equipment_item_id or connection.default_item_id) if connection else None
        if item_id:
            qbo_lines = [{"Amount": float(invoice.amount), "DetailType": "SalesItemLineDetail",
                          "Description": descripcion,
                          "SalesItemLineDetail": {"Qty": 1, "UnitPrice": float(invoice.amount),
                                                  "ItemRef": {"value": item_id}}}]
        else:
            qbo_lines = [{"Amount": float(invoice.amount), "DetailType": "DescriptionOnly", "Description": descripcion}]
    else:
        programa = None
        customer_ref = (await _project_ref(db, organization_id, project.id) if project
                        else await _customer_ref(db, organization_id, invoice.customer_id))
        if not lines:
            raise InvalidInputError("La factura no tiene líneas.", code="invoice_without_lines")
        qbo_lines = _sales_lines(lines, connection, equipment=_has_equipment(lines))
    payload = {
        "CustomerRef": {"value": customer_ref},
        "DocNumber": invoice.invoice_number[:21],
        "TxnDate": invoice.issue_date.isoformat() if invoice.issue_date else None,
        "DueDate": invoice.due_date.isoformat() if invoice.due_date else None,
        "Line": qbo_lines,
        "ShipAddr": _project_address(project) or None,
        "PrivateNote": _note(
            "CRM",
            f"Expediente {project.case_number}" if project and project.case_number else None,
            f"Programa {programa}" if programa else None,
            f"Obra: {_one_line_address(project)}" if project and _one_line_address(project) else None,
            invoice.notes,
        ),
    }
    if connection and connection.tax_code_id:
        payload["TxnTaxDetail"] = {"TxnTaxCodeRef": {"value": connection.tax_code_id}}
    payload = {key: value for key, value in payload.items() if value is not None}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="invoice", local_id=str(invoice.id),
        qbo_entity_type="Invoice", qbo_path="/invoice", payload=payload, request_id=request_id,
        merge_remote=_keep_remote_items,
    )


async def sync_quote_to_qbo(db: AsyncSession, *, organization_id, quote_id, request_id: str | None = None) -> QuickBooksSyncLog:
    quote = (await db.execute(select(Quote).where(
        Quote.id == quote_id, Quote.organization_id == organization_id,
    ))).scalar_one_or_none()
    if quote is None:
        raise NotFoundError("La cotización no existe.", code="quote_not_found")
    customer_ref = await _customer_ref(db, organization_id, quote.customer_id)
    selected_lines = quote.lines_for(quote.accepted_option)
    connection = await get_connection(db, organization_id)
    payload = {
        "CustomerRef": {"value": customer_ref},
        "DocNumber": quote.quote_number[:21],
        "TxnDate": quote.created_at.date().isoformat(),
        "ExpirationDate": quote.valid_until.isoformat() if quote.valid_until else None,
        "Line": _sales_lines(selected_lines, connection, equipment=_has_equipment(selected_lines)),
        "CustomerMemo": {"value": quote.notes[:1000]} if quote.notes else None,
    }
    if connection and connection.tax_code_id:
        payload["TxnTaxDetail"] = {"TxnTaxCodeRef": {"value": connection.tax_code_id}}
    payload = {key: value for key, value in payload.items() if value is not None}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="quote", local_id=str(quote.id),
        qbo_entity_type="Estimate", qbo_path="/estimate", payload=payload, request_id=request_id,
        merge_remote=_keep_remote_items,
    )


async def sync_payment_to_qbo(db: AsyncSession, *, organization_id, payment_id, request_id: str | None = None) -> QuickBooksSyncLog | None:
    """El pago, aplicado a su factura y a la cuenta puente («Pagos por
    depositar»): Lina lo pasa al banco cuando llega la plata."""
    payment = (await db.execute(select(InvoicePayment).where(InvoicePayment.id == payment_id))).scalar_one_or_none()
    if payment is None:
        raise NotFoundError("El pago no existe.", code="payment_not_found")
    invoice = (await db.execute(select(Invoice).where(
        Invoice.id == payment.invoice_id, Invoice.organization_id == organization_id,
    ))).scalar_one_or_none()
    if invoice is None:
        raise NotFoundError("La factura del pago no existe.", code="invoice_not_found")
    existing_payment = await _get_link(db, organization_id, "payment", payment.id)
    if existing_payment is not None and existing_payment.source_of_truth == "quickbooks":
        return None  # vino de QuickBooks: no se devuelve
    invoice_link = await _get_link(db, organization_id, "invoice", invoice.id)
    if invoice_link is None:
        await sync_invoice_to_qbo(db, organization_id=organization_id, invoice_id=invoice.id)
        invoice_link = await _get_link(db, organization_id, "invoice", invoice.id)
    if invoice_link is None:
        raise InvalidInputError("Sincroniza primero la factura del pago con QuickBooks.",
                                code="quickbooks_payment_dependencies_missing")
    connection = await get_connection(db, organization_id)
    remote_invoice = (await client.api_request(
        "GET", f"/invoice/{invoice_link.qbo_id}", **(await _api_kwargs(db, connection)),
    )).get("Invoice", {})
    customer_ref = (remote_invoice.get("CustomerRef") or {}).get("value")
    applied = min(float(payment.amount), float(remote_invoice.get("TotalAmt") or payment.amount))
    payload = {
        "CustomerRef": {"value": customer_ref},
        "TotalAmt": float(payment.amount),
        "TxnDate": payment.paid_at.isoformat(),
        "PaymentRefNum": (payment.reference or "")[:21] or None,
        "PrivateNote": _note(payment.method, payment.reference, payment.notes),
        "Line": [{"Amount": applied, "LinkedTxn": [{"TxnId": invoice_link.qbo_id, "TxnType": "Invoice"}]}],
    }
    if connection and connection.deposit_account_id:
        payload["DepositToAccountRef"] = {"value": connection.deposit_account_id}
    payload = {key: value for key, value in payload.items() if value is not None}
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="payment", local_id=str(payment.id),
        qbo_entity_type="Payment", qbo_path="/payment", payload=payload, request_id=request_id,
    )


# Lo que el técnico compra para la obra con un gasto (material menor,
# herramienta) va a la cuenta de materiales; lo demás (gasolina, comida, hotel,
# viáticos, peajes) a la de gastos de campo.
EXPENSE_MATERIAL_CATEGORIES = {"small_materials", "tools"}


async def sync_expense_to_qbo(db: AsyncSession, *, organization_id, expense_id,
                              request_id: str | None = None) -> QuickBooksSyncLog | None:
    """El gasto de campo aprobado, como gasto (Purchase) de QuickBooks marcado
    al proyecto. Sale de la cuenta de la tarjeta de la empresa o, si el técnico
    lo pagó con su dinero, de la cuenta de reembolsos. Lina lo casa con el
    movimiento del banco o de la tarjeta cuando llega."""
    from app.modules.finance.models import EXPENSE_CATEGORIES, Expense
    from app.modules.users.models import User

    expense = (await db.execute(select(Expense).where(
        Expense.id == expense_id, Expense.organization_id == organization_id,
    ))).scalar_one_or_none()
    if expense is None:
        raise NotFoundError("El gasto no existe.", code="expense_not_found")
    if expense.status not in ("approved", "reimbursed"):
        return None  # solo viaja lo aprobado
    connection = await get_connection(db, organization_id)
    card = expense.payment_method == "company_card"
    payment_account = None
    expense_account = None
    if connection is not None:
        payment_account = connection.expense_card_account_id if card else connection.expense_cash_account_id
        expense_account = (connection.expense_account_id if expense.category in EXPENSE_MATERIAL_CATEGORIES
                           else connection.field_expense_account_id or connection.expense_account_id)
    if connection is not None and connection.status == "active" and not (payment_account and expense_account):
        raise InvalidInputError(
            "Configura en la pantalla de QuickBooks las cuentas de los gastos de campo antes de mandarlos.",
            code="quickbooks_expense_accounts_missing")
    project = None
    detail: dict = {"AccountRef": {"value": expense_account}}
    if expense.project_id:
        project = (await db.execute(select(Project).where(
            Project.id == expense.project_id, Project.organization_id == organization_id,
        ))).scalar_one_or_none()
        if project is not None:
            detail["CustomerRef"] = {"value": await _project_ref(db, organization_id, project.id)}
            detail["BillableStatus"] = "NotBillable"
    tecnico = (await db.execute(select(User.full_name).where(User.id == expense.user_id))).scalar_one_or_none()
    descripcion = _note("Gasto de campo", EXPENSE_CATEGORIES.get(expense.category, expense.category),
                        tecnico, expense.description)
    payload = {
        "PaymentType": "CreditCard" if card else "Cash",
        "AccountRef": {"value": payment_account},
        "TxnDate": expense.expense_date.isoformat(),
        "Line": [{"Amount": float(expense.amount), "DetailType": "AccountBasedExpenseLineDetail",
                  "Description": descripcion, "AccountBasedExpenseLineDetail": detail}],
        "PrivateNote": _note(
            "CRM",
            f"Expediente {project.case_number}" if project and project.case_number else None,
            f"Obra: {_one_line_address(project)}" if project and _one_line_address(project) else None,
            "Pagado con tarjeta de la empresa" if card else "Pagado con dinero propio (se reembolsa)",
        ),
    }
    return await _sync_remote_entity(
        db, organization_id=organization_id, local_entity_type="expense", local_id=str(expense.id),
        qbo_entity_type="Purchase", qbo_path="/purchase", payload=payload, request_id=request_id,
    )


async def crm_owned_qbo_ids(db: AsyncSession, organization_id, qbo_entity_type: str) -> set[str]:
    """Los Id de QuickBooks que mandó el CRM: al leer de QuickBooks no se
    cuentan otra vez (el gasto de campo ya suma desde el CRM)."""
    return set((await db.execute(select(QuickBooksLink.qbo_id).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.qbo_entity_type == qbo_entity_type,
        QuickBooksLink.source_of_truth == "crm",
    ))).scalars())


async def enqueue_claim_sync(db: AsyncSession, *, organization_id, claim_id) -> int:
    """Encola las facturas de un cobro a programa (emitidas o anuladas) y sus
    pagos. Se llama después de cada cambio del cobro; lo repetido no se encola."""
    from app.modules.billing.models import RebateClaim

    claim = (await db.execute(select(RebateClaim).where(
        RebateClaim.id == claim_id, RebateClaim.organization_id == organization_id,
    ).execution_options(populate_existing=True))).scalar_one_or_none()
    if claim is None:
        return 0
    from app.modules.billing.models import ClaimStatus, DocumentStatus

    queued = 0
    for invoice in claim.invoices:
        if claim.status == ClaimStatus.preparing and invoice.document_status != DocumentStatus.void:
            # Mientras se prepara no se le ha cobrado al programa: viaja al radicarlo.
            continue
        queued += int(await enqueue_entity_sync(db, organization_id=organization_id, entity_type="Invoice",
                                                local_id=invoice.id, updated_at=invoice.updated_at,
                                                variant=f"{invoice.document_status}:{claim.status}"))
        for payment in invoice.payments:
            queued += int(await enqueue_entity_sync(db, organization_id=organization_id, entity_type="Payment",
                                                    local_id=payment.id, updated_at=payment.created_at))
    return queued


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
                              local_id, updated_at: datetime | None = None, variant: str | None = None) -> bool:
    """Add a CRM-owned QBO entity to the durable outbox after a committed write.

    `variant` distingue dos cambios con la misma marca de tiempo (p. ej. crear
    el borrador y emitirlo en el mismo segundo): cada uno se manda."""
    if entity_type == "Item":
        # El catálogo de bodega no se sube: llenaría la lista de Lina con cientos
        # de artículos. Las facturas usan los artículos fijos de la configuración.
        return False
    connection = await get_connection(db, organization_id)
    if connection is None or connection.status != "active":
        return False
    updated_marker = (updated_at or _now()).isoformat()
    dedupe_key = f"{entity_type.lower()}:{local_id}:{updated_marker}"
    if variant:
        dedupe_key = f"{dedupe_key}:{variant}"[:180]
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
        if entity_type == "Item":
            continue  # ver `enqueue_entity_sync`: el catálogo no se sube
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


def cdc_entities(payload: dict):
    """(entidad, filas) de una respuesta de cambios (CDC) de Intuit.

    Intuit responde `{"CDCResponse": [{"QueryResponse": [{"Bill": [...]},
    {"Purchase": [...]}]}]}` (comprobado contra la sandbox el 17 dic 2026);
    también se acepta la forma plana `{"QueryResponse": {"Bill": [...]}}`."""
    bloques = []
    for cdc in payload.get("CDCResponse") or []:
        if isinstance(cdc, dict):
            respuesta = cdc.get("QueryResponse") or []
            bloques.extend(respuesta if isinstance(respuesta, list) else [respuesta])
    plano = payload.get("QueryResponse")
    if isinstance(plano, dict):
        bloques.append(plano)
    for bloque in bloques:
        if not isinstance(bloque, dict):
            continue
        for entity_type, rows in bloque.items():
            if isinstance(rows, list):
                yield entity_type, rows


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
    for entity_type, rows in cdc_entities(payload):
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
