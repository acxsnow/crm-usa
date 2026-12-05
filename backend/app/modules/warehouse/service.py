"""Existencias de bodega: artículos, ubicaciones, movimientos y conteos.

Todo lo que mueve un saldo pasa por `record_movement`. Nadie escribe
`warehouse_stock` a mano: así el libro de movimientos y el saldo no se pueden
desincronizar, y la regla «el mismo movimiento no se aplica dos veces» vive en
un solo lugar (la clave `source_key`).
"""
import os
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

import structlog
from sqlalchemy import and_, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.modules.billing.money import ZERO, to_money
from app.modules.warehouse.catalogs import lbl
from app.modules.warehouse.catalogs import (
    ADJUSTMENT_REASONS,
    DEFAULT_WAREHOUSE_NAME,
    ITEM_CATEGORIES,
    ITEM_UNITS,
    LOCATION_KINDS,
    MOVEMENT_SIGN,
    MOVEMENT_TYPES,
    MovementType,
)
from app.modules.warehouse.models import (
    WarehouseItem,
    WarehouseLocation,
    WarehouseMovement,
    WarehouseStock,
)
from app.shared import events as domain_events
from app.shared.audit import record_audit_event
from app.shared.decimals import to_quantity
from app.shared.files import storage
from app.shared.i18n import N_, t
from app.shared.errors import ConflictError, InvalidInputError, NotFoundError
from app.shared.text_search import LIKE_ESCAPE, contains_pattern

logger = structlog.get_logger(__name__)

Q2 = Decimal("0.01")


def _q(value) -> Decimal:
    """Cantidad con dos decimales, como la columna."""
    return to_quantity(value)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _price(value, campo: str = "El costo") -> Decimal:
    """Costo o precio de un artículo: nunca negativo (D-009). Aplica al
    formulario, a la carga del Excel y al costo de cada movimiento."""
    monto = to_money(value)
    if monto < ZERO:
        raise InvalidInputError("{campo} no puede ser negativo.", code="negative_amount", params={"campo": campo})
    return monto


# ---------------------------------------------------------------------------
# Ubicaciones
# ---------------------------------------------------------------------------

async def default_location(db: AsyncSession, organization_id: uuid.UUID) -> WarehouseLocation:
    """La bodega. Se crea la primera vez que hace falta (respuesta 1: hay una)."""
    fila = (await db.execute(select(WarehouseLocation).where(
        WarehouseLocation.organization_id == organization_id,
        WarehouseLocation.kind == "warehouse",
    ).order_by(WarehouseLocation.created_at))).scalars().first()
    if fila is None:
        fila = WarehouseLocation(organization_id=organization_id, name=DEFAULT_WAREHOUSE_NAME, kind="warehouse")
        db.add(fila)
        await db.flush()
    return fila


async def get_location(db: AsyncSession, organization_id, location_id) -> WarehouseLocation:
    fila = await db.get(WarehouseLocation, location_id)
    if fila is None or fila.organization_id != organization_id:
        raise NotFoundError("La ubicación no existe.", code="warehouse_location_not_found")
    return fila


def locations_stmt(organization_id, *, active: bool | None = None):
    stmt = select(WarehouseLocation).where(WarehouseLocation.organization_id == organization_id)
    if active is not None:
        stmt = stmt.where(WarehouseLocation.active.is_(active))
    return stmt.order_by(WarehouseLocation.kind, WarehouseLocation.name)


async def save_location(db: AsyncSession, *, organization_id, user, data: dict, location_id=None) -> WarehouseLocation:
    if data["kind"] not in ("warehouse", "truck"):
        raise InvalidInputError("El tipo de ubicación no existe.", code="invalid_location_kind")
    fila = await get_location(db, organization_id, location_id) if location_id else WarehouseLocation(
        organization_id=organization_id)
    if location_id is None:
        db.add(fila)
    fila.name, fila.kind = data["name"].strip(), data["kind"]
    fila.technician_user_id = data.get("technician_user_id")
    if "active" in data:
        fila.active = bool(data["active"])
    await db.flush()
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="warehouse.location_saved", entity_type="warehouse_location",
                             entity_id=str(fila.id), after_data={"name": fila.name, "kind": fila.kind})
    await db.commit()
    await db.refresh(fila)
    return fila


# ---------------------------------------------------------------------------
# Artículos
# ---------------------------------------------------------------------------

async def get_item(db: AsyncSession, organization_id, item_id) -> WarehouseItem:
    item = await db.get(WarehouseItem, item_id)
    if item is None or item.organization_id != organization_id:
        raise NotFoundError("El artículo no existe.", code="warehouse_item_not_found")
    return item


def _matches(q: str):
    """Lo que busca el buscador: nombre, código de AC Pro, número del fabricante,
    marca o proveedor (el técnico busca con lo que tenga a mano)."""
    patron = contains_pattern(q)
    return or_(WarehouseItem.name.ilike(patron, escape=LIKE_ESCAPE), WarehouseItem.sku.ilike(patron, escape=LIKE_ESCAPE),
               WarehouseItem.manufacturer_part.ilike(patron, escape=LIKE_ESCAPE), WarehouseItem.brand.ilike(patron, escape=LIKE_ESCAPE),
               WarehouseItem.supplier_name.ilike(patron, escape=LIKE_ESCAPE))


def items_stmt(organization_id, *, q: str | None = None, category: str | None = None, active: bool | None = None):
    stmt = select(WarehouseItem).where(WarehouseItem.organization_id == organization_id)
    if q:
        stmt = stmt.where(_matches(q))
    if category:
        stmt = stmt.where(WarehouseItem.category == category)
    if active is not None:
        stmt = stmt.where(WarehouseItem.active.is_(active))
    return stmt.order_by(WarehouseItem.name)


