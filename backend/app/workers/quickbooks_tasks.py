"""Celery tasks for QuickBooks synchronization."""
import asyncio
from datetime import date
from decimal import Decimal
from datetime import timedelta
from sqlalchemy import select

import structlog

from app.db.session import worker_session
from app.modules.quickbooks import service
from app.modules.billing.models import Invoice, InvoicePayment
from app.modules.quickbooks.models import (QuickBooksConnection, QuickBooksLink, QuickBooksRemoteRecord,
                                           QuickBooksSyncJob, QuickBooksSyncLog)
from app.workers.celery_app import celery_app

logger = structlog.get_logger(__name__)

_REMOTE_PATHS = {
    "Customer": "customer", "Item": "item", "Invoice": "invoice", "Payment": "payment",
    "Vendor": "vendor", "Bill": "bill", "BillPayment": "billpayment", "Purchase": "purchase",
    "Deposit": "deposit", "Transfer": "transfer", "Account": "account", "Estimate": "estimate",
}


async def _apply_incoming_job(db, job: QuickBooksSyncJob) -> None:
    connection = (await db.execute(select(QuickBooksConnection).where(
        QuickBooksConnection.organization_id == job.organization_id,
        QuickBooksConnection.status == "active",
    ))).scalar_one_or_none()
    if connection is None:
        raise ValueError("QuickBooks connection is not active")
    payload = job.payload
    # El aviso (webhook) trae `operation: Delete`; la lectura de cambios (CDC), `status: Deleted`.
    is_delete = isinstance(payload, dict) and (str(payload.get("operation", "")).lower() == "delete"
                                               or str(payload.get("status", "")).lower() == "deleted")
    metadata_only = isinstance(payload, dict) and set(payload) <= {"Id", "operation", "lastUpdated"}
    if job.entity_type in _REMOTE_PATHS and not is_delete and (not payload or metadata_only):
        token = await service.access_token(db, connection)
        response = await service.client.api_request(
            "GET", f"/{_REMOTE_PATHS[job.entity_type]}/{job.qbo_id}", access_token=token,
            realm_id=connection.realm_id, environment=connection.environment,
            request_id=str(job.id),
        )
        payload = response.get(job.entity_type, response)
    payload = payload or {"Id": job.qbo_id}
    row = (await db.execute(select(QuickBooksRemoteRecord).where(
        QuickBooksRemoteRecord.organization_id == job.organization_id,
        QuickBooksRemoteRecord.entity_type == job.entity_type,
        QuickBooksRemoteRecord.qbo_id == job.qbo_id,
    ))).scalar_one_or_none()
    if row is None:
        row = QuickBooksRemoteRecord(
            organization_id=job.organization_id, entity_type=job.entity_type,
            qbo_id=job.qbo_id, payload=payload,
        )
        db.add(row)
    else:
        row.payload = payload
    operation = "delete" if is_delete else ((payload.get("operation") if isinstance(payload, dict) else None) or "upsert")
    if str(operation).lower() == "delete":
        row.deleted_at = service._now()
    else:
        row.deleted_at = None
    if job.entity_type == "Payment" and str(operation).lower() != "delete":
        await _reconcile_qbo_payment(db, job.organization_id, job.qbo_id, payload)
    db.add(QuickBooksSyncLog(
        organization_id=job.organization_id, direction="qbo_to_crm", entity_type=job.entity_type,
        qbo_id=job.qbo_id, operation=operation, status="succeeded", request_id=str(job.id),
    ))
    connection.last_synced_at = service._now()


