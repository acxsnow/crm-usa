"""Lo que llega del cliente con un id (cliente, programa, usuario…) tiene que ser
de la organización del token. Sin esto, una petición armada podía colgar de su
expediente o de su actividad el cliente de otra empresa (revisión del 29 nov 2026)."""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.shared.errors import NotFoundError


async def require_in_org(db: AsyncSession, model, obj_id: uuid.UUID | None, organization_id: uuid.UUID,
                         message: str, code: str) -> None:
    """404 si `obj_id` viene y no es de la organización. Vacío pasa."""
    if obj_id is None:
        return
    fila = (await db.execute(select(model.id).where(model.id == obj_id,
                                                    model.organization_id == organization_id))).first()
    if fila is None:
        raise NotFoundError(message, code=code)
