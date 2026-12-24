"""Inspección eléctrica antes de la instalación (cliente, 5 nov 2026).

En TECH hay una primera cita del técnico con el cliente, aparte de la
instalación: dice si la casa es viable para el programa y a qué beneficios
aplica (cuántas toneladas, si califica para calentador de agua o cocina de
inducción). El diagnóstico de viabilidad eléctrica dejó de estar en el
formulario del vendedor: lo hace el técnico aquí.

- La agenda Administración (`dispatch.manage`) desde el expediente, con técnico
  y fecha; cuelga del expediente porque puede ir antes de la aprobación.
- El técnico asignado (`checklists.complete`) registra el resultado; quien
  despacha también puede, por si el técnico lo dicta por teléfono.
- No mueve la etapa del expediente ni la frena: «No viable» es un aviso para
  Administración (decisión provisional, por confirmar con el cliente).
"""
import uuid
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import and_, or_, select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_effective_permissions
from app.modules.cases.models import Case
from app.modules.field_ops.models import ElectricalInspection
from app.modules.users.models import User
from app.shared.audit import record_audit_event
from app.shared.errors import ConflictError, ForbiddenError, InvalidInputError, NotFoundError
from app.shared.i18n import N_
from app.shared.text_search import contiene as _like
from app.shared.text_search import contiene_tal_cual, digitos_de_telefono, telefono_contiene

VIABILITY = {"adequate": N_("Adecuada"), "needs_upgrade": N_("Requiere adecuación"), "not_viable": N_("No viable")}
AMPERAGE = {"50": "50 A", "70": "70 A", "100": "100 A", "125": "125 A", "150": "150 A", "200": "200 A",
            "other": N_("Otro / no se sabe")}
STATUS = {"scheduled": N_("Agendada"), "done": N_("Hecha"), "cancelled": N_("Cancelada"),
          "not_required": N_("No requiere inspección")}
# Hasta dónde tiene sentido agendarla: después ya se está instalando.
OPEN_STAGES = {"new_prospect", "pending_approval", "on_hold", "approved", "permit_in_progress"}


async def _case(db: AsyncSession, organization_id, case_id) -> Case:
    case = (await db.execute(select(Case).where(Case.id == case_id, Case.organization_id == organization_id))
            ).scalar_one_or_none()
    if case is None:
        raise NotFoundError("El expediente no existe.", code="case_not_found")
    return case


async def get_inspection(db: AsyncSession, *, organization_id, inspection_id) -> ElectricalInspection:
    ins = (await db.execute(select(ElectricalInspection).where(
        ElectricalInspection.id == inspection_id, ElectricalInspection.organization_id == organization_id))
    ).scalar_one_or_none()
    if ins is None:
        raise NotFoundError("La inspección eléctrica no existe.", code="electrical_inspection_not_found")
    return ins


def _dispatches(user) -> bool:
    return "dispatch.manage" in get_effective_permissions(user)


def ensure_can_see(ins: ElectricalInspection, user) -> None:
    permisos = get_effective_permissions(user)
    if (ins.technician_user_id == user.id or ins.scheduled_by_user_id == user.id
            or permisos & {"dispatch.manage", "cases.review", "cases.read_all"}):
        return
    raise ForbiddenError("Esta inspección eléctrica es de otro técnico.", code="electrical_inspection_forbidden")


async def list_for_case(db: AsyncSession, *, organization_id, case_id) -> list[ElectricalInspection]:
    await _case(db, organization_id, case_id)
    return list((await db.execute(select(ElectricalInspection).where(
        ElectricalInspection.organization_id == organization_id, ElectricalInspection.case_id == case_id)
        .order_by(ElectricalInspection.scheduled_date, ElectricalInspection.created_at))).scalars().all())


SEARCH_MAX_WORDS = 5


