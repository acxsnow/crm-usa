"""Costo real de la obra contra su presupuesto aprobado (punto 3 del cuestionario).

El costo real se arma con tres cosas, y ninguna es «lo que se compró»:

- lo que **salió de bodega** para la obra, valorado a costo del catálogo;
- los **gastos de campo** aprobados de la obra (`expenses`);
- las **compras cargadas directo a la obra**: material o equipo que nunca pasó
  por bodega y por eso es costo desde el primer día.

**D-BOD-2** es la razón de ser de este archivo: lo que entra a bodega es
inventario, no costo de la obra. Por eso una línea de factura cuyo material entró
a bodega **no** se cuenta como compra directa —su costo llega cuando el material
sale— y el mismo material nunca se cuenta dos veces. El vínculo es la clave
`supplier-invoice-line:{id de la línea}` que deja el movimiento de entrada por
compra, la misma forma de `source_key` que ya usan la entrega de una orden
(`release:…`) y el conteo inicial (`initial-count:…`).

La categoría del renglón del presupuesto y la del costo son el mismo texto, así
que la desviación se calcula por categoría sin traducir nada.
"""
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.billing.money import ZERO, to_money
from app.modules.finance.models import SupplierInvoice, SupplierInvoiceLine
from app.modules.finance.profitability import project_costs
from app.modules.quickbooks.models import QuickBooksLink, QuickBooksRemoteRecord
from app.modules.field_ops.models import Project, ProjectStatus
from app.modules.warehouse.budgets import budget_lines_of, budget_totals, current_budget
from app.modules.warehouse.catalogs import BUDGET_CATEGORIES, BudgetCategory, MovementType
from app.shared.i18n import N_, t
from app.modules.warehouse.models import (
    ProjectBudget,
    ProjectBudgetLine,
    WarehouseItem,
    WarehouseMovement,
)
from app.modules.warehouse.service import totals_by_item

# Lo que se compara: las categorías del presupuesto más los gastos de campo, que
# se gastan pero no se presupuestan (nafta, peajes, viáticos).
ACTUAL_LABELS: dict[str, str] = {**BUDGET_CATEGORIES, "field_expenses": N_("Gastos de campo")}

# La clave con la que el movimiento de entrada por compra marca de qué línea de
# factura vino: es lo que permite no contar el mismo material dos veces.
WAREHOUSE_ENTRY_PREFIX = "supplier-invoice-line:"

# El equipo del catálogo se costea como equipo; todo lo demás es material. Es la
# misma regla con la que la lista predefinida arma un presupuesto.
DEFAULT_BUDGET_CATEGORY = BudgetCategory.MATERIALS
EQUIPMENT_BUDGET_CATEGORY = BudgetCategory.EQUIPMENT


def warehouse_entry_key(invoice_line_id) -> str:
    """La clave de idempotencia de la entrada a bodega de una línea de factura."""
    return f"{WAREHOUSE_ENTRY_PREFIX}{invoice_line_id}"


def _category_of(item_category: str | None) -> str:
    return EQUIPMENT_BUDGET_CATEGORY if item_category == "equipment" else DEFAULT_BUDGET_CATEGORY


# ---------------------------------------------------------------------------
# Lo que salió de bodega
# ---------------------------------------------------------------------------

