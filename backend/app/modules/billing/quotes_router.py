"""Rutas de cotizaciones de trabajo particular (spec D6.7). Todo con
`quotes.manage` (Administrador, Administración y Contabilidad).

Bajo `/billing/quotes`, no `/quotes`: esa ruta era del CRM anterior que la
Cadena A retiró (COD-01) y su prueba exige que no responda."""
import uuid
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_organization_id, require_permission
from app.core.rate_limit import is_rate_limited
from app.db.session import get_db
from app.modules.billing import quote_links
from app.modules.billing import quotes as quotes_service
from app.modules.billing.models import QUOTE_STATUS_LABELS
from app.modules.billing.schemas import InvoiceLineIn, InvoiceLineResponse, InvoiceResponse, Money, invoice_response
from app.modules.users.models import User
from app.shared.pagination import pagination_params
from app.shared.i18n import t

router = APIRouter(prefix="/billing/quotes", tags=["quotes"])
# El cliente abre su cotización sin sesión, con el token del enlace.
public_router = APIRouter(prefix="/public/quotes", tags=["quotes"])


class QuoteLineIn(InvoiceLineIn):
    option_key: str | None = Field(default=None, max_length=10)
    warehouse_item_id: uuid.UUID | None = None


class QuoteOptionIn(BaseModel):
    key: str = Field(min_length=1, max_length=10)
    label: str = Field(min_length=1, max_length=60)


class QuoteCreate(BaseModel):
    customer_id: uuid.UUID | None = None
    project_id: uuid.UUID | None = None
    title: str | None = Field(default=None, max_length=255)
    valid_until: date | None = None
    notes: str | None = None
    options: list[QuoteOptionIn] = Field(default_factory=list, max_length=4)
    lines: list[QuoteLineIn] = Field(min_length=1)


class QuoteUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    valid_until: date | None = None
    notes: str | None = None
    options: list[QuoteOptionIn] | None = Field(default=None, max_length=4)
    lines: list[QuoteLineIn] | None = None


class QuoteAccept(BaseModel):
    option: str | None = Field(default=None, max_length=10)


class QuoteLinkIn(BaseModel):
    email: bool = False


class QuoteLinkOut(BaseModel):
    url: str
    emailed_to: str | None


class PublicAccept(BaseModel):
    option: str | None = Field(default=None, max_length=10)
    signer_name: str = Field(min_length=1, max_length=255)
    signature_base64: str = Field(min_length=20, max_length=2_000_000)


class PublicReject(BaseModel):
    reason: str = Field(min_length=1, max_length=2000)


class QuoteReject(BaseModel):
    reason: str = Field(min_length=1, max_length=2000)


class QuoteVersion(BaseModel):
    id: uuid.UUID
    version: int
    status: str
    total: Money
    created_at: datetime


class QuoteLineResponse(InvoiceLineResponse):
    option_key: str | None = None
    warehouse_item_id: uuid.UUID | None = None
    # Material o equipo que no salió de bodega: se valida su ingreso aparte.
    needs_warehouse_check: bool = False


class QuoteOptionTotal(BaseModel):
    key: str
    label: str
    total: Money


class QuoteResponse(BaseModel):
    id: uuid.UUID
    quote_number: str
    version: int
    previous_version_id: uuid.UUID | None
    customer_id: uuid.UUID
    customer_name: str | None = None
    project_id: uuid.UUID | None
    status: str  # incluye "expired", calculado a la fecha de la organización
    status_label: str
    title: str | None
    valid_until: date | None
    notes: str | None
    sent_at: datetime | None
    decided_at: datetime | None
    rejection_reason: str | None
    total: Money
    options: list[QuoteOptionTotal] = []
    accepted_option: str | None = None
    decided_by: str | None = None
    public_sent_to: str | None = None
    viewed_at: datetime | None = None
    signer_name: str | None = None
    has_public_link: bool = False
    lines: list[QuoteLineResponse]
    created_at: datetime


class QuoteDetailResponse(QuoteResponse):
    versions: list[QuoteVersion]
    invoice: InvoiceResponse | None


class QuoteAcceptResponse(BaseModel):
    quote: QuoteResponse
    invoice: InvoiceResponse