def stock_stmt(organization_id, *, q: str | None = None, category: str | None = None, low_only: bool = False):
    """Existencias: los artículos activos con lo que hay, los que están en el
    mínimo primero. El filtro `low_only` va en la consulta y no en Python para
    que la paginación siga contando lo que de verdad se está mostrando.

    La subconsulta del total se arma una sola vez: si se llama dos veces,
    SQLAlchemy le da dos alias distintos y el `ON` del join apunta a uno que no
    está en el `FROM`."""
    sub = _stock_total_subquery(organization_id)
    total = func.coalesce(sub.c.total, 0)
    stmt = (select(WarehouseItem)
            .outerjoin(sub, sub.c.item_id == WarehouseItem.id)
            .where(WarehouseItem.organization_id == organization_id, WarehouseItem.active.is_(True)))
    if q:
        stmt = stmt.where(_matches(q))
    if category:
        stmt = stmt.where(WarehouseItem.category == category)
    below = and_(WarehouseItem.min_quantity.is_not(None), total <= WarehouseItem.min_quantity)
    if low_only:
        stmt = stmt.where(below)
    return stmt.order_by(desc(below), WarehouseItem.name)


def _stock_total_subquery(organization_id):
    return (select(WarehouseStock.item_id.label("item_id"),
                   func.sum(WarehouseStock.quantity).label("total"))
            .where(WarehouseStock.organization_id == organization_id)
            .group_by(WarehouseStock.item_id).subquery())


async def save_item(db: AsyncSession, *, organization_id, user, data: dict, item_id=None) -> WarehouseItem:
    from app.modules.warehouse.categories import check_category

    if data["unit"] not in ITEM_UNITS:
        raise InvalidInputError("La unidad no existe.", code="invalid_item_unit")
    item = await get_item(db, organization_id, item_id) if item_id else None
    await check_category(db, organization_id, data["category"], current=item.category if item else None)
    sku = (data.get("sku") or "").strip() or None
    if sku:
        # Antes llegaba a la restricción única y respondía 500 (D-010). Se
        # revisa antes de agregar el artículo a la sesión, para que la consulta
        # no lo escriba primero.
        repetido = select(WarehouseItem.id).where(WarehouseItem.organization_id == organization_id,
                                                  WarehouseItem.sku == sku)
        if item is not None:
            repetido = repetido.where(WarehouseItem.id != item.id)
        if (await db.execute(repetido)).first() is not None:
            if item is None and (await db.execute(repetido.where(WarehouseItem.active.is_(False)))).first():
                # Lo están volviendo a crear: la pantalla ofrece activar el que ya existe.
                raise ConflictError("Ya existe un artículo inactivo con el código {sku}. Actívalo en vez de crearlo otra vez.",
                                    code="inactive_item_exists", params={"sku": sku})
            raise ConflictError("Ya existe un artículo con el código {sku}.", code="duplicate_sku", params={"sku": sku})
    if item is not None and item.active and data.get("active") is False:
        from app.modules.warehouse.item_status import require_no_stock

        await require_no_stock(db, organization_id, item)
    if item is None:
        item = WarehouseItem(organization_id=organization_id)
        db.add(item)
    item.name = data["name"].strip()
    item.sku = sku
    item.brand = (data.get("brand") or "").strip() or None
    item.manufacturer_part = (data.get("manufacturer_part") or "").strip() or None
    item.category, item.unit = data["category"], data["unit"]
    item.unit_cost = _price(data.get("unit_cost") or 0)
    item.sale_price = None if data.get("sale_price") in (None, "") else _price(data["sale_price"], "El precio de venta")
    item.supplier_name = (data.get("supplier_name") or "").strip() or None
    item.has_serial = bool(data.get("has_serial"))
    item.min_quantity = None if data.get("min_quantity") in (None, "") else _q(data["min_quantity"])
    item.notes = (data.get("notes") or "").strip() or None
    if "active" in data:
        item.active = bool(data["active"])
    await db.flush()
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="warehouse.item_saved", entity_type="warehouse_item", entity_id=str(item.id),
                             after_data={"name": item.name, "sku": item.sku, "category": item.category})
    await db.commit()
    await db.refresh(item)
    return item


async def _find_item(db, organization_id, *, sku: str | None, name: str) -> WarehouseItem | None:
    """El mismo artículo de una carga anterior. Por referencia (SKU) cuando la
    hay, que es lo único que no cambia entre un Excel y el siguiente.

    Por nombre solo se busca un artículo **sin código**: AC Pro tiene productos
    con el mismo nombre y distinto código (la cinta de espuma de Armacell 36140 y
    la de Diversitech 3088), y si el nombre bastara el segundo pisaría el código
    del primero y se perdería (ataque del 24 oct, hallazgo A2). Así un catálogo
    cargado antes sin códigos los recibe en la carga siguiente.
    """
    if sku:
        fila = (await db.execute(select(WarehouseItem).where(
            WarehouseItem.organization_id == organization_id, WarehouseItem.sku == sku))).scalar_one_or_none()
        if fila is not None:
            return fila
    mismo_nombre = select(WarehouseItem).where(WarehouseItem.organization_id == organization_id,
                                               func.lower(WarehouseItem.name) == name.lower())
    if sku:
        mismo_nombre = mismo_nombre.where(or_(WarehouseItem.sku.is_(None), WarehouseItem.sku == ""))
    return (await db.execute(mismo_nombre.order_by(WarehouseItem.created_at).limit(1))).scalars().first()


# ---------------------------------------------------------------------------
# Movimientos y saldo
# ---------------------------------------------------------------------------

async def stock_quantity(db: AsyncSession, organization_id, *, item_id, location_id) -> Decimal:
    fila = (await db.execute(select(WarehouseStock).where(
        WarehouseStock.organization_id == organization_id, WarehouseStock.item_id == item_id,
        WarehouseStock.location_id == location_id))).scalar_one_or_none()
    return _q(fila.quantity) if fila is not None else ZERO


async def _apply_to_stock(db: AsyncSession, organization_id, *, item_id, location_id, delta: Decimal) -> WarehouseStock:
    fila = (await db.execute(select(WarehouseStock).where(
        WarehouseStock.organization_id == organization_id, WarehouseStock.item_id == item_id,
        WarehouseStock.location_id == location_id).with_for_update())).scalar_one_or_none()
    if fila is None:
        fila = WarehouseStock(organization_id=organization_id, item_id=item_id, location_id=location_id,
                              quantity=ZERO)
        db.add(fila)
    fila.quantity = _q(fila.quantity) + delta
    await db.flush()
    return fila


