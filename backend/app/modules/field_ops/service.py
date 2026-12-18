import uuid
from datetime import datetime, timedelta, timezone

import structlog
from fastapi import HTTPException, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import generate_secure_token, hash_token
from app.modules.crm.models import Customer
from app.modules.field_ops.models import (
    Attestation,
    ChecklistTemplate,
    ChecklistTemplateItem,
    CustomerSignatureToken,
    Evidence,
    InstalledEquipment,
    Project,
    ProjectChecklistItem,
    ProjectStatus,
    Task,
    TaskStatus,
)
from app.modules.field_ops.pdf import build_attestation_pdf, decode_signature_png
from app.modules.notifications.email import send_email
from app.modules.organizations.models import Organization
from app.shared.audit import record_audit_event
from app.shared.branding import company_info
from app.shared.datetime_utils import as_utc
from app.shared.errors import ConflictError, InvalidInputError, NotFoundError
from app.shared.files.storage import save_bytes
from app.shared.files.watermark import (
    VIDEO_MIME_TYPES,
    WATERMARKABLE_MIME_TYPES,
    apply_gps_watermark,
    jpeg_filename,
    apply_video_watermark,
)
from app.shared.i18n import N_, t, use_locale

settings = get_settings()
logger = structlog.get_logger(__name__)

# Evidence scope confirmed with Mateo (Sept 2026): photos and short videos,
# ~10-20 evidence items per project in real use. Enforced as a
# generous ceiling — legitimate uploads should never hit it, but it catches
# accidental bulk-upload bugs and unsupported file types early.
ALLOWED_EVIDENCE_MIME_TYPES = {"image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif", *VIDEO_MIME_TYPES}
MAX_EVIDENCE_SIZE_BYTES = 15 * 1024 * 1024  # 15 MB per evidence item
# Desde el 1 dic 2026 cada línea del checklist admite hasta 10 fotos (una por
# unidad instalada), así que el techo por obra sube en proporción.
MAX_EVIDENCE_PER_PROJECT = 500  # 200 → 500 el 5 dic 2026 (Mariana: más capacidad en el paso 5)
MAX_EVIDENCE_PER_CHECKLIST_ITEM = 10
# Los papeles (permiso radicado, formulario de radicación, permiso firmado por
# el inspector y papelería de utilidades) suelen llegar escaneados en PDF.
PDF_MIME_TYPE = "application/pdf"


# ---------------------------------------------------------------------------
# Projects + checklist
# ---------------------------------------------------------------------------

async def apply_checklist_template(
    db: AsyncSession, *, organization_id: uuid.UUID, project_id: uuid.UUID, template_id: uuid.UUID,
) -> list[ProjectChecklistItem]:
    result = await db.execute(
        select(ChecklistTemplate).where(
            ChecklistTemplate.id == template_id, ChecklistTemplate.organization_id == organization_id
        )
    )
    template = result.scalar_one_or_none()
    if not template:
        raise InvalidInputError("La plantilla de checklist no existe.", code="checklist_template_not_found")

    items = []
    for template_item in template.items:
        item = ProjectChecklistItem(
            project_id=project_id,
            source_template_item_id=template_item.id,
            label=template_item.label,
            sort_order=template_item.sort_order,
            is_required=template_item.is_required,
            requires_evidence=template_item.requires_evidence,
            section=template_item.section,
            evidence_category=template_item.evidence_category,
            condition_code=template_item.condition_code,
            allows_not_applicable=template_item.allows_not_applicable,
        )
        db.add(item)
        items.append(item)
    return items


