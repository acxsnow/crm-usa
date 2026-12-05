"""Catálogos del trabajo de campo.

Viven en código, no en enums de Postgres, por la misma razón que las etapas del
expediente (`cases/stages.py`): agregar una categoría es cambiar un diccionario,
no escribir una migración con `ALTER TYPE`. La base guarda el código; la
etiqueta en español viaja en `GET /field-ops/catalogs` para que el frontend no
repita estas listas ni se desactualice.
"""
from enum import StrEnum

from app.shared.i18n import N_

# Las 15 categorías mínimas de evidencia (requerimientos §7.1). El orden es el
# del documento del cliente y es el que ve el técnico al cargar.
EVIDENCE_CATEGORIES: dict[str, str] = {
    "facade": N_("Fachada"),
    "pedestal": N_("Pedestal"),
    "electrical_panel": N_("Panel o subpanel eléctrico"),
    "existing_furnace": N_("Furnace o equipo existente"),
    "central_ac": N_("A/C central"),
    "window_ac": N_("A/C de ventana"),
    "old_equipment": N_("Equipos viejos"),
    "gas_process": N_("Proceso de gas"),
    "ducts_wiring": N_("Conductos y cableado eléctrico"),
    "new_equipment": N_("Equipos nuevos"),
    # Foto propia de la condensadora (cliente, 1 dic 2026).
    "outdoor_unit": N_("Unidad exterior"),
    "indoor_label": N_("Etiqueta interior"),
    "outdoor_label": N_("Etiqueta exterior"),
    "gas_removal": N_("Eliminación de equipo de gas"),
    "additional_photo": N_("Fotos adicionales"),
    "additional_video": N_("Video adicional"),
    # La prueba de la inspección aprobada: el permiso con la firma del
    # inspector (módulo 6, spec D6.4). Sin esto no se cobra.
    "permit_signed": N_("Permiso cerrado (firmado por el inspector)"),
    # Lo firmado a mano con las utilidades (cliente, 5 nov 2026).
    "signed_paperwork": N_("Papelería firmada a mano (utilidades)"),
    # La radicación del permiso, antes de la inspección (cliente, 1 dic 2026):
    # el permiso como se radicó, todavía sin la firma del inspector, y el
    # formulario con el que se radicó.
    "permit_filed": N_("Permiso radicado (sin firma del inspector)"),
    "permit_application": N_("Formulario de radicación del permiso"),
    # Informes y demás papeles en PDF que se suben desde la oficina (5 dic 2026:
    # el jefe no podía subir el informe de la obra en «Fotos adicionales»).
    "other_document": N_("Documentos adicionales"),
}

# Papeles que pueden llegar escaneados en PDF además de foto.
DOCUMENT_EVIDENCE_CATEGORIES = frozenset({"permit_signed", "signed_paperwork", "permit_filed", "permit_application",
                                          "other_document"})

# Condiciones de una instalación que vuelven obligatorios ciertos ítems del
# checklist (requerimientos §8.3). Las marca quien conoce la casa.
INSTALLATION_CONDITIONS: dict[str, str] = {
    "gas_equipment_removed": N_("Se retira equipo de gas"),
    "electrical_upgrade": N_("Hay adecuación eléctrica"),
    "pedestal_required": N_("El programa exige pedestal"),
    "title_decal_required": N_("El programa exige título o decal de la casa móvil"),
}

# Tipos de equipo instalado. Es lo que el cobro al programa necesita
# distinguir; "other" existe para no bloquear al técnico con un equipo raro.
EQUIPMENT_TYPES: dict[str, str] = {
    "heat_pump_outdoor": N_("Bomba de calor (unidad exterior)"),
    "air_handler": N_("Manejadora de aire"),
    "mini_split_indoor": N_("Mini split (unidad interior)"),
    "mini_split_outdoor": N_("Mini split (unidad exterior)"),
    "furnace": N_("Furnace"),
    "water_heater": N_("Calentador de agua"),
    "induction_range": N_("Estufa de inducción"),
    "electrical_panel": N_("Panel eléctrico"),
    "thermostat": N_("Termostato"),
    "other": N_("Otro"),
}

# Por qué no se pudo hacer una visita de instalación (D-001). La nota es
# obligatoria con cualquier motivo: el motivo clasifica, la nota explica.
VISIT_FAILURE_REASONS: dict[str, str] = {
    "customer_absent": N_("El cliente no estaba"),
    "access_denied": N_("No dejaron entrar o el cliente no quiso"),
    "unsafe_conditions": N_("Condiciones inseguras en la casa"),
    "missing_material": N_("Faltó material o equipo"),
    "weather": N_("Clima"),
    "other": N_("Otro"),
}


class PermitStatus(StrEnum):
    # En trámite: la papelería se va a hacer. Deja seguir a instalar como antes
    # «No requerido» (pedido del cliente, 4 nov 2026), pero el cobro sigue
    # pidiendo el aprobado.
    in_process = "in_process"
    submitted = "submitted"
    approved = "approved"
    rejected = "rejected"
    # No toda instalación exige permiso municipal. Lo que no se permite es
    # saltarse la etapa sin dejar constancia de por qué.
    not_required = "not_required"


PERMIT_STATUS_LABELS: dict[str, str] = {
    PermitStatus.in_process: N_("En trámite"),
    PermitStatus.submitted: N_("Radicado"),
    PermitStatus.approved: N_("Aprobado"),
    PermitStatus.rejected: N_("Rechazado"),
    PermitStatus.not_required: N_("No requerido"),
}


class InspectionResult(StrEnum):
    pending = "pending"
    passed = "passed"
    failed = "failed"


INSPECTION_RESULT_LABELS: dict[str, str] = {
    InspectionResult.pending: N_("Pendiente"),
    InspectionResult.passed: N_("Aprobada"),
    InspectionResult.failed: N_("Fallida"),
}


def default_evidence_category(mime_type: str | None) -> str:
    """La categoría cuando nadie la indica: la genérica que corresponde al tipo
    de archivo, en vez de una que diga algo falso sobre la foto."""
    if mime_type and mime_type.startswith("video/"):
        return "additional_video"
    return "additional_photo"
