"""Lo que el vendedor hace en la puerta (módulo 2, spec
`2026-10-04-modulo-2-vendedor-design.md`): visita, programa, formulario paso
a paso, archivos, términos con firma y envío a revisión.

El formulario lo define el módulo 1 (versión publicada del programa) y lo
evalúa `programs/engine.py`: la pantalla y el envío dicen lo mismo.
"""
import base64
import binascii
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_effective_permissions
from app.modules.cases import service as case_service
from app.modules.cases.approval_clock import approval_wait, wait_context
from app.modules.cases import stages
from app.modules.cases.models import (
    EXTRA_DOCUMENT_KEY,
    VISIT_RESULTS,
    VISIT_STEP,
    Case,
    CaseFile,
    CaseStepSubmission,
    CaseTermsAcceptance,
    ProgramVersion,
)
from app.modules.crm import privacy
from app.modules.programs import engine
from app.shared import events as domain_events
from app.shared.audit import record_audit_event
from app.shared.errors import ConflictError, InvalidInputError, NotFoundError
from app.shared.normalize import normalize_address, normalize_phone

RESULT_TO_STAGE = {"no_contact": "no_contact", "not_interested": "not_interested",
                   "cancelled": "not_interested",
                   "not_eligible": "not_eligible", "opened": "new_prospect"}
EARLY_CLOSES = {"no_contact", "not_interested", "not_eligible"}
MEDIA_TYPES = {"photo", "document", "video", "signature"}
ALLOWED_MIME = {
    "photo": {"image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"},
    "document": {"image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"},
    "video": {"video/mp4", "video/quicktime", "video/webm"},
    "signature": {"image/png"},
}
MAX_FILE_BYTES = 15 * 1024 * 1024
MAX_FILES_PER_CASE = 60
# Archivos traídos de CompanyCam (`field_key` `companycam_photo` / `companycam_document`):
# no cuentan contra el máximo ni entran a la revisión de documentos.
IMPORTED_KEY_LIKE = "companycam\\_%"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _perms(user) -> set[str]:
    return get_effective_permissions(user)


def _require_owner(user, case: Case) -> None:
    """Mismo criterio que el router de José: lo ajeno responde 404."""
    if "cases.read_all" in _perms(user):
        return
    if case.assigned_salesperson_id != user.id:
        raise NotFoundError("El expediente no existe.", code="case_not_found")


def sees_sensitive(user, case: Case) -> bool:
    """Respuestas sensibles (§17.3): quien tiene el permiso o el vendedor que las captura."""
    return "fields.view_sensitive" in _perms(user) or case.assigned_salesperson_id == user.id


def sees_sensitive_files(user, case: Case) -> bool:
    """Archivos de campos sensibles (p. ej. foto del ID): además, quien revisa documentos."""
    return sees_sensitive(user, case) or "documents.review" in _perms(user)


async def sensitive_keys(db, case: Case) -> set[str]:
    if case.program_version_id is None:
        return set()
    definicion = await _definition(db, case)
    return {c["key"] for s in definicion["steps"] for c in s["fields"] if c.get("sensitive")}


def is_editable(case: Case) -> bool:
    """El vendedor edita mientras arma el expediente, cuando se lo devuelven y
    cuando se lo rechazan (puede corregir y volver a enviarlo: el motor
    permite `rejected → pending_approval`)."""
    return case.stage_code in ("new_prospect", "rejected") or (
        case.stage_code == "pending_approval" and case.substatus_code == "returned"
    )


def manual_editable_import(user, case: Case) -> bool:
    """Administración puede completar campos nuevos en un importado.

    Esto no vuelve editable la información que llegó de CompanyCam ni cambia
    el flujo del expediente: solo abre el formulario para agregar datos
    faltantes en el CRM.
    """
    return case.source == "companycam" and "cases.review" in _perms(user)


def _require_editable(case: Case, user=None) -> None:
    if not is_editable(case):
        if user is not None and manual_editable_import(user, case):
            return
        raise ConflictError(
            "El expediente está en «{stage_label}»: el formulario ya no se edita (se corrige cuando Administración lo devuelve o lo rechaza).",
            code="case_not_editable", params={"stage_label": case.stage_label},
        )


def _require_workflow_editable(case: Case) -> None:
    """Edición normal: no permite firmar ni reenviar un importado manualmente."""
    _require_editable(case)


def _require_signature_editable(case: Case, user) -> None:
    """La Administración sí puede recoger una firma nueva en un importado.

    La firma completa el formulario nuevo, pero no autoriza por sí sola el
    envío del expediente a revisión.
    """
    if is_editable(case) or manual_editable_import(user, case):
        return
    _require_workflow_editable(case)


async def _get_case(db, organization_id, case_id) -> Case:
    return await case_service.get_case_or_404(db, organization_id=organization_id, case_id=case_id)


# ---------------------------------------------------------------------------
# Visita (D2.1)
# ---------------------------------------------------------------------------