async def _check_project_refs(db: AsyncSession, organization_id: uuid.UUID, data: dict) -> None:
    """Lo que llega del cliente para una obra nueva es de la misma organización
    del token, y un expediente tiene una sola obra (varias consultas lo dan por
    hecho: con dos, aprobar el expediente daba 500)."""
    from app.modules.cases.models import Case
    from app.modules.users.models import User

    if data.get("customer_id") is not None and (await db.execute(select(Customer.id).where(
            Customer.id == data["customer_id"], Customer.organization_id == organization_id))).first() is None:
        raise NotFoundError("El cliente no existe.", code="customer_not_found")
    if data.get("case_id") is not None:
        if (await db.execute(select(Case.id).where(Case.id == data["case_id"],
                                                   Case.organization_id == organization_id))).first() is None:
            raise NotFoundError("El expediente no existe.", code="case_not_found")
        if (await db.execute(select(Project.id).where(Project.case_id == data["case_id"]))).first() is not None:
            raise ConflictError("Ese expediente ya tiene su obra.", code="case_has_project")
    tecnico = data.get("primary_technician_user_id")
    if tecnico is not None and (await db.execute(select(User.id).where(
            User.id == tecnico, User.organization_id == organization_id))).first() is None:
        raise NotFoundError("El técnico no existe.", code="technician_not_found")


async def create_project(
    db: AsyncSession, *, organization_id: uuid.UUID, actor_id: uuid.UUID, data: dict,
) -> Project:
    apply_template_id = data.pop("apply_checklist_template_id", None)
    await _check_project_refs(db, organization_id, data)
    project = Project(organization_id=organization_id, **data)
    db.add(project)
    await db.flush()

    if apply_template_id:
        await apply_checklist_template(db, organization_id=organization_id, project_id=project.id, template_id=apply_template_id)

    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=actor_id,
        action="projects.created", entity_type="Project", entity_id=str(project.id),
        after_data={"title": project.title},
    )
    await db.commit()
    await db.refresh(project)
    return project


async def get_or_create_default_checklist_template(db: AsyncSession, *, organization_id: uuid.UUID) -> ChecklistTemplate:
    from app.modules.field_ops.defaults import DEFAULT_CHECKLIST_TEMPLATE

    result = await db.execute(
        select(ChecklistTemplate).where(
            ChecklistTemplate.organization_id == organization_id,
            ChecklistTemplate.name == DEFAULT_CHECKLIST_TEMPLATE["name"],
        )
    )
    template = result.scalar_one_or_none()
    if template:
        return template

    template = ChecklistTemplate(
        organization_id=organization_id, name=DEFAULT_CHECKLIST_TEMPLATE["name"],
        project_type=DEFAULT_CHECKLIST_TEMPLATE["project_type"],
    )
    db.add(template)
    await db.flush()
    for item_data in DEFAULT_CHECKLIST_TEMPLATE["items"]:
        db.add(ChecklistTemplateItem(template_id=template.id, **item_data))
    await db.flush()
    return template


async def auto_create_project_from_case(db: AsyncSession, *, case, actor_id: uuid.UUID | None) -> Project:
    """Crea el proyecto de instalación al aprobarse el expediente.

    Contrato `docs/contratos/case.md` §4: al entrar a `approved` se crea el
    `Project`, una sola vez. Reemplaza a `auto_create_project_from_opportunity`.

    **No hace commit**: corre como efecto dentro de la transacción del cambio de
    etapa, así que el expediente aprobado y su proyecto se guardan juntos o no
    se guarda ninguno. Idempotente: volver a entrar a `approved` desde `on_hold`
    devuelve el proyecto existente.
    """
    existing = (
        await db.execute(select(Project).where(Project.case_id == case.id))
    ).scalar_one_or_none()
    if existing:
        return existing

    if case.customer_id is None:
        # `Project.customer_id` es obligatorio. Un expediente sin cliente no
        # debería llegar a aprobado; si llega, el mensaje dice qué falta en vez
        # de reventar con un error de base de datos.
        raise InvalidInputError(
            "El expediente {case_number} no tiene cliente, así que no se "
            "puede crear el proyecto de instalación.",
            code="case_without_customer", params={"case_number": case.case_number},
        )

    from app.modules.field_ops.checklist import select_template_for_case

    # La plantilla del programa del expediente; si el programa no tiene la
    # suya, la de la organización (spec D5.3).
    template = await select_template_for_case(db, case=case) or (
        await get_or_create_default_checklist_template(db, organization_id=case.organization_id)
    )
    project = Project(
        organization_id=case.organization_id,
        customer_id=case.customer_id,
        case_id=case.id,
        # El número del expediente va en el título porque es lo que la gente se
        # dice por teléfono entre Administración y el técnico.
        title=f"Instalación · {case.case_number}",
        project_type="hvac_install",
        address_street=case.address_street,
        address_unit=case.address_unit,
        address_city=case.address_city,
        address_state=case.address_state,
        address_zip=case.address_zip,
        latitude=case.latitude,
        longitude=case.longitude,
    )
    db.add(project)
    await db.flush()
    await apply_checklist_template(
        db, organization_id=case.organization_id, project_id=project.id, template_id=template.id
    )
    await record_audit_event(
        db,
        organization_id=case.organization_id,
        actor_user_id=actor_id,
        action="projects.auto_created_from_case",
        entity_type="Project",
        entity_id=str(project.id),
        after_data={"case_id": str(case.id), "case_number": case.case_number},
    )
    return project


