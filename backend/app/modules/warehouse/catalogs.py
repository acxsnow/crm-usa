"""Catálogos de la bodega.

Viven en código, no en enums de Postgres, por la misma razón que las categorías
de evidencia (`field_ops/catalogs.py`): agregar una categoría es cambiar un
diccionario, no escribir una migración con `ALTER TYPE`. La base guarda el
código; la etiqueta en español viaja en `GET /warehouse/catalogs` para que el
frontend no repita estas listas ni se desactualice.

Las categorías y las unidades son las de la hoja «Listas» del cuestionario del
19 de octubre de 2026, donde el cliente puede cambiarlas o agregar las suyas.
"""
from enum import StrEnum

from app.shared.i18n import N_, t

# Las categorías con las que arranca cada organización: las de la hoja «Listas»
# del cuestionario más las que muestra el catálogo de AC Pro que mandó el cliente
# (`docs/bodega/bodega.pdf`, 22 oct). Desde la fase 3 del plan de cierre viven en
# `warehouse_categories` y cada organización las cambia; este diccionario solo
# siembra la tabla y da la etiqueta de respaldo.
ITEM_CATEGORIES: dict[str, str] = {
    "pipe_copper": N_("Tubería y cobre"),
    "electrical": N_("Eléctrico"),
    "refrigerant": N_("Refrigerante"),
    "ducts": N_("Ductos"),
    "supports": N_("Soportes y fijación"),
    "consumables": N_("Consumibles"),
    "equipment": N_("Equipos"),
    "tools": N_("Herramienta"),
    "thermostats": N_("Termostatos"),
    "filters": N_("Filtros"),
    "venting": N_("Ventilación (B-Vent)"),
    "pvc_drain": N_("PVC y drenaje"),
    "gas_iron": N_("Hierro negro y gas"),
    "parts": N_("Repuestos (motores, capacitores, ignitores)"),
    "chemicals": N_("Químicos y limpieza"),
    "tapes_sealants": N_("Cintas y sellantes"),
    "other": N_("Otro"),
}

# La categoría comodín: la que toma un artículo sin categoría y la que no se
# puede desactivar.
DEFAULT_CATEGORY = "other"

# Hoja «Listas», columna Unidades.
ITEM_UNITS: dict[str, str] = {
    "unit": N_("unidades"),
    "ft": N_("pies (ft)"),
    "m": N_("metros"),
    "roll": N_("rollos"),
    "box": N_("cajas"),
    "gal": N_("galones"),
    "lb": N_("libras"),
    "set": N_("juegos"),
    # AC Pro vende por paquete (50, 100 o 1000 piezas).
    "pack": N_("paquetes"),
}

# Qué hace cada movimiento. El signo lo pone el servicio, no quien lo llama:
# aquí solo se declara si suma o resta a la ubicación.
class MovementType(StrEnum):
    ENTRADA = "entrada"        # compra recibida o conteo inicial
    SALIDA = "salida"          # orden de salida entregada al técnico
    DEVOLUCION = "devolucion"  # el sobrante vuelve a bodega
    TRASLADO = "traslado"      # bodega → camioneta (y viceversa)
    AJUSTE = "ajuste"          # diferencia de un conteo físico


MOVEMENT_TYPES: dict[str, str] = {
    MovementType.ENTRADA: N_("Entrada"),
    MovementType.SALIDA: N_("Salida"),
    MovementType.DEVOLUCION: N_("Devolución"),
    MovementType.TRASLADO: N_("Traslado"),
    MovementType.AJUSTE: N_("Ajuste"),
}

# El movimiento que sube el saldo se guarda con cantidad positiva y el que lo
# baja con negativa. Así el saldo de una ubicación es la suma de sus
# movimientos, y el libro se puede auditar sin recalcular nada.
MOVEMENT_SIGN: dict[str, int] = {
    MovementType.ENTRADA: 1,
    MovementType.DEVOLUCION: 1,
    MovementType.SALIDA: -1,
    MovementType.TRASLADO: -1,
    MovementType.AJUSTE: 1,
}

# Dónde está cada unidad de un artículo «con serial» (D-007, `serials.py`).
class SerialStatus(StrEnum):
    IN_STOCK = "in_stock"
    DELIVERED = "delivered"
    INSTALLED = "installed"


SERIAL_STATUSES: dict[str, str] = {
    SerialStatus.IN_STOCK: N_("En bodega"),
    SerialStatus.DELIVERED: N_("Entregado a la obra"),
    SerialStatus.INSTALLED: N_("Instalado"),
}

# Tipos de ubicación: la bodega (hay una sola) y la camioneta de cada técnico,
# que es lo que permite «el sobrante queda en la camioneta» cuando la obra pasa
# de dos días.
class LocationKind(StrEnum):
    WAREHOUSE = "warehouse"
    TRUCK = "truck"