async def record_visit(db: AsyncSession, *, organization_id, user, data: dict) -> tuple[Case, str]:
    """Registra un toque de puerta. Devuelve el expediente y qué pasó:
    `created`, `reopened`, `updated`, `recorded` (sin cambio de etapa) o
    `in_progress` (la puerta ya va más adelante)."""
    resultado = data.get("result")
    if resultado not in VISIT_RESULTS:
        raise InvalidInputError("Elige qué pasó en la puerta.", code="invalid_visit_result")
    if not (data.get("address_street") or "").strip():
        raise InvalidInputError("Escribe la dirección de la puerta.", code="visit_address_required")
    notes = (data.get("notes") or "").strip() or None
    if resultado == "cancelled" and not notes:
        raise InvalidInputError("Escribe por qué cancelas el registro.", code="cancel_reason_required")
    destino = RESULT_TO_STAGE[resultado]
    normal = normalize_address(data.get("address_street"), data.get("address_unit"), data.get("address_city"),
                               data.get("address_zip"))
    case = (await db.execute(
        select(Case).where(Case.organization_id == organization_id, Case.normalized_address == normal,
                           Case.stage_code != "closed", Case.source != "companycam")
        .order_by(Case.created_at.desc())
    )).scalars().first()

    if case is None:
        case = await case_service.create_case(
            db, organization_id=organization_id, actor_id=user.id, stage_code=destino,
            **{k: data.get(k) for k in ("address_street", "address_unit", "address_city", "address_state",
                                         "address_zip", "latitude", "longitude")},
        )
        if resultado == "cancelled":
            case.stage_reason = notes
        que = "created"
    else:
        if case.assigned_salesperson_id not in (None, user.id) and "cases.read_all" not in _perms(user):
            raise ConflictError("Esta puerta ya tiene expediente con otro vendedor.", code="door_taken")
        if ((case.stage_code in EARLY_CLOSES and destino != case.stage_code) or
                (resultado == "cancelled" and case.stage_code == "new_prospect")) \
                and stages.is_allowed(case.stage_code, destino):
            case = await case_service.transition(
                db, case=case, to_stage=destino, actor_id=user.id, actor_permissions=_perms(user),
                reason=notes if resultado == "cancelled" else f"Visita: {VISIT_RESULTS[resultado]}",
            )
            que = "reopened" if destino == "new_prospect" else "updated"
        elif case.stage_code in EARLY_CLOSES or case.stage_code == "new_prospect":
            if resultado == "cancelled":
                case.stage_reason = notes
            que = "recorded"
        else:
            que = "in_progress"

    db.add(CaseStepSubmission(
        organization_id=organization_id, case_id=case.id, version_id=case.program_version_id,
        step_code=VISIT_STEP, answers={"result": resultado, "notes": notes},
        submitted_by_user_id=user.id, submitted_at=_now(),
        latitude=data.get("latitude"), longitude=data.get("longitude"),
    ))
    await db.commit()
    if data.get("program_id") and case.stage_code == "new_prospect" and case.program_id is None:
        case = await set_program(db, organization_id=organization_id, user=user, case_id=case.id,
                                 program_id=data["program_id"], zone_id=data.get("zone_id"))
    domain_events.emit("case.visit_recorded", {"case_id": str(case.id), "organization_id": str(organization_id),
                                                "result": resultado})
    return await _get_case(db, organization_id, case.id), que


async def list_visits(db, case: Case) -> list[CaseStepSubmission]:
    return list((await db.execute(
        select(CaseStepSubmission).where(CaseStepSubmission.case_id == case.id,
                                         CaseStepSubmission.step_code == VISIT_STEP)
        .order_by(CaseStepSubmission.submitted_at)
    )).scalars().all())


# ---------------------------------------------------------------------------
# Programa (D2.4)
# ---------------------------------------------------------------------------

async def set_program(db, *, organization_id, user, case_id, program_id, zone_id=None) -> Case:
    from app.modules.cases.models import ProgramZone
    from app.modules.programs import service as programs

    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    if case.stage_code != "new_prospect":
        raise ConflictError("El programa se elige mientras el expediente es «Nuevo prospecto».",
                            code="program_locked")
    if case.program_version_id and (await db.execute(select(CaseStepSubmission.id).where(
            CaseStepSubmission.case_id == case.id, CaseStepSubmission.step_code != VISIT_STEP))).first():
        raise ConflictError("Ya hay respuestas guardadas con este programa; no se cambia.",
                            code="program_has_answers")
    programa = await programs.get_program(db, organization_id=organization_id, program_id=program_id)
    if not programa.active:
        raise InvalidInputError("Ese programa no está activo.", code="program_inactive")
    version = await programs.published_version(db, organization_id=organization_id, program_id=programa.id)
    if version is None:
        raise ConflictError("{name} todavía no tiene formulario publicado.", code="program_without_form", params={"name": programa.name})
    if zone_id:
        zona = await db.get(ProgramZone, zone_id)
        if zona is None or zona.organization_id != organization_id or zona.program_id != programa.id:
            raise InvalidInputError("La zona no es de ese programa.", code="invalid_zone")
        case.zone_id = zona.id
    await case_service.set_case_programs(db, case, primary_id=programa.id)
    case.program_version_id = version.id
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="cases.program_selected", entity_type="case", entity_id=str(case.id),
                             after_data={"program": programa.code, "version": version.version})
    await db.commit()
    return await _get_case(db, organization_id, case.id)


async def set_imported_program(db, *, organization_id, user, case_id, program_id, zone_id=None) -> Case:
    """Programa de un expediente importado de CompanyCam (`on_hold` o `closed`).

    Es la excepción a «el programa se elige en Nuevo prospecto»: Administración
    decide a qué programa pertenece un trabajo que ya venía de otro sistema.
    Solo para `source == "companycam"` y mientras no haya respuestas de
    formulario; no mueve la etapa. La ruta exige `cases.review`."""
    from app.modules.cases.models import ProgramZone
    from app.modules.programs import service as programs

    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    if case.source != "companycam" or case.stage_code not in stages.IMPORT_STAGES:
        raise ConflictError("Solo los expedientes importados de CompanyCam eligen programa por aquí.",
                            code="program_locked")
    if (await db.execute(select(CaseStepSubmission.id).where(
            CaseStepSubmission.case_id == case.id, CaseStepSubmission.step_code != VISIT_STEP))).first():
        raise ConflictError("Ya hay respuestas guardadas con este programa; no se cambia.",
                            code="program_has_answers")
    programa = await programs.get_program(db, organization_id=organization_id, program_id=program_id)
    if not programa.active:
        raise InvalidInputError("Ese programa no está activo.", code="program_inactive")
    version = await programs.published_version(db, organization_id=organization_id, program_id=programa.id)
    if version is None:
        raise ConflictError("{name} todavía no tiene formulario publicado.", code="program_without_form", params={"name": programa.name})
    if zone_id:
        zona = await db.get(ProgramZone, zone_id)
        if zona is None or zona.organization_id != organization_id or zona.program_id != programa.id:
            raise InvalidInputError("La zona no es de ese programa.", code="invalid_zone")
        case.zone_id = zona.id
    await case_service.set_case_programs(db, case, primary_id=programa.id)
    case.program_version_id = version.id
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="cases.program_selected", entity_type="case", entity_id=str(case.id),
                             after_data={"program": programa.code, "version": version.version, "imported": True})
    await db.commit()
    return await _get_case(db, organization_id, case.id)