# ---------------------------------------------------------------------------
# Evidence — GPS/date watermark burned into images and videos
# ---------------------------------------------------------------------------

async def _resolve_evidence_category(
    db: AsyncSession, *, project_id: uuid.UUID, checklist_item_id: uuid.UUID | None,
    category: str | None, mime_type: str,
) -> str:
    """La categoría con la que se guarda la evidencia (spec D5.4).

    Si es para un ítem del checklist que exige una categoría, se usa esa; si
    llega otra distinta se rechaza: la foto de la etiqueta exterior no puede
    quedar guardada como fachada. Sin ítem ni categoría, la genérica del tipo
    de archivo."""
    from app.modules.field_ops.catalogs import EVIDENCE_CATEGORIES, default_evidence_category

    if category is not None and category not in EVIDENCE_CATEGORIES:
        raise InvalidInputError(
            "La categoría de evidencia «{categoria}» no existe.", code="unknown_evidence_category",
            params={"categoria": category},
        )

    if checklist_item_id is not None:
        item = (
            await db.execute(
                select(ProjectChecklistItem).where(
                    ProjectChecklistItem.id == checklist_item_id,
                    ProjectChecklistItem.project_id == project_id,
                )
            )
        ).scalar_one_or_none()
        if item is None:
            # Un ítem de otro proyecto (u otra organización) no se puede
            # adjuntar a este: se responde como si no existiera.
            raise InvalidInputError(
                "El ítem del checklist no pertenece a este proyecto.",
                code="checklist_item_not_in_project",
            )
        if item.evidence_category:
            if category is not None and category != item.evidence_category:
                raise InvalidInputError(
                    "La evidencia de «{label}» debe ser de la categoría «{categoria}».",
                    code="evidence_category_mismatch",
                    params={"label": t(item.label), "categoria": t(EVIDENCE_CATEGORIES[item.evidence_category])},
                )
            return item.evidence_category

    return category or default_evidence_category(mime_type)