def _quote(q, hoy: date) -> dict:
    estado = q.status_on(hoy)
    return {
        **{c: getattr(q, c) for c in (
            "id", "quote_number", "version", "previous_version_id", "customer_id", "project_id", "title",
            "valid_until", "notes", "sent_at", "decided_at", "rejection_reason", "total", "created_at",
            "accepted_option", "decided_by", "public_sent_to", "viewed_at", "signer_name",
        )},
        "status": estado, "status_label": t(QUOTE_STATUS_LABELS[estado]),
        "options": q.option_totals, "has_public_link": bool(q.public_token_hash),
        "customer_name": q.customer.legal_name if q.customer else None,
        "lines": [QuoteLineResponse.model_validate(l) for l in q.lines],
    }


async def _detail(db, q) -> QuoteDetailResponse:
    from app.modules.field_ops.clock import org_today

    hoy = await org_today(db, q.organization_id)
    factura = await quotes_service.invoice_of(db, q)
    return QuoteDetailResponse.model_validate({
        **_quote(q, hoy),
        "versions": [{"id": v.id, "version": v.version, "status": v.status_on(hoy), "total": v.total,
                      "created_at": v.created_at} for v in await quotes_service.versions_of(db, q)],
        "invoice": invoice_response(factura, hoy) if factura else None,
    })


_manage = require_permission("quotes.manage")


class QuoteSummaryRow(BaseModel):
    count: int
    total: Money


# `/summary` va antes de `/{quote_id}`: si no, FastAPI lo leería como un id.
@router.get("/summary", response_model=dict[str, QuoteSummaryRow])
async def quotes_summary(db: AsyncSession = Depends(get_db), organization_id: uuid.UUID = Depends(get_organization_id),
                         current_user: User = Depends(_manage)):
    """Cantidad y total por estado ({"sent": {"count": 3, "total": 1200.0}, …}),
    para los totales y filtros de la pestaña, que ya no ve todas las cotizaciones."""
    return await quotes_service.quotes_summary(db, organization_id=organization_id)


@router.get("", response_model=list[QuoteResponse])
async def list_quotes(response: Response, customer_id: uuid.UUID | None = None, project_id: uuid.UUID | None = None,
                      status: str | None = Query(default=None), include_history: bool = False,
                      db: AsyncSession = Depends(get_db), organization_id: uuid.UUID = Depends(get_organization_id),
                      pagination: tuple[int, int] = Depends(pagination_params),
                      current_user: User = Depends(_manage)):
    """Paginado (`limit`/`offset`, total en X-Total-Count): crece con cada trabajo particular."""
    limit, offset = pagination
    quotes, hoy, total = await quotes_service.list_quotes(
        db, organization_id=organization_id, customer_id=customer_id, project_id=project_id, status=status,
        include_history=include_history, limit=limit, offset=offset)
    response.headers["X-Total-Count"] = str(total)
    return [QuoteResponse.model_validate(_quote(q, hoy)) for q in quotes]


@router.post("", response_model=QuoteDetailResponse, status_code=201)
async def create_quote(payload: QuoteCreate, db: AsyncSession = Depends(get_db),
                       organization_id: uuid.UUID = Depends(get_organization_id),
                       current_user: User = Depends(_manage)):
    datos = payload.model_dump()
    q = await quotes_service.create_quote(db, organization_id=organization_id, user=current_user, data=datos)
    from app.modules.quickbooks.service import enqueue_entity_sync
    await enqueue_entity_sync(db, organization_id=organization_id, entity_type="Quote",
                              local_id=q.id, updated_at=q.updated_at)
    return await _detail(db, q)


@router.get("/{quote_id}", response_model=QuoteDetailResponse)
async def get_quote(quote_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                    organization_id: uuid.UUID = Depends(get_organization_id), current_user: User = Depends(_manage)):
    return await _detail(db, await quotes_service.get_quote_or_404(db, organization_id=organization_id,
                                                                   quote_id=quote_id))


@router.patch("/{quote_id}", response_model=QuoteDetailResponse)
async def update_quote(quote_id: uuid.UUID, payload: QuoteUpdate, db: AsyncSession = Depends(get_db),
                       organization_id: uuid.UUID = Depends(get_organization_id),
                       current_user: User = Depends(_manage)):
    q = await quotes_service.update_quote(db, organization_id=organization_id, user=current_user, quote_id=quote_id,
                                          changes=payload.model_dump(exclude_unset=True))
    from app.modules.quickbooks.service import enqueue_entity_sync
    await enqueue_entity_sync(db, organization_id=organization_id, entity_type="Quote",
                              local_id=q.id, updated_at=q.updated_at)
    return await _detail(db, q)


