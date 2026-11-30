"""Inactivar, volver a activar y borrar artículos de bodega (30 nov 2026).

Pedido del cliente: los artículos no se borran desde la pantalla, se inactivan
(el historial de obras, compras, salidas y contabilidad los sigue usando). Tres
reglas:

- Con existencias no se inactiva: el inventario seguiría sumando unidades que
  ya nadie ve. Primero se sacan con un ajuste o un conteo.
- Si alguien vuelve a crear un artículo que está inactivo (mismo código o mismo
  nombre), la pantalla pregunta si se activa el que ya existe en vez de
  duplicarlo (`inactive_match`).
- Borrar de verdad solo lo hace la limpieza de la base (`purge_unused`), y solo
  con lo que no tiene existencias ni historial. Cada borrado deja un evento de
  auditoría con el código, para que el catálogo de AC Pro del arranque no lo
  vuelva a crear (`deleted_skus`).
"""
from decimal import Decimal

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.shared.audit import record_audit_event
from app.shared.audit_models import AuditEvent
from app.shared.errors import ConflictError

ZERO = Decimal("0")
DELETED_ACTION = "warehouse.item_deleted"


async def stock_total(db: AsyncSession, organization_id, item_id) -> Decimal:
    from app.modules.warehouse.models import WarehouseStock

    total = (await db.execute(select(func.coalesce(func.sum(WarehouseStock.quantity), 0)).where(
        WarehouseStock.organization_id == organization_id, WarehouseStock.item_id == item_id))).scalar_one()
    return Decimal(str(total or 0))


async def require_no_stock(db: AsyncSession, organization_id, item) -> None:
    total = await stock_total(db, organization_id, item.id)
    if total != ZERO:
        raise ConflictError(
            "«{name}» todavía tiene {qty} en bodega. Sácalo con un ajuste o un conteo antes de inactivarlo.",
            code="item_has_stock", params={"name": item.name, "qty": f"{total.normalize():f}"})


async def set_active(db: AsyncSession, *, organization_id, user, item_id, active: bool):
    from app.modules.warehouse.models import WarehouseItem

    item = (await db.execute(select(WarehouseItem).where(
        WarehouseItem.id == item_id, WarehouseItem.organization_id == organization_id)
        .with_for_update().execution_options(populate_existing=True))).scalar_one_or_none()
    if item is None:
        from app.shared.errors import NotFoundError
        raise NotFoundError("El artículo no existe.", code="warehouse_item_not_found")
    if item.active == active:
        return item
    if not active:
        await require_no_stock(db, organization_id, item)
    item.active = active
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="warehouse.item_activated" if active else "warehouse.item_deactivated",
                             entity_type="warehouse_item", entity_id=str(item.id),
                             before_data={"active": not active}, after_data={"active": active, "name": item.name})
    await db.commit()
    await db.refresh(item)
    return item


async def inactive_match(db: AsyncSession, organization_id, *, sku: str | None, name: str | None):
    """El artículo inactivo que alguien está volviendo a crear: mismo código o
    mismo nombre (sin importar mayúsculas ni espacios de más)."""
    from app.modules.warehouse.models import WarehouseItem

    sku = (sku or "").strip() or None
    nombre = " ".join((name or "").split()).lower() or None
    condiciones = []
    if sku:
        condiciones.append(WarehouseItem.sku == sku)
    if nombre:
        condiciones.append(func.lower(func.trim(WarehouseItem.name)) == nombre)
    if not condiciones:
        return None
    return (await db.execute(select(WarehouseItem).where(
        WarehouseItem.organization_id == organization_id, WarehouseItem.active.is_(False), or_(*condiciones))
        .order_by(WarehouseItem.sku.is_(None), WarehouseItem.updated_at.desc()).limit(1))).scalar_one_or_none()


async def deleted_skus(db: AsyncSession, organization_id) -> set[str]:
    filas = (await db.execute(select(AuditEvent.before_data).where(
        AuditEvent.organization_id == organization_id, AuditEvent.action == DELETED_ACTION))).scalars()
    return {d["sku"] for d in filas if isinstance(d, dict) and d.get("sku")}