async def upload_evidence(
    db: AsyncSession, *, organization_id: uuid.UUID, actor_id: uuid.UUID, project_id: uuid.UUID,
    file: UploadFile, category: str | None, latitude: float | None, longitude: float | None,
    captured_at: datetime | None, task_id: uuid.UUID | None, checklist_item_id: uuid.UUID | None,
) -> Evidence:
    project_result = await db.execute(
        select(Project).where(Project.id == project_id, Project.organization_id == organization_id)
    )
    proyecto = project_result.scalar_one_or_none()
    if not proyecto:
        raise NotFoundError("El proyecto no existe.", code="project_not_found")
    # Con la instalación cerrada todavía se sube evidencia (el permiso cerrado
    # para cobrar); con la obra cancelada no (QA de campo, 10 nov 2026).
    if proyecto.status == ProjectStatus.cancelled:
        raise ConflictError("La obra está cancelada; ya no se registra nada en ella.", code="project_cancelled")

    from app.modules.field_ops.catalogs import DOCUMENT_EVIDENCE_CATEGORIES

    mime_type = (file.content_type or "").lower()
    # La categoría primero: de ella depende si se acepta PDF.
    category = await _resolve_evidence_category(
        db, project_id=project_id, checklist_item_id=checklist_item_id,
        category=category, mime_type=mime_type if mime_type != PDF_MIME_TYPE else "image/jpeg",
    )
    permitidos = ALLOWED_EVIDENCE_MIME_TYPES | (
        {PDF_MIME_TYPE} if category in DOCUMENT_EVIDENCE_CATEGORIES else set())
    if mime_type not in permitidos:
        if mime_type == PDF_MIME_TYPE:
            raise InvalidInputError(
                "Aquí van fotos o videos. Los PDF se aceptan en los documentos: permiso radicado, "
                "formulario de radicación, permiso firmado por el inspector y papelería firmada a mano.",
                code="unsupported_evidence_type")
        raise InvalidInputError(
            "Tipo de archivo no permitido: {tipo}. "
            "Aceptados: fotos (JPEG, PNG, WEBP, HEIC) y videos (MP4, MOV, WEBM).",
            code="unsupported_evidence_type", params={"tipo": mime_type or N_("desconocido")},
        )

    if checklist_item_id is not None:
        en_la_linea = (await db.execute(select(func.count()).select_from(Evidence).where(
            Evidence.checklist_item_id == checklist_item_id, Evidence.deleted_at.is_(None)))).scalar_one()
        if en_la_linea >= MAX_EVIDENCE_PER_CHECKLIST_ITEM:
            raise InvalidInputError(
                "Esta línea ya tiene {maximo} fotos, que es el máximo.",
                code="too_many_checklist_photos", params={"maximo": MAX_EVIDENCE_PER_CHECKLIST_ITEM})

    existing_count = len(
        (await db.execute(select(Evidence).where(Evidence.project_id == project_id, Evidence.deleted_at.is_(None)))).scalars().all()
    )
    if existing_count >= MAX_EVIDENCE_PER_PROJECT:
        raise InvalidInputError(
            "Este proyecto ya tiene {cantidad} evidencias. El máximo permitido es {maximo}.",
            code="too_many_evidence_files", params={"cantidad": existing_count, "maximo": MAX_EVIDENCE_PER_PROJECT},
        )

    # Tamaño mientras se recibe y tipo real por contenido (SEG-01, SEG-02).
    from app.shared.files.validation import check_type, read_limited

    raw_bytes = await read_limited(file, MAX_EVIDENCE_SIZE_BYTES)
    check_type(raw_bytes, mime_type, permitidos)
    watermarked = False

    if mime_type in WATERMARKABLE_MIME_TYPES:
        try:
            raw_bytes = apply_gps_watermark(raw_bytes, latitude=latitude, longitude=longitude, captured_at=captured_at)
            mime_type = "image/jpeg"
            watermarked = True
        except Exception:
            # Corrupt/unsupported image bytes: store the original rather than failing the upload.
            watermarked = False
    elif mime_type in VIDEO_MIME_TYPES:
        try:
            raw_bytes = apply_video_watermark(raw_bytes, latitude=latitude, longitude=longitude, captured_at=captured_at)
            mime_type = "video/mp4"
            watermarked = True
        except Exception as exc:
            # El detalle de ffmpeg trae rutas temporales del servidor y versiones
            # de librerías: se registra, no se devuelve. Al cliente le basta con
            # saber que el archivo no es un video procesable, y eso es un 400
            # (lo que mandó está mal), no un 422.
            logger.warning(
                "evidence.video_watermark_failed",
                project_id=str(project_id),
                organization_id=str(organization_id),
                filename=file.filename,
                error=str(exc),
            )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "No se pudo procesar el video. Verifica que el archivo esté "
                    "completo y sea un video válido (MP4, MOV o WEBM)."
                ),
            ) from exc

    relative_path = save_bytes(
        organization_id=organization_id, subfolder=f"projects/{project_id}/evidence",
        filename=(f"{file.filename.rsplit('.', 1)[0]}.mp4" if mime_type == "video/mp4" and file.filename
                  else jpeg_filename(file.filename, "evidence") if watermarked and mime_type == "image/jpeg"
                  else (file.filename or "evidence")), data=raw_bytes,
    )

    evidence = Evidence(
        organization_id=organization_id,
        project_id=project_id,
        task_id=task_id,
        checklist_item_id=checklist_item_id,
        category=category,
        file_path=relative_path,
        original_filename=file.filename,
        mime_type=mime_type,
        size_bytes=len(raw_bytes),
        latitude=latitude,
        longitude=longitude,
        captured_at=captured_at or datetime.now(timezone.utc),
        watermarked=watermarked,
        uploaded_by_user_id=actor_id,
    )
    db.add(evidence)
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=actor_id,
        action="evidence.uploaded", entity_type="Evidence",
        after_data={"project_id": str(project_id), "category": category, "watermarked": watermarked},
    )
    await db.commit()
    await db.refresh(evidence)
    return evidence