async def warehouse_costs(db: AsyncSession, organization_id, project_ids: set) -> dict:
    """{project_id: {categoría: Decimal}} de lo entregado a cada obra, menos
    lo que volvió a bodega.

    Se valora a costo del catálogo —el que quedó guardado en el movimiento al
    entregar— y no al precio de venta: la obra se cuesta a lo que costó el
    material, no a lo que se le factura al cliente. Si el movimiento no guardó
    costo (la entrega de una orden no lo escribe), se cae al costo vigente del
    artículo en el catálogo: valorar en cero dejaría al material como gratis.

    La devolución resta con la misma regla que su asiento contable
    (`accounting/posting.py`): sin restarla, el material que sobró o el de una
    obra cancelada seguía cargado a la obra aunque ya estuviera otra vez en
    bodega (QA de cobro y rentabilidad, 9 nov 2026).
    """
    costos: dict = {pid: {c: ZERO for c in (BudgetCategory.MATERIALS, BudgetCategory.EQUIPMENT)}
                    for pid in project_ids}
    if not project_ids:
        return costos
    filas = (await db.execute(
        select(WarehouseMovement.project_id, WarehouseMovement.movement_type, WarehouseItem.category,
               WarehouseMovement.quantity, WarehouseMovement.unit_cost, WarehouseItem.unit_cost)
        .join(WarehouseItem, WarehouseItem.id == WarehouseMovement.item_id)
        .where(WarehouseMovement.organization_id == organization_id,
               WarehouseMovement.project_id.in_(project_ids),
               WarehouseMovement.movement_type.in_(("salida", "devolucion"))))).all()
    for project_id, tipo, item_category, quantity, unit_cost, catalog_cost in filas:
        costo_unitario = to_money(unit_cost) if unit_cost is not None else to_money(catalog_cost or ZERO)
        valor = to_money(costo_unitario * abs(Decimal(str(quantity))))
        costos[project_id][_category_of(item_category)] += valor if tipo == "salida" else -valor
    return costos


async def _lines_that_entered_warehouse(db: AsyncSession, organization_id, project_ids: set) -> set:
    """Líneas de factura de la obra cuyo material entró a bodega (D-BOD-2).

    Se buscan por su clave, armada desde el id de la línea, en vez de leer y
    partir el texto de la clave: así la comparación es exacta y no depende del
    formato.
    """
    if not project_ids:
        return set()
    ids = (await db.execute(
        select(SupplierInvoiceLine.id)
        .join(SupplierInvoice, SupplierInvoice.id == SupplierInvoiceLine.invoice_id)
        .where(SupplierInvoice.organization_id == organization_id,
               SupplierInvoice.status != "void",
               SupplierInvoiceLine.project_id.in_(project_ids)))).scalars().all()
    if not ids:
        return set()
    claves = {warehouse_entry_key(line_id): line_id for line_id in ids}
    encontradas = (await db.execute(select(WarehouseMovement.source_key).where(
        WarehouseMovement.organization_id == organization_id,
        WarehouseMovement.source_key.in_(list(claves))))).scalars().all()
    return {claves[clave] for clave in encontradas if clave in claves}


async def project_actual_costs(db: AsyncSession, organization_id, project_ids: set) -> dict:
    """{project_id: {categoría: Decimal}} con el costo real completo de cada obra."""
    costos: dict = {pid: {c: ZERO for c in ACTUAL_LABELS} for pid in project_ids}
    if not project_ids:
        return costos
    en_bodega = await _lines_that_entered_warehouse(db, organization_id, project_ids)
    for project_id, por_categoria in (
            await project_costs(db, organization_id, project_ids, exclude_line_ids=en_bodega)).items():
        for categoria, valor in por_categoria.items():
            if categoria in costos[project_id]:
                costos[project_id][categoria] += to_money(valor)
    for project_id, por_categoria in (await warehouse_costs(db, organization_id, project_ids)).items():
        for categoria, valor in por_categoria.items():
            costos[project_id][categoria] += to_money(valor)
    # Lo anotado a mano: mano de obra, subcontratista, representante (spec 2026-10-22).
    from app.modules.warehouse.jobcost import cost_entries_by_category

    for project_id, por_categoria in (await cost_entries_by_category(db, organization_id, project_ids)).items():
        for categoria, valor in por_categoria.items():
            costos[project_id][categoria] = costos[project_id].get(categoria, ZERO) + to_money(valor)
    # Mano de obra por horas aprobadas en la obra × tarifa de cada técnico.
    from app.modules.warehouse.labor import costs_by_project

    for project_id, valor in (await costs_by_project(db, organization_id, project_ids)).items():
        costos[project_id]["labor"] = costos[project_id].get("labor", ZERO) + to_money(valor)
    for project_id, por_categoria in (await quickbooks_costs(db, organization_id, project_ids)).items():
        for categoria, valor in por_categoria.items():
            costos[project_id][categoria] = costos[project_id].get(categoria, ZERO) + to_money(valor)
    return costos


