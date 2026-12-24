"""Rutas de la inspección eléctrica (cliente, 5 nov 2026). Ver `electrical.py`."""
import uuid
from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_organization_id, require_any_permission, require_permission
from app.db.session import get_db
from app.modules.field_ops import electrical as svc
from app.modules.users.models import User
from app.shared.errors import InvalidInputError
from app.shared.files.display_name import DisplayNameIn
from app.shared.files.storage import absolute_path
from app.shared.i18n import t
from app.shared.pagination import paginate, paginate_list, pagination_params

router = APIRouter()

_ver = require_any_permission("dispatch.manage", "cases.review", "cases.read_all", "checklists.complete",
                              "electrical_inspections.schedule")


class ElectricalInspectionCreate(BaseModel):
    technician_user_id: uuid.UUID
    scheduled_date: date
    notes: str | None = Field(None, max_length=2000)


class ElectricalInspectionIndependentCreate(BaseModel):
    technician_user_id: uuid.UUID | None = None
    scheduled_date: date
    label: str = Field(..., max_length=200)
    address: str = Field(..., max_length=2000)
    notes: str | None = Field(None, max_length=2000)


class ElectricalInspectionFileResponse(BaseModel):
    id: uuid.UUID
    inspection_id: uuid.UUID
    original_filename: str | None
    display_name: str | None = None
    mime_type: str | None
    size_bytes: int | None
    is_pdf: bool
    captured_at: datetime | None
    created_at: datetime
    uploaded_by_user_id: uuid.UUID


def _file_out(f) -> ElectricalInspectionFileResponse:
    return ElectricalInspectionFileResponse(
        id=f.id, inspection_id=f.inspection_id, original_filename=f.original_filename, display_name=f.display_name,
        mime_type=f.mime_type, size_bytes=f.size_bytes, is_pdf=(f.mime_type == "application/pdf"),
        captured_at=f.captured_at, created_at=f.created_at, uploaded_by_user_id=f.uploaded_by_user_id)


class ElectricalInspectionResult(BaseModel):
    viability: str
    panel_amperage: str | None = None
    tons: Decimal | None = None
    water_heater_eligible: bool | None = None
    induction_eligible: bool | None = None
    result_notes: str | None = Field(None, max_length=4000)


class ElectricalInspectionCancel(BaseModel):
    reason: str = Field(..., max_length=1000)


class ElectricalInspectionNotRequired(BaseModel):
    reason: str | None = Field(None, max_length=1000)


class ElectricalInspectionResponse(BaseModel):
    id: uuid.UUID
    case_id: uuid.UUID | None = None
    independent_label: str | None = None
    independent_address: str | None = None
    case_number: str | None = None
    address: str | None = None
    customer_name: str | None = None
    # 22 dic 2026: se ve por qué salió al buscar por teléfono y el técnico llama.
    customer_phone: str | None = None
    can_edit: bool = False  # corregir nombre y dirección (independiente; quien la creó o Administración)
    archived_at: datetime | None = None
    technician_user_id: uuid.UUID | None = None
    technician_name: str | None = None
    scheduled_date: date
    status: str
    status_label: str
    notes: str | None
    panel_amperage: str | None
    viability: str | None
    viability_label: str | None
    tons: Decimal | None
    water_heater_eligible: bool | None
    induction_eligible: bool | None
    result_notes: str | None
    completed_at: datetime | None
    cancel_reason: str | None