# ---------------------------------------------------------------------------
# Attestation — digital signature capture (technician + customer)
# ---------------------------------------------------------------------------

async def _get_or_create_attestation(db: AsyncSession, *, organization_id: uuid.UUID, project_id: uuid.UUID) -> Attestation:
    result = await db.execute(
        select(Attestation).where(Attestation.project_id == project_id, Attestation.organization_id == organization_id)
    )
    attestation = result.scalar_one_or_none()
    if not attestation:
        attestation = Attestation(organization_id=organization_id, project_id=project_id)
        db.add(attestation)
        await db.flush()
    return attestation


async def _maybe_generate_pdf(db: AsyncSession, *, organization_id: uuid.UUID, project: Project, attestation: Attestation) -> None:
    if not attestation.is_fully_signed:
        return
    customer_result = await db.execute(select(Customer).where(Customer.id == project.customer_id))
    customer = customer_result.scalar_one_or_none()
    checklist_items = (
        await db.execute(
            select(ProjectChecklistItem).where(ProjectChecklistItem.project_id == project.id).order_by(ProjectChecklistItem.sort_order)
        )
    ).scalars().all()

    equipos = (
        await db.execute(
            select(InstalledEquipment).where(InstalledEquipment.project_id == project.id).order_by(InstalledEquipment.created_at)
        )
    ).scalars().all()
    organizacion = await db.get(Organization, organization_id)

    pdf_bytes = build_attestation_pdf(
        project=project, customer=customer, checklist_items=checklist_items, attestation=attestation,
        equipment=equipos, organization_name=organizacion.name if organizacion else "",
        company=company_info(organizacion),
    )
    relative_path = save_bytes(
        organization_id=organization_id, subfolder=f"projects/{project.id}/attestation",
        filename="attestation.pdf", data=pdf_bytes,
    )
    attestation.pdf_path = relative_path
    attestation.generated_at = datetime.now(timezone.utc)