async def record_movement(
    db: AsyncSession,
    *,
    organization_id,
    user,
    item_id,
    location_id,
    movement_type: str,
    quantity,
    unit_cost=None,
    reference: str | None = None,
    note: str | None = None,
    project_id=None,
    to_location_id=None,
    movement_date: date | None = None,
    source_key: str | None = None,
    commit: bool = True,
    serials: list[str] | None = None,
    reason: str | None = None,
) -> WarehouseMovement:
    """Registra un movimiento y mueve el saldo en la misma transacción.

    `quantity` es la magnitud para entrada, salida, devolución y traslado (el
    signo lo pone el tipo), y el delta con signo para un ajuste.

    Con `source_key` el movimiento es idempotente: repetir la misma factura o el
    mismo conteo devuelve el movimiento ya hecho y no vuelve a tocar el saldo.

    Un artículo con serial (D-007) devuelve a bodega con el serial de cada
    unidad, y puede entrar con ellos. La salida los anota en la entrega de la
    orden (`releases.deliver_order`), no aquí.
    """
    if movement_type not in MOVEMENT_TYPES:
        raise InvalidInputError("El tipo de movimiento no existe.", code="invalid_movement_type")
    if movement_type == MovementType.TRASLADO and to_location_id is None:
        raise InvalidInputError("Un traslado necesita la ubicación de destino.", code="transfer_destination_required")
    if movement_type == MovementType.AJUSTE:
        # Todo ajuste dice por qué (26 nov 2026). Quien no lo da es un conteo.
        reason = reason or "count"
        if reason not in ADJUSTMENT_REASONS:
            raise InvalidInputError("El motivo del ajuste no existe.", code="invalid_adjustment_reason")
    else:
        reason = None

    if source_key is not None:
        previo = (await db.execute(select(WarehouseMovement).where(
            WarehouseMovement.organization_id == organization_id,
            WarehouseMovement.source_key == source_key))).scalar_one_or_none()
        if previo is not None:
            return previo

    # Serializa los movimientos del mismo artículo: protege el costo promedio
    # y el saldo cuando dos recepciones distintas llegan simultáneamente.
    item = (await db.execute(select(WarehouseItem).where(
        WarehouseItem.organization_id == organization_id, WarehouseItem.id == item_id
    ).with_for_update())).scalar_one_or_none()
    if item is None:
        raise NotFoundError("El artículo no existe.", code="warehouse_item_not_found")

    cantidad = _q(quantity)
    if movement_type == MovementType.AJUSTE:
        delta = cantidad
    else:
        if cantidad <= ZERO:
            raise InvalidInputError("La cantidad debe ser mayor que cero.", code="invalid_quantity")
        delta = cantidad * MOVEMENT_SIGN[movement_type]

    if movement_type == MovementType.SALIDA or movement_type == MovementType.TRASLADO:
        if delta == ZERO:
            raise InvalidInputError("La cantidad debe ser mayor que cero.", code="invalid_quantity")

    con_serial = movement_type in (MovementType.ENTRADA, MovementType.DEVOLUCION) or bool(serials)
    serial_item = item if con_serial else None
    if serials:
        if serial_item is None or not serial_item.has_serial:
            raise InvalidInputError("Este artículo no lleva serial.", code="serials_not_expected")
        if movement_type not in (MovementType.ENTRADA, MovementType.DEVOLUCION):
            raise InvalidInputError("Los seriales se anotan al recibir, al entregar y al devolver.",
                                    code="serials_not_expected")

    if movement_type == MovementType.DEVOLUCION and project_id is not None:
        # A la obra solo vuelve lo que salió para ella: sin tope, una devolución
        # de más inflaba la existencia y dejaba negativo el costo de la obra
        # (D-008).
        pendiente = await project_outstanding(db, organization_id, project_id=project_id, item_id=item_id)
        if cantidad > pendiente:
            raise InvalidInputError(
                "A esta obra solo le quedan {pendiente} por devolver de este artículo.",
                code="return_exceeds_delivered", params={"pendiente": pendiente})

    if movement_type == MovementType.TRASLADO:
        # Sin estos topes, trasladar de más dejaba la bodega en negativo y la
        # camioneta con material que no existe (QA de bodega, 10 nov 2026).
        if to_location_id == location_id:
            raise InvalidInputError("El origen y el destino del traslado son la misma ubicación.",
                                    code="transfer_same_location")
        en_origen = (await db.execute(select(WarehouseStock.quantity).where(
            WarehouseStock.organization_id == organization_id, WarehouseStock.item_id == item_id,
            WarehouseStock.location_id == location_id))).scalar_one_or_none()
        if cantidad > _q(en_origen or ZERO):
            raise InvalidInputError("En el origen solo hay {valor1} de este artículo.",
                                    code="transfer_exceeds_stock", params={"valor1": _q(en_origen or ZERO)})

    # Lo que había antes de mover: contra esto se detecta si el movimiento dejó
    # el artículo en su mínimo.
    total_antes = await _total_quantity(db, organization_id, item_id)

    movimiento = WarehouseMovement(
        organization_id=organization_id, item_id=item_id, location_id=location_id,
        to_location_id=to_location_id if movement_type == MovementType.TRASLADO else None,
        movement_type=movement_type, quantity=delta,
        unit_cost=None if unit_cost is None else _price(unit_cost),
        movement_date=movement_date or await _today(db, organization_id),
        reference=(reference or "").strip() or None, note=(note or "").strip() or None,
        project_id=project_id, source_key=source_key, reason=reason, created_by_user_id=user.id if user else None,
        recorded_at=_now(),
    )
    db.add(movimiento)
    await db.flush()

    # Al trasladar, la cantidad sale de `location_id` y entra a la otra.
    await _apply_to_stock(db, organization_id, item_id=item_id, location_id=location_id, delta=delta)
    if movement_type == MovementType.TRASLADO:
        await _apply_to_stock(db, organization_id, item_id=item_id, location_id=to_location_id, delta=-delta)
    else:
        await _avisar_si_bajo_del_minimo(db, organization_id, item_id=item_id, total_antes=total_antes, delta=delta)

    if serial_item is not None and serial_item.has_serial:
        from app.modules.warehouse import serials as serial_svc

        if movement_type == MovementType.ENTRADA:
            await serial_svc.receive(db, organization_id=organization_id, user=user, item=serial_item, serials=serials,
                                     cantidad=cantidad, location_id=location_id)
        else:
            await serial_svc.return_to_stock(db, organization_id=organization_id, user=user, item=serial_item,
                                             serials=serials, cantidad=cantidad, project_id=project_id,
                                             location_id=location_id)

    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id if user else None,
                             action=f"warehouse.movement_{movement_type}", entity_type="warehouse_movement",
                             entity_id=str(movimiento.id),
                             after_data={"item_id": str(item_id), "quantity": str(delta)})
    if commit:
        await db.commit()
        await db.refresh(movimiento)
    return movimiento