async def _out(db, filas, user=None) -> list[ElectricalInspectionResponse]:
    """`filas`: (inspección, expediente o None)."""
    from app.modules.crm.models import Customer

    nombres = await svc.names(db, [i.technician_user_id for i, _ in filas])
    ids = {c.customer_id for _, c in filas if c and c.customer_id}
    clientes = {cid: (nombre, tel) for cid, nombre, tel in (await db.execute(
        select(Customer.id, Customer.legal_name, Customer.main_phone).where(Customer.id.in_(ids)))).all()} \
        if ids else {}
    salida = []
    for i, case in filas:
        salida.append(ElectricalInspectionResponse(
            id=i.id, case_id=i.case_id, case_number=case.case_number if case else None,
            address=", ".join(x for x in (case.address_street, case.address_unit, case.address_city) if x)
            if case else i.independent_address,
            independent_label=i.independent_label, independent_address=i.independent_address,
            customer_name=clientes.get(case.customer_id, (None, None))[0] if case else None,
            customer_phone=clientes.get(case.customer_id, (None, None))[1] if case else None,
            technician_user_id=i.technician_user_id, technician_name=nombres.get(i.technician_user_id),
            scheduled_date=i.scheduled_date, status=i.status, status_label=t(svc.STATUS.get(i.status, i.status)),
            notes=i.notes, panel_amperage=i.panel_amperage, viability=i.viability,
            viability_label=t(svc.VIABILITY[i.viability]) if i.viability in svc.VIABILITY else None, tons=i.tons,
            water_heater_eligible=i.water_heater_eligible, induction_eligible=i.induction_eligible,
            result_notes=i.result_notes, completed_at=i.completed_at, cancel_reason=i.cancel_reason,
            can_edit=bool(user and svc.can_edit_independent(i, user)), archived_at=i.archived_at))
    return salida


async def _one(db, organization_id, ins, user=None) -> ElectricalInspectionResponse:
    case = await svc._case(db, organization_id, ins.case_id) if ins.case_id else None
    return (await _out(db, [(ins, case)], user))[0]


@router.get("/cases/{case_id}/electrical-inspections", response_model=list[ElectricalInspectionResponse])
async def list_case_electrical_inspections(
    case_id: uuid.UUID,
    response: Response,
    pagination: tuple[int, int] = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_any_permission("dispatch.manage", "cases.review", "cases.read_all")),
):
    case = await svc._case(db, organization_id, case_id)
    filas = await svc.list_for_case(db, organization_id=organization_id, case_id=case_id)
    limit, offset = pagination
    return await _out(db, [(i, case) for i in paginate_list(filas, limit=limit, offset=offset, response=response)], current_user)


@router.post("/cases/{case_id}/electrical-inspections", response_model=ElectricalInspectionResponse,
             status_code=201)
async def schedule_electrical_inspection(
    case_id: uuid.UUID,
    payload: ElectricalInspectionCreate,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_permission("dispatch.manage")),
):
    ins = await svc.schedule(db, organization_id=organization_id, user=current_user, case_id=case_id,
                             technician_id=payload.technician_user_id, scheduled_date=payload.scheduled_date,
                             notes=payload.notes)
    return await _one(db, organization_id, ins, current_user)


@router.get("/electrical-inspections", response_model=list[ElectricalInspectionResponse])
async def list_electrical_inspections(
    response: Response,
    status: str | None = None,
    q: str | None = Query(None, max_length=100),
    archived: bool = False,
    pagination: tuple[int, int] = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(_ver),
):
    """`q`: busca por cliente, dirección, número del expediente, nombre de la
    independiente, notas o técnico (22 dic 2026)."""
    limit, offset = pagination
    stmt = svc.inspections_stmt(organization_id=organization_id, user=current_user, status=status, q=q,
                                archived=archived)
    return await _out(db, await paginate(db, stmt, limit=limit, offset=offset, response=response, scalars=False), current_user)


@router.get("/electrical-inspections/{inspection_id}", response_model=ElectricalInspectionResponse)
async def get_electrical_inspection(
    inspection_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(_ver),
):
    ins = await svc.get_inspection(db, organization_id=organization_id, inspection_id=inspection_id)
    svc.ensure_can_see(ins, current_user)
    return await _one(db, organization_id, ins, current_user)