async def regenerate_attestation_pdfs(db: AsyncSession, *, apply: bool = False,
                                      organization_id: uuid.UUID | None = None) -> list[dict]:
    """Vuelve a generar el PDF de las actas ya firmadas por las dos partes, para
    que salgan con el nombre, el logo y los datos actuales de la empresa (las
    firmadas antes del 15 dic 2026 dicen «Demo Organization»).

    Las firmas, sus fechas y el contenido del acta son los mismos; cambia el
    encabezado y la fecha de generación. El PDF anterior NO se borra: el nuevo
    se guarda con otro nombre y el acta pasa a apuntarle. Sin `apply` solo lista."""
    q = select(Attestation, Project).join(Project, Project.id == Attestation.project_id).where(
        Attestation.technician_signed_at.is_not(None), Attestation.customer_signed_at.is_not(None),
        Attestation.organization_id == Project.organization_id,
    ).order_by(Attestation.customer_signed_at)
    if organization_id is not None:
        q = q.where(Attestation.organization_id == organization_id)
    filas = []
    for attestation, project in (await db.execute(q)).all():
        fila = {"attestation_id": str(attestation.id), "project": project.title,
                "case_number": project.case_number, "anterior": attestation.pdf_path, "resultado": "pending"}
        if apply:
            anterior = attestation.pdf_path
            try:
                await _maybe_generate_pdf(db, organization_id=attestation.organization_id, project=project,
                                          attestation=attestation)
                await record_audit_event(
                    db, organization_id=attestation.organization_id, actor_user_id=None,
                    action="attestation.pdf_regenerated", entity_type="Attestation", entity_id=str(attestation.id),
                    before_data={"pdf_path": anterior}, after_data={"pdf_path": attestation.pdf_path},
                )
                await db.commit()
                fila.update(resultado="regenerated", nuevo=attestation.pdf_path)
            except Exception as exc:  # una que falle no frena las demás
                await db.rollback()
                fila.update(resultado="failed", error=str(exc))
        filas.append(fila)
    return filas


async def technician_sign(
    db: AsyncSession, *, organization_id: uuid.UUID, actor_id: uuid.UUID, project_id: uuid.UUID, signature_base64: str,
) -> Attestation:
    project = (
        await db.execute(select(Project).where(Project.id == project_id, Project.organization_id == organization_id))
    ).scalar_one_or_none()
    if not project:
        raise NotFoundError("El proyecto no existe.", code="project_not_found")

    attestation = await _get_or_create_attestation(db, organization_id=organization_id, project_id=project_id)
    _ensure_not_signed(attestation.technician_signed_at, N_("El técnico ya firmó el acta."))
    signature_bytes = decode_signature_png(signature_base64)
    relative_path = save_bytes(
        organization_id=organization_id, subfolder=f"projects/{project_id}/attestation",
        filename="technician_signature.png", data=signature_bytes,
    )
    attestation.technician_user_id = actor_id
    attestation.technician_signature_path = relative_path
    attestation.technician_signed_at = datetime.now(timezone.utc)

    await _maybe_generate_pdf(db, organization_id=organization_id, project=project, attestation=attestation)
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=actor_id,
        action="attestation.technician_signed", entity_type="Attestation", entity_id=str(attestation.id),
    )
    await db.commit()
    await db.refresh(attestation)
    return attestation


async def customer_sign(
    db: AsyncSession, *, organization_id: uuid.UUID, actor_id: uuid.UUID, project_id: uuid.UUID,
    customer_name: str, signature_base64: str,
) -> Attestation:
    project = (
        await db.execute(select(Project).where(Project.id == project_id, Project.organization_id == organization_id))
    ).scalar_one_or_none()
    if not project:
        raise NotFoundError("El proyecto no existe.", code="project_not_found")

    attestation = await _get_or_create_attestation(db, organization_id=organization_id, project_id=project_id)
    _ensure_not_signed(attestation.customer_signed_at, N_("El cliente ya firmó el acta."))
    signature_bytes = decode_signature_png(signature_base64)
    relative_path = save_bytes(
        organization_id=organization_id, subfolder=f"projects/{project_id}/attestation",
        filename="customer_signature.png", data=signature_bytes,
    )
    now = datetime.now(timezone.utc)
    attestation.customer_name = customer_name.strip()
    attestation.customer_signature_path = relative_path
    attestation.customer_signed_at = now
    # Firmó en persona: el enlace que se le haya enviado ya no sirve.
    pendiente = await pending_signature_link(db, attestation.id)
    if pendiente:
        pendiente.revoked_at = now

    await _maybe_generate_pdf(db, organization_id=organization_id, project=project, attestation=attestation)
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=actor_id,
        action="attestation.customer_signed", entity_type="Attestation", entity_id=str(attestation.id),
        # En el celular del técnico (spec 2026-10-18-firmas-del-acta); la del
        # enlace queda como `attestation.customer_signed_public`.
        after_data={"method": "in_person", "customer_name": attestation.customer_name},
    )
    await db.commit()
    await db.refresh(attestation)
    return attestation