# ---------------------------------------------------------------------------
# Archivos y notas importados (CompanyCam)
# ---------------------------------------------------------------------------

async def list_imported_files(db, case: Case, *, limit: int, offset: int) -> tuple[list[dict], int]:
    """Una página de fotos y documentos traídos de CompanyCam (más recientes
    primero) y el total. La paginación la hace la base."""
    filtro = (CaseFile.case_id == case.id, CaseFile.field_key.like(IMPORTED_KEY_LIKE, escape="\\"))
    total = (await db.execute(select(func.count(CaseFile.id)).where(*filtro))).scalar_one()
    archivos = (await db.execute(select(CaseFile).where(*filtro)
        .order_by(CaseFile.captured_at.desc().nulls_last(), CaseFile.created_at.desc(), CaseFile.id)
        .limit(limit).offset(offset))).scalars().all()
    return [{"id": str(f.id), "kind": "photo" if f.field_key == "companycam_photo" else "document",
             "label": f.label, "display_name": f.label, "original_filename": f.original_filename,
             "mime_type": f.mime_type,
             "size_bytes": f.size_bytes, "author_name": f.author_name, "tags": f.tags or [],
             "latitude": f.latitude, "longitude": f.longitude,
             "captured_at": f.captured_at.isoformat() if f.captured_at else None} for f in archivos], total


async def imported_thumbnail_path(db, file: CaseFile) -> str | None:
    """Ruta de la miniatura liviana de una foto importada, si la hay."""
    from app.modules.imports.models import ImportItem

    item = (await db.execute(select(ImportItem).where(ImportItem.case_file_id == file.id))).scalars().first()
    return (item.payload or {}).get("thumb_path") if item else None


async def list_notes(db, case: Case, *, limit: int, offset: int) -> tuple[list[dict], int]:
    from app.modules.cases.models import CaseNote

    total = (await db.execute(select(func.count(CaseNote.id)).where(CaseNote.case_id == case.id))).scalar_one()
    notas = (await db.execute(select(CaseNote).where(CaseNote.case_id == case.id)
                              .order_by(CaseNote.occurred_at.asc().nulls_last(), CaseNote.id)
                              .limit(limit).offset(offset))).scalars().all()
    return [{"id": str(n.id), "kind": n.kind, "body": n.body, "author_name": n.author_name, "source": n.source,
             "occurred_at": n.occurred_at.isoformat() if n.occurred_at else None} for n in notas], total


# ---------------------------------------------------------------------------
# Formulario
# ---------------------------------------------------------------------------

async def _version(db, case: Case) -> ProgramVersion:
    if not case.program_version_id:
        raise ConflictError("Elige primero el programa del expediente.", code="program_required")
    return await db.get(ProgramVersion, case.program_version_id)


async def migrate_imported_to_published_version(db: AsyncSession, *, user, case: Case) -> bool:
    """Pasa un importado a la versión publicada vigente.

    CompanyCam trae la puerta, fotos y notas, pero no respuestas del formulario.
    Si después se publica una versión nueva del programa, el importado debe usar
    esa versión para no heredar obligatorios o campos que ya cambiaron. Las
    respuestas manuales se conservan como historial; el motor de la versión
    nueva solo muestra las claves que todavía existen en ella.
    """
    if case.source != "companycam" or case.program_id is None:
        return False
    version = await _version(db, case)
    from app.modules.programs import service as programs

    vigente = await programs.published_version(db, organization_id=case.organization_id,
                                               program_id=case.program_id)
    if vigente is None or (version is not None and version.id == vigente.id):
        return False
    anterior = str(version.id) if version else None
    case.program_version_id = vigente.id
    await record_audit_event(
        db, organization_id=case.organization_id, actor_user_id=user.id,
        action="cases.imported_version_migrated", entity_type="case", entity_id=str(case.id),
        before_data={"program_version_id": anterior},
        after_data={"program_version_id": str(vigente.id), "version": vigente.version},
    )
    await db.commit()
    await db.refresh(case)
    return True


async def _definition(db, case: Case) -> dict:
    from app.modules.programs.service import version_definition

    return await version_definition(db, await _version(db, case))


async def _terms_for(db, case: Case, version: ProgramVersion):
    """Los términos que firma el cliente, en su idioma (plan de idioma, F5).

    La versión apunta a unos términos; si el programa tiene publicada la misma
    versión en el idioma del cliente (`customers.preferred_language`, inglés
    por defecto), se usan esos. Si no, los de la versión tal cual."""
    from app.modules.crm.models import Customer
    from app.modules.programs.models import ProgramTerms

    if not version.terms_id:
        return None
    base = await db.get(ProgramTerms, version.terms_id)
    idioma = "en"
    if case.customer_id:
        cliente = await db.get(Customer, case.customer_id)
        idioma = getattr(cliente, "preferred_language", None) or "en"
    if base is None or base.language == idioma:
        return base
    otro = (await db.execute(select(ProgramTerms).where(
        ProgramTerms.program_id == base.program_id, ProgramTerms.version == base.version,
        ProgramTerms.language == idioma, ProgramTerms.published_at.is_not(None)))).scalars().first()
    return otro or base


