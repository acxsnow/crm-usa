"""Rutas del vendedor (módulo 2, spec §3).

El tablero va en `/case-board` y no en `/cases/board`: el router de
expedientes se registra antes y tomaría "board" como un `case_id`."""
import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_organization_id, require_any_permission, require_permission
from app.db.session import get_db
from app.modules.cases import intake
from app.modules.cases.models import VISIT_RESULTS
from app.modules.cases.router import _to_response
from app.modules.cases.schemas import CaseResponse
from app.modules.users.models import User
from app.shared.files.display_name import DisplayNameIn
from app.shared.files.storage import absolute_path
from app.shared.pagination import paginate_list, pagination_params

router = APIRouter(tags=["cases-intake"])

_create = require_permission("cases.create")
_edit_form = require_any_permission("cases.create", "cases.review")
_read = require_any_permission("cases.read_own", "cases.read_all")
_submit = require_permission("cases.submit")
_review = require_permission("cases.review")
_doc_review = require_permission("documents.review")
_doc_manage = require_permission("documents.manage")
# Renombra un archivo quien puede subirlo: el vendedor (el suyo) o Administración.
_rename = require_any_permission("cases.create", "cases.review", "documents.manage")


class VisitIn(BaseModel):
    result: str
    address_street: str = Field(min_length=1, max_length=255)
    address_unit: str | None = Field(default=None, max_length=50)
    address_city: str | None = Field(default=None, max_length=120)
    address_state: str | None = Field(default=None, max_length=2)
    address_zip: str | None = Field(default=None, max_length=10)
    latitude: float | None = None
    longitude: float | None = None
    notes: str | None = Field(default=None, max_length=2000)
    program_id: uuid.UUID | None = None
    zone_id: uuid.UUID | None = None


class VisitOut(BaseModel):
    outcome: str
    case: CaseResponse


class ProgramIn(BaseModel):
    program_id: uuid.UUID
    zone_id: uuid.UUID | None = None


class StepIn(BaseModel):
    answers: dict
    latitude: float | None = None
    longitude: float | None = None


class ImportedFileAttachIn(BaseModel):
    field_key: str = Field(min_length=1, max_length=100)


class TermsIn(BaseModel):
    customer_name: str = Field(min_length=1, max_length=255)
    signature: str = Field(min_length=10)
    latitude: float | None = None
    longitude: float | None = None


@router.get("/visits/results")
async def visit_results(current_user: User = Depends(_create)) -> dict[str, str]:
    return VISIT_RESULTS


@router.post("/visits", response_model=VisitOut, status_code=201)
async def record_visit(payload: VisitIn, db: AsyncSession = Depends(get_db),
                       organization_id: uuid.UUID = Depends(get_organization_id),
                       current_user: User = Depends(_create)):
    case, que = await intake.record_visit(db, organization_id=organization_id, user=current_user,
                                          data=payload.model_dump())
    return {"outcome": que, "case": _to_response(case)}


@router.get("/cases/{case_id}/visits")
async def list_visits(case_id: uuid.UUID, response: Response, pagination: tuple[int, int] = Depends(pagination_params),
                      db: AsyncSession = Depends(get_db),
                      organization_id: uuid.UUID = Depends(get_organization_id),
                      current_user: User = Depends(_read)) -> list[dict]:
    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    limit, offset = pagination
    visitas = paginate_list(await intake.list_visits(db, case), limit=limit, offset=offset, response=response)
    return [{"id": str(v.id), "result": v.answers.get("result"), "label": VISIT_RESULTS.get(v.answers.get("result")),
             "notes": v.answers.get("notes"), "at": v.submitted_at.isoformat(), "latitude": v.latitude,
             "longitude": v.longitude} for v in visitas]


@router.put("/cases/{case_id}/program", response_model=CaseResponse)
async def set_program(case_id: uuid.UUID, payload: ProgramIn, db: AsyncSession = Depends(get_db),
                      organization_id: uuid.UUID = Depends(get_organization_id),
                      current_user: User = Depends(_create)):
    return _to_response(await intake.set_program(db, organization_id=organization_id, user=current_user,
                                                 case_id=case_id, program_id=payload.program_id,
                                                 zone_id=payload.zone_id))