async def create_customer_signature_request(
    db: AsyncSession, *, organization_id: uuid.UUID, project_id: uuid.UUID, actor_id: uuid.UUID,
) -> CustomerSignatureToken:
    project = (await db.execute(select(Project).where(Project.id == project_id, Project.organization_id == organization_id))).scalar_one_or_none()
    if not project:
        raise NotFoundError("El proyecto no existe.", code="project_not_found")
    customer = (await db.execute(select(Customer).where(Customer.id == project.customer_id))).scalar_one_or_none()
    if not customer or not customer.email:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="El cliente no tiene un correo registrado.")
    attestation = await _get_or_create_attestation(db, organization_id=organization_id, project_id=project_id)
    _ensure_not_signed(attestation.customer_signed_at, N_("El cliente ya firmó el acta."))
    existing = (await db.execute(select(CustomerSignatureToken).where(CustomerSignatureToken.attestation_id == attestation.id))).scalar_one_or_none()
    now = datetime.now(timezone.utc)
    if existing and existing.signed_at is not None:
        raise ConflictError("La constancia ya fue firmada por el cliente.", code="already_signed")
    raw_token, token_hash = generate_secure_token()
    if existing:
        token = existing
        token.token_hash = token_hash
        token.recipient_email = customer.email
        token.expires_at = now + timedelta(hours=settings.CUSTOMER_SIGNATURE_EXPIRE_HOURS)
        token.opened_at = None
        token.revoked_at = None
    else:
        token = CustomerSignatureToken(
            attestation_id=attestation.id, organization_id=organization_id, token_hash=token_hash,
            recipient_email=customer.email, expires_at=now + timedelta(hours=settings.CUSTOMER_SIGNATURE_EXPIRE_HOURS),
        )
        db.add(token)
    await record_audit_event(db, organization_id=organization_id, actor_user_id=actor_id, action="attestation.customer_signature_requested", entity_type="Attestation", entity_id=str(attestation.id))
    await db.commit()
    await db.refresh(token)
    link = f"{settings.FRONTEND_APP_URL}/customer-signature?token={raw_token}"
    with use_locale(customer.preferred_language):  # el correo sale en el idioma del cliente
        enviado = await send_email(to=customer.email, template="customer_signature_request", context={"signing_link": link, "project_title": project.title, "expires_at": token.expires_at.isoformat()})
    if not enviado:
        # El enlace quedó creado; pedirlo de nuevo genera otro. Decir «enviado»
        # aquí dejaba al cliente esperando un correo que nunca llegó.
        from app.shared.errors import ExternalServiceError

        raise ExternalServiceError("No se pudo enviar el correo a {correo}. Revisa la configuración de correo "
                                   "e inténtalo de nuevo.", code="email_not_sent", params={"correo": customer.email})
    return token


def _ensure_not_signed(signed_at, message: str) -> None:
    """Una firma no se reescribe (spec 2026-10-18-firmas-del-acta)."""
    if signed_at is not None:
        raise ConflictError(message, code="already_signed")


async def pending_signature_link(db: AsyncSession, attestation_id: uuid.UUID) -> CustomerSignatureToken | None:
    """El enlace de firma enviado y todavía usable: sin firmar, sin revocar y sin vencer."""
    token = (await db.execute(
        select(CustomerSignatureToken).where(CustomerSignatureToken.attestation_id == attestation_id)
    )).scalar_one_or_none()
    if not token or token.signed_at or token.revoked_at or as_utc(token.expires_at) < datetime.now(timezone.utc):
        return None
    return token