async def current_answers(db, case: Case) -> tuple[dict, dict]:
    """Las respuestas vigentes (el último registro de cada paso) unidas en un
    solo diccionario, y cuándo se guardó cada paso."""
    filas = (await db.execute(
        select(CaseStepSubmission).where(CaseStepSubmission.case_id == case.id,
                                         CaseStepSubmission.step_code != VISIT_STEP)
        .order_by(CaseStepSubmission.submitted_at)
    )).scalars().all()
    ultimos: dict[str, CaseStepSubmission] = {}
    for f in filas:
        ultimos[f.step_code] = f
    respuestas: dict = {}
    for f in ultimos.values():
        respuestas.update(f.answers or {})
    # La dirección ya se escribió al tocar la puerta: cuenta como respuesta y no
    # se vuelve a pedir (cliente, 11 nov 2026). Solo donde no hay respuesta propia.
    if case.program_version_id:
        for paso in (await _definition(db, case))["steps"]:
            for campo in paso["fields"]:
                destino = campo.get("binding") or ""
                if destino.startswith("case.") and respuestas.get(campo["key"]) in engine.EMPTY:
                    valor = getattr(case, destino.removeprefix("case."), None)
                    if valor not in (None, ""):
                        respuestas[campo["key"]] = valor
    return respuestas, {code: f.submitted_at for code, f in ultimos.items()}


async def form_state(db, *, user, case: Case) -> dict:
    await migrate_imported_to_published_version(db, user=user, case=case)
    definicion = await _definition(db, case)
    respuestas, guardados = await current_answers(db, case)
    archivos = (await db.execute(select(CaseFile).where(
        CaseFile.case_id == case.id, ~CaseFile.field_key.like(IMPORTED_KEY_LIKE, escape="\\")))).scalars().all()
    aceptacion = (await db.execute(
        select(CaseTermsAcceptance).where(CaseTermsAcceptance.case_id == case.id)
        .order_by(CaseTermsAcceptance.accepted_at.desc())
    )).scalars().first()
    terminos = None
    version = await _version(db, case)
    t = await _terms_for(db, case, version)
    if t is not None:
        terminos = {"id": str(t.id), "version": t.version, "language": t.language, "title": t.title, "body": t.body}
    # Lo sensible solo lo ve quien tiene permiso (§17.3); el vendedor que lo
    # captura sí lo ve porque lo está escribiendo.
    sensibles = {c["key"] for s in definicion["steps"] for c in s["fields"] if c.get("sensitive")}
    if not sees_sensitive_files(user, case):
        archivos = [f for f in archivos if f.field_key not in sensibles]
    if not sees_sensitive(user, case):
        respuestas = {k: ("•••" if k in sensibles and v not in engine.EMPTY else v) for k, v in respuestas.items()}
    return {
        "definition": engine.translate_definition(definicion),
        "answers": respuestas,
        "saved_at": {k: v.isoformat() for k, v in guardados.items()},
        "evaluation": engine.evaluate(definicion, respuestas),
        "files": [{"id": str(f.id), "field_key": f.field_key, "original_filename": f.original_filename,
                   "display_name": f.label,
                   "mime_type": f.mime_type, "watermarked": f.watermarked, "review_status": f.review_status,
                   "review_notes": f.review_notes} for f in archivos],
        "terms": terminos,
        "consent": privacy.notice(),
        "acceptance": {"id": str(aceptacion.id), "customer_name": aceptacion.customer_name,
                       "accepted_at": aceptacion.accepted_at.isoformat(),
                       "terms_version": aceptacion.terms_version} if aceptacion else None,
        "editable": is_editable(case),
        "manual_editable": manual_editable_import(user, case),
        "approval_wait": approval_wait(case, await wait_context(db, case.organization_id)),
    }


async def save_step(db, *, organization_id, user, case_id, step_code, answers: dict,
                    latitude=None, longitude=None) -> Case:
    """Guarda las respuestas de un paso como un registro nuevo (D2.2). Se
    puede guardar incompleto; lo que no se acepta es un valor mal formado ni
    una clave que no pertenezca al paso."""
    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    _require_editable(case, user)
    definicion = await _definition(db, case)
    paso = next((s for s in definicion["steps"] if s["code"] == step_code), None)
    if paso is None:
        raise NotFoundError("Ese paso no está en el formulario del programa.", code="step_not_found")
    campos = {c["key"]: c for c in paso["fields"]}
    ajenas = set(answers) - set(campos)
    if ajenas:
        raise InvalidInputError("Estas respuestas no son de este paso: {valor1}.",
                                code="answers_not_in_step", params={"valor1": ', '.join(sorted(ajenas))})
    errores = {}
    for key, valor in answers.items():
        campo = campos[key]
        if campo["type"] in MEDIA_TYPES and valor not in engine.EMPTY:
            if campo.get("multiple") and isinstance(valor, list) and len(valor) > (campo.get("max_files") or 10):
                raise InvalidInputError("Este campo admite como máximo {max} archivos.",
                                        code="too_many_field_files",
                                        params={"max": campo.get("max_files") or 10})
            await _require_file(db, case, key, valor, multiple=bool(campo.get("multiple")))
            continue
        error = engine.validate_value(campo, valor)
        if error:
            errores[campo["label"]] = error
    if errores:
        raise InvalidInputError("Revisa: {errores}", code="invalid_answers",
                                params={"errores": "; ".join(f"{k}: {v}" for k, v in errores.items())})
    anteriores, _ = await current_answers(db, case)
    previas_paso = {k: anteriores[k] for k in campos if k in anteriores}
    nuevas = {**previas_paso, **answers}
    db.add(CaseStepSubmission(
        organization_id=organization_id, case_id=case.id, version_id=case.program_version_id, step_code=step_code,
        answers=nuevas, submitted_by_user_id=user.id, submitted_at=_now(), latitude=latitude, longitude=longitude,
    ))
    await _apply_bindings(db, case, campos, nuevas)
    await db.commit()
    return await _get_case(db, organization_id, case.id)


