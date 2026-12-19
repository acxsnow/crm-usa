"""Fases del tablero de expedientes (pedido del cliente, 18 dic 2026).

El tablero por etapa llegaba a 12 columnas. Por fases son 7 fijas, fáciles de
leer, y cada tarjeta dice su etapa exacta. Es solo una forma de agrupar para
mostrar: la etapa del expediente no cambia ni se guarda nada nuevo.

«Inspeccionado» no es una etapa: es «Inspección pendiente» con la inspección
aprobada (sub-estado `inspection_approved`) y el cobro en proceso; lo pagado va
en «Cobrado» (pedido de Mariana, 18 dic 2026). Un programa sin inspección (TECH)
pasa de «Instalado» a cobro y también cae en «Inspeccionado»; la tarjeta dice
«En proceso de cobro».
"""
from sqlalchemy import and_, case

from app.modules.cases import stages
from app.modules.cases.models import Case
from app.shared.i18n import N_, t

PHASES: tuple[str, ...] = ("prospect", "approval", "to_install", "installed", "inspected", "paid", "closed")

PHASE_LABELS: dict[str, str] = {
    "prospect": N_("Prospecto"),
    "approval": N_("En aprobación"),
    "to_install": N_("Por instalar"),
    "installed": N_("Instalado"),
    "inspected": N_("Inspeccionado"),
    "paid": N_("Cobrado"),
    "closed": N_("Cerrado"),
}

# Etapa → fase. `inspection_pending` se reparte según el sub-estado (ver `phase_of`).
STAGE_PHASE: dict[str, str] = {
    "new_prospect": "prospect",
    "pending_approval": "approval",
    "on_hold": "approval",
    "rejected": "approval",
    "approved": "to_install",
    "permit_in_progress": "to_install",
    "ready_to_install": "to_install",
    "installed": "installed",
    "inspection_pending": "installed",
    "billing_in_progress": "inspected",
    # «Cobrado» aparte (Mariana, 18 dic 2026: el vendedor quiere ver lo cobrado).
    "paid": "paid",
    "closed": "closed",
    # Puertas cerradas en el primer toque: solo salen si se piden.
    "no_contact": "closed",
    "not_interested": "closed",
    "not_eligible": "closed",
}
assert set(STAGE_PHASE) == set(stages.STAGES), "cada etapa debe tener su fase"

INSPECTED_SUBSTATUS = "inspection_approved"


def phase_of(stage_code: str, substatus_code: str | None) -> str:
    if stage_code == "inspection_pending" and substatus_code == INSPECTED_SUBSTATUS:
        return "inspected"
    return STAGE_PHASE[stage_code]


def phase_label(code: str) -> str:
    return t(PHASE_LABELS.get(code, code))


def phase_expr():
    """La fase como expresión SQL, para contar y paginar en la base."""
    return case(
        (and_(Case.stage_code == "inspection_pending", Case.substatus_code == INSPECTED_SUBSTATUS), "inspected"),
        *[(Case.stage_code == etapa, fase) for etapa, fase in STAGE_PHASE.items()],
        else_="closed",
    )


def stage_detail_label(stage_code: str, substatus_code: str | None) -> str:
    """La etapa exacta que se muestra en la tarjeta («Inspección aprobada» en vez
    de «Inspección pendiente» cuando ya pasó)."""
    if stage_code == "inspection_pending" and substatus_code == INSPECTED_SUBSTATUS:
        return stages.substatus_label(INSPECTED_SUBSTATUS)
    return stages.stage_label(stage_code)