@router.post("/{quote_id}/send", response_model=QuoteDetailResponse)
async def send_quote(quote_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                     organization_id: uuid.UUID = Depends(get_organization_id), current_user: User = Depends(_manage)):
    return await _detail(db, await quotes_service.send_quote(db, organization_id=organization_id, user=current_user,
                                                             quote_id=quote_id))


@router.post("/{quote_id}/revise", response_model=QuoteDetailResponse, status_code=201)
async def revise_quote(quote_id: uuid.UUID, db: AsyncSession = Depends(get_db),
                       organization_id: uuid.UUID = Depends(get_organization_id),
                       current_user: User = Depends(_manage)):
    return await _detail(db, await quotes_service.revise_quote(db, organization_id=organization_id,
                                                               user=current_user, quote_id=quote_id))


@router.post("/{quote_id}/link", response_model=QuoteLinkOut)
async def quote_link(quote_id: uuid.UUID, payload: QuoteLinkIn | None = None, db: AsyncSession = Depends(get_db),
                     organization_id: uuid.UUID = Depends(get_organization_id),
                     current_user: User = Depends(_manage)):
    """Enlace para que el cliente la vea, elija, firme y acepte. Cada llamada
    genera uno nuevo y el anterior deja de servir."""
    return await quote_links.create_link(db, organization_id=organization_id, user=current_user, quote_id=quote_id,
                                         email=bool(payload and payload.email))


@router.post("/{quote_id}/accept", response_model=QuoteAcceptResponse)
async def accept_quote(quote_id: uuid.UUID, payload: QuoteAccept | None = None, db: AsyncSession = Depends(get_db),
                       organization_id: uuid.UUID = Depends(get_organization_id),
                       current_user: User = Depends(_manage)):
    from app.modules.field_ops.clock import org_today

    q, factura = await quotes_service.accept_quote(db, organization_id=organization_id, user=current_user,
                                                   quote_id=quote_id, option=payload.option if payload else None)
    from app.modules.quickbooks.service import enqueue_entity_sync
    await enqueue_entity_sync(db, organization_id=organization_id, entity_type="Quote",
                              local_id=q.id, updated_at=q.updated_at)
    await enqueue_entity_sync(db, organization_id=organization_id, entity_type="Invoice",
                              local_id=factura.id, updated_at=factura.updated_at)
    hoy = await org_today(db, organization_id)
    return {"quote": QuoteResponse.model_validate(_quote(q, hoy)), "invoice": invoice_response(factura, hoy)}


@router.post("/{quote_id}/reject", response_model=QuoteDetailResponse)
async def reject_quote(quote_id: uuid.UUID, payload: QuoteReject, db: AsyncSession = Depends(get_db),
                       organization_id: uuid.UUID = Depends(get_organization_id),
                       current_user: User = Depends(_manage)):
    return await _detail(db, await quotes_service.reject_quote(db, organization_id=organization_id,
                                                               user=current_user, quote_id=quote_id,
                                                               reason=payload.reason))


async def _limite_publico(request: Request) -> None:
    ip = request.client.host if request.client else "unknown"
    if await is_rate_limited(f"quote:ip:{ip}", max_attempts=60, window_seconds=60):
        raise HTTPException(status_code=429, detail="Demasiados intentos. Espera un minuto.")


@public_router.get("/{token}")
async def public_quote(token: str, request: Request, db: AsyncSession = Depends(get_db)) -> dict:
    await _limite_publico(request)
    return await quote_links.public_view(db, token[:128])


@public_router.post("/{token}/accept")
async def public_quote_accept(token: str, payload: PublicAccept, request: Request,
                              db: AsyncSession = Depends(get_db)) -> dict:
    await _limite_publico(request)
    return await quote_links.public_accept(db, raw_token=token[:128], option=payload.option,
                                           signer_name=payload.signer_name, signature_base64=payload.signature_base64,
                                           ip_address=request.client.host if request.client else None)


@public_router.post("/{token}/reject")
async def public_quote_reject(token: str, payload: PublicReject, request: Request,
                              db: AsyncSession = Depends(get_db)) -> dict:
    await _limite_publico(request)
    return await quote_links.public_reject(db, raw_token=token[:128], reason=payload.reason)