def _search_clause(organization_id, q: str):
    """Cada palabra debe aparecer en algún dato de la inspección (22 dic 2026,
    pedido de Mariana): nombre y dirección de la independiente, notas, número y
    dirección del expediente, cliente (nombre o teléfono) y técnico. «Ken Ly»
    encuentra a «Ken Q Ly» y «7103» la casa de 7103 Bothwell Rd. Sin importar
    tildes ni mayúsculas («lopez» encuentra «López») y el teléfono por sus
    números, como lo escriban («818-403», «8184033776»).

    Rendimiento: expediente, cliente y técnico van por subconsulta con la
    organización (además de no cruzar datos de otra empresa, así la base no
    recorre todos los expedientes para cada inspección) y la búsqueda en
    clientes, expedientes e inspecciones usa los índices de trigramas de las
    migraciones 0085 y 0086 (sin tildes y teléfono por números)."""
    from sqlalchemy import String, cast

    from app.modules.crm.models import Customer

    EI = ElectricalInspection
    de_la_empresa = select(EI.id).where(EI.organization_id == organization_id)
    condiciones = []
    for palabra in q.split()[:SEARCH_MAX_WORDS]:
        del_cliente = [_like(Customer.legal_name, palabra)]
        digitos = digitos_de_telefono(palabra)
        if digitos:
            del_cliente += [telefono_contiene(Customer.main_phone, digitos),
                            telefono_contiene(cast(Customer.extra_phones, String), digitos)]
        clientes = select(Customer.id).where(Customer.organization_id == organization_id, or_(*del_cliente))
        # Separadas: la de texto va por los índices de trigramas y la del cliente
        # por el índice de `cases.customer_id`; juntas en un OR, la base
        # recorrería la tabla entera.
        por_texto = select(Case.id).where(Case.organization_id == organization_id, or_(
            contiene_tal_cual(Case.case_number, palabra), _like(Case.address_street, palabra),
            _like(Case.address_unit, palabra), _like(Case.address_city, palabra)))
        por_cliente = select(Case.id).where(Case.organization_id == organization_id, Case.customer_id.in_(clientes))
        tecnicos = select(User.id).where(User.organization_id == organization_id, _like(User.full_name, palabra))
        # Cada camino por su índice y después se unen: en un solo OR la base
        # le pasaría la función de tildes a cada inspección.
        condiciones.append(EI.id.in_(union(
            de_la_empresa.where(or_(_like(EI.independent_label, palabra), _like(EI.independent_address, palabra),
                                    _like(EI.notes, palabra))),
            de_la_empresa.where(EI.case_id.in_(por_texto)),
            de_la_empresa.where(EI.case_id.in_(por_cliente)),
            de_la_empresa.where(EI.technician_user_id.in_(tecnicos)))))
    # Un teléfono escrito con espacios («(818) 403 3776») se parte en palabras
    # de pocos números: entonces se busca también entero.
    entero = digitos_de_telefono(q) if len(q.split()) > 1 else None
    if entero:
        por_telefono = select(Case.id).where(Case.organization_id == organization_id, Case.customer_id.in_(
            select(Customer.id).where(Customer.organization_id == organization_id, or_(
                telefono_contiene(Customer.main_phone, entero),
                telefono_contiene(cast(Customer.extra_phones, String), entero)))))
        return [or_(and_(*condiciones), ElectricalInspection.case_id.in_(por_telefono))]
    return condiciones


def inspections_stmt(*, organization_id, user, status: str | None = None, q: str | None = None,
                     archived: bool = False):
    """El técnico ve las suyas; quien despacha, todas. Con el expediente para la dirección.
    Sin `archived`, las archivadas no salen (ni en la lista ni en el buscador general);
    con `archived`, solo ellas (24 dic 2026)."""
    stmt = (select(ElectricalInspection, Case).outerjoin(Case, Case.id == ElectricalInspection.case_id)
            .where(ElectricalInspection.organization_id == organization_id,
                   ElectricalInspection.archived_at.is_not(None) if archived
                   else ElectricalInspection.archived_at.is_(None)))
    if not _dispatches(user):
        stmt = stmt.where(or_(ElectricalInspection.technician_user_id == user.id,
                              ElectricalInspection.scheduled_by_user_id == user.id))
    if status:
        stmt = stmt.where(ElectricalInspection.status == status)
    texto = " ".join((q or "").split())[:100]
    if texto:
        stmt = stmt.where(*_search_clause(organization_id, texto))
    return stmt.order_by(ElectricalInspection.scheduled_date.desc(), ElectricalInspection.created_at.desc(),
                         ElectricalInspection.id)


