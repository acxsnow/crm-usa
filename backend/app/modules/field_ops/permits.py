"""Permiso municipal (spec D5.5). Solo registro: el trámite se hace en el portal
de la ciudad.

- El primer permiso registrado con el expediente en `approved` lo pasa a
  `permit_in_progress`.
- Cuando todos los permisos del proyecto quedan despejados (aprobados y
  vigentes, o `not_required` con motivo), pasa a `ready_to_install`. «En
  trámite» (`in_process`) también deja pasar a instalar (`allows_install`).
"""
import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.modules.field_ops.access import get_visible_project
from app.modules.field_ops.case_flow import advance_case
from app.modules.field_ops.catalogs import PERMIT_STATUS_LABELS, PermitStatus
from app.modules.field_ops.clock import org_today
from app.modules.field_ops.models import Permit, Project
from app.shared import events as domain_events
from app.shared.audit import record_audit_event
from app.shared.errors import InvalidInputError, NotFoundError


async def permits_of(db: AsyncSession, project_id: uuid.UUID) -> list[Permit]:
    return list(
        (
            await db.execute(
                select(Permit).where(Permit.project_id == project_id).order_by(Permit.created_at)
            )
        ).scalars().all()
    )


def all_cleared(permits: list[Permit], today: date) -> bool:
    """Todos aprobados y vigentes (o no requeridos). Regla estricta: la usa el
    requisito de cobro «Permiso municipal aprobado»."""
    return bool(permits) and all(p.is_cleared_on(today) for p in permits)


def allows_install(permit: Permit, today: date) -> bool:
    """Si este permiso deja pasar a «Listo para instalar». Con
    PERMIT_FILED_ALLOWS_INSTALL también vale el permiso radicado (aún sin
    aprobar); rechazado y aprobado vencido bloquean siempre
    (spec 2026-10-16-instalar-con-permiso-radicado). «En trámite» deja pasar
    siempre (pedido del cliente, 4 nov 2026)."""
    if permit.is_cleared_on(today) or permit.status == PermitStatus.in_process:
        return True
    return get_settings().PERMIT_FILED_ALLOWS_INSTALL and permit.status == PermitStatus.submitted


def all_allow_install(permits: list[Permit], today: date) -> bool:
    return bool(permits) and all(allows_install(p, today) for p in permits)


# --- El permiso con documentos (pedido del cliente, respuestas de Mariana del 20 dic 2026) ---
#
# Ya no se registra el permiso a mano: se suben el permiso radicado, el
# formulario de radicación y el permiso firmado por el inspector. Las reglas
# aceptan el registro viejo **o** los documentos, así que las obras con
# permisos ya registrados no cambian:
# - radicado = hay un permiso radicado (o el firmado, o un registro no rechazado);
# - aprobado = está el permiso firmado por el inspector («cuando el inspector
#   lo pasa»), o todos los registros viejos aprobados y vigentes;
# - deja instalar = aprobado, o radicado con PERMIT_FILED_ALLOWS_INSTALL.
# El rechazo de la ciudad va en una nota de la obra; la fecha de vencimiento
# es opcional y vive en la obra (`projects.permit_expires_on`).
PERMIT_FILED_DOC = "permit_filed"
PERMIT_SIGNED_DOC = "permit_signed"


async def permit_documents(db: AsyncSession, project_id: uuid.UUID) -> set[str]:
    """Qué documentos del permiso tiene la obra (sin contar los borrados)."""
    from app.modules.field_ops.models import Evidence

    filas = (await db.execute(select(Evidence.category).where(
        Evidence.project_id == project_id, Evidence.deleted_at.is_(None),
        Evidence.category.in_((PERMIT_FILED_DOC, PERMIT_SIGNED_DOC, "permit_application"))).distinct())).scalars()
    return set(filas)


async def permit_state(db: AsyncSession, project: Project, today: date) -> dict:
    permisos = await permits_of(db, project.id)
    docs = await permit_documents(db, project.id)
    firmado = PERMIT_SIGNED_DOC in docs
    radicado_doc = PERMIT_FILED_DOC in docs
    filed = firmado or radicado_doc or any(p.status != PermitStatus.rejected for p in permisos)
    approved = firmado or all_cleared(permisos, today)
    allows = approved or (radicado_doc and get_settings().PERMIT_FILED_ALLOWS_INSTALL) or all_allow_install(permisos, today)
    vence = project.permit_expires_on
    return {
        "filed": filed,
        "approved": approved,
        "allows_install": allows,
        "has_documents": bool(docs),
        "has_any": bool(permisos) or bool(docs),
        "has_number": any(p.permit_number for p in permisos),
        "legacy_count": len(permisos),
        "expires_on": vence,
        "is_expired": bool(vence and vence < today),
    }


async def advance_after_documents(db: AsyncSession, *, project: Project, user) -> None:
    """Lo que antes hacía registrar el permiso: con el radicado (o el firmado)
    el expediente pasa a «Permiso en trámite» y, si ya deja instalar, a «Listo
    para instalar». Si el expediente ya pasó de ahí, no se mueve."""
    await db.refresh(project)  # la subida del archivo ya hizo commit
    today = await org_today(db, project.organization_id)
    estado = await permit_state(db, project, today)
    if not estado["filed"]:
        return
    await advance_case(db, project=project, to_stage="permit_in_progress", user=user,
                       reason="Permiso municipal radicado")
    if estado["allows_install"]:
        await advance_case(db, project=project, to_stage="ready_to_install", user=user,
                           reason="Permisos municipales despejados")
    await db.commit()