async def project_outstanding(db: AsyncSession, organization_id, *, project_id, item_id) -> Decimal:
    """Lo que salió para la obra y no ha vuelto: la salida se guarda negativa y
    la devolución positiva, así que es el negativo de la suma. Nunca menos de cero."""
    total = (await db.execute(select(func.sum(WarehouseMovement.quantity)).where(
        WarehouseMovement.organization_id == organization_id, WarehouseMovement.project_id == project_id,
        WarehouseMovement.item_id == item_id,
        WarehouseMovement.movement_type.in_((MovementType.SALIDA, MovementType.DEVOLUCION))))).scalar()
    return max(_q(-(total or ZERO)), ZERO)


async def lock_items(db: AsyncSession, organization_id, item_ids) -> None:
    """Bloquea varios artículos de una vez y siempre en el mismo orden (por id):
    dos recepciones o conteos con los mismos artículos en distinto orden no se
    traban entre sí (Postgres mataría una con «deadlock»), y el conteo lee la
    existencia ya con el artículo bloqueado."""
    ids = sorted({i for i in item_ids if i is not None}, key=str)
    if ids:
        await db.execute(select(WarehouseItem.id).where(WarehouseItem.organization_id == organization_id,
                                                        WarehouseItem.id.in_(ids))
                         .order_by(WarehouseItem.id).with_for_update())


async def apply_average_cost(db: AsyncSession, organization_id, *, item: WarehouseItem, quantity, unit_cost) -> Decimal:
    """Costo promedio ponderado (26 nov 2026): lo que entra a otro precio mueve
    el costo del artículo según cuánto había y cuánto llega. Se llama ANTES de
    registrar la entrada, con la existencia de todas las ubicaciones.

    Sin existencia (o con existencia negativa por una entrega sin stock,
    D-BOD-4) el costo pasa a ser el de la compra."""
    cantidad, costo = _q(quantity), _price(unit_cost)
    if cantidad <= ZERO:
        return to_money(item.unit_cost)
    # Dos entradas a la vez del mismo artículo leerían la misma existencia y el
    # mismo costo: se bloquea el artículo y se relee su costo antes de promediar
    # (el mismo candado que toma `record_movement` después, en la misma
    # transacción). Solo se relee el costo: otros cambios en `item` se conservan.
    vigente = (await db.execute(select(WarehouseItem.unit_cost).where(WarehouseItem.id == item.id)
                                .with_for_update())).scalar_one()
    # Lo que está en memoria puede ser viejo: si queda igual al valor nuevo, la
    # sesión no vería cambio y no lo guardaría. Se le da el valor real primero.
    set_committed_value(item, "unit_cost", vigente)
    hay = await _total_quantity(db, organization_id, item.id)
    if hay <= ZERO:
        nuevo = costo
    else:
        nuevo = to_money((hay * to_money(vigente) + cantidad * costo) / (hay + cantidad))
    item.unit_cost = nuevo
    await db.flush()
    return nuevo


async def _total_quantity(db: AsyncSession, organization_id, item_id) -> Decimal:
    """Lo que hay del artículo sumando todas las ubicaciones."""
    total = (await db.execute(select(func.sum(WarehouseStock.quantity)).where(
        WarehouseStock.organization_id == organization_id, WarehouseStock.item_id == item_id))).scalar()
    return _q(total or ZERO)


async def _avisar_si_bajo_del_minimo(db, organization_id, *, item_id, total_antes: Decimal, delta: Decimal) -> None:
    """Avisa cuando el movimiento dejó el artículo en su mínimo.

    Solo al cruzar el mínimo, no en cada salida que lo deja por debajo: si no,
    el aviso se repetiría con cada entrega de la temporada."""
    if delta >= ZERO:
        return
    item = await db.get(WarehouseItem, item_id)
    if item is None or item.min_quantity is None:
        return
    minimo, despues = _q(item.min_quantity), total_antes + delta
    if total_antes > minimo >= despues:
        domain_events.emit("warehouse.stock_low", {
            "organization_id": str(organization_id), "item_id": str(item_id), "item_name": item.name,
            "existencia": str(despues), "minimo": str(minimo)})


async def _today(db, organization_id) -> date:
    from app.modules.field_ops.clock import org_today

    return await org_today(db, organization_id)


def movements_stmt(organization_id, *, item_id=None, location_id=None, movement_type=None,
                   project_id=None, date_from=None, date_to=None):
    stmt = select(WarehouseMovement).where(WarehouseMovement.organization_id == organization_id)
    if item_id:
        stmt = stmt.where(WarehouseMovement.item_id == item_id)
    if location_id:
        stmt = stmt.where(WarehouseMovement.location_id == location_id)
    if movement_type:
        stmt = stmt.where(WarehouseMovement.movement_type == movement_type)
    if project_id:
        stmt = stmt.where(WarehouseMovement.project_id == project_id)
    if date_from:
        stmt = stmt.where(WarehouseMovement.movement_date >= date_from)
    if date_to:
        stmt = stmt.where(WarehouseMovement.movement_date <= date_to)
    # La carga inicial deja cientos de movimientos con la misma fecha y la misma
    # hora de creación (`now()` es la del inicio de la transacción); sin
    # desempate la paginación repite y omite filas (D-003). `recorded_at` lleva
    # la hora exacta en que se registró cada uno y el id deja el orden único.
    return stmt.order_by(WarehouseMovement.movement_date.desc(), WarehouseMovement.created_at.desc(),
                         WarehouseMovement.recorded_at.desc().nulls_last(), WarehouseMovement.id.desc())