async def schedule(db: AsyncSession, *, organization_id, user, case_id, technician_id, scheduled_date,
                   notes: str | None = None) -> ElectricalInspection:
    from app.modules.field_ops.installation import _require_installer

    case = await _case(db, organization_id, case_id)
    if case.stage_code not in OPEN_STAGES:
        raise ConflictError("La inspección eléctrica va antes de la instalación; este expediente ya pasó esa etapa.",
                            code="electrical_inspection_too_late")
    await _require_installer(db, organization_id=organization_id, technician_id=technician_id)
    abierta = (await db.execute(select(ElectricalInspection.id, ElectricalInspection.archived_at).where(
        ElectricalInspection.case_id == case.id, ElectricalInspection.status == "scheduled"))).first()
    if abierta and abierta.archived_at is not None:
        # Archivada no sale en la lista: decir dónde está para que no parezca un error.
        raise ConflictError("El expediente ya tiene una inspección eléctrica agendada, pero está archivada: "
                            "búscala en «Archivadas», desarchívala y cancélala o regístrale el resultado.",
                            code="electrical_inspection_open")
    if abierta:
        raise ConflictError("El expediente ya tiene una inspección eléctrica agendada: cancélala o regístrale el "
                            "resultado antes de agendar otra.", code="electrical_inspection_open")
    ins = ElectricalInspection(organization_id=organization_id, case_id=case.id, technician_user_id=technician_id,
                               scheduled_date=scheduled_date, notes=(notes or "").strip() or None,
                               scheduled_by_user_id=user.id)
    db.add(ins)
    await db.flush()
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.scheduled", entity_type="ElectricalInspection",
                             entity_id=str(ins.id), after_data={"case_id": str(case.id),
                                                               "technician": str(technician_id),
                                                               "scheduled_date": scheduled_date.isoformat()})
    await db.commit()
    await db.refresh(ins)
    return ins


async def schedule_independent(db: AsyncSession, *, organization_id, user, technician_id, scheduled_date,
                               label: str, address: str, notes: str | None = None) -> ElectricalInspection:
    """Inspección sin expediente: nombre y dirección propios. Sin regla de etapa ni de «abierta»."""
    from app.modules.field_ops.installation import _require_installer

    nombre = (label or "").strip()
    direccion = (address or "").strip()
    if not nombre:
        raise InvalidInputError("Escribe el nombre de la inspección.", code="independent_label_required")
    if not direccion:
        raise InvalidInputError("Escribe la dirección de la inspección.", code="independent_address_required")
    # El vendedor la agenda sin técnico; despacho lo asigna después (`assign_technician`).
    if technician_id is not None:
        await _require_installer(db, organization_id=organization_id, technician_id=technician_id)
    ins = ElectricalInspection(organization_id=organization_id, case_id=None, independent_label=nombre,
                               independent_address=direccion, technician_user_id=technician_id,
                               scheduled_date=scheduled_date, notes=(notes or "").strip() or None,
                               scheduled_by_user_id=user.id)
    db.add(ins)
    await db.flush()
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.scheduled", entity_type="ElectricalInspection",
                             entity_id=str(ins.id), after_data={"case_id": None, "independent_label": nombre,
                                                               "technician": str(technician_id) if technician_id else None,
                                                               "scheduled_date": scheduled_date.isoformat()})
    await db.commit()
    await db.refresh(ins)
    return ins


async def assign_technician(db: AsyncSession, *, organization_id, user, inspection_id,
                            technician_id) -> ElectricalInspection:
    """Despacho asigna el técnico a una inspección independiente que el vendedor dejó sin asignar."""
    from app.modules.field_ops.installation import _require_installer

    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    if ins.status != "scheduled":
        raise ConflictError("Solo una inspección agendada admite cambio de técnico.",
                            code="electrical_inspection_not_scheduled")
    await _require_installer(db, organization_id=organization_id, technician_id=technician_id)
    antes = ins.technician_user_id
    ins.technician_user_id = technician_id
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.technician_assigned", entity_type="ElectricalInspection",
                             entity_id=str(ins.id), before_data={"technician": str(antes) if antes else None},
                             after_data={"technician": str(technician_id)})
    await db.commit()
    await db.refresh(ins)
    return ins