@router.put("/cases/{case_id}/imported-program", response_model=CaseResponse)
async def set_imported_program(case_id: uuid.UUID, payload: ProgramIn, db: AsyncSession = Depends(get_db),
                               organization_id: uuid.UUID = Depends(get_organization_id),
                               current_user: User = Depends(_review)):
    """Programa de un expediente importado de CompanyCam (Administración)."""
    return _to_response(await intake.set_imported_program(
        db, organization_id=organization_id, user=current_user, case_id=case_id,
        program_id=payload.program_id, zone_id=payload.zone_id))


@router.get("/cases/{case_id}/imported-files")
async def imported_files(case_id: uuid.UUID, response: Response,
                         pagination: tuple[int, int] = Depends(pagination_params),
                         db: AsyncSession = Depends(get_db),
                         organization_id: uuid.UUID = Depends(get_organization_id),
                         current_user: User = Depends(_read)) -> list[dict]:
    """Fotos y documentos importados de CompanyCam (paginado). El binario va por
    `GET /case-files/{id}`."""
    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    limit, offset = pagination
    filas, total = await intake.list_imported_files(db, case, limit=limit, offset=offset)
    response.headers["X-Total-Count"] = str(total)
    return filas


@router.get("/cases/{case_id}/programs")
async def case_programs(case_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                        organization_id: uuid.UUID = Depends(get_organization_id),
                        current_user: User = Depends(_read)) -> dict:
    """Los programas del expediente: el principal primero y los adicionales,
    con su decisión y lo que le falta a cada adicional (cliente, 28 nov 2026)."""
    from app.modules.cases import multiprogram

    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    return {"programs": await multiprogram.describe(db, case)}


class AdditionalProgramsIn(BaseModel):
    program_ids: list[uuid.UUID] = Field(default_factory=list, max_length=10)


@router.put("/cases/{case_id}/programs")
async def set_additional_programs(case_id: uuid.UUID, payload: AdditionalProgramsIn,
                                  db: AsyncSession = Depends(get_db),
                                  organization_id: uuid.UUID = Depends(get_organization_id),
                                  current_user: User = Depends(require_any_permission("cases.create",
                                                                                      "cases.review"))) -> dict:
    """Los programas adicionales del expediente. Administración los cambia
    mientras el expediente no termine; el vendedor, en el suyo y mientras es
    «Nuevo prospecto»."""
    from app.modules.cases import multiprogram
    from app.shared.errors import ConflictError
    from app.api.deps import get_effective_permissions

    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    if "cases.review" not in get_effective_permissions(current_user) and case.stage_code != "new_prospect":
        raise ConflictError("Los programas se eligen mientras el expediente es «Nuevo prospecto».",
                            code="program_locked")
    await multiprogram.set_additional(db, user=current_user, case=case, program_ids=payload.program_ids)
    case = await intake._get_case(db, organization_id, case_id)
    return {"programs": await multiprogram.describe(db, case)}


class ProgramDecisionIn(BaseModel):
    decision: str = Field(pattern="^(approved|rejected|pending)$")
    approval_code: str | None = Field(default=None, max_length=100)
    application_number: str | None = Field(default=None, max_length=100)
    reason: str | None = Field(default=None, max_length=1000)


@router.post("/cases/{case_id}/programs/{program_id}/decision")
async def decide_program(case_id: uuid.UUID, program_id: uuid.UUID, payload: ProgramDecisionIn,
                         db: AsyncSession = Depends(get_db),
                         organization_id: uuid.UUID = Depends(get_organization_id),
                         current_user: User = Depends(require_permission("cases.approve"))) -> dict:
    """Aprobación o rechazo de un programa adicional del expediente."""
    from app.modules.cases import multiprogram

    case = await intake._get_case(db, organization_id, case_id)
    await multiprogram.decide(db, user=current_user, case=case, program_id=program_id, decision=payload.decision,
                              approval_code=payload.approval_code, application_number=payload.application_number,
                              reason=payload.reason)
    case = await intake._get_case(db, organization_id, case_id)
    return {"programs": await multiprogram.describe(db, case)}