# ---------------------------------------------------------------------------
# Carga inicial desde el Excel del cliente
# ---------------------------------------------------------------------------

# Columna de la hoja «Catálogo» (cuestionario del 19 de octubre) → campo del
# artículo. Se busca por el nombre de la columna y no por su posición, para que
# mover una columna en el Excel no cargue el proveedor como categoría.
CATALOG_COLUMNS: dict[str, tuple[str, ...]] = {
    "name": ("nombre del material", "nombre", "material"),
    "sku": ("referencia / sku", "referencia", "sku", "código ac pro", "codigo ac pro", "ac pro"),
    "manufacturer_part": ("número del fabricante", "numero del fabricante", "número de fabricante",
                          "numero de fabricante", "mfg #", "mfg"),
    "brand": ("marca",),
    "category": ("categoría", "categoria"),
    "unit": ("unidad",),
    "unit_cost": ("costo unitario", "costo"),
    "supplier_name": ("proveedor habitual", "proveedor"),
    "quantity": ("cantidad en bodega hoy", "cantidad en bodega", "cantidad hoy", "existencia"),
    "min_quantity": ("cantidad mínima", "cantidad minima", "mínimo", "minimo"),
    "notes": ("notas",),
    "has_serial": ("¿lleva serial?", "lleva serial", "serial"),
}

# La fila gris de ejemplo no se borra ni se cuenta (hoja «Cómo llenar»).
_SKIP_PREFIXES = ("ejemplo",)


def _texto(valor) -> str | None:
    """Una celda como texto. Los códigos de AC Pro son números («3496») y el
    Excel los guarda como número: sin esto llegaban como `Decimal('3496')` y la
    fila fallaba al limpiarle los espacios (o quedaba «3496.0»)."""
    if valor is None:
        return None
    if isinstance(valor, (int, float, Decimal)) and not isinstance(valor, bool):
        numero = Decimal(str(valor))
        return str(int(numero)) if numero == numero.to_integral_value() else str(numero)
    return str(valor).strip() or None


def _truthy(valor) -> bool:
    if isinstance(valor, bool):
        return valor
    if valor is None:
        return False
    return str(valor).strip().casefold() in ("sí", "si", "s", "yes", "y", "true", "1", "x")


def _header_row(filas: list[list]) -> int | None:
    for i, fila in enumerate(filas[:15]):
        textos = {str(c).strip().casefold() for c in fila if c is not None}
        if any(t.startswith("nombre del material") or t == "nombre" for t in textos):
            return i
    return None


def _column_map(fila: list) -> dict[str, int]:
    """Campo del artículo → índice de columna, tolerando espacios y mayúsculas."""
    cabeceras = {i: str(c).strip().casefold() for i, c in enumerate(fila) if c is not None}
    mapa: dict[str, int] = {}
    for campo, alias in CATALOG_COLUMNS.items():
        for indice, texto in cabeceras.items():
            if campo in mapa:
                break
            if any(texto == a or texto.startswith(a) for a in alias):
                mapa[campo] = indice
    return mapa


def rows_from_catalog_sheet(filas: list[list]) -> list[dict]:
    """Filas de la hoja «Catálogo» como diccionarios listos para `import_catalog`."""
    cabecera = _header_row(filas)
    if cabecera is None:
        raise InvalidInputError("No encontré la hoja «Catálogo» con la columna «Nombre del material».",
                                code="catalog_sheet_not_found")
    mapa = _column_map(filas[cabecera])
    if "name" not in mapa:
        raise InvalidInputError("La hoja «Catálogo» no tiene la columna «Nombre del material».",
                                code="catalog_name_column_missing")

    def celda(fila: list, campo: str):
        indice = mapa.get(campo)
        return fila[indice] if indice is not None and indice < len(fila) else None

    filas_out: list[dict] = []
    for fila in filas[cabecera + 1:]:
        if not any(c is not None and str(c).strip() for c in fila):
            continue
        nombre = str(celda(fila, "name") or "").strip()
        if nombre.casefold().startswith(_SKIP_PREFIXES):
            continue
        filas_out.append({
            "name": nombre,
            "sku": _texto(celda(fila, "sku")),
            "manufacturer_part": _texto(celda(fila, "manufacturer_part")),
            "brand": _texto(celda(fila, "brand")),
            "category": _texto(celda(fila, "category")),
            "unit": _texto(celda(fila, "unit")),
            "unit_cost": celda(fila, "unit_cost"),
            "supplier_name": _texto(celda(fila, "supplier_name")),
            "quantity": celda(fila, "quantity"),
            "min_quantity": celda(fila, "min_quantity"),
            "notes": _texto(celda(fila, "notes")),
            "has_serial": _truthy(celda(fila, "has_serial")),
        })
    return filas_out