def _line_customer_ref(line: dict, header_ref: str | None) -> str | None:
    """El proyecto al que Lina marcó la línea; si la línea no lo trae, el del documento."""
    for detail in (line.get("AccountBasedExpenseLineDetail"), line.get("ItemBasedExpenseLineDetail")):
        if isinstance(detail, dict) and (detail.get("CustomerRef") or {}).get("value"):
            return str(detail["CustomerRef"]["value"])
    if (line.get("CustomerRef") or {}).get("value"):
        return str(line["CustomerRef"]["value"])
    return header_ref


def _line_cost_category(line: dict, connection) -> str:
    """La categoría de costo según la cuenta de QuickBooks de la línea: la de
    contratistas, la de materiales (el aire y los materiales van a una sola,
    «Suministros y materiales - COGS») o la de gastos de campo; lo demás, Otro."""
    if isinstance(line.get("ItemBasedExpenseLineDetail"), dict):
        return "materials"
    account = str(((line.get("AccountBasedExpenseLineDetail") or {}).get("AccountRef") or {}).get("value") or "")
    if connection is not None and account:
        if account == connection.contractor_account_id:
            return "contractor"
        if account == connection.expense_account_id:
            return "materials"
        if account == connection.field_expense_account_id:
            return "field_expenses"
    return "other"


async def quickbooks_costs(db: AsyncSession, organization_id, project_ids: set) -> dict:
    """{project_id: {categoría: Decimal}} con las facturas de proveedor y los
    gastos que Lina marcó al proyecto en QuickBooks, línea por línea.

    No cuenta lo que mandó el CRM (el gasto de campo ya suma desde el CRM)."""
    from app.modules.quickbooks.service import crm_owned_qbo_ids, get_connection

    result: dict = {pid: {} for pid in project_ids}
    if not project_ids:
        return result
    by_id = {str(pid): pid for pid in project_ids}
    links = (await db.execute(select(QuickBooksLink).where(
        QuickBooksLink.organization_id == organization_id,
        QuickBooksLink.local_entity_type == "project",
        QuickBooksLink.qbo_entity_type == "Customer",
        QuickBooksLink.local_id.in_(list(by_id)),
    ))).scalars().all()
    by_remote_customer = {link.qbo_id: by_id[link.local_id] for link in links if link.local_id in by_id}
    if not by_remote_customer:
        return result
    connection = await get_connection(db, organization_id)
    from_crm = await crm_owned_qbo_ids(db, organization_id, "Purchase")
    records = (await db.execute(select(QuickBooksRemoteRecord).where(
        QuickBooksRemoteRecord.organization_id == organization_id,
        QuickBooksRemoteRecord.entity_type.in_(("Bill", "Purchase")),
        QuickBooksRemoteRecord.deleted_at.is_(None),
    ))).scalars().all()
    for record in records:
        if record.entity_type == "Purchase" and record.qbo_id in from_crm:
            continue
        payload = record.payload if isinstance(record.payload, dict) else {}
        header_ref = (payload.get("CustomerRef") or {}).get("value")
        for line in payload.get("Line") or []:
            if not isinstance(line, dict) or line.get("Amount") is None:
                continue
            project_id = by_remote_customer.get(str(_line_customer_ref(line, header_ref)))
            if project_id is None:
                continue
            categoria = _line_cost_category(line, connection)
            # Intuit manda los montos como número JSON (float): por texto, sin perder centavos.
            result[project_id][categoria] = result[project_id].get(categoria, ZERO) + to_money(str(line["Amount"]))
    return result


