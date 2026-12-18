import uuid

from fastapi import APIRouter, Depends, File, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    get_current_user,
    get_effective_permissions,
    get_organization_id,
    require_any_permission,
    require_permission,
)
from app.db.session import get_db
from app.modules.organizations.models import Organization, PlanLimit
from app.modules.organizations.schemas import (
    OrganizationSettingsResponse,
    OrganizationSettingsUpdate,
)
from app.shared.audit import record_audit_event
from app.shared.branding import LOGO_MAX_BYTES, LOGO_MIME_TYPES, normalize_logo
from app.shared.errors import ForbiddenError, NotFoundError

router = APIRouter(tags=["organization"])

# D-014: los dos permisos existían y solo uno hacía algo. Los datos de la
# empresa son de `organization.manage`; la configuración (zona horaria y
# moneda), de `settings.manage`. Para leer basta cualquiera de los dos.
_any_settings = require_any_permission("organization.manage", "settings.manage")
ORGANIZATION_FIELDS = {"name", "logo_url", "primary_address", "contact_email", "contact_phone", "license_number"}
CONFIGURATION_FIELDS = {"timezone", "currency"}


async def _get_org(db: AsyncSession, organization_id: uuid.UUID) -> Organization:
    return (await db.execute(select(Organization).where(Organization.id == organization_id))).scalar_one()


async def _response(db: AsyncSession, org: Organization) -> OrganizationSettingsResponse:
    plan_limit = (
        await db.execute(select(PlanLimit).where(PlanLimit.organization_id == org.id))
    ).scalar_one_or_none()
    return OrganizationSettingsResponse(
        id=org.id, name=org.name, logo_url=org.logo_url, primary_address=org.primary_address,
        timezone=org.timezone, currency=org.currency, contact_email=org.contact_email,
        contact_phone=org.contact_phone, max_active_users=plan_limit.max_active_users if plan_limit else 30,
        license_number=org.license_number, has_logo=bool(org.logo_path),
    )


@router.get("/organization/settings", response_model=OrganizationSettingsResponse)
async def get_organization_settings(
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user=Depends(_any_settings),
):
    return await _response(db, await _get_org(db, organization_id))


@router.patch("/organization/settings", response_model=OrganizationSettingsResponse)
async def update_organization_settings(
    payload: OrganizationSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user=Depends(_any_settings),
):
    cambios = payload.model_dump(exclude_unset=True)
    permisos = get_effective_permissions(current_user)
    if ORGANIZATION_FIELDS & set(cambios) and "organization.manage" not in permisos:
        raise ForbiddenError("No tienes permiso para cambiar los datos de la organización.",
                             code="organization_manage_required")
    if CONFIGURATION_FIELDS & set(cambios) and "settings.manage" not in permisos:
        raise ForbiddenError("No tienes permiso para cambiar la zona horaria ni la moneda.",
                             code="settings_manage_required")
    org = await _get_org(db, organization_id)
    before = {campo: getattr(org, campo) for campo in cambios}
    for field, value in cambios.items():
        setattr(org, field, value)

    await record_audit_event(
        db,
        organization_id=organization_id,
        actor_user_id=current_user.id,
        action="organization.settings_updated",
        entity_type="Organization",
        entity_id=str(organization_id),
        before_data=before,
        after_data=cambios,
    )
    await db.commit()
    await db.refresh(org)
    return await _response(db, org)


@router.get("/organization/logo")
async def get_organization_logo(
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user=Depends(get_current_user),
):
    """El logo de la empresa del usuario (cualquier sesión de la organización)."""
    from app.shared.files.storage import read_bytes

    org = await _get_org(db, organization_id)
    if not org.logo_path:
        raise NotFoundError("La empresa no tiene logo.", code="logo_not_found")
    try:
        data = read_bytes(org.logo_path)
    except FileNotFoundError as exc:
        raise NotFoundError("La empresa no tiene logo.", code="logo_not_found") from exc
    return Response(data, media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


@router.post("/organization/logo", response_model=OrganizationSettingsResponse)
async def upload_organization_logo(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user=Depends(require_permission("organization.manage")),
):
    """Sube o cambia el logo. Se guarda como PNG de máximo 800 px; el anterior
    queda en el disco (no se borra) por si hay que volver a él."""
    from app.shared.files.storage import save_bytes
    from app.shared.files.validation import check_type, read_limited

    data = await read_limited(file, LOGO_MAX_BYTES)
    check_type(data, file.content_type, LOGO_MIME_TYPES)
    png = normalize_logo(data)
    org = await _get_org(db, organization_id)
    anterior = org.logo_path
    org.logo_path = save_bytes(organization_id=organization_id, subfolder="organization/logo",
                               filename="logo.png", data=png)
    await record_audit_event(
        db, organization_id=organization_id, actor_user_id=current_user.id,
        action="organization.logo_updated", entity_type="Organization", entity_id=str(organization_id),
        before_data={"logo_path": anterior}, after_data={"logo_path": org.logo_path},
    )
    await db.commit()
    await db.refresh(org)
    return await _response(db, org)


@router.delete("/organization/logo", response_model=OrganizationSettingsResponse)
async def delete_organization_logo(
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user=Depends(require_permission("organization.manage")),
):
    """Quita el logo de los documentos (el archivo se conserva en el disco)."""
    org = await _get_org(db, organization_id)
    if org.logo_path:
        await record_audit_event(
            db, organization_id=organization_id, actor_user_id=current_user.id,
            action="organization.logo_removed", entity_type="Organization", entity_id=str(organization_id),
            before_data={"logo_path": org.logo_path}, after_data={"logo_path": None},
        )
        org.logo_path = None
        await db.commit()
        await db.refresh(org)
    return await _response(db, org)