async def set_permit_expiry(db: AsyncSession, *, organization_id: uuid.UUID, user, project_id: uuid.UUID,
                            expires_on: date | None) -> dict:
    """«Vence el», opcional (respuesta 1 de Mariana): solo sirve para el aviso
    de vencimiento; no frena nada."""
    project = await get_visible_project(db, organization_id=organization_id, user=user, project_id=project_id)
    antes = project.permit_expires_on
    project.permit_expires_on = expires_on
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=user.id,
        action="permits.expiry_set", entity_type="Project", entity_id=str(project.id),
        before_data={"permit_expires_on": antes.isoformat() if antes else None},
        after_data={"permit_expires_on": expires_on.isoformat() if expires_on else None},
    )
    await db.commit()
    await db.refresh(project)
    return await permit_state(db, project, await org_today(db, organization_id))


def as_response(permit: Permit, today: date) -> dict:
    """La respuesta de la API, con vencido y despejado calculados al día de la
    organización."""
    from app.modules.field_ops.schemas import PermitResponse

    datos = PermitResponse.model_validate(
        {**{c.name: getattr(permit, c.name) for c in Permit.__table__.columns},
         "is_expired": permit.is_expired_on(today), "is_cleared": permit.is_cleared_on(today),
         "allows_install": allows_install(permit, today)}
    )
    return datos.model_dump()


async def list_permits(db: AsyncSession, *, organization_id: uuid.UUID, user, project_id: uuid.UUID) -> list[dict]:
    await get_visible_project(db, organization_id=organization_id, user=user, project_id=project_id)
    today = await org_today(db, organization_id)
    return [as_response(p, today) for p in await permits_of(db, project_id)]


async def record_permit(
    db: AsyncSession, *, organization_id: uuid.UUID, user, project_id: uuid.UUID, data: dict
) -> Permit:
    project = await get_visible_project(db, organization_id=organization_id, user=user, project_id=project_id)
    permit = Permit(organization_id=organization_id, project_id=project.id, **data)
    _validate(permit, await org_today(db, organization_id))
    db.add(permit)
    await db.flush()
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=user.id,
        action="permits.recorded", entity_type="Permit", entity_id=str(permit.id),
        after_data=_snapshot(permit),
    )
    return await _finish(db, project=project, permit=permit, user=user)


async def update_permit(
    db: AsyncSession, *, organization_id: uuid.UUID, user, permit_id: uuid.UUID, changes: dict
) -> Permit:
    permit = (
        await db.execute(
            select(Permit).where(Permit.id == permit_id, Permit.organization_id == organization_id)
        )
    ).scalar_one_or_none()
    if permit is None:
        raise NotFoundError("El permiso no existe.", code="permit_not_found")
    project = await get_visible_project(
        db, organization_id=organization_id, user=user, project_id=permit.project_id
    )
    antes = _snapshot(permit)
    for campo, valor in changes.items():
        setattr(permit, campo, valor)
    _validate(permit, await org_today(db, organization_id))
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=user.id,
        action="permits.updated", entity_type="Permit", entity_id=str(permit.id),
        before_data=antes, after_data=_snapshot(permit),
    )
    return await _finish(db, project=project, permit=permit, user=user)


async def _finish(db: AsyncSession, *, project: Project, permit: Permit, user) -> dict:
    """Avanza el expediente hasta donde los permisos lo permitan y guarda todo
    junto. Pueden ser dos pasos si el permiso se registra ya aprobado."""
    permit_id, org_id, estado = permit.id, permit.organization_id, permit.status
    await advance_case(db, project=project, to_stage="permit_in_progress", user=user,
                       reason="Permiso municipal radicado")
    today = await org_today(db, org_id)
    if all_allow_install(await permits_of(db, project.id), today):
        await advance_case(db, project=project, to_stage="ready_to_install", user=user,
                           reason="Permisos municipales despejados")
    await db.commit()

    domain_events.emit(
        "permit.recorded",
        {"permit_id": str(permit_id), "project_id": str(project.id),
         "organization_id": str(org_id), "status": str(estado)},
    )
    guardado = (await db.execute(select(Permit).where(Permit.id == permit_id))).scalar_one()
    return as_response(guardado, today)


def _validate(permit: Permit, today: date) -> None:
    if permit.status not in PERMIT_STATUS_LABELS:
        raise InvalidInputError("El estado «{estado}» no existe.", code="unknown_permit_status",
                                params={"estado": str(permit.status)})
    if not (permit.jurisdiction or "").strip():
        raise InvalidInputError("Indica la ciudad o el condado que emite el permiso.", code="permit_jurisdiction_required")
    if permit.status == PermitStatus.approved and permit.approved_on is None:
        raise InvalidInputError("Un permiso aprobado necesita la fecha de aprobación.", code="permit_approval_date_required")
    if permit.status == PermitStatus.not_required and len((permit.not_required_reason or "").strip()) < 3:
        raise InvalidInputError(
            "Si la instalación no requiere permiso, escribe el motivo.",
            code="permit_not_required_reason_required",
        )
    if permit.approved_on and permit.expires_on and permit.expires_on < permit.approved_on:
        raise InvalidInputError(
            "La fecha de vencimiento no puede ser anterior a la de aprobación.",
            code="permit_dates_inconsistent",
        )
    if permit.filed_on and permit.filed_on > today:
        raise InvalidInputError("La fecha de radicación no puede estar en el futuro.", code="permit_filed_in_future")


def _snapshot(permit: Permit) -> dict:
    return {
        "status": str(permit.status),
        "permit_number": permit.permit_number,
        "jurisdiction": permit.jurisdiction,
        "approved_on": permit.approved_on.isoformat() if permit.approved_on else None,
        "expires_on": permit.expires_on.isoformat() if permit.expires_on else None,
    }
