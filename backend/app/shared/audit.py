"""Audit event recording service (spec 14). Events are append-only; never updated or deleted."""
import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.shared.audit_models import AuditEvent
from app.shared.request_context import get_request_context


async def record_audit_event(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    actor_user_id: uuid.UUID | None,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    before_data: dict[str, Any] | None = None,
    after_data: dict[str, Any] | None = None,
    request_id: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> AuditEvent:
    # Lo que no venga explícito se toma de la petición en curso: así ninguna
    # llamada tiene que acordarse de pasar estos tres datos, y los eventos
    # quedan rastreables hasta la petición que los originó.
    context = get_request_context()
    event = AuditEvent(
        organization_id=organization_id,
        actor_user_id=actor_user_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        before_data=_sanitize(before_data),
        after_data=_sanitize(after_data),
        # Recortados al tamaño de la columna: vienen de cabeceras que manda el
        # cliente, y uno largo hacía fallar con 500 cualquier acción auditada.
        request_id=_cut(request_id or context.request_id, 100),
        ip_address=_cut(ip_address or context.ip_address, 64),
        user_agent=_cut(user_agent or context.user_agent, 500),
    )
    db.add(event)
    await db.flush()
    return event


def _cut(valor: str | None, largo: int) -> str | None:
    return valor[:largo] if valor else valor


_SENSITIVE_KEYS = {"password", "password_hash", "token", "token_hash", "refresh_token", "access_token"}


def _sanitize(data: dict[str, Any] | None) -> dict[str, Any] | None:
    """Strip secrets/tokens before persisting, per spec 13 (no passwords/tokens in logs)."""
    if not data:
        return data
    return {k: ("***" if k.lower() in _SENSITIVE_KEYS else v) for k, v in data.items()}