@router.get("/cases/{case_id}/notes")
async def case_notes(case_id: uuid.UUID, response: Response,
                     pagination: tuple[int, int] = Depends(pagination_params),
                     db: AsyncSession = Depends(get_db),
                     organization_id: uuid.UUID = Depends(get_organization_id),
                     current_user: User = Depends(_read)) -> list[dict]:
    """Notas, comentarios y listas importados de CompanyCam (paginado)."""
    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    limit, offset = pagination
    filas, total = await intake.list_notes(db, case, limit=limit, offset=offset)
    response.headers["X-Total-Count"] = str(total)
    return filas


@router.get("/cases/{case_id}/form")
async def get_form(case_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                   organization_id: uuid.UUID = Depends(get_organization_id),
                   current_user: User = Depends(_read)) -> dict:
    """El formulario del expediente: definición, respuestas vigentes, lo que
    falta, archivos, términos y la aceptación si ya firmó."""
    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    estado = await intake.form_state(db, user=current_user, case=case)
    return {"case": _to_response(case).model_dump(mode="json"), **estado}


@router.put("/cases/{case_id}/steps/{step_code}")
async def save_step(case_id: uuid.UUID, step_code: str, payload: StepIn, db: AsyncSession = Depends(get_db),
                    organization_id: uuid.UUID = Depends(get_organization_id),
                    current_user: User = Depends(_edit_form)) -> dict:
    case = await intake.save_step(db, organization_id=organization_id, user=current_user, case_id=case_id,
                                  step_code=step_code, answers=payload.answers, latitude=payload.latitude,
                                  longitude=payload.longitude)
    return {"case": _to_response(case).model_dump(mode="json"),
            **await intake.form_state(db, user=current_user, case=case)}


@router.post("/cases/{case_id}/files", status_code=201)
async def upload_file(case_id: uuid.UUID, field_key: str = Form(...), file: UploadFile = File(...),
                      latitude: float | None = Form(None), longitude: float | None = Form(None),
                      captured_at: datetime | None = Form(None), db: AsyncSession = Depends(get_db),
                      organization_id: uuid.UUID = Depends(get_organization_id),
                      current_user: User = Depends(_edit_form)) -> dict:
    from app.shared.files.validation import read_limited

    data = await read_limited(file, intake.MAX_FILE_BYTES)
    f = await intake.upload_file(db, organization_id=organization_id, user=current_user, case_id=case_id,
                                 field_key=field_key, filename=file.filename, content_type=file.content_type,
                                 data=data, latitude=latitude, longitude=longitude, captured_at=captured_at)
    return {"id": str(f.id), "field_key": f.field_key, "original_filename": f.original_filename,
            "display_name": f.label, "mime_type": f.mime_type, "watermarked": f.watermarked}


@router.delete("/cases/{case_id}/files/{file_id}", status_code=204)
async def delete_file(case_id: uuid.UUID, file_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                      organization_id: uuid.UUID = Depends(get_organization_id),
                      current_user: User = Depends(_edit_form)) -> Response:
    await intake.delete_file(db, organization_id=organization_id, user=current_user, case_id=case_id,
                             file_id=file_id)
    return Response(status_code=204)


@router.post("/cases/{case_id}/imported-files/{file_id}/attach", status_code=201)
async def attach_imported_file(case_id: uuid.UUID, file_id: uuid.UUID, payload: ImportedFileAttachIn,
                               db: AsyncSession = Depends(get_db),
                               organization_id: uuid.UUID = Depends(get_organization_id),
                               current_user: User = Depends(_edit_form)) -> dict:
    f = await intake.attach_imported_file(db, organization_id=organization_id, user=current_user,
                                          case_id=case_id, file_id=file_id, field_key=payload.field_key)
    return {"id": str(f.id), "field_key": f.field_key, "original_filename": f.original_filename,
            "display_name": f.label, "mime_type": f.mime_type, "watermarked": f.watermarked}


@router.get("/cases/{case_id}/files")
async def case_files(case_id: uuid.UUID, response: Response,
                     kind: Literal["photo", "document"] | None = Query(None),
                     q: str | None = Query(None, max_length=120),
                     pagination: tuple[int, int] = Depends(pagination_params),
                     db: AsyncSession = Depends(get_db),
                     organization_id: uuid.UUID = Depends(get_organization_id),
                     current_user: User = Depends(_read)) -> list[dict]:
    """Archivos vigentes del expediente (formulario, adicionales e importados),
    paginados en la base (total en X-Total-Count). `kind` separa fotos de
    documentos y `q` busca por nombre."""
    from app.modules.cases import documents

    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    limit, offset = pagination
    filas, total = await documents.files_page(db, case, current_user, kind=kind, q=q, limit=limit, offset=offset)
    response.headers["X-Total-Count"] = str(total)
    return filas