# ---------------------------------------------------------------------------
# Presupuesto contra real
# ---------------------------------------------------------------------------

def _deviation_pct(desviacion: Decimal, estimado: Decimal) -> float | None:
    """Cuánto se fue de lo estimado, en porcentaje. Sin estimado no hay porcentaje
    que calcular: queda nulo y la pantalla muestra el monto."""
    if estimado <= ZERO:
        return None
    return float((desviacion / estimado * 100).quantize(Decimal("0.1")))


async def budget_vs_actual(db: AsyncSession, *, organization_id, project_id) -> dict:
    """Estimado contra real del proyecto, por categoría y en total.

    La desviación es `real − estimado`: positiva quiere decir que se gastó más de
    lo presupuestado. Las categorías salen siempre todas —aunque estén en cero—
    para que la comparación de un mes con otro se lea en las mismas filas.
    """
    real = (await project_actual_costs(db, organization_id, {project_id}))[project_id]
    budget = await current_budget(db, organization_id, project_id)
    renglones = (await budget_lines_of(db, organization_id, [budget.id])).get(budget.id, []) if budget else []
    estimado = budget_totals(renglones)["by_category"]

    filas = []
    total_estimado = ZERO
    total_real = ZERO
    for categoria, etiqueta in ACTUAL_LABELS.items():
        est = to_money(estimado.get(categoria, ZERO))
        act = to_money(real.get(categoria, ZERO))
        desviacion = to_money(act - est)
        filas.append({"category": categoria, "label": t(etiqueta), "estimated": str(est), "actual": str(act),
                      "deviation": str(desviacion), "deviation_pct": _deviation_pct(desviacion, est)})
        total_estimado += est
        total_real += act
    total_estimado = to_money(total_estimado)
    total_real = to_money(total_real)
    total_desviacion = to_money(total_real - total_estimado)
    return {
        "project_id": str(project_id),
        "budget_id": str(budget.id) if budget else None,
        "budget_status": budget.status if budget else None,
        "rows": filas,
        "totals": {"estimated": str(total_estimado), "actual": str(total_real),
                   "deviation": str(total_desviacion),
                   "deviation_pct": _deviation_pct(total_desviacion, total_estimado)},
    }


# ---------------------------------------------------------------------------
# Compras por adelantado
# ---------------------------------------------------------------------------