async def get_public_signature_request(db: AsyncSession, *, raw_token: str) -> tuple[CustomerSignatureToken, Attestation, Project]:
    token = (await db.execute(select(CustomerSignatureToken).where(CustomerSignatureToken.token_hash == hash_token(raw_token)))).scalar_one_or_none()
    invalid = NotFoundError("El enlace no es válido o ya expiró.", code="public_signature_not_found")
    if not token or token.revoked_at or token.signed_at or as_utc(token.expires_at) < datetime.now(timezone.utc):
        raise invalid
    attestation = (await db.execute(select(Attestation).where(Attestation.id == token.attestation_id))).scalar_one()
    if attestation.customer_signed_at:
        raise invalid
    project = (await db.execute(select(Project).where(Project.id == attestation.project_id))).scalar_one()
    if not token.opened_at:
        token.opened_at = datetime.now(timezone.utc)
        await db.commit()
    return token, attestation, project


async def public_customer_sign(db: AsyncSession, *, raw_token: str, customer_name: str, signature_base64: str,
                                ip_address: str | None = None, user_agent: str | None = None) -> Attestation:
    token, attestation, project = await get_public_signature_request(db, raw_token=raw_token)
    signature_bytes = decode_signature_png(signature_base64)
    attestation.customer_name = customer_name.strip()
    attestation.customer_signature_path = save_bytes(organization_id=token.organization_id, subfolder=f"projects/{project.id}/attestation", filename="customer_signature.png", data=signature_bytes)
    now = datetime.now(timezone.utc)
    attestation.customer_signed_at = now
    token.signed_at = now
    await _maybe_generate_pdf(db, organization_id=token.organization_id, project=project, attestation=attestation)
    # Firmar el acta es también autorizar el tratamiento de los datos: el
    # cliente que abre el enlace ve el aviso antes de firmar.
    from app.modules.crm import privacy

    cliente = await db.get(Customer, project.customer_id) if project.customer_id else None
    await privacy.record_consent(
        db, organization_id=token.organization_id, source=privacy.SOURCE_PUBLIC_SIGNATURE,
        customer_id=project.customer_id, customer_name=attestation.customer_name,
        snapshot=privacy.contact_snapshot(
            name=attestation.customer_name,
            phone=cliente.main_phone if cliente else None,
            email=cliente.email if cliente else None,
            address=(cliente.billing_address if cliente else None) or privacy.address_line(
                project.address_street, project.address_unit, project.address_city, project.address_zip),
        ),
        ip_address=ip_address, user_agent=user_agent,
    )
    await record_audit_event(
        db, organization_id=token.organization_id, actor_user_id=None,
        action="attestation.customer_signed_public", entity_type="Attestation", entity_id=str(attestation.id),
        after_data={"data_consent_version": privacy.DOCUMENT_VERSION},
    )
    await db.commit()
    await db.refresh(attestation)
    return attestation


# ---------------------------------------------------------------------------
# Overdue tasks
# ---------------------------------------------------------------------------

def overdue_tasks_query(
    *, organization_id: uuid.UUID, restrict_to_technician_id: uuid.UUID | None = None,
):
    """The query of (task, project_title) pairs for every not-done task whose
    due date has passed; the router paginates it (it grows with the backlog). This is the same lazy, computed-on-read approach as
    Invoice's overdue detection — no scheduled job persists an "overdue"
    state (TaskStatus has none to persist into); it's just filtered here
    instead of per-row in Python, since a task board or an overdue-tasks
    view is exactly the kind of place this would be read from anyway.
    `restrict_to_technician_id` scopes to one technician's assigned
    projects, mirroring the assigned-vs-all scoping used everywhere else in
    this module."""
    stmt = (
        select(Task, Project.title)
        .join(Project, Project.id == Task.project_id)
        .where(
            Task.organization_id == organization_id,
            Task.status != TaskStatus.done,
            Task.due_date.isnot(None),
            Task.due_date < datetime.now(timezone.utc),
        )
        .order_by(Task.due_date.asc())
    )
    if restrict_to_technician_id:
        stmt = stmt.where(Project.primary_technician_user_id == restrict_to_technician_id)
    return stmt.order_by(Task.id)
