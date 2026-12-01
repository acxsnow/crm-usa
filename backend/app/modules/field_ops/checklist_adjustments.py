"""Líneas que el cliente pidió agregar al checklist del técnico (1 dic 2026).

`defaults.py` ya las trae para las plantillas nuevas, pero la plantilla por
defecto de cada organización se crea una sola vez y las plantillas por programa
las arma Administración. Este ajuste corre en el seed del arranque y agrega lo
que falte, sin repetir nada:

- a todas las plantillas de checklist de la organización;
- a las obras cuya instalación sigue abierta (las cerradas y las canceladas no
  se tocan: lo registrado en un acta cerrada queda congelado).

Cada línea entra después de su «ancla» (la línea junto a la que va); si la
plantilla no la tiene, entra al final. La identidad de una línea es su texto.
"""
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.field_ops.models import (
    ChecklistTemplate,
    ChecklistTemplateItem,
    Project,
    ProjectChecklistItem,
    ProjectStatus,
)

_CIERRE = "Instalación y cierre"

# (línea nueva, texto de la línea después de la cual va o None para el final)
NEW_ITEMS: list[tuple[dict, str | None]] = [
    ({"label": "Foto de la unidad exterior", "section": _CIERRE, "is_required": True,
      "requires_evidence": True, "evidence_category": "outdoor_unit", "allows_not_applicable": False},
     "Foto de cada unidad nueva instalada"),
    ({"label": "Papelería firmada a mano (utilidades)", "section": _CIERRE, "is_required": True,
      "requires_evidence": True, "evidence_category": "signed_paperwork", "allows_not_applicable": False},
     None),
]


def _insert(rows: list, nuevo, ancla: str | None) -> None:
    """Le da a `nuevo` el lugar después del ancla y corre las de abajo."""
    rows.sort(key=lambda r: r.sort_order)
    pos = next((i + 1 for i, r in enumerate(rows) if ancla and r.label == ancla), len(rows))
    for r in rows[pos:]:
        r.sort_order += 1
    nuevo.sort_order = rows[pos - 1].sort_order + 1 if pos > 0 else 0
    rows.insert(pos, nuevo)


async def apply(db: AsyncSession, *, organization_id: uuid.UUID) -> int:
    """Agrega lo que falte. Devuelve cuántas líneas agregó (0 si ya estaban)."""
    agregadas = 0
    plantillas = (await db.execute(select(ChecklistTemplate).where(
        ChecklistTemplate.organization_id == organization_id))).scalars().all()
    for plantilla in plantillas:
        filas = list((await db.execute(select(ChecklistTemplateItem).where(
            ChecklistTemplateItem.template_id == plantilla.id))).scalars().all())
        for datos, ancla in NEW_ITEMS:
            if any(f.label == datos["label"] for f in filas):
                continue
            nuevo = ChecklistTemplateItem(template_id=plantilla.id, **datos)
            _insert(filas, nuevo, ancla)
            db.add(nuevo)
            agregadas += 1

    obras = (await db.execute(select(Project.id).where(
        Project.organization_id == organization_id,
        Project.status.not_in([ProjectStatus.completed, ProjectStatus.cancelled])))).scalars().all()
    for project_id in obras:
        filas = list((await db.execute(select(ProjectChecklistItem).where(
            ProjectChecklistItem.project_id == project_id))).scalars().all())
        # Una obra sin checklist (la que nace de una cotización) sigue sin él.
        if not filas:
            continue
        for datos, ancla in NEW_ITEMS:
            if any(f.label == datos["label"] for f in filas):
                continue
            nuevo = ProjectChecklistItem(project_id=project_id, **datos)
            _insert(filas, nuevo, ancla)
            db.add(nuevo)
            agregadas += 1
    await db.flush()
    return agregadas