@router.patch("/case-files/{file_id}")
async def rename_case_file(file_id: uuid.UUID, payload: DisplayNameIn, db: AsyncSession = Depends(get_db),
                           organization_id: uuid.UUID = Depends(get_organization_id),
                           current_user: User = Depends(_rename)) -> dict:
    """Cambia el nombre que se ve de un archivo del expediente (pedido del
    cliente, 16 dic 2026). Vacío vuelve al nombre original."""
    from app.modules.cases import documents

    f = await documents.rename_file(db, organization_id=organization_id, user=current_user, file_id=file_id,
                                    display_name=payload.display_name)
    return {"id": str(f.id), "field_key": f.field_key, "display_name": f.label,
            "original_filename": f.original_filename}


@router.get("/case-files/{file_id}")
async def download_file(file_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                        organization_id: uuid.UUID = Depends(get_organization_id),
                        current_user: User = Depends(_read)):
    f = await intake.get_file(db, organization_id=organization_id, user=current_user, file_id=file_id)
    return FileResponse(str(absolute_path(f.file_path)), media_type=f.mime_type or "application/octet-stream")


@router.get("/case-files/{file_id}/thumbnail")
async def file_thumbnail(file_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                         organization_id: uuid.UUID = Depends(get_organization_id),
                         current_user: User = Depends(_read)):
    """Miniatura liviana de una foto importada (la cuadrícula); sin miniatura
    devuelve el archivo original. Mismos permisos que `GET /case-files/{id}`."""
    f = await intake.get_file(db, organization_id=organization_id, user=current_user, file_id=file_id)
    miniatura = await intake.imported_thumbnail_path(db, f)
    if miniatura:
        return FileResponse(str(absolute_path(miniatura)), media_type="image/jpeg")
    return FileResponse(str(absolute_path(f.file_path)), media_type=f.mime_type or "application/octet-stream")


@router.post("/cases/{case_id}/terms-acceptance", response_model=CaseResponse, status_code=201)
async def accept_terms(case_id: uuid.UUID, payload: TermsIn, request: Request, db: AsyncSession = Depends(get_db),
                       organization_id: uuid.UUID = Depends(get_organization_id),
                       current_user: User = Depends(_edit_form)):
    return _to_response(await intake.accept_terms(
        db, organization_id=organization_id, user=current_user, case_id=case_id,
        customer_name=payload.customer_name, signature=payload.signature, latitude=payload.latitude,
        longitude=payload.longitude, ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    ))


@router.post("/cases/{case_id}/submit", response_model=CaseResponse)
async def submit(case_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                 organization_id: uuid.UUID = Depends(get_organization_id),
                 current_user: User = Depends(_submit)):
    return _to_response(await intake.submit(db, organization_id=organization_id, user=current_user,
                                            case_id=case_id))


@router.get("/case-board")
async def board(include_early_closes: bool = False, mine: bool = False,
                limit: int = Query(50, ge=1, le=200), stage: str | None = None, offset: int = Query(0, ge=0),
                q: str | None = Query(None, max_length=100), salesperson_id: uuid.UUID | None = None,
                program_id: uuid.UUID | None = None, source: str | None = Query(None, pattern="^(companycam|app)$"),
                group: str = Query("stage", pattern="^(stage|phase)$"),
                phase: str | None = Query(None, pattern="^(prospect|approval|to_install|installed|inspected|paid|closed)$"),
                db: AsyncSession = Depends(get_db), organization_id: uuid.UUID = Depends(get_organization_id),
                current_user: User = Depends(_read)) -> list[dict]:
    """Columnas por etapa con su total y una página de `limit` de cada una.
    `stage` + `offset` traen otra página de una sola columna. Filtros: `q`
    (expediente, dirección, ciudad o cliente), `salesperson_id` (solo para quien
    ve todos) y `program_id`; también afectan los totales. `group=phase` agrupa
    en las 7 fases del tablero (`board_phases`) y `phase` trae otra página de una."""
    return await intake.board(db, organization_id=organization_id, user=current_user,
                              include_early_closes=include_early_closes, mine=mine,
                              limit_per_stage=limit, stage=stage, offset=offset,
                              q=q, salesperson_id=salesperson_id, program_id=program_id, source=source,
                              group=group, phase=phase)