async def _require_file(db, case, key, valor, *, multiple: bool = False) -> None:
    valores = (valor if isinstance(valor, list) else [valor]) if multiple else [valor]
    for item in valores:
        try:
            file_id = uuid.UUID(str(item))
        except ValueError:
            raise InvalidInputError("El archivo adjunto no es válido.", code="invalid_file_reference") from None
        f = await db.get(CaseFile, file_id)
        if f is None or f.case_id != case.id or f.field_key != key:
            raise InvalidInputError("El archivo no corresponde a este campo del expediente.", code="file_not_in_case")


async def _apply_bindings(db, case: Case, campos: dict, respuestas: dict) -> None:
    """Escritura híbrida (D2.3): lo que tiene destino va también a datos reales."""
    from app.modules.crm.models import Customer

    cliente_datos, direccion = {}, {}
    for key, campo in campos.items():
        destino, valor = campo.get("binding"), respuestas.get(key)
        if not destino or valor in engine.EMPTY:
            continue
        tabla, columna = destino.split(".", 1)
        (cliente_datos if tabla == "customer" else direccion)[columna] = str(valor).strip()

    for columna, valor in direccion.items():
        setattr(case, columna, valor)
    if direccion:
        case.normalized_address = normalize_address(case.address_street, case.address_unit, case.address_city,
                                                    case.address_zip)

    if not cliente_datos:
        return
    if case.customer_id:
        cliente = await db.get(Customer, case.customer_id)
        # Al cliente que nació con este expediente se le corrige todo. A uno
        # que ya existía (enlazado por teléfono u otro expediente) solo se le
        # completan datos vacíos: escribir un número ajeno no le cambia los
        # datos a otro cliente.
        otros = (await db.execute(select(Case.id).where(Case.customer_id == cliente.id, Case.id != case.id)
                                  .limit(1))).first()
        propio = otros is None and cliente.created_at is not None and case.created_at is not None \
            and cliente.created_at >= case.created_at
        for columna, valor in cliente_datos.items():
            if propio or getattr(cliente, columna) in (None, ""):
                setattr(cliente, columna, valor)
        return
    if not cliente_datos.get("legal_name"):
        return
    telefono = normalize_phone(cliente_datos.get("main_phone"))
    existente = None
    if telefono:
        candidatos = (await db.execute(select(Customer).where(
            Customer.organization_id == case.organization_id, Customer.main_phone.is_not(None),
            Customer.main_phone.like(f"%{telefono[-4:]}")))).scalars().all()
        existente = next((c for c in candidatos if normalize_phone(c.main_phone) == telefono), None)
    if existente is None:
        existente = Customer(organization_id=case.organization_id, **cliente_datos)
        db.add(existente)
        await db.flush()
    case.customer_id = existente.id


# ---------------------------------------------------------------------------
# Archivos (D2.5)
# ---------------------------------------------------------------------------

async def upload_file(db, *, organization_id, user, case_id, field_key, filename, content_type, data: bytes,
                      latitude=None, longitude=None, captured_at=None) -> CaseFile:
    from app.shared.files.storage import save_bytes
    from app.shared.files.watermark import apply_gps_watermark, apply_video_watermark

    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    _require_editable(case, user)
    definicion = await _definition(db, case)
    campo = next((c for s in definicion["steps"] for c in s["fields"] if c["key"] == field_key), None)
    if campo is None or campo["type"] not in MEDIA_TYPES:
        raise InvalidInputError("Ese campo no recibe archivos.", code="field_not_media")
    from app.shared.files.validation import check_type

    mime = check_type(data, content_type, ALLOWED_MIME[campo["type"]])
    if len(data) > MAX_FILE_BYTES:
        raise InvalidInputError("El archivo supera el límite de 15 MB.", code="file_too_large")
    total = len((await db.execute(select(CaseFile.id).where(
        CaseFile.case_id == case.id, ~CaseFile.field_key.like(IMPORTED_KEY_LIKE, escape="\\")))).all())
    if total >= MAX_FILES_PER_CASE:
        raise InvalidInputError("El expediente llegó al máximo de archivos.", code="too_many_files")
    marcado = False
    momento = captured_at or _now()
    if campo["type"] == "photo" or (campo["type"] == "document" and mime.startswith("image/")):
        try:
            data, mime, marcado = apply_gps_watermark(data, latitude=latitude, longitude=longitude,
                                                      captured_at=momento), "image/jpeg", True
        except Exception:
            marcado = False
    elif campo["type"] == "video":
        try:
            data, mime, marcado = apply_video_watermark(data, latitude=latitude, longitude=longitude,
                                                        captured_at=momento), "video/mp4", True
        except Exception:
            raise InvalidInputError("El video no se pudo procesar. Graba otro.", code="invalid_video") from None
    ruta = save_bytes(organization_id=organization_id, subfolder=f"cases/{case.id}", filename=filename or field_key,
                      data=data)
    f = CaseFile(organization_id=organization_id, case_id=case.id, field_key=field_key, file_path=ruta,
                 original_filename=filename, mime_type=mime, size_bytes=len(data), latitude=latitude,
                 longitude=longitude, captured_at=momento, watermarked=marcado, uploaded_by_user_id=user.id)
    db.add(f)
    await db.commit()
    await db.refresh(f)
    return f