@router.post("/electrical-inspections/{inspection_id}/result", response_model=ElectricalInspectionResponse)
async def record_electrical_inspection_result(
    inspection_id: uuid.UUID,
    payload: ElectricalInspectionResult,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_any_permission("checklists.complete", "dispatch.manage")),
):
    ins = await svc.record_result(db, organization_id=organization_id, user=current_user,
                                  inspection_id=inspection_id, data=payload.model_dump())
    return await _one(db, organization_id, ins, current_user)


@router.post("/electrical-inspections/{inspection_id}/cancel", response_model=ElectricalInspectionResponse)
async def cancel_electrical_inspection(
    inspection_id: uuid.UUID,
    payload: ElectricalInspectionCancel,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_permission("dispatch.manage")),
):
    ins = await svc.cancel(db, organization_id=organization_id, user=current_user, inspection_id=inspection_id,
                           reason=payload.reason)
    return await _one(db, organization_id, ins, current_user)


@router.post("/electrical-inspections/{inspection_id}/not-required", response_model=ElectricalInspectionResponse)
async def electrical_inspection_not_required(
    inspection_id: uuid.UUID,
    payload: ElectricalInspectionNotRequired,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_permission("dispatch.manage")),
):
    """La casa no necesita la inspección eléctrica: sale de «Por hacer»."""
    ins = await svc.mark_not_required(db, organization_id=organization_id, user=current_user,
                                      inspection_id=inspection_id, reason=payload.reason)
    return await _one(db, organization_id, ins, current_user)


@router.post("/electrical-inspections", response_model=ElectricalInspectionResponse, status_code=201)
async def schedule_independent_electrical_inspection(
    payload: ElectricalInspectionIndependentCreate,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_any_permission("dispatch.manage",
                                                        "electrical_inspections.schedule")),
):
    """Inspección sin expediente: lleva su propio nombre y dirección. Quien despacha
    elige el técnico; el técnico se agenda a sí mismo; el vendedor la deja sin técnico
    para que despacho la asigne (15 dic 2026)."""
    from app.modules.field_ops.installation import _can_install

    if svc._dispatches(current_user):
        technician_id = payload.technician_user_id
        if technician_id is None:
            raise InvalidInputError("Elige el técnico de la inspección.", code="technician_required")
    elif _can_install(current_user):
        technician_id = current_user.id
    else:
        technician_id = None
    ins = await svc.schedule_independent(
        db, organization_id=organization_id, user=current_user, technician_id=technician_id,
        scheduled_date=payload.scheduled_date, label=payload.label, address=payload.address, notes=payload.notes)
    return await _one(db, organization_id, ins, current_user)


class ElectricalInspectionEdit(BaseModel):
    label: str = Field(..., max_length=200)
    address: str = Field(..., max_length=2000)


@router.patch("/electrical-inspections/{inspection_id}", response_model=ElectricalInspectionResponse)
async def edit_independent_electrical_inspection(
    inspection_id: uuid.UUID,
    payload: ElectricalInspectionEdit,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_any_permission("dispatch.manage", "electrical_inspections.schedule")),
):
    """Corrige el nombre y la dirección de una inspección independiente, en cualquier
    estado (pedido de Mariana, 24 dic 2026). Quien la creó o Administración; la
    auditoría guarda el antes y el después."""
    ins = await svc.edit_independent(db, organization_id=organization_id, user=current_user,
                                     inspection_id=inspection_id, label=payload.label, address=payload.address)
    return await _one(db, organization_id, ins, current_user)


@router.post("/electrical-inspections/{inspection_id}/archive", response_model=ElectricalInspectionResponse)
async def archive_electrical_inspection(
    inspection_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_permission("dispatch.manage")),
):
    """Sale de la lista y del buscador, en cualquier estado (pedido de Mariana, 24 dic 2026).
    Solo Administración; no cambia el estado ni el expediente."""
    ins = await svc.set_archived(db, organization_id=organization_id, user=current_user,
                                 inspection_id=inspection_id, archived=True)
    return await _one(db, organization_id, ins, current_user)


