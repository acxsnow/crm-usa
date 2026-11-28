"""Plan de cuentas inicial, pensado para un contratista de HVAC en EE. UU. Se
crea solo la primera vez. Nombres y códigos se pueden ajustar; `tax_category` es
el renglón del resumen para impuestos y lo valida el contador."""
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.accounting.models import Account, AccountingSettings
from app.shared.i18n import N_, t

# (código, nombre, tipo, llave del sistema, renglón de impuestos)
DEFAULT_CHART = [
    ("1000", N_("Banco operativo"), "asset", "bank", None),
    ("1010", N_("Stripe por liquidar"), "asset", "stripe_clearing", None),
    ("1020", N_("Fondos por depositar"), "asset", "undeposited", None),
    ("1100", N_("Cuentas por cobrar"), "asset", "ar", None),
    ("1200", N_("Inventario de bodega"), "asset", "inventory", None),
    ("2000", N_("Cuentas por pagar"), "liability", "ap", None),
    ("2100", N_("Tarjeta de crédito de la empresa"), "liability", "credit_card", None),
    ("2200", N_("Reembolsos por pagar a empleados"), "liability", "reimbursements", None),
    ("2300", N_("Nómina por pagar"), "liability", "payroll_payable", None),
    # Lo que entró a bodega y todavía no tiene la factura del proveedor asociada
    # (recepción de compras, 26 nov 2026). Se salda al asociar la factura.
    ("2050", N_("Compras recibidas por facturar"), "liability", "grni", None),
    ("3000", N_("Patrimonio inicial"), "equity", "opening_equity", None),
    ("3900", N_("Utilidades retenidas"), "equity", "retained", None),
    ("4000", N_("Ingresos por trabajo particular"), "income", "income_particular", N_("Ingresos brutos")),
    ("4100", N_("Ingresos por programas de rebate"), "income", "income_rebate", N_("Ingresos brutos")),
    ("4200", N_("Cobros adicionales en obra"), "income", "income_extra", N_("Ingresos brutos")),
    ("5000", N_("Materiales"), "cogs", "cogs_materials", N_("Costo de ventas: materiales")),
    ("5010", N_("Equipos"), "cogs", "cogs_equipment", N_("Costo de ventas: materiales")),
    ("5020", N_("Contratistas"), "cogs", "cogs_contractor", N_("Contratistas")),
    ("5030", N_("Permisos"), "cogs", "cogs_permit", N_("Impuestos y licencias")),
    ("5040", N_("Servicios"), "cogs", "cogs_services", N_("Costo de ventas: otros")),
    ("5050", N_("Mano de obra directa"), "cogs", "cogs_labor", N_("Costo de ventas: mano de obra")),
    ("6100", N_("Gasolina"), "expense", "exp_fuel", N_("Vehículos")),
    ("6110", N_("Viáticos"), "expense", "exp_per_diem", N_("Viajes")),
    ("6120", N_("Hotel"), "expense", "exp_lodging", N_("Viajes")),
    ("6130", N_("Comida"), "expense", "exp_meals", N_("Comidas (deducción parcial)")),
    ("6140", N_("Peajes y parqueo"), "expense", "exp_tolls", N_("Vehículos")),
    ("6150", N_("Material menor"), "expense", "exp_small_materials", N_("Suministros")),
    ("6160", N_("Herramienta"), "expense", "exp_tools", N_("Suministros")),
    ("6170", N_("Otros gastos"), "expense", "exp_other", N_("Otros gastos")),
    ("6200", N_("Impuesto de ventas en compras"), "expense", "exp_purchase_tax", N_("Impuestos y licencias")),
    ("6210", N_("Fletes y envíos"), "expense", "exp_freight", N_("Otros gastos")),
    ("6300", N_("Comisiones de cobro en línea"), "expense", "exp_merchant_fees", N_("Comisiones")),
    ("6400", N_("Ajustes de inventario"), "expense", "exp_inventory_adjust", N_("Costo de ventas: otros")),
    ("6500", N_("Nómina administrativa"), "expense", "exp_payroll", N_("Salarios")),
]


_FACTORY_NAMES = {code: name for code, name, *_ in DEFAULT_CHART}
_FACTORY_TAX = {code: tax for code, *_, tax in DEFAULT_CHART}


def account_name(code: str, name: str) -> str:
    """Nombre para mostrar: el de fábrica se traduce al idioma activo; uno que
    la organización renombró se deja como lo escribió."""
    return t(name) if _FACTORY_NAMES.get(code) == name else name


def tax_category_label(code: str, tax_category: str | None) -> str | None:
    """Renglón de impuestos para mostrar (mismo criterio que `account_name`)."""
    return t(tax_category) if tax_category and _FACTORY_TAX.get(code) == tax_category else tax_category


async def ensure_chart(db: AsyncSession, organization_id) -> None:
    """Crea las cuentas del sistema que falten, sin tocar las que ya existen."""
    filas = (await db.execute(select(Account.system_key, Account.code).where(
        Account.organization_id == organization_id))).all()
    llaves, codigos = {k for k, _ in filas}, {c for _, c in filas}
    for codigo, nombre, tipo, llave, renglon in DEFAULT_CHART:
        if llave in llaves:
            continue
        # Si el contador ya usó ese código en una cuenta propia, la del sistema toma otro.
        libre = codigo if codigo not in codigos else f"{codigo}-S"
        db.add(Account(organization_id=organization_id, code=libre, name=nombre, account_type=tipo, system_key=llave,
                       tax_category=renglon, active=True))
        codigos.add(libre)
    await db.flush()


async def settings_of(db: AsyncSession, organization_id) -> AccountingSettings:
    fila = (await db.execute(select(AccountingSettings).where(
        AccountingSettings.organization_id == organization_id))).scalar_one_or_none()
    if fila is None:
        fila = AccountingSettings(organization_id=organization_id)
        db.add(fila)
        await db.flush()
    return fila
