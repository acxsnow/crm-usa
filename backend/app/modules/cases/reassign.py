"""Reasignar el vendedor de un expediente (pedido de Mariana, 18 dic 2026).

Mariana abre en la app los expedientes que los vendedores le pasan, así que
quedan a su nombre y el vendedor no los ve (quien no tiene `cases.read_all` solo
ve los suyos). Reasignar cambia `Case.assigned_salesperson_id`: el expediente
pasa al tablero y a «Mi día» del nuevo vendedor, le llega el aviso «Te
asignaron un expediente» (`case.reassigned`) y los avisos siguientes de ese
expediente. No cambia la etapa ni el historial
(`case_stage_events`) ni quién hizo cada paso; queda en la auditoría.

Lo hace quien revisa expedientes (`cases.review`: Administrador y
Administración). Se puede asignar a cualquier usuario activo de la organización
que pueda abrir expedientes (`cases.create`): vendedores y también
administradores, para devolverlo a quien lo abrió.
"""
import uuid

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.deps import get_effective_permissions
from app.modules.cases.models import Case
from app.modules.users.models import User, UserRole, UserStatus
from app.shared import events as domain_events
from app.shared.audit import record_audit_event
from app.shared.errors import InvalidInputError

PERMISO_DESTINO = "cases.create"


async def eligible_salespeople(db, *, organization_id: uuid.UUID) -> list[User]:
    usuarios = (await db.execute(
        select(User).options(selectinload(User.roles).selectinload(UserRole.role))
        .where(User.organization_id == organization_id, User.status == UserStatus.active)
        .order_by(User.full_name, User.id)
    )).scalars().all()
    return [u for u in usuarios if PERMISO_DESTINO in get_effective_permissions(u)]


async def reassign(db, *, organization_id: uuid.UUID, case: Case, salesperson_id: uuid.UUID,
                   actor_id: uuid.UUID) -> Case:
    destino = next((u for u in await eligible_salespeople(db, organization_id=organization_id)
                    if u.id == salesperson_id), None)
    if destino is None:
        raise InvalidInputError("Ese usuario no existe, no está activo o no puede abrir expedientes.",
                                code="salesperson_not_eligible")
    antes = case.assigned_salesperson_id
    if antes == destino.id:
        return case
    anterior = await db.get(User, antes) if antes else None
    case.assigned_salesperson_id = destino.id
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=actor_id, action="cases.salesperson_reassigned",
        entity_type="case", entity_id=str(case.id),
        before_data={"assigned_salesperson_id": str(antes) if antes else None,
                     "name": anterior.full_name if anterior else None},
        after_data={"assigned_salesperson_id": str(destino.id), "name": destino.full_name},
    )
    await db.commit()
    await db.refresh(case)
    # Aviso al vendedor nuevo («Te asignaron un expediente», módulo 7).
    domain_events.emit("case.salesperson_reassigned", {
        "case_id": str(case.id), "organization_id": str(organization_id),
        "salesperson_id": str(destino.id), "by_user_id": str(actor_id)})
    return case