async def delete_file(db, *, organization_id, user, case_id, file_id) -> None:
    """Borra un archivo subido a un campo del formulario (fila y binario). El
    answer lo actualiza quien llama guardando el paso sin ese id."""
    from app.shared.files.storage import delete_bytes

    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    _require_editable(case, user)
    f = await db.get(CaseFile, file_id)
    if (f is None or f.case_id != case.id or f.organization_id != organization_id
            or f.field_key.startswith("companycam_") or f.field_key == EXTRA_DOCUMENT_KEY):
        raise NotFoundError("El archivo no existe.", code="file_not_found")
    # Mismo recorte que ver el archivo: quien no ve los sensibles no sabe que existe.
    if not sees_sensitive_files(user, case) and f.field_key in await sensitive_keys(db, case):
        raise NotFoundError("El archivo no existe.", code="file_not_found")
    # Solo se borra un archivo de un campo de varios archivos (multiple). El de un solo archivo se reemplaza, no se borra suelto.
    definicion = await _definition(db, case)
    campo = next((c for s in definicion["steps"] for c in s["fields"] if c["key"] == f.field_key), None)
    if campo is None or campo["type"] not in MEDIA_TYPES or not campo.get("multiple"):
        raise InvalidInputError("Ese archivo no se puede borrar desde aquí.", code="field_not_deletable")
    if f.review_status and f.review_status != "pending":
        raise ConflictError("El archivo ya fue revisado y no se puede borrar.", code="file_already_reviewed")
    ruta = f.file_path
    await db.delete(f)
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=user.id,
        action="cases.file_deleted", entity_type="case_file", entity_id=str(file_id),
        before_data={"case_id": str(case.id), "field_key": f.field_key, "file_path": ruta},
    )
    await db.commit()
    # El binario se comparte con las referencias de formularios (CompanyCam): solo se borra si nadie más lo usa.
    quedan = (await db.execute(select(CaseFile.id).where(CaseFile.file_path == ruta).limit(1))).first()
    if quedan is None:
        delete_bytes(ruta)


async def attach_imported_file(db: AsyncSession, *, organization_id, user, case_id, file_id, field_key) -> CaseFile:
    """Usa un archivo local de CompanyCam como respuesta de un campo.

    No copia el binario: crea una referencia de formulario al mismo archivo
    protegido que ya descargó la importación.
    """
    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    _require_editable(case, user)
    original = await db.get(CaseFile, file_id)
    if original is None or original.case_id != case.id or not original.field_key.startswith("companycam_"):
        raise NotFoundError("El archivo importado no existe en este expediente.", code="imported_file_not_found")
    definicion = await _definition(db, case)
    paso = next((s for s in definicion["steps"] if any(f["key"] == field_key for f in s["fields"])), None)
    campo = next((f for f in (paso["fields"] if paso else []) if f["key"] == field_key), None)
    if campo is None or campo["type"] not in MEDIA_TYPES:
        raise InvalidInputError("Ese campo no recibe archivos.", code="field_not_media")
    mime = (original.mime_type or "").lower()
    if campo["type"] == "photo" and not mime.startswith("image/"):
        raise InvalidInputError("Ese archivo no es una foto compatible.", code="imported_file_type_mismatch")
    if campo["type"] == "video" and not mime.startswith("video/"):
        raise InvalidInputError("Ese archivo no es un video compatible.", code="imported_file_type_mismatch")
    referencia = CaseFile(
        organization_id=organization_id, case_id=case.id, field_key=field_key,
        file_path=original.file_path, original_filename=original.original_filename,
        mime_type=original.mime_type, size_bytes=original.size_bytes,
        latitude=original.latitude, longitude=original.longitude, captured_at=original.captured_at,
        watermarked=original.watermarked, uploaded_by_user_id=user.id,
        review_status="pending", external_ref=None, author_name=original.author_name,
        tags=original.tags,
    )
    db.add(referencia)
    await db.flush()
    if campo.get("multiple"):
        previas, _ = await current_answers(db, case)
        previa = previas.get(field_key)
        lista = [str(x) for x in (previa if isinstance(previa, list) else [previa] if previa else [])]
        respuesta = [*lista, str(referencia.id)]
    else:
        respuesta = str(referencia.id)
    await save_step(db, organization_id=organization_id, user=user, case_id=case.id,
                    step_code=paso["code"], answers={field_key: respuesta})
    await db.refresh(referencia)
    return referencia


async def get_file(db, *, organization_id, user, file_id) -> CaseFile:
    f = await db.get(CaseFile, file_id)
    if f is None or f.organization_id != organization_id:
        raise NotFoundError("El archivo no existe.", code="file_not_found")
    case = await _get_case(db, organization_id, f.case_id)
    _require_owner(user, case)
    if not sees_sensitive_files(user, case) and f.field_key in await sensitive_keys(db, case):
        raise NotFoundError("El archivo no existe.", code="file_not_found")
    return f


# ---------------------------------------------------------------------------
# Términos y firma (D2.6)
# ---------------------------------------------------------------------------