async def import_catalog(db: AsyncSession, *, organization_id, user, rows: list[dict], filename: str | None = None,
                         replace_stock: bool = False) -> dict:
    """Crea o actualiza los artículos del catálogo y registra el conteo inicial.

    Es la carga del fin de semana (D-BOD-1): la primera vez que aparece un
    artículo, su cantidad entra como movimiento `entrada` de «conteo inicial»,
    con clave por artículo, para que volver a subir el mismo archivo no sume la
    cantidad dos veces. Los artículos que ya existían solo se actualizan en sus
    datos descriptivos; su existencia se corrige con un conteo.

    Una fila mala no aborta la carga: se cuenta y se explica en `errores`.
    """
    from app.modules.warehouse.catalogs import ITEM_UNITS as UNITS
    from app.modules.warehouse.catalogs import code_of
    from app.modules.warehouse.categories import create_category, list_categories

    bodega = await default_location(db, organization_id)
    # Las categorías de la organización (siembra las iniciales si no tiene).
    # Una categoría que el Excel trae y no existe se crea: la hoja «Listas»
    # dejaba al cliente agregar las suyas.
    categorias = {c.code: c.label for c in await list_categories(db, organization_id)}
    nuevas: list[str] = []
    creados = actualizados = omitidos = reactivados = 0
    iniciales = 0
    errores: list[dict] = []

    for numero, fila in enumerate(rows, start=1):
        nombre = (_texto(fila.get("name")) or "")
        if not nombre:
            omitidos += 1
            continue
        # Cada fila en su propio punto de guardado: una fila mala se deshace
        # sola y la carga sigue con la siguiente.
        try:
            async with db.begin_nested():
                categoria, ok_cat = code_of(_texto(fila.get("category")), categorias, "other")
                if not ok_cat:
                    nueva = await create_category(db, organization_id=organization_id, user=user,
                                                  label=_texto(fila.get("category")) or "", commit=False)
                    categorias[nueva.code] = nueva.label
                    nuevas.append(nueva.label)
                    categoria = nueva.code
                unidad, ok_uni = code_of(_texto(fila.get("unit")), UNITS, "unit")
                if not ok_uni:
                    errores.append({"fila": numero, "error": f"Unidad «{fila.get('unit')}» no reconocida; "
                                                            "se guardó como «unidades»."})

                sku = _texto(fila.get("sku"))
                marca = _texto(fila.get("brand"))
                fabricante = _texto(fila.get("manufacturer_part"))
                item = await _find_item(db, organization_id, sku=sku, name=nombre)
                cantidad = _q(fila.get("quantity") or 0)
                if item is None:
                    item = WarehouseItem(
                        organization_id=organization_id, name=nombre, sku=sku, category=categoria, unit=unidad,
                        brand=marca, manufacturer_part=fabricante,
                        unit_cost=_price(fila.get("unit_cost") or 0),
                        supplier_name=(fila.get("supplier_name") or "").strip() or None,
                        has_serial=bool(fila.get("has_serial")),
                        min_quantity=None if fila.get("min_quantity") in (None, "") else _q(fila["min_quantity"]),
                        notes=(fila.get("notes") or "").strip() or None,
                    )
                    db.add(item)
                    await db.flush()
                    creados += 1
                    if cantidad != ZERO:
                        await record_movement(db, organization_id=organization_id, user=user, item_id=item.id,
                                              location_id=bodega.id, movement_type=MovementType.ENTRADA,
                                              quantity=cantidad, unit_cost=item.unit_cost, reference="Conteo inicial",
                                              note=f"Carga del catálogo ({filename or 'Excel'})",
                                              source_key=f"initial-count:{item.id}", commit=False)
                        iniciales += 1
                else:
                    item.name, item.category, item.unit = nombre, categoria, unidad
                    if sku:
                        item.sku = sku
                    item.brand = marca or item.brand
                    item.manufacturer_part = fabricante or item.manufacturer_part
                    item.unit_cost = _price(fila.get("unit_cost") or item.unit_cost or 0)
                    item.supplier_name = (fila.get("supplier_name") or "").strip() or item.supplier_name
                    item.has_serial = bool(fila.get("has_serial")) or item.has_serial
                    if fila.get("min_quantity") not in (None, ""):
                        item.min_quantity = _q(fila["min_quantity"])
                    item.notes = (fila.get("notes") or "").strip() or item.notes
                    if not item.active:
                        # Lo vuelven a cargar: se activa el que ya existe en vez de duplicarlo.
                        item.active = True
                        reactivados += 1
                    actualizados += 1
                    if replace_stock:
                        actual = await stock_quantity(db, organization_id, item_id=item.id, location_id=bodega.id)
                        if cantidad != actual:
                            await record_movement(db, organization_id=organization_id, user=user, item_id=item.id,
                                                  location_id=bodega.id, movement_type=MovementType.AJUSTE,
                                                  quantity=cantidad - actual, reference="Conteo inicial",
                                                  note=f"Recarga del catálogo ({filename or 'Excel'})", commit=False)
                            iniciales += 1
        except Exception as exc:  # noqa: BLE001 — una fila mala no puede tumbar la carga entera
            errores.append({"fila": numero, "error": str(exc)})

    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="warehouse.catalog_imported", entity_type="warehouse_item",
                             after_data={"creados": creados, "actualizados": actualizados, "errores": len(errores),
                                         "categorias_nuevas": nuevas})
    await db.commit()
    return {"creados": creados, "actualizados": actualizados, "reactivados": reactivados, "omitidos": omitidos,
            "conteo_inicial": iniciales, "errores": errores, "categorias_nuevas": nuevas}


# ---------------------------------------------------------------------------
# Conteo físico
# ---------------------------------------------------------------------------