@router.get("/cases/{case_id}/terms-acceptance/signature")
async def acceptance_signature(case_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                               organization_id: uuid.UUID = Depends(get_organization_id),
                               current_user: User = Depends(_read)):
    """La imagen de la última firma del cliente, para mostrarla en el expediente."""
    from sqlalchemy import select

    from app.modules.cases.models import CaseTermsAcceptance
    from app.shared.errors import NotFoundError

    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    aceptacion = (await db.execute(select(CaseTermsAcceptance).where(CaseTermsAcceptance.case_id == case.id)
                                   .order_by(CaseTermsAcceptance.accepted_at.desc()))).scalars().first()
    if aceptacion is None:
        raise NotFoundError("El cliente todavía no ha firmado.", code="signature_not_found")
    return FileResponse(str(absolute_path(aceptacion.signature_path)), media_type="image/png")


# ---------------------------------------------------------------------------
# Documentos del expediente (módulo 3)
# ---------------------------------------------------------------------------

class DocumentReviewIn(BaseModel):
    status: str = Field(pattern="^(accepted|rejected)$")
    notes: str | None = Field(default=None, max_length=2000)


@router.get("/cases/{case_id}/documents")
async def case_documents(case_id: uuid.UUID, response: Response,
                         pagination: tuple[int, int] = Depends(pagination_params),
                         db: AsyncSession = Depends(get_db),
                         organization_id: uuid.UUID = Depends(get_organization_id),
                         current_user: User = Depends(_read)) -> list[dict]:
    from app.modules.cases import documents

    case = await intake._get_case(db, organization_id, case_id)
    intake._require_owner(current_user, case)
    limit, offset = pagination
    return paginate_list(await documents.list_documents(db, case, current_user),
                         limit=limit, offset=offset, response=response)


@router.post("/cases/{case_id}/documents", status_code=201)
async def upload_extra_document(case_id: uuid.UUID, label: str = Form(..., max_length=255),
                                file: UploadFile = File(...), latitude: float | None = Form(None),
                                longitude: float | None = Form(None), db: AsyncSession = Depends(get_db),
                                organization_id: uuid.UUID = Depends(get_organization_id),
                                current_user: User = Depends(_doc_manage)) -> dict:
    from app.modules.cases import documents
    from app.shared.files.validation import read_limited

    data = await read_limited(file, intake.MAX_FILE_BYTES)
    f = await documents.upload_extra(db, organization_id=organization_id, user=current_user, case_id=case_id,
                                     label=label, filename=file.filename, content_type=file.content_type,
                                     data=data, latitude=latitude, longitude=longitude)
    return {"id": str(f.id), "label": f.label, "display_name": f.label, "review_status": f.review_status}


@router.post("/case-files/{file_id}/review")
async def review_document(file_id: uuid.UUID, payload: DocumentReviewIn, db: AsyncSession = Depends(get_db),
                          organization_id: uuid.UUID = Depends(get_organization_id),
                          current_user: User = Depends(_doc_review)) -> dict:
    from app.modules.cases import documents

    f = await documents.review(db, organization_id=organization_id, user=current_user, file_id=file_id,
                               status=payload.status, notes=payload.notes)
    return {"id": str(f.id), "review_status": f.review_status, "review_notes": f.review_notes}


@router.get("/documents/review-queue")
async def document_queue(response: Response, pagination: tuple[int, int] = Depends(pagination_params),
                         db: AsyncSession = Depends(get_db),
                         organization_id: uuid.UUID = Depends(get_organization_id),
                         current_user: User = Depends(_doc_review)) -> list[dict]:
    """Cola de trabajo: se calcula sobre los expedientes en revisión (los que
    salen al resolverse), y la respuesta va paginada como todo listado."""
    from app.modules.cases import documents

    limit, offset = pagination
    return paginate_list(await documents.review_queue(db, organization_id=organization_id),
                         limit=limit, offset=offset, response=response)