def _history_tables():
    """Todo lo que usa un artículo y no se puede perder: si aparece en alguna,
    el artículo se inactiva en vez de borrarse."""
    from app.modules.billing.models import QuoteLine
    from app.modules.warehouse.models import (
        ProjectBudgetLine, ProjectDayLogMaterial, WarehouseKitItem, WarehouseMovement, WarehouseReleaseLine,
        WarehouseReceiptLine, WarehouseSerial)

    return {
        "movimientos": (WarehouseMovement, WarehouseMovement.item_id),
        "salidas": (WarehouseReleaseLine, WarehouseReleaseLine.item_id),
        "seriales": (WarehouseSerial, WarehouseSerial.item_id),
        "listas": (WarehouseKitItem, WarehouseKitItem.item_id),
        "presupuestos": (ProjectBudgetLine, ProjectBudgetLine.item_id),
        "diario de obra": (ProjectDayLogMaterial, ProjectDayLogMaterial.item_id),
        "recepciones": (WarehouseReceiptLine, WarehouseReceiptLine.item_id),
        "cotizaciones": (QuoteLine, QuoteLine.warehouse_item_id),
    }


async def purge_plan(db: AsyncSession, organization_id) -> dict:
    """Qué pasaría con cada artículo sin existencias, sin tocar nada."""
    from app.modules.warehouse.models import WarehouseItem, WarehouseStock

    con_existencia = select(WarehouseStock.item_id).where(
        WarehouseStock.organization_id == organization_id).group_by(WarehouseStock.item_id).having(
        func.sum(WarehouseStock.quantity) != 0)
    candidatos = (await db.execute(select(WarehouseItem).where(
        WarehouseItem.organization_id == organization_id, WarehouseItem.id.not_in(con_existencia))
        .order_by(WarehouseItem.name))).scalars().all()
    usos: dict = {}
    ids = [i.id for i in candidatos]
    for etiqueta, (modelo, columna) in _history_tables().items():
        if not ids:
            break
        for (item_id,) in (await db.execute(select(columna).where(columna.in_(ids)).distinct())).all():
            usos.setdefault(item_id, []).append(etiqueta)
    if ids:
        # Ya enviado a QuickBooks: allá existe, así que acá se inactiva.
        from app.modules.quickbooks.models import QuickBooksLink

        por_texto = {str(i): i for i in ids}
        for (local_id,) in (await db.execute(select(QuickBooksLink.local_id).where(
                QuickBooksLink.organization_id == organization_id, QuickBooksLink.local_entity_type == "Item",
                QuickBooksLink.local_id.in_(list(por_texto))))).all():
            usos.setdefault(por_texto[local_id], []).append("QuickBooks")
    borrar = [i for i in candidatos if i.id not in usos]
    inactivar = [(i, usos[i.id]) for i in candidatos if i.id in usos and i.active]
    total = (await db.execute(select(func.count()).select_from(WarehouseItem).where(
        WarehouseItem.organization_id == organization_id))).scalar_one()
    return {"total": total, "without_stock": len(candidatos), "delete": borrar, "deactivate": inactivar,
            "kept_with_stock": total - len(candidatos)}


async def purge_unused(db: AsyncSession, *, organization_id, user, plan: dict) -> dict:
    """Borra lo que no tiene existencias ni historial e inactiva lo que no tiene
    existencias pero sí historial. Todo en una sola transacción."""
    from app.modules.warehouse.models import WarehouseItem, WarehouseStock

    borrar = plan["delete"]
    for item in borrar:
        await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id if user else None,
                                 action=DELETED_ACTION, entity_type="warehouse_item", entity_id=str(item.id),
                                 before_data={"name": item.name, "sku": item.sku, "category": item.category,
                                              "unit_cost": str(item.unit_cost), "reason": "purge_without_stock"})
    from app.modules.quickbooks.models import QuickBooksSyncJob

    ids = [i.id for i in borrar]
    for i in range(0, len(ids), 500):
        lote = ids[i:i + 500]
        # Envíos a QuickBooks que no han salido: el artículo ya no existe.
        await db.execute(delete(QuickBooksSyncJob).where(
            QuickBooksSyncJob.organization_id == organization_id, QuickBooksSyncJob.entity_type == "Item",
            QuickBooksSyncJob.status.in_(["queued", "failed"]),
            QuickBooksSyncJob.local_id.in_([str(x) for x in lote])))
        # Las filas de existencia en cero (ubicaciones que tuvieron algo y quedaron vacías).
        await db.execute(delete(WarehouseStock).where(WarehouseStock.item_id.in_(lote)))
        await db.execute(delete(WarehouseItem).where(WarehouseItem.organization_id == organization_id,
                                                     WarehouseItem.id.in_(lote)))
    for item, usos in plan["deactivate"]:
        item.active = False
        await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id if user else None,
                                 action="warehouse.item_deactivated", entity_type="warehouse_item",
                                 entity_id=str(item.id), before_data={"active": True},
                                 after_data={"active": False, "reason": "purge_without_stock", "used_in": usos})
    await db.commit()
    return {"deleted": len(borrar), "deactivated": len(plan["deactivate"])}