async def purchasing_report(db: AsyncSession, organization_id) -> dict:
    """Qué comprar antes de la temporada: lo presupuestado por venir menos lo que
    hay en bodega, artículo por artículo.

    «Por venir» son los presupuestos **aprobados** de obras que todavía no
    terminaron: lo ya instalado no vuelve a comprarse. Se incluye la camioneta en
    la existencia —el material que ya salió de bodega y no se ha consumido sigue
    estando— y el resultado nunca es negativo: sobrar no es comprar.

    A cada obra se le resta lo que **ya salió para ella** (salidas de bodega y
    material del diario, menos devoluciones; fase 4 del plan de cierre): una obra
    a medio surtir solo pide lo que le falta. Antes se contaba el presupuesto
    completo y se sugería comprar de más. Lo entregado de más a una obra no le
    quita a otra: por obra, lo pendiente nunca baja de cero.
    """
    from sqlalchemy import func

    pendientes = select(Project.id).where(
        Project.organization_id == organization_id,
        Project.status.not_in((ProjectStatus.completed, ProjectStatus.cancelled)),
    )
    filas = (await db.execute(
        select(ProjectBudget.project_id, ProjectBudgetLine.item_id, ProjectBudgetLine.quantity)
        .join(ProjectBudget, ProjectBudget.id == ProjectBudgetLine.budget_id)
        .where(ProjectBudgetLine.organization_id == organization_id,
               ProjectBudget.organization_id == organization_id,
               ProjectBudget.status == "aprobado",
               ProjectBudget.project_id.in_(pendientes),
               ProjectBudgetLine.item_id.is_not(None)))).all()

    por_obra: dict = {}
    for project_id, item_id, cantidad in filas:
        clave = (project_id, item_id)
        por_obra[clave] = por_obra.get(clave, ZERO) + Decimal(str(cantidad))

    # Lo que ya salió para cada obra: la salida resta (cantidad negativa) y la
    # devolución suma, así que lo consumido es el negativo de la suma.
    salido: dict = {}
    if por_obra:
        movidos = (await db.execute(
            select(WarehouseMovement.project_id, WarehouseMovement.item_id, func.sum(WarehouseMovement.quantity))
            .where(WarehouseMovement.organization_id == organization_id,
                   WarehouseMovement.project_id.in_({p for p, _ in por_obra}),
                   WarehouseMovement.movement_type.in_((MovementType.SALIDA, MovementType.DEVOLUCION)))
            .group_by(WarehouseMovement.project_id, WarehouseMovement.item_id))).all()
        salido = {(p, i): -Decimal(str(total or 0)) for p, i, total in movidos}

    presupuestado: dict = {}
    entregado: dict = {}
    pendiente: dict = {}
    for (project_id, item_id), cantidad in por_obra.items():
        ya = max(salido.get((project_id, item_id), ZERO), ZERO)
        presupuestado[item_id] = presupuestado.get(item_id, ZERO) + cantidad
        entregado[item_id] = entregado.get(item_id, ZERO) + min(ya, cantidad)
        pendiente[item_id] = pendiente.get(item_id, ZERO) + max(cantidad - ya, ZERO)

    existencias = await totals_by_item(db, organization_id, list(presupuestado))
    items = {i.id: i for i in (await db.execute(select(WarehouseItem).where(
        WarehouseItem.id.in_(list(presupuestado))))).scalars().all()} if presupuestado else {}

    renglones = []
    total_presupuestado = ZERO
    total_por_comprar = ZERO
    for item_id, cantidad in presupuestado.items():
        item = items.get(item_id)
        if item is None:
            continue
        en_bodega = (existencias.get(item_id) or {}).get("total", ZERO)
        falta = pendiente.get(item_id, ZERO)
        por_comprar = falta - en_bodega
        if por_comprar < ZERO:
            por_comprar = ZERO
        renglones.append({
            "item_id": str(item_id), "item_name": item.name, "sku": item.sku, "unit": item.unit,
            "budgeted": str(to_money(cantidad)), "delivered": str(to_money(entregado.get(item_id, ZERO))),
            "pending": str(to_money(falta)), "in_stock": str(to_money(en_bodega)),
            "to_buy": str(to_money(por_comprar)),
            "unit_cost": str(to_money(item.unit_cost)),
            "estimated_cost": str(to_money(por_comprar * to_money(item.unit_cost))),
            "below_minimum": item.min_quantity is not None and to_money(en_bodega) <= to_money(item.min_quantity),
        })
        total_presupuestado += to_money(cantidad)
        total_por_comprar += to_money(por_comprar)
    renglones.sort(key=lambda r: (r["to_buy"] == "0.00", r["item_name"] or ""))
    return {"rows": renglones, "totals": {"budgeted": str(to_money(total_presupuestado)),
                                          "to_buy": str(to_money(total_por_comprar)),
                                          "items": len(renglones)}}


# ---------------------------------------------------------------------------
# Costo del trabajo: el resumen que Aldo mira al cerrar (spec 2026-10-22)
# ---------------------------------------------------------------------------

# De dónde sale lo real de cada concepto: se muestra en el panel para que nadie
# tenga que adivinar por qué un número es el que es.
CONCEPT_SOURCES: dict[str, str] = {
    "sales_rep": N_("Pago del representante anotado en el trabajo"),
    "permits": N_("Facturas de permisos y lo anotado"),
    "materials": N_("Salidas de bodega, compras a la obra y consumibles"),
    "labor": N_("Mano de obra anotada y facturas de subcontratistas"),
    "other": N_("Gastos de campo y otros"),
}
DUPLICATE_TOLERANCE = Decimal("1.00")