async def register_count(db: AsyncSession, *, organization_id, user, location_id, lines: list[dict],
                         note: str | None = None, counted_on: date | None = None, initial: bool = False) -> dict:
    """Cuadra el saldo con lo contado. La diferencia queda como movimiento
    `ajuste` con su motivo, nunca como un saldo escrito a mano.

    `initial` es el conteo del arranque (respuesta 12, D-BOD-1): lo que aparece
    de más no es una ganancia sino el inventario con el que se empieza, así que
    entra como `entrada` (en contabilidad, contra el patrimonio inicial) y, si
    la línea trae costo, ese costo pasa al artículo."""
    ubicacion = await get_location(db, organization_id, location_id)
    vistos: set = set()
    for linea in lines:
        if linea["item_id"] in vistos:
            raise InvalidInputError("Un artículo aparece dos veces en el conteo.", code="count_duplicate_item")
        vistos.add(linea["item_id"])
        if _q(linea["counted_quantity"]) < ZERO:
            raise InvalidInputError("La cantidad contada no puede ser negativa.", code="invalid_quantity")
    referencia = "Conteo inicial" if initial else "Conteo físico"
    await lock_items(db, organization_id, [linea["item_id"] for linea in lines])
    ajustes, sin_cambio = [], 0
    for linea in lines:
        item = await get_item(db, organization_id, linea["item_id"])
        contado = _q(linea["counted_quantity"])
        costo = linea.get("unit_cost")
        if costo not in (None, ""):
            costo = _price(costo)
        else:
            costo = None
        seriales = linea.get("serials") or None
        actual = await stock_quantity(db, organization_id, item_id=item.id, location_id=ubicacion.id)
        diferencia = contado - actual
        if initial and item.has_serial and diferencia > ZERO:
            from app.modules.warehouse.serials import _check_count, clean_list, whole_units

            seriales = clean_list(item, seriales)
            _check_count(item, seriales, whole_units(item, diferencia), N_("contada"))
        if diferencia == ZERO:
            if initial and costo is not None and actual == ZERO:
                item.unit_cost = costo
            sin_cambio += 1
            continue
        if initial and diferencia > ZERO:
            if costo is not None:
                await apply_average_cost(db, organization_id, item=item, quantity=diferencia, unit_cost=costo)
            movimiento = await record_movement(
                db, organization_id=organization_id, user=user, item_id=item.id, location_id=ubicacion.id,
                movement_type=MovementType.ENTRADA, quantity=diferencia, unit_cost=item.unit_cost,
                reference=referencia, note=(note or "").strip() or None, movement_date=counted_on, commit=False,
                serials=seriales)
        else:
            movimiento = await record_movement(
                db, organization_id=organization_id, user=user, item_id=item.id, location_id=ubicacion.id,
                movement_type=MovementType.AJUSTE, quantity=diferencia, unit_cost=item.unit_cost,
                reference=referencia, note=(note or "").strip() or None, movement_date=counted_on, commit=False,
                reason="count")
        ajustes.append({"item_id": str(item.id), "item_name": item.name, "antes": str(actual), "contado": str(contado),
                        "diferencia": str(diferencia), "movement_id": str(movimiento.id),
                        "movement_type": movimiento.movement_type,
                        "valor": str(to_money(abs(diferencia) * to_money(item.unit_cost)))})
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="warehouse.counted", entity_type="warehouse_location",
                             entity_id=str(ubicacion.id),
                             after_data={"ajustes": len(ajustes), "sin_cambio": sin_cambio, "inicial": initial})
    await db.commit()
    return {"location_id": str(ubicacion.id), "location_name": ubicacion.name, "revisados": len(lines),
            "sin_cambio": sin_cambio, "ajustes": ajustes, "initial": initial}


def count_sheet_stmt(organization_id, *, q: str | None = None, category: str | None = None):
    """Los artículos de la planilla del conteo: los activos (también los que
    están en cero en esa ubicación). Se pagina como cualquier listado."""
    return items_stmt(organization_id, q=q, category=category, active=True).order_by(None).order_by(
        WarehouseItem.name, WarehouseItem.id)


async def count_sheet(db: AsyncSession, organization_id, *, location_id, items) -> list[dict]:
    """Una página de la planilla con lo que el sistema dice que hay en esa ubicación."""
    ubicacion = await get_location(db, organization_id, location_id)
    ids = [i.id for i in items]
    saldos = dict((await db.execute(select(WarehouseStock.item_id, WarehouseStock.quantity).where(
        WarehouseStock.organization_id == organization_id, WarehouseStock.location_id == ubicacion.id,
        WarehouseStock.item_id.in_(ids)))).all()) if ids else {}
    from app.modules.warehouse import categories as cat_svc

    etiquetas = await cat_svc.category_labels(db, organization_id)
    return [{"item_id": str(i.id), "name": i.name, "sku": i.sku, "brand": i.brand,
             "category": i.category, "category_label": etiquetas.get(i.category, i.category),
             "unit_label": lbl(ITEM_UNITS, i.unit, i.unit), "has_serial": i.has_serial,
             "unit_cost": str(to_money(i.unit_cost)),
             "system_quantity": str(_q(saldos.get(i.id, ZERO)))} for i in items]


# ---------------------------------------------------------------------------
# Salidas para las pantallas
# ---------------------------------------------------------------------------

def location_out(loc: WarehouseLocation | None) -> dict | None:
    if loc is None:
        return None
    return {"id": str(loc.id), "name": loc.name, "kind": loc.kind,
            "kind_label": lbl(LOCATION_KINDS, loc.kind, loc.kind),
            "technician_user_id": str(loc.technician_user_id) if loc.technician_user_id else None,
            "active": loc.active}


def item_out(item: WarehouseItem, totals: dict | None = None, labels: dict[str, str] | None = None) -> dict:
    """`labels`: las categorías de la organización (`category_labels`); sin
    ellas se usa la etiqueta inicial."""
    datos = totals or {"total": ZERO, "by_location": []}
    total = datos["total"]
    bajo_minimo = item.min_quantity is not None and total <= _q(item.min_quantity)
    etiquetas = labels or ITEM_CATEGORIES
    venta = to_money(item.sale_price) if item.sale_price is not None else None
    margen = None
    if venta is not None and venta > ZERO:
        margen = round(float(((venta - to_money(item.unit_cost)) / venta) * Decimal("100")), 1)
    return {
        "id": str(item.id), "name": item.name, "sku": item.sku,
        "brand": item.brand, "manufacturer_part": item.manufacturer_part,
        "category": item.category, "category_label": t(etiquetas.get(item.category, item.category)),
        "unit": item.unit, "unit_label": lbl(ITEM_UNITS, item.unit, item.unit),
        "unit_cost": str(to_money(item.unit_cost)),
        "sale_price": None if venta is None else str(venta),
        "margin_pct": margen,
        "supplier_name": item.supplier_name,
        "has_serial": item.has_serial,
        "min_quantity": None if item.min_quantity is None else str(_q(item.min_quantity)),
        "notes": item.notes, "active": item.active,
        "total_quantity": str(_q(total)), "by_location": datos["by_location"],
        "below_minimum": bajo_minimo,
        "value": str(to_money(to_money(item.unit_cost) * _q(total))),
        **image_out(item),
    }


# ---------------------------------------------------------------------------
# Foto de referencia del artículo
# ---------------------------------------------------------------------------

def image_out(item: WarehouseItem) -> dict:
    """Lo que ve la pantalla de la foto. Nunca la ruta cruda del disco."""
    tiene = bool(item.image_path)
    # image_version cambia al reemplazar/quitar la foto: la pantalla refresca la
    # miniatura sin recargar y rompe la caché del navegador.
    version = int(item.image_fetched_at.timestamp()) if item.image_fetched_at else 0
    return {"image_status": item.image_status or "none", "has_image": tiene,
            "image_license": item.image_license if tiene else None,
            "image_attribution": item.image_attribution if tiene else None,
            "image_version": version,
            "image_url": f"/warehouse/items/{item.id}/image" if tiene else None}