LOCATION_KINDS: dict[str, str] = {
    LocationKind.WAREHOUSE: N_("Bodega"),
    LocationKind.TRUCK: N_("Camioneta"),
}

DEFAULT_WAREHOUSE_NAME = "Bodega"

# La orden de salida (punto 1 del cuestionario): sin pasar por `autorizada` el
# material no sale. `borrador` todavía no tiene número; el número se asigna al
# mandarla a autorizar, para que un borrador que nunca se envió no consuma un
# número de la serie `SAL`.
class ReleaseStatus(StrEnum):
    BORRADOR = "borrador"
    POR_AUTORIZAR = "por_autorizar"
    AUTORIZADA = "autorizada"
    RECHAZADA = "rechazada"
    ENTREGADA = "entregada"
    ANULADA = "anulada"


RELEASE_STATUSES: dict[str, str] = {
    ReleaseStatus.BORRADOR: N_("Borrador"),
    ReleaseStatus.POR_AUTORIZAR: N_("Por autorizar"),
    ReleaseStatus.AUTORIZADA: N_("Autorizada"),
    ReleaseStatus.RECHAZADA: N_("Rechazada"),
    ReleaseStatus.ENTREGADA: N_("Entregada"),
    ReleaseStatus.ANULADA: N_("Anulada"),
}

# De dónde salió la línea: de la lista predefinida del tipo de trabajo (fase 2)
# o puesta a mano por quien armó la orden.
class LineOrigin(StrEnum):
    LISTA = "lista"
    MANUAL = "manual"


LINE_ORIGINS: dict[str, str] = {
    LineOrigin.LISTA: N_("Lista predefinida"),
    LineOrigin.MANUAL: N_("A mano"),
}

# Cuál es el siguiente estado al que se puede pasar. Se declara aquí para que la
# pantalla no tenga que adivinar qué botones mostrar.
RELEASE_TRANSITIONS: dict[str, tuple[str, ...]] = {
    ReleaseStatus.BORRADOR: (ReleaseStatus.POR_AUTORIZAR, ReleaseStatus.ANULADA),
    ReleaseStatus.POR_AUTORIZAR: (ReleaseStatus.AUTORIZADA, ReleaseStatus.RECHAZADA, ReleaseStatus.ANULADA),
    ReleaseStatus.AUTORIZADA: (ReleaseStatus.ENTREGADA, ReleaseStatus.ANULADA),
    ReleaseStatus.RECHAZADA: (),
    ReleaseStatus.ENTREGADA: (),
    ReleaseStatus.ANULADA: (),
}


# El presupuesto del proyecto (punto 3). Los códigos son los mismos que ya usa
# el costo real (`finance/models.py::COST_CATEGORIES`) más `labor`: comparar
# estimado contra real por categoría exige que la categoría del presupuesto y la
# del gasto sean el mismo texto, o el reporte queda con dos filas para lo mismo.
class BudgetCategory(StrEnum):
    MATERIALS = "materials"
    EQUIPMENT = "equipment"
    LABOR = "labor"
    CONTRACTOR = "contractor"
    PERMIT = "permit"
    SERVICES = "services"
    OTHER = "other"
    SALES_REP = "sales_rep"
    CONSUMABLES = "consumables"


BUDGET_CATEGORIES: dict[str, str] = {
    BudgetCategory.MATERIALS: N_("Material"),
    BudgetCategory.EQUIPMENT: N_("Equipo"),
    BudgetCategory.LABOR: N_("Mano de obra"),
    BudgetCategory.CONTRACTOR: N_("Contratista"),
    BudgetCategory.PERMIT: N_("Permiso"),
    BudgetCategory.SERVICES: N_("Servicios"),
    BudgetCategory.OTHER: N_("Otro"),
    BudgetCategory.SALES_REP: N_("Representante"),
    BudgetCategory.CONSUMABLES: N_("Consumibles"),
}

# Costo del trabajo (spec 2026-10-22): los conceptos con los que Aldo lee un
# trabajo, en su orden. Cada categoría del presupuesto o del costo real cae en
# uno; la ganancia no es concepto: es lo que sobra del precio.
JOB_CONCEPTS: dict[str, str] = {
    "sales_rep": N_("Representante"),
    "permits": N_("Permisos"),
    "materials": N_("Materiales"),
    "labor": N_("Mano de obra"),
    "other": N_("Otros"),
}
CONCEPT_OF_CATEGORY: dict[str, str] = {
    BudgetCategory.SALES_REP: "sales_rep",
    BudgetCategory.PERMIT: "permits",
    BudgetCategory.MATERIALS: "materials",
    BudgetCategory.EQUIPMENT: "materials",
    BudgetCategory.CONSUMABLES: "materials",
    BudgetCategory.LABOR: "labor",
    BudgetCategory.CONTRACTOR: "labor",
    BudgetCategory.SERVICES: "other",
    BudgetCategory.OTHER: "other",
    "field_expenses": "other",
}