@router.post("/electrical-inspections/{inspection_id}/unarchive", response_model=ElectricalInspectionResponse)
async def unarchive_electrical_inspection(
    inspection_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_permission("dispatch.manage")),
):
    """Vuelve a la lista (por si se archivó por error)."""
    ins = await svc.set_archived(db, organization_id=organization_id, user=current_user,
                                 inspection_id=inspection_id, archived=False)
    return await _one(db, organization_id, ins, current_user)


class ElectricalInspectionAssign(BaseModel):
    technician_user_id: uuid.UUID


@router.post("/electrical-inspections/{inspection_id}/assign", response_model=ElectricalInspectionResponse)
async def assign_electrical_inspection_technician(
    inspection_id: uuid.UUID,
    payload: ElectricalInspectionAssign,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_permission("dispatch.manage")),
):
    """Despacho asigna el técnico a una inspección que el vendedor dejó sin asignar."""
    ins = await svc.assign_technician(db, organization_id=organization_id, user=current_user,
                                      inspection_id=inspection_id, technician_id=payload.technician_user_id)
    return await _one(db, organization_id, ins, current_user)


# --- Adjuntos de la inspección: fotos (cualquier formato) y PDF ---

@router.get("/electrical-inspections/{inspection_id}/files",
            response_model=list[ElectricalInspectionFileResponse])
async def list_electrical_inspection_files(
    inspection_id: uuid.UUID,
    response: Response,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(_ver),
    pagination: tuple[int, int] = Depends(pagination_params),
):
    """Adjuntos de la inspección, paginados (total en X-Total-Count)."""
    stmt = await svc.files_query(db, organization_id=organization_id, user=current_user,
                                 inspection_id=inspection_id)
    limit, offset = pagination
    filas = await paginate(db, stmt, limit=limit, offset=offset, response=response)
    return [_file_out(f) for f in filas]


@router.post("/electrical-inspections/{inspection_id}/files",
             response_model=ElectricalInspectionFileResponse, status_code=201)
async def upload_electrical_inspection_file(
    inspection_id: uuid.UUID,
    file: UploadFile = File(...),
    latitude: float | None = Form(None),
    longitude: float | None = Form(None),
    captured_at: datetime | None = Form(None),
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_any_permission("checklists.complete", "dispatch.manage")),
):
    f = await svc.upload_file(db, organization_id=organization_id, actor_id=current_user.id,
                              inspection_id=inspection_id, file=file, latitude=latitude,
                              longitude=longitude, captured_at=captured_at)
    return _file_out(f)


@router.get("/electrical-inspection-files/{file_id}/file")
async def download_electrical_inspection_file(
    file_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(_ver),
):
    f = await svc.get_file(db, organization_id=organization_id, file_id=file_id)
    ins = await svc.get_inspection(db, organization_id=organization_id, inspection_id=f.inspection_id)
    svc.ensure_can_see(ins, current_user)
    return FileResponse(str(absolute_path(f.file_path)),
                        media_type=f.mime_type or "application/octet-stream")


@router.patch("/electrical-inspection-files/{file_id}", response_model=ElectricalInspectionFileResponse)
async def rename_electrical_inspection_file(
    file_id: uuid.UUID,
    payload: DisplayNameIn,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_any_permission("checklists.complete", "dispatch.manage")),
):
    """Cambia el nombre que se ve de un adjunto; vacío vuelve al original."""
    f = await svc.rename_file(db, organization_id=organization_id, user=current_user, file_id=file_id,
                              display_name=payload.display_name)
    return _file_out(f)


@router.delete("/electrical-inspection-files/{file_id}", status_code=204)
async def delete_electrical_inspection_file(
    file_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    organization_id: uuid.UUID = Depends(get_organization_id),
    current_user: User = Depends(require_any_permission("checklists.complete", "dispatch.manage")),
):
    await svc.delete_file(db, organization_id=organization_id, user=current_user, file_id=file_id)
    return Response(status_code=204)