def _remove_stored_image(path: str | None) -> None:
    if not path:
        return
    try:
        os.remove(storage.absolute_path(path))
    except Exception:  # ya no estaba o la ruta no es válida: nada que borrar
        pass


async def set_item_image(db: AsyncSession, item: WarehouseItem, *, path: str, source_url: str | None,
                         license: str | None, attribution: str | None, status: str) -> WarehouseItem:
    """Guarda la foto nueva y borra del disco la anterior (sin archivos huérfanos)."""
    anterior = item.image_path
    item.image_path, item.image_source_url = path, source_url
    item.image_license, item.image_attribution = license, attribution
    item.image_status, item.image_fetched_at = status, datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(item)
    if anterior and anterior != path:
        _remove_stored_image(anterior)
    return item


async def clear_item_image(db: AsyncSession, item: WarehouseItem, *, deliberate: bool) -> WarehouseItem:
    """Quita la foto. `deliberate=True` (la quitó una persona): queda en `manual`
    sin ruta para que la búsqueda automática no la reponga."""
    anterior = item.image_path
    item.image_path = item.image_source_url = item.image_license = item.image_attribution = None
    item.image_status = "manual" if deliberate else "none"
    item.image_fetched_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(item)
    _remove_stored_image(anterior)
    return item


def enqueue_item_image_fetch(organization_id, item_id, *, force: bool = False) -> None:
    """Encola la búsqueda de foto; sin broker no rompe el guardado del artículo."""
    try:
        from app.workers.tasks import warehouse_fetch_item_image_task

        warehouse_fetch_item_image_task.apply_async(args=[str(organization_id), str(item_id), force], retry=False)
    except Exception as exc:
        logger.warning("warehouse.image_enqueue_failed", error=type(exc).__name__)


async def fetch_item_image(db: AsyncSession, organization_id, item_id, *, force: bool = False) -> str:
    """Busca y guarda la foto de un artículo. Devuelve el estado resultante.
    Idempotente: no toca un artículo con foto o en `manual` salvo `force`."""
    from app.modules.warehouse import image_search as search

    item = (await db.execute(select(WarehouseItem).where(
        WarehouseItem.organization_id == organization_id, WarehouseItem.id == item_id))).scalar_one_or_none()
    if item is None:
        return "missing"
    if not force and (item.image_path or item.image_status == "manual"):
        return item.image_status
    hallazgo = await search.search_image(search.build_query(item))
    datos = await search.download_image(hallazgo["image_url"]) if hallazgo else None
    if datos is None:
        if item.image_path:  # con `force` y sin resultado nuevo se conserva la foto actual
            return item.image_status
        item.image_status, item.image_fetched_at = "failed", datetime.now(timezone.utc)
        await db.commit()
        return "failed"
    ruta = storage.save_bytes(organization_id=organization_id, subfolder="warehouse_items",
                              filename="foto.jpg", data=datos)
    await set_item_image(db, item, path=ruta, source_url=hallazgo.get("foreign_landing_url") or hallazgo["image_url"],
                         license=hallazgo.get("license"), attribution=hallazgo.get("attribution"), status="found")
    return "found"


def movement_out(m: WarehouseMovement, *, item_name=None, unit_label=None, location_name=None) -> dict:
    return {
        "id": str(m.id), "item_id": str(m.item_id), "item_name": item_name,
        "unit_label": unit_label, "location_id": str(m.location_id), "location_name": location_name,
        "vendor_location_id": str(m.to_location_id) if m.to_location_id else None,
        "movement_type": m.movement_type, "movement_type_label": lbl(MOVEMENT_TYPES, m.movement_type, m.movement_type),
        "quantity": str(_q(m.quantity)),
        "unit_cost": None if m.unit_cost is None else str(to_money(m.unit_cost)),
        "amount": None if m.unit_cost is None else str(to_money(to_money(m.unit_cost) * abs(_q(m.quantity)))),
        "movement_date": m.movement_date.isoformat() if m.movement_date else None,
        "reference": m.reference, "note": m.note,
        "reason": m.reason, "reason_label": lbl(ADJUSTMENT_REASONS, m.reason) if m.reason else None,
        "to_location_id": str(m.to_location_id) if m.to_location_id else None,
        "project_id": str(m.project_id) if m.project_id else None,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


async def totals_by_item(db: AsyncSession, organization_id, item_ids) -> dict:
    """Existencia total de cada artículo y su desglose por ubicación."""
    ids = list(item_ids)
    if not ids:
        return {}
    filas = (await db.execute(
        select(WarehouseStock.item_id, WarehouseLocation.id, WarehouseLocation.name, WarehouseLocation.kind,
               WarehouseStock.quantity)
        .join(WarehouseLocation, WarehouseLocation.id == WarehouseStock.location_id)
        .where(WarehouseStock.organization_id == organization_id, WarehouseStock.item_id.in_(ids))
    )).all()
    totales: dict = {}
    for item_id, location_id, nombre, kind, cantidad in filas:
        datos = totales.setdefault(item_id, {"total": ZERO, "by_location": []})
        datos["total"] += _q(cantidad)
        if _q(cantidad) != ZERO:
            datos["by_location"].append({"location_id": str(location_id), "name": nombre, "kind": kind,
                                         "quantity": str(_q(cantidad))})
    return totales


async def low_stock_count(db: AsyncSession, organization_id) -> int:
    """Cuántos artículos están en o por debajo de su mínimo (el aviso de la lista)."""
    sub = (select(WarehouseStock.item_id.label("item_id"),
                  func.sum(WarehouseStock.quantity).label("total"))
           .where(WarehouseStock.organization_id == organization_id)
           .group_by(WarehouseStock.item_id).subquery())
    consulta = (select(func.count()).select_from(WarehouseItem)
                .outerjoin(sub, sub.c.item_id == WarehouseItem.id)
                .where(WarehouseItem.organization_id == organization_id, WarehouseItem.active.is_(True),
                       WarehouseItem.min_quantity.is_not(None),
                       func.coalesce(sub.c.total, 0) <= WarehouseItem.min_quantity))
    return int((await db.execute(consulta)).scalar_one())