async def accept_terms(db, *, organization_id, user, case_id, customer_name: str, signature: str,
                       latitude=None, longitude=None, ip_address=None, user_agent=None) -> Case:
    from app.shared.files.storage import save_bytes

    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    _require_signature_editable(case, user)
    version = await _version(db, case)
    terminos = await _terms_for(db, case, version)
    if terminos is None:
        raise ConflictError("Este programa no tiene términos publicados.", code="terms_missing")
    nombre = (customer_name or "").strip()
    if len(nombre) < 3:
        raise InvalidInputError("Escribe el nombre de quien firma.", code="signer_name_required")
    try:
        crudo = signature.split(",", 1)[1] if signature.strip().startswith("data:") else signature
        png = base64.b64decode(crudo, validate=True)
    except (binascii.Error, ValueError, IndexError):
        raise InvalidInputError("La firma no es válida. Firma de nuevo.", code="invalid_signature") from None
    if not png.startswith(b"\x89PNG") or len(png) < 200:
        raise InvalidInputError("La firma está vacía. Pídele al cliente que firme en el recuadro.",
                                code="empty_signature")
    ruta = save_bytes(organization_id=organization_id, subfolder=f"cases/{case.id}", filename="firma-cliente.png",
                      data=png)
    ahora = _now()
    aceptacion = CaseTermsAcceptance(
        organization_id=organization_id, case_id=case.id, terms_id=terminos.id, terms_version=terminos.version,
        terms_language=terminos.language, customer_name=nombre, signature_path=ruta, accepted_at=ahora,
        salesperson_user_id=user.id, latitude=latitude, longitude=longitude, ip_address=ip_address,
        user_agent=(user_agent or "")[:500] or None,
        # Una sola firma vale para todos los programas del expediente.
        program_codes=await _program_codes(db, case),
    )
    db.add(aceptacion)
    await db.flush()
    # El paso de autorización queda completo con la misma aceptación.
    definicion = await _definition(db, case)
    paso = next((s for s in definicion["steps"] if any(c["type"] == "terms_checkbox" for c in s["fields"])), None)
    if paso:
        valores = {}
        for c in paso["fields"]:
            if c["type"] == "terms_checkbox":
                valores[c["key"]] = True
            elif c["type"] == "signature":
                valores[c["key"]] = str(aceptacion.id)
            elif c["type"] == "system_datetime":
                valores[c["key"]] = ahora.isoformat()
            elif c["key"] == "authorization.customer_name":
                valores[c["key"]] = nombre
        anteriores, _ = await current_answers(db, case)
        db.add(CaseStepSubmission(
            organization_id=organization_id, case_id=case.id, version_id=case.program_version_id,
            step_code=paso["code"],
            answers={**{k: anteriores[k] for k in (c["key"] for c in paso["fields"]) if k in anteriores}, **valores},
            submitted_by_user_id=user.id, submitted_at=ahora, latitude=latitude, longitude=longitude,
        ))
    # La firma de la autorización es también la autorización de tratamiento de
    # datos: se guarda la constancia con los datos del cliente tal como quedaron.
    from app.modules.crm.models import Customer

    cliente = await db.get(Customer, case.customer_id) if case.customer_id else None
    await privacy.record_consent(
        db, organization_id=organization_id, source=privacy.SOURCE_CASE_INTAKE, case_id=case.id,
        customer_id=case.customer_id, customer_name=(cliente.legal_name if cliente else None) or nombre,
        snapshot=privacy.contact_snapshot(
            name=(cliente.legal_name if cliente else None) or nombre,
            phone=cliente.main_phone if cliente else None,
            email=cliente.email if cliente else None,
            address=(cliente.billing_address if cliente else None) or privacy.address_line(
                case.address_street, case.address_unit, case.address_city, case.address_zip),
        ),
        captured_by_user_id=user.id, ip_address=ip_address, user_agent=user_agent,
        latitude=latitude, longitude=longitude,
    )
    await record_audit_event(db, organization_id=organization_id, actor_user_id=user.id,
                             action="cases.terms_accepted", entity_type="case", entity_id=str(case.id),
                             after_data={"terms_version": terminos.version, "language": terminos.language,
                                         "data_consent_version": privacy.DOCUMENT_VERSION,
                                         "programs": aceptacion.program_codes})
    await db.commit()
    return await _get_case(db, organization_id, case.id)


# ---------------------------------------------------------------------------
# Envío (D2.7)
# ---------------------------------------------------------------------------

async def submit(db, *, organization_id, user, case_id) -> Case:
    case = await _get_case(db, organization_id, case_id)
    _require_owner(user, case)
    _require_workflow_editable(case)
    definicion = await _definition(db, case)
    respuestas, _ = await current_answers(db, case)
    evaluacion = engine.evaluate(definicion, respuestas)
    if not evaluacion["can_submit"]:
        faltan = [m["label"] for m in evaluacion["missing"]]
        mal = [f"{k}: {v}" for k, v in evaluacion["errors"].items()]
        params = {"faltan": "; ".join(faltan), "mal": "; ".join(mal)}
        if faltan and mal:
            raise InvalidInputError("No se puede enviar. Falta: {faltan}. Revisa: {mal}.", code="case_incomplete",
                                    params=params)
        if faltan:
            raise InvalidInputError("No se puede enviar. Falta: {faltan}.", code="case_incomplete",
                                    params={"faltan": params["faltan"]})
        raise InvalidInputError("No se puede enviar. Revisa: {mal}.", code="case_incomplete",
                                params={"mal": params["mal"]})
    if case.customer_id is None:
        raise InvalidInputError("Falta el cliente: completa sus datos.", code="customer_required")
    from app.modules.cases.documents import unresolved

    if (await unresolved(db, case))["rejected"]:
        raise InvalidInputError("Reemplaza los documentos rechazados antes de volver a enviar.",
                                code="documents_rejected")
    reenvio = case.stage_code == "pending_approval"
    if reenvio:
        case = await case_service.set_substatus(db, case=case, substatus="pending_review", actor_id=user.id,
                                                actor_permissions=_perms(user), reason="Corregido y reenviado")
    else:
        case = await case_service.transition(db, case=case, to_stage="pending_approval", actor_id=user.id,
                                             actor_permissions=_perms(user), substatus="pending_review",
                                             reason="Enviado a revisión por el vendedor")
    domain_events.emit("case.submitted", {"case_id": str(case.id), "organization_id": str(organization_id),
                                          "resubmitted": reenvio})
    return case