async def _reconcile_qbo_payment(db, organization_id, qbo_id: str, payload: dict) -> None:
    """Apply a QBO payment only when its linked local invoice is known."""
    lines = payload.get("Line") if isinstance(payload, dict) else None
    if not isinstance(lines, list):
        return
    txn_date = payload.get("TxnDate") or service._now().date().isoformat()
    try:
        paid_on = date.fromisoformat(txn_date)
    except (TypeError, ValueError):
        paid_on = service._now().date()
    for line in lines:
        amount = Decimal(str(line.get("Amount", 0))) if isinstance(line, dict) else Decimal("0")
        for linked in (line.get("LinkedTxn", []) if isinstance(line, dict) else []):
            if linked.get("TxnType") != "Invoice" or not linked.get("TxnId") or amount <= 0:
                continue
            invoice_link = (await db.execute(select(QuickBooksLink).where(
                QuickBooksLink.organization_id == organization_id,
                QuickBooksLink.local_entity_type == "invoice",
                QuickBooksLink.qbo_entity_type == "Invoice",
                QuickBooksLink.qbo_id == str(linked["TxnId"]),
            ))).scalar_one_or_none()
            if invoice_link is None:
                continue
            existing = (await db.execute(select(QuickBooksLink).where(
                QuickBooksLink.organization_id == organization_id,
                QuickBooksLink.local_entity_type == "payment",
                QuickBooksLink.qbo_entity_type == "Payment",
                QuickBooksLink.qbo_id == qbo_id,
            ))).scalar_one_or_none()
            if existing is not None:
                continue
            invoice = (await db.execute(select(Invoice).where(
                Invoice.id == invoice_link.local_id,
                Invoice.organization_id == organization_id,
            ))).scalar_one_or_none()
            if invoice is None or invoice.balance <= 0:
                continue
            applied = min(amount, Decimal(str(invoice.balance)))
            payment = InvoicePayment(
                invoice_id=invoice.id, amount=applied, paid_at=paid_on,
                method="quickbooks", reference=f"qbo:{qbo_id}", notes="Pago recibido desde QuickBooks Online",
            )
            invoice.payments.append(payment)
            await db.flush()
            if invoice.balance <= 0 and invoice.paid_at is None:
                invoice.paid_at = service._now()
            db.add(QuickBooksLink(
                organization_id=organization_id, local_entity_type="payment", local_id=str(payment.id),
                qbo_entity_type="Payment", qbo_id=qbo_id, source_of_truth="quickbooks",
            ))


async def _process_queue(limit: int = 50) -> dict:
    processed = succeeded = failed = 0
    async with worker_session() as db:
        jobs = list((await db.execute(select(QuickBooksSyncJob).where(
            QuickBooksSyncJob.status == "queued",
            QuickBooksSyncJob.next_attempt_at <= service._now(),
        ).order_by(QuickBooksSyncJob.created_at).limit(limit))).scalars())
        for job in jobs:
            job.status = "running"
            job.attempts += 1
            await db.commit()
            processed += 1
            try:
                if job.direction == "qbo_to_crm":
                    await _apply_incoming_job(db, job)
                    job.status = "succeeded"
                    job.last_error = None
                    succeeded += 1
                    await db.commit()
                    continue
                syncers = {
                    "Customer": (service.sync_customer_to_qbo, "customer_id"),
                    "Item": (service.sync_item_to_qbo, "item_id"),
                    "Invoice": (service.sync_invoice_to_qbo, "invoice_id"),
                    "Quote": (service.sync_quote_to_qbo, "quote_id"),
                    "Project": (service.sync_project_to_qbo, "project_id"),
                    "Payment": (service.sync_payment_to_qbo, "payment_id"),
                    "Expense": (service.sync_expense_to_qbo, "expense_id"),
                }
                syncer = syncers.get(job.entity_type)
                if syncer is None:
                    raise ValueError(f"Unsupported QuickBooks entity: {job.entity_type}")
                await syncer[0](db, organization_id=job.organization_id, **{syncer[1]: job.local_id})
                job.status = "succeeded"
                job.last_error = None
                succeeded += 1
            except Exception as exc:
                job.last_error = str(exc)[:500]
                if job.attempts >= 5:
                    job.status = "failed"
                    failed += 1
                else:
                    job.status = "queued"
                    job.next_attempt_at = service._now() + timedelta(seconds=min(3600, 2 ** job.attempts * 30))
            await db.commit()
    return {"processed": processed, "succeeded": succeeded, "failed": failed}


@celery_app.task(name="quickbooks.process_queue")
def process_queue_task() -> dict:
    """Drain the durable outbox; failed rows are rescheduled with backoff."""
    result = asyncio.run(_process_queue())
    logger.info("quickbooks.queue_processed", **result)
    return result


async def _poll_cdc() -> dict:
    queued = connections = failures = 0
    async with worker_session() as db:
        rows = list((await db.execute(select(QuickBooksConnection).where(
            QuickBooksConnection.status == "active",
        ))).scalars())
        connections = len(rows)
        for connection in rows:
            try:
                queued += await service.poll_connection_cdc(db, connection)
            except Exception as exc:
                failures += 1
                logger.warning("quickbooks.cdc_failed", connection_id=str(connection.id), error=str(exc))
    return {"connections": connections, "queued": queued, "failures": failures}


@celery_app.task(name="quickbooks.poll_cdc")
def poll_cdc_task() -> dict:
    """Use CDC as the periodic safety net behind Intuit webhooks."""
    result = asyncio.run(_poll_cdc())
    logger.info("quickbooks.cdc_polled", **result)
    return result