def _pct(parte, base) -> float | None:
    if base is None or base <= ZERO:
        return None
    return float((parte / base * 100).quantize(Decimal("0.1")))


async def project_revenue(db: AsyncSession, organization_id, project_ids: set) -> dict:
    """{project_id: {"invoiced", "collected", "extras", "extras_received"}}.

    Facturado = facturas emitidas del proyecto (en rebate, el cobro al
    programa; en particular, la factura al cliente; el borrador que nace al
    aceptar una cotización no cuenta hasta emitirse, igual que en contabilidad). Los cobros adicionales en
    efectivo suman aparte: no están en ninguna factura.
    """
    from app.modules.billing.models import Invoice
    from app.modules.warehouse.models import ProjectExtraCharge

    resultado = {pid: {"invoiced": ZERO, "collected": ZERO, "extras": ZERO, "extras_received": ZERO}
                 for pid in project_ids}
    if not project_ids:
        return resultado
    for f in (await db.execute(select(Invoice).where(
            Invoice.organization_id == organization_id, Invoice.project_id.in_(project_ids),
            Invoice.document_status == "issued"))).scalars().all():
        resultado[f.project_id]["invoiced"] += to_money(f.amount)
        resultado[f.project_id]["collected"] += to_money(f.paid_amount)
    for c in (await db.execute(select(ProjectExtraCharge).where(
            ProjectExtraCharge.organization_id == organization_id,
            ProjectExtraCharge.project_id.in_(project_ids)))).scalars().all():
        resultado[c.project_id]["extras"] += to_money(c.amount)
        if c.delivered_at is not None:
            resultado[c.project_id]["extras_received"] += to_money(c.amount)
    return resultado


async def _possible_duplicates(db: AsyncSession, organization_id, project_id) -> bool:
    """Un subcontratista o un permiso que llegó por factura de proveedor **y**
    además se anotó a mano por el mismo monto. Se suman los dos (puede haber dos
    pagos de verdad), pero el panel avisa."""
    from app.modules.warehouse.models import ProjectCostEntry

    manuales = (await db.execute(select(ProjectCostEntry).where(
        ProjectCostEntry.organization_id == organization_id, ProjectCostEntry.project_id == project_id,
        ProjectCostEntry.category.in_(("contractor", "permit"))))).scalars().all()
    if not manuales:
        return False
    facturadas = (await db.execute(select(SupplierInvoiceLine).join(
        SupplierInvoice, SupplierInvoice.id == SupplierInvoiceLine.invoice_id).where(
        SupplierInvoice.organization_id == organization_id, SupplierInvoice.status != "void",
        SupplierInvoiceLine.project_id == project_id,
        SupplierInvoiceLine.category.in_(("contractor", "permit"))))).scalars().all()
    return any(m.category == f.category and abs(to_money(m.amount) - to_money(f.amount)) <= DUPLICATE_TOLERANCE
               for m in manuales for f in facturadas)