# ---------------------------------------------------------------------------
# Tablero (kanban)
# ---------------------------------------------------------------------------

async def board(db, *, organization_id, user, include_early_closes=False, mine=False, limit_per_stage=50,
                stage: str | None = None, offset: int = 0, q: str | None = None,
                salesperson_id=None, program_id=None, source: str | None = None,
                group: str = "stage", phase: str | None = None) -> list[dict]:
    """Tablero por etapa: cada columna con su total real y una página de
    `limit_per_stage` expedientes, los más recientes primero. Con `stage`
    devuelve solo esa columna desde `offset` (la página siguiente o anterior de
    una columna). Los filtros (`q`, vendedor, programa) se aplican en la base,
    también a los totales.

    Con `group="phase"` las columnas son las 7 fases (`board_phases`), siempre
    todas aunque estén vacías, y `phase` hace lo que `stage` en la otra forma."""
    from app.modules.cases import board_phases
    from app.modules.cases.models import Program
    from app.modules.crm.models import Customer

    filtros = [Case.organization_id == organization_id]
    # "Mi día" pide solo los propios aunque quien entre pueda ver todos.
    if mine or "cases.read_all" not in _perms(user):
        filtros.append(Case.assigned_salesperson_id == user.id)
    elif salesperson_id:
        # Filtrar por otro vendedor solo tiene sentido para quien ve todos.
        filtros.append(Case.assigned_salesperson_id == salesperson_id)
    if program_id:
        filtros.append(Case.program_id == program_id)
    if source:
        # Origen: `companycam` (importados) o `app` (todo lo demás).
        filtros.append(Case.source == "companycam" if source == "companycam" else Case.source != "companycam")
    texto = (q or "").strip()
    if texto:
        patron = "%" + texto.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        clientes_que_coinciden = select(Customer.id).where(
            Customer.organization_id == organization_id, Customer.legal_name.ilike(patron, escape="\\"))
        filtros.append(or_(Case.case_number.ilike(patron, escape="\\"),
                           Case.address_street.ilike(patron, escape="\\"),
                           Case.address_city.ilike(patron, escape="\\"),
                           Case.customer_id.in_(clientes_que_coinciden)))
    if not include_early_closes:
        filtros.append(Case.stage_code.not_in(EARLY_CLOSES))
    por_fase = group == "phase"
    llave = board_phases.phase_expr() if por_fase else Case.stage_code
    if stage and not por_fase:
        filtros.append(Case.stage_code == stage)
    if phase and por_fase:
        filtros.append(llave == phase)
    # La base cuenta y recorta: antes se cargaban TODOS los expedientes en
    # memoria y se cortaban aquí, y «Pagado» y «Cerrado» crecen sin fin. Ahora
    # va el total por etapa (GROUP BY) y solo los `limit_per_stage` más
    # recientes de cada una (ROW_NUMBER por etapa).
    totales = dict((await db.execute(
        select(llave, func.count(Case.id)).where(*filtros).group_by(llave)
    )).all())
    puesto = func.row_number().over(partition_by=llave,
                                    order_by=(Case.updated_at.desc(), Case.id.desc())).label("puesto")
    recientes = select(Case.id.label("id"), puesto).where(*filtros).subquery()
    casos = list((await db.execute(
        select(Case).join(recientes, recientes.c.id == Case.id).where(recientes.c.puesto > offset,
                                                                    recientes.c.puesto <= offset + limit_per_stage)
        .order_by(Case.updated_at.desc(), Case.id.desc())
    )).scalars().all())
    clientes = {c.id: c.legal_name for c in (await db.execute(select(Customer).where(
        Customer.id.in_({c.customer_id for c in casos if c.customer_id})))).scalars().all()}
    programas = {p.id: p.name for p in (await db.execute(select(Program).where(
        Program.id.in_({c.program_id for c in casos if c.program_id})))).scalars().all()}
    # Días esperando aprobación (spec 2026-10-14): una sola lectura de zona,
    # «hoy» y umbral para toda la página, no una por tarjeta.
    reloj = await wait_context(db, organization_id)
    if por_fase:
        codigos = [p for p in board_phases.PHASES if not phase or p == phase]
        de_la_columna = lambda c: board_phases.phase_of(c.stage_code, c.substatus_code)  # noqa: E731
        etiqueta = board_phases.phase_label
    else:
        codigos = [e for e in stages.STAGES
                   if not ((not include_early_closes and e in EARLY_CLOSES) or (stage and e != stage))]
        de_la_columna = lambda c: c.stage_code  # noqa: E731
        etiqueta = stages.stage_label
    columnas = []
    for code in codigos:
        del_codigo = [c for c in casos if de_la_columna(c) == code]
        columnas.append({
            "code": code, "label": etiqueta(code), "count": totales.get(code, 0),
            "cases": [{"id": str(c.id), "case_number": c.case_number, "customer_name": clientes.get(c.customer_id),
                       "address": ", ".join(x for x in (c.address_street, c.address_unit, c.address_city) if x),
                       "program_name": programas.get(c.program_id), "substatus_code": c.substatus_code,
                       "stage_code": c.stage_code,
                       "stage_label": board_phases.stage_detail_label(c.stage_code, c.substatus_code),
                       "source": c.source,
                       "updated_at": c.updated_at.isoformat() if c.updated_at else None,
                       "approval_wait": approval_wait(c, reloj)}
                      for c in del_codigo],
        })
    return columnas


async def _program_codes(db, case: Case) -> list[str]:
    from app.modules.cases.multiprogram import program_codes

    return await program_codes(db, case)