async def record_result(db: AsyncSession, *, organization_id, user, inspection_id, data: dict) -> ElectricalInspection:
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    if ins.technician_user_id != user.id and not _dispatches(user):
        raise ForbiddenError("El resultado lo registra el técnico de la inspección.",
                             code="electrical_inspection_forbidden")
    if ins.status in ("cancelled", "not_required"):
        raise ConflictError("La inspección está cancelada.", code="electrical_inspection_cancelled")
    if data["viability"] not in VIABILITY:
        raise InvalidInputError("Elige si la casa es viable.", code="electrical_viability_invalid")
    if data.get("panel_amperage") and data["panel_amperage"] not in AMPERAGE:
        raise InvalidInputError("Amperaje desconocido.", code="panel_amperage_invalid")
    tons = data.get("tons")
    if tons is not None and not (Decimal("0.5") <= Decimal(str(tons)) <= Decimal("10")):
        raise InvalidInputError("Las toneladas van de 0.5 a 10.", code="tons_invalid")
    if data["viability"] == "not_viable" and not (data.get("result_notes") or "").strip():
        raise InvalidInputError("Escribe por qué la casa no es viable.", code="not_viable_reason_required")
    antes = {"status": ins.status, "viability": ins.viability}
    for campo in ("panel_amperage", "viability", "tons", "water_heater_eligible", "induction_eligible"):
        setattr(ins, campo, data.get(campo))
    ins.result_notes = (data.get("result_notes") or "").strip() or None
    ins.status = "done"
    ins.completed_at = datetime.now(timezone.utc)
    ins.completed_by_user_id = user.id
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.result_recorded", entity_type="ElectricalInspection",
                             entity_id=str(ins.id), before_data=antes,
                             after_data={"status": "done", "viability": ins.viability,
                                         "tons": str(ins.tons) if ins.tons is not None else None})
    await db.commit()
    await db.refresh(ins)
    return ins


def can_edit_independent(ins: ElectricalInspection, user) -> bool:
    """Corregir nombre y dirección de una independiente: quien la creó, o
    Administración y Administrador (`dispatch.manage`). Pedido de Mariana, 24 dic 2026."""
    return ins.case_id is None and (ins.scheduled_by_user_id == user.id or _dispatches(user))


async def edit_independent(db: AsyncSession, *, organization_id, user, inspection_id,
                           label: str, address: str) -> ElectricalInspection:
    """Corrige el nombre y la dirección de una inspección independiente, en
    cualquier estado. La auditoría guarda el antes y el después. Las que vienen de
    un expediente toman el cliente y la dirección del expediente: allá se corrigen."""
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    if ins.case_id is not None:
        raise ConflictError("Esta inspección es de un expediente: corrige el nombre y la dirección en el expediente.",
                            code="electrical_inspection_has_case")
    if not can_edit_independent(ins, user):
        raise ForbiddenError("Solo quien creó la inspección o Administración pueden corregirla.",
                             code="electrical_inspection_edit_forbidden")
    nombre = (label or "").strip()
    direccion = (address or "").strip()
    if not nombre:
        raise InvalidInputError("Escribe el nombre de la inspección.", code="independent_label_required")
    if not direccion:
        raise InvalidInputError("Escribe la dirección de la inspección.", code="independent_address_required")
    antes = {"independent_label": ins.independent_label, "independent_address": ins.independent_address}
    despues = {"independent_label": nombre, "independent_address": direccion}
    if antes == despues:
        return ins
    ins.independent_label = nombre
    ins.independent_address = direccion
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.edited", entity_type="ElectricalInspection",
                             entity_id=str(ins.id), before_data=antes, after_data=despues)
    await db.commit()
    await db.refresh(ins)
    return ins


async def set_archived(db: AsyncSession, *, organization_id, user, inspection_id,
                       archived: bool) -> ElectricalInspection:
    """Archivar o desarchivar (pedido de Mariana, 24 dic 2026: «es solo limpiar la
    lista»). Cualquier inspección, en cualquier estado; solo Administración (la ruta
    pide `dispatch.manage`). No cambia el estado ni toca el expediente."""
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    if archived == (ins.archived_at is not None):
        return ins
    ins.archived_at = datetime.now(timezone.utc) if archived else None
    ins.archived_by_user_id = user.id if archived else None
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.archived" if archived
                             else "electrical_inspections.unarchived",
                             entity_type="ElectricalInspection", entity_id=str(ins.id),
                             after_data={"status": ins.status})
    await db.commit()
    await db.refresh(ins)
    return ins