async def job_costing(db: AsyncSession, *, organization_id, project_id) -> dict:
    """Ingreso, costo real por concepto, estimado y margen de un trabajo.

    Mientras el trabajo no tiene ingreso real, el ingreso que se muestra es el
    precio esperado del estimado (`is_estimate`), y el margen real queda vacío:
    no se divide entre cero ni se inventa una ganancia.
    """
    from app.modules.field_ops.models import Project as _Project
    from app.modules.warehouse.budgets import estimate_summary
    from app.modules.warehouse.catalogs import CONCEPT_OF_CATEGORY, JOB_CONCEPTS
    from app.modules.warehouse.jobcost import extra_charges_out, extra_charges_stmt, is_rebate, target_profit_of

    project = await db.get(_Project, project_id)
    real = (await project_actual_costs(db, organization_id, {project_id}))[project_id]
    ingreso = (await project_revenue(db, organization_id, {project_id}))[project_id]
    budget = await current_budget(db, organization_id, project_id)
    renglones = (await budget_lines_of(db, organization_id, [budget.id])).get(budget.id, []) if budget else []
    estimado = budget_totals(renglones)
    objetivo = (await target_profit_of(db, {budget.template_id})).get(budget.template_id) \
        if budget and budget.template_id else None
    facturado = to_money(ingreso["invoiced"] + ingreso["extras"])
    resumen = estimate_summary(budget, estimado["total"], objetivo, fallback_revenue=facturado) if budget else {
        "expected_revenue": None, "expected_profit": None, "expected_margin_pct": None,
        "target_profit_pct": None, "below_target": False}

    por_concepto = {c: {"label": t(etiqueta), "estimated": ZERO, "actual": ZERO} for c, etiqueta in JOB_CONCEPTS.items()}
    for categoria, valor in estimado["by_category"].items():
        por_concepto[CONCEPT_OF_CATEGORY.get(categoria, "other")]["estimated"] += to_money(valor)
    for categoria, valor in real.items():
        por_concepto[CONCEPT_OF_CATEGORY.get(categoria, "other")]["actual"] += to_money(valor)
    costo_real = to_money(sum((c["actual"] for c in por_concepto.values()), ZERO))

    total_real = to_money(ingreso["invoiced"] + ingreso["extras"])
    precio_estimado = to_money(budget.expected_revenue) if budget and budget.expected_revenue is not None else None
    es_estimado = total_real == ZERO and precio_estimado is not None
    rebate = await is_rebate(db, project)
    ganancia = to_money(total_real - costo_real) if total_real > ZERO else None
    pendientes = (await db.execute(extra_charges_stmt(organization_id, project_id=project_id,
                                                      pending_only=True))).scalars().all()
    avisos = ["possible_duplicate"] if await _possible_duplicates(db, organization_id, project_id) else []
    if resumen["below_target"]:
        avisos.append("below_target")

    return {
        "project_id": str(project_id),
        "kind": "rebate" if rebate else "particular",
        "budget_id": str(budget.id) if budget else None,
        "budget_status": budget.status if budget else None,
        "revenue": {
            "invoiced": str(to_money(ingreso["invoiced"])),
            "program": str(to_money(ingreso["invoiced"])) if rebate else "0.00",
            "customer": "0.00" if rebate else str(to_money(ingreso["invoiced"])),
            "extras": str(to_money(ingreso["extras"])),
            "collected": str(to_money(ingreso["collected"] + ingreso["extras_received"])),
            "total": str(precio_estimado if es_estimado else total_real),
            # El precio contra el que se lee el estimado («% del precio»): el escrito,
            # o lo facturado si nadie lo escribió.
            "expected": resumen["expected_revenue"],
            "is_estimate": es_estimado,
        },
        "costs": {
            "total": str(costo_real),
            "estimated_total": str(to_money(estimado["total"])),
            "by_concept": {c: {"label": v["label"], "estimated": str(to_money(v["estimated"])),
                               "actual": str(to_money(v["actual"])),
                               "deviation": str(to_money(v["actual"] - v["estimated"])),
                               "source": t(CONCEPT_SOURCES[c])} for c, v in por_concepto.items()},
            "by_category": {c: str(to_money(v)) for c, v in real.items()},
        },
        "profit": {
            "actual": str(ganancia) if ganancia is not None else None,
            "margin_pct": _pct(ganancia, total_real) if ganancia is not None else None,
            "estimated": resumen["expected_profit"],
            "estimated_margin_pct": resumen["expected_margin_pct"],
            "target_pct": resumen["target_profit_pct"],
            "below_target": resumen["below_target"],
        },
        "extras_pending": await extra_charges_out(db, list(pendientes)),
        "warnings": avisos,
    }