# Plantillas de costo: un renglón vale un % del precio o un monto fijo.
# `target_profit` solo existe en la plantilla (la ganancia objetivo); nunca se
# copia al presupuesto, porque la ganancia no es un costo.
TEMPLATE_MODES: dict[str, str] = {"percent": N_("Porcentaje del precio"), "amount": N_("Monto fijo")}
TARGET_PROFIT = "target_profit"
TEMPLATE_CATEGORIES: dict[str, str] = {**BUDGET_CATEGORIES, TARGET_PROFIT: N_("Ganancia objetivo")}
TEMPLATE_APPLIES_TO: dict[str, str] = {"rebate": N_("Rebate"), "particular": N_("Particular"), "both": N_("Ambos")}

# Costos reales que se anotan a mano (lo que en Housecall Pro es «Labor»).
COST_ENTRY_CATEGORIES: tuple[str, ...] = (
    BudgetCategory.LABOR, BudgetCategory.CONTRACTOR, BudgetCategory.SALES_REP,
    BudgetCategory.PERMIT, BudgetCategory.CONSUMABLES, BudgetCategory.OTHER,
)

# Cobro adicional al dueño de casa (breaker, más cable…): fuera de la factura al
# programa; casi siempre en efectivo, que el técnico entrega a Aldo.
EXTRA_CHARGE_METHODS: dict[str, str] = {"cash": "Efectivo", "card": "Tarjeta", "transfer": "Transferencia",
                                        "check": "Cheque", "other": "Otro"}

# `borrador` se edita; `aprobado` es el que cuenta para la comparación;
# `reemplazado` es el que quedó atrás cuando se aprobó otro: el historial no se
# borra, pero solo un presupuesto por proyecto está vigente.
class BudgetStatus(StrEnum):
    BORRADOR = "borrador"
    APROBADO = "aprobado"
    REEMPLAZADO = "reemplazado"


BUDGET_STATUSES: dict[str, str] = {
    BudgetStatus.BORRADOR: N_("Borrador"),
    BudgetStatus.APROBADO: N_("Aprobado"),
    BudgetStatus.REEMPLAZADO: N_("Reemplazado"),
}


def code_of(label: str | None, catalog: dict[str, str], fallback: str) -> tuple[str, bool]:
    """Código del catálogo a partir de la etiqueta que trae el Excel.

    Devuelve `(código, reconocido)`. El cliente puede escribir el nombre con
    otra capitalización o dejar la celda vacía; cuando no se reconoce se usa el
    comodín (`other` / `unit`) y quien importa lo reporta fila por fila en vez
    de abortar la carga entera."""
    if label is None or not str(label).strip():
        return fallback, True
    buscado = str(label).strip().casefold()
    for code, nombre in catalog.items():
        if nombre.casefold() == buscado or code.casefold() == buscado:
            return code, True
    return fallback, False

# Por qué se ajusta una existencia a mano (26 nov 2026). El conteo físico pone
# `count` solo; el resto lo elige quien ajusta y queda en el libro.
ADJUSTMENT_REASONS: dict[str, str] = {
    "count": N_("Conteo físico"),
    "damaged": N_("Dañado o vencido"),
    "lost": N_("Pérdida o robo"),
    "found": N_("Sobrante encontrado"),
    "no_invoice": N_("Entrada sin factura"),
    "count_error": N_("Corrección de un error"),
    "other": N_("Otro (explicar en la nota)"),
}

# La recepción de una compra (respuesta 3 del cuestionario: la recibe el
# supervisor). Puede llegar por partes: queda `abierta` hasta que llega todo
# (`recibida`) o hasta que se cierra con el faltante y su motivo (`cerrada`).
# `anulada` solo si no llegó nada.
class ReceiptStatus(StrEnum):
    ABIERTA = "abierta"
    RECIBIDA = "recibida"
    CERRADA = "cerrada"
    ANULADA = "anulada"


RECEIPT_STATUSES: dict[str, str] = {
    ReceiptStatus.ABIERTA: N_("Pendiente por llegar"),
    ReceiptStatus.RECIBIDA: N_("Recibida completa"),
    ReceiptStatus.CERRADA: N_("Cerrada con faltante"),
    ReceiptStatus.ANULADA: N_("Anulada"),
}


def lbl(labels: dict[str, str], key, default=None):
    """La etiqueta de `key` en el idioma de la petición (o `default` si no está).

    Los diccionarios guardan el español (`N_()`); se traduce al armar la
    respuesta, nunca al guardar: lo que va a la base sigue en español."""
    valor = labels.get(key) if key is not None else None
    return t(valor) if valor is not None else default