async def cancel(db: AsyncSession, *, organization_id, user, inspection_id, reason: str) -> ElectricalInspection:
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    if ins.status != "scheduled":
        raise ConflictError("Solo se cancela una inspección agendada.", code="electrical_inspection_not_scheduled")
    motivo = (reason or "").strip()
    if len(motivo) < 5:
        raise InvalidInputError("Escribe por qué se cancela.", code="cancel_reason_required")
    ins.status = "cancelled"
    ins.cancel_reason = motivo
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.cancelled", entity_type="ElectricalInspection",
                             entity_id=str(ins.id), after_data={"reason": motivo})
    await db.commit()
    await db.refresh(ins)
    return ins


async def mark_not_required(db: AsyncSession, *, organization_id, user, inspection_id,
                            reason: str | None = None) -> ElectricalInspection:
    """La casa no necesita la visita (1 dic 2026, pedido del cliente): sale de
    «Por hacer» sin resultado y queda en el historial con quién lo decidió."""
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    if ins.status != "scheduled":
        raise ConflictError("Solo una inspección agendada se marca como no requerida.",
                            code="electrical_inspection_not_scheduled")
    ins.status = "not_required"
    ins.cancel_reason = (reason or "").strip() or None
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="electrical_inspections.not_required", entity_type="ElectricalInspection",
                             entity_id=str(ins.id), after_data={"reason": ins.cancel_reason})
    await db.commit()
    await db.refresh(ins)
    return ins


async def names(db: AsyncSession, ids) -> dict[uuid.UUID, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(ids)))).all())


# ---------------------------------------------------------------------------
# Adjuntos de la inspección (fotos de cualquier formato y PDF)
# ---------------------------------------------------------------------------

MAX_INSPECTION_FILE_BYTES = 15 * 1024 * 1024  # 15 MB, como las evidencias de obra
MAX_FILES_PER_INSPECTION = 100
PDF_MIME_TYPE = "application/pdf"
# Cualquier formato de foto (incluidos HEIC/HEIF del celular) y PDF.
ALLOWED_INSPECTION_MIME_TYPES = {
    "image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif", PDF_MIME_TYPE,
}


async def files_query(db: AsyncSession, *, organization_id, user, inspection_id):
    """Consulta de los adjuntos vigentes de la inspección (más recientes
    primero), para paginarla en el router."""
    from app.modules.field_ops.models import ElectricalInspectionFile

    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    ensure_can_see(ins, user)
    return (select(ElectricalInspectionFile).where(
        ElectricalInspectionFile.inspection_id == inspection_id,
        ElectricalInspectionFile.organization_id == organization_id,
        ElectricalInspectionFile.deleted_at.is_(None))
        .order_by(ElectricalInspectionFile.created_at.desc(), ElectricalInspectionFile.id))


async def get_file(db: AsyncSession, *, organization_id, file_id):
    from app.modules.field_ops.models import ElectricalInspectionFile

    f = (await db.execute(select(ElectricalInspectionFile).where(
        ElectricalInspectionFile.id == file_id,
        ElectricalInspectionFile.organization_id == organization_id))).scalar_one_or_none()
    if f is None or f.deleted_at is not None:
        raise NotFoundError("El adjunto no existe.", code="electrical_inspection_file_not_found")
    return f


async def upload_file(db: AsyncSession, *, organization_id, actor_id, inspection_id, file,
                      latitude=None, longitude=None, captured_at=None):
    from app.modules.field_ops.models import ElectricalInspectionFile
    from app.shared.files.storage import save_bytes
    from app.shared.files.validation import check_type, read_limited
    from app.shared.files.watermark import WATERMARKABLE_MIME_TYPES, apply_gps_watermark, jpeg_filename

    user = await db.get(User, actor_id)
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    ensure_can_see(ins, user)
    if ins.technician_user_id != user.id and not _dispatches(user):
        raise ForbiddenError("Las evidencias las sube el técnico de la inspección.",
                             code="electrical_inspection_forbidden")
    if ins.status == "cancelled":
        raise ConflictError("La inspección está cancelada; ya no se adjunta nada.",
                            code="electrical_inspection_cancelled")

    mime_type = (file.content_type or "").lower()
    if mime_type not in ALLOWED_INSPECTION_MIME_TYPES:
        raise InvalidInputError(
            "Tipo de archivo no permitido: {tipo}. Aceptados: fotos (JPEG, PNG, WEBP, HEIC) y PDF.",
            code="unsupported_file_type", params={"tipo": mime_type or N_("desconocido")})

    cuantos = len((await db.execute(select(ElectricalInspectionFile).where(
        ElectricalInspectionFile.inspection_id == inspection_id,
        ElectricalInspectionFile.deleted_at.is_(None)))).scalars().all())
    if cuantos >= MAX_FILES_PER_INSPECTION:
        raise InvalidInputError(
            "Esta inspección ya tiene {maximo} adjuntos, que es el máximo.",
            code="too_many_inspection_files", params={"maximo": MAX_FILES_PER_INSPECTION})

    raw_bytes = await read_limited(file, MAX_INSPECTION_FILE_BYTES)
    check_type(raw_bytes, mime_type, ALLOWED_INSPECTION_MIME_TYPES)
    watermarked = False
    if mime_type in WATERMARKABLE_MIME_TYPES:
        try:
            raw_bytes = apply_gps_watermark(raw_bytes, latitude=latitude, longitude=longitude,
                                            captured_at=captured_at)
            mime_type = "image/jpeg"
            watermarked = True
        except Exception:
            watermarked = False

    nombre = (jpeg_filename(file.filename, "inspeccion") if watermarked and mime_type == "image/jpeg"
              else (file.filename or "inspeccion"))
    relative_path = save_bytes(
        organization_id=organization_id, subfolder=f"electrical-inspections/{inspection_id}",
        filename=nombre, data=raw_bytes)

    adjunto = ElectricalInspectionFile(
        organization_id=organization_id, inspection_id=inspection_id, file_path=relative_path,
        original_filename=file.filename, mime_type=mime_type, size_bytes=len(raw_bytes),
        latitude=latitude, longitude=longitude, captured_at=captured_at or datetime.now(timezone.utc),
        watermarked=watermarked, uploaded_by_user_id=actor_id)
    db.add(adjunto)
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=actor_id,
        action="electrical_inspection_file.uploaded", entity_type="ElectricalInspectionFile",
        entity_id=str(adjunto.id), after_data={"inspection_id": str(inspection_id), "watermarked": watermarked})
    await db.commit()
    await db.refresh(adjunto)
    return adjunto


async def delete_file(db: AsyncSession, *, organization_id, user, file_id):
    f = await get_file(db, organization_id=organization_id, file_id=file_id)
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=f.inspection_id)
    ensure_can_see(ins, user)
    if ins.technician_user_id != user.id and not _dispatches(user):
        raise ForbiddenError("Las evidencias las borra el técnico de la inspección.",
                             code="electrical_inspection_forbidden")
    if ins.status == "cancelled":
        raise ConflictError("La inspección está cancelada; no se tocan sus evidencias.",
                            code="electrical_inspection_cancelled")
    f.deleted_at = datetime.now(timezone.utc)
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=user.id,
        action="electrical_inspection_file.deleted", entity_type="ElectricalInspectionFile",
        entity_id=str(f.id), before_data={"inspection_id": str(f.inspection_id)})
    await db.commit()


async def rename_file(db: AsyncSession, *, organization_id, user, file_id, display_name: str | None):
    """Cambia el nombre que se ve de un adjunto (pedido del cliente, 16 dic
    2026). Las mismas reglas que borrarlo: el técnico de la inspección o quien
    despacha, y no en una inspección cancelada. Vacío vuelve al original."""
    from app.shared.files.display_name import clean_display_name

    f = await get_file(db, organization_id=organization_id, file_id=file_id)
    ins = await get_inspection(db, organization_id=organization_id, inspection_id=f.inspection_id)
    ensure_can_see(ins, user)
    if ins.technician_user_id != user.id and not _dispatches(user):
        raise ForbiddenError("Las evidencias las renombra el técnico de la inspección.",
                             code="electrical_inspection_forbidden")
    if ins.status == "cancelled":
        raise ConflictError("La inspección está cancelada; no se tocan sus evidencias.",
                            code="electrical_inspection_cancelled")
    nuevo = clean_display_name(display_name)
    if nuevo != f.display_name:
        antes = f.display_name
        f.display_name = nuevo
        await record_audit_event(
            db, organization_id=organization_id, actor_user_id=user.id,
            action="electrical_inspection_file.renamed", entity_type="ElectricalInspectionFile",
            entity_id=str(f.id), before_data={"display_name": antes, "original_filename": f.original_filename},
            after_data={"display_name": nuevo})
        await db.commit()
        await db.refresh(f)
    return f
