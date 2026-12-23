"""Buscador global: una caja en la barra superior que busca en todo lo que la
persona puede ver (Housecall Pro busca en todos los registros; recorrido del
24 oct 2026).

Reglas:

- Un grupo por tipo de registro, y cada grupo solo para quien tiene el permiso
  de la pantalla a la que lleva. Si no lo tiene, el grupo ni se consulta.
- Dentro de cada grupo, el mismo recorte que su listado: el vendedor ve solo
  sus expedientes, el técnico solo sus obras (también las que tuvo o en las que
  fue ayudante) y solo sus salidas de bodega. Esconderlo en la pantalla no
  bastaría: la API es la que decide.
- Siempre con el `organization_id` del token.
- Pocos resultados por grupo (`limit`): es para saltar a algo, no para listar.
  El «Ver todos» de cada grupo abre su listado con el mismo texto.
- `%` y `_` del texto se buscan tal cual (no son comodines).
"""
from __future__ import annotations

import uuid
from typing import Any
from urllib.parse import quote

from sqlalchemy import String, cast, or_, select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_effective_permissions
from app.modules.users.models import User
from app.shared.i18n import N_, t
from app.shared.text_search import contiene, digitos_de_telefono, telefono_contiene

MIN_LENGTH = 2
MAX_LENGTH = 100

# Permisos con los que se entra al buscador: los de cualquiera de sus grupos.
SEARCH_PERMISSIONS = (
    "customers.read",
    "cases.read_own", "cases.read_all",
    "projects.read_all", "projects.read_assigned",
    "invoices.read",
    "quotes.manage",
    "warehouse.read", "warehouse.manage", "warehouse.count",
    "warehouse.request_release", "warehouse.approve_release", "warehouse.deliver",
    "suppliers.manage", "payables.manage", "payables.approve",
    # Inspecciones eléctricas (22 dic 2026): los mismos de su pantalla.
    "dispatch.manage", "cases.review", "checklists.complete", "electrical_inspections.schedule",
    "users.manage",
)

_PROJECT_STATUS = {
    "planning": N_("Por programar"), "scheduled": N_("Programada"), "in_progress": N_("En curso"),
    "completed": N_("Terminada"), "cancelled": N_("Cancelada"),
}


def _patron(texto: str) -> str:
    return "%" + texto.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _like(columna, patron: str):
    """Tal cual: correos, teléfonos, números de documento y códigos."""
    return columna.ilike(patron, escape="\\")


def _like_t(columna, patron: str):
    """Sin importar tildes (22 dic 2026): «lopez» encuentra «López». Para
    nombres, direcciones, títulos y notas; índices en la migración 0086."""
    return contiene(columna, _texto(patron))


def _texto(patron: str) -> str:
    """Lo que se escribió, sin el escape del patrón."""
    return patron[1:-1].replace("\\%", "%").replace("\\_", "_").replace("\\\\", "\\")


def _telefono(columnas, patron: str) -> list:
    """El teléfono por sus números, como lo escriban: «818-403», «(818) 403 3776»."""
    digitos = digitos_de_telefono(_texto(patron))
    return [telefono_contiene(c, digitos) for c in columnas] if digitos else []


def _une(*partes: Any) -> str:
    return " · ".join(str(p) for p in partes if p)


def _direccion(obj) -> str:
    return ", ".join(x for x in (obj.address_street, obj.address_unit, obj.address_city) if x)


def _tiene(perms: set[str], *codigos: str) -> bool:
    return bool(perms & set(codigos))


async def _nombres_clientes(db: AsyncSession, organization_id: uuid.UUID, ids) -> dict:
    from app.modules.crm.models import Customer

    ids = {i for i in ids if i}
    if not ids:
        return {}
    filas = await db.execute(select(Customer.id, Customer.legal_name).where(
        Customer.organization_id == organization_id, Customer.id.in_(ids)))
    return dict(filas.all())


def _clientes_que_coinciden(organization_id: uuid.UUID, patron: str):
    from app.modules.crm.models import Customer

    # Por nombre o por teléfono (22 dic 2026): buscar el celular del cliente
    # trae también sus expedientes, obras, facturas y cotizaciones.
    return select(Customer.id).where(Customer.organization_id == organization_id, or_(
        _like_t(Customer.legal_name, patron),
        *_telefono((Customer.main_phone, cast(Customer.extra_phones, String)), patron)))


# ---------------------------------------------------------------------------
# Un buscador por grupo. Cada uno devuelve la lista de resultados ya armada.
# ---------------------------------------------------------------------------

async def _customers(db, org, user, perms, patron, limit):
    from app.modules.crm.models import Customer

    # Todo por índice (22 dic 2026, migración 0086), para que la base no recorra
    # todos los clientes: nombre sin tildes, correos y teléfono por sus números.
    condiciones = [_like_t(Customer.legal_name, patron), _like(Customer.email, patron),
                   # Correos y teléfonos adicionales (17 dic 2026).
                   _like(cast(Customer.extra_emails, String), patron)]
    telefono = _telefono((Customer.main_phone, cast(Customer.extra_phones, String)), patron)
    if telefono:
        condiciones += telefono
    elif any(c.isdigit() for c in _texto(patron)):
        # Pocos números («555»): el teléfono tal cual, sin índice.
        condiciones += [_like(Customer.main_phone, patron), _like(cast(Customer.extra_phones, String), patron)]
    filas = (await db.execute(
        select(Customer).where(Customer.organization_id == org, or_(*condiciones))
        .order_by(Customer.legal_name).limit(limit))).scalars().all()
    return [{"id": str(c.id), "title": c.legal_name, "subtitle": _une(c.main_phone, c.email),
             "url": f"/customers/{c.id}"} for c in filas]


async def _cases(db, org, user, perms, patron, limit):
    from app.modules.cases import stages
    from app.modules.cases.models import Case

    # Por texto y por cliente, cada uno con su índice y después unidos: en un
    # solo OR la base recorrería todos los expedientes (22 dic 2026).
    de_la_empresa = select(Case.id).where(Case.organization_id == org)
    ids = union(
        de_la_empresa.where(or_(_like(Case.case_number, patron), _like_t(Case.address_street, patron),
                                _like_t(Case.address_city, patron))),
        de_la_empresa.where(Case.customer_id.in_(_clientes_que_coinciden(org, patron))))
    stmt = select(Case).where(Case.organization_id == org, Case.id.in_(ids))
    # El mismo recorte que el tablero: sin `cases.read_all`, solo los propios.
    if "cases.read_all" not in perms:
        stmt = stmt.where(Case.assigned_salesperson_id == user.id)
    filas = (await db.execute(stmt.order_by(Case.updated_at.desc(), Case.id.desc()).limit(limit))).scalars().all()
    clientes = await _nombres_clientes(db, org, [c.customer_id for c in filas])
    # Como en el tablero: quien revisa abre la revisión; el vendedor, su formulario.
    revisa = _tiene(perms, "cases.review", "cases.approve")
    return [{"id": str(c.id), "title": _une(c.case_number, clientes.get(c.customer_id)) or t("Expediente"),
             "subtitle": _une(stages.stage_label(c.stage_code), _direccion(c)),
             "url": f"/cases/{c.id}/review" if revisa and c.stage_code != "new_prospect" else f"/cases/{c.id}/form"}
            for c in filas]


async def _projects(db, org, user, perms, patron, limit):
    from app.modules.field_ops.access import scope_projects_stmt
    from app.modules.field_ops.models import Project

    stmt = select(Project).where(Project.organization_id == org,
                                 or_(_like_t(Project.title, patron), _like_t(Project.address_street, patron),
                                     _like_t(Project.address_city, patron),
                                     Project.customer_id.in_(_clientes_que_coinciden(org, patron))))
    stmt = scope_projects_stmt(stmt, user)
    filas = (await db.execute(stmt.order_by(Project.updated_at.desc(), Project.id.desc()).limit(limit))).scalars().all()
    estado = lambda p: t(_PROJECT_STATUS.get(getattr(p.status, "value", p.status), str(p.status)))  # noqa: E731
    return [{"id": str(p.id), "title": p.title, "subtitle": _une(estado(p), _direccion(p)),
             "url": f"/projects/{p.id}"} for p in filas]


async def _invoices(db, org, user, perms, patron, limit):
    from app.modules.billing.models import Invoice

    filas = (await db.execute(
        select(Invoice).where(Invoice.organization_id == org,
                              or_(_like(Invoice.invoice_number, patron),
                                  Invoice.customer_id.in_(_clientes_que_coinciden(org, patron))))
        .order_by(Invoice.created_at.desc()).limit(limit))).scalars().all()
    clientes = await _nombres_clientes(db, org, [i.customer_id for i in filas])
    salida = []
    for i in filas:
        a_quien = (i.funder_program or "Programa") if i.kind == "rebate" else "Trabajo particular"
        # La de un programa se trabaja desde su cobro; la particular, en Facturas.
        url = (f"/invoices/claims/{i.claim_id}" if i.claim_id
               else f"/invoices?tab=invoices&q={quote(i.invoice_number)}")
        salida.append({"id": str(i.id), "title": _une(i.invoice_number, clientes.get(i.customer_id)),
                       "subtitle": _une(a_quien, t("Borrador") if i.document_status == "draft" else None), "url": url})
    return salida


async def _quotes(db, org, user, perms, patron, limit):
    from app.modules.billing.models import Quote

    # Cada cotización tiene varias versiones con el mismo número: se muestra la última.
    filas = (await db.execute(
        select(Quote).where(Quote.organization_id == org,
                            or_(_like(Quote.quote_number, patron), _like_t(Quote.title, patron),
                                Quote.customer_id.in_(_clientes_que_coinciden(org, patron))))
        .order_by(Quote.created_at.desc(), Quote.version.desc()).limit(limit * 5))).scalars().all()
    ultimas: dict[str, Any] = {}
    for q in filas:
        if q.quote_number not in ultimas or q.version > ultimas[q.quote_number].version:
            ultimas[q.quote_number] = q
    elegidas = list(ultimas.values())[:limit]
    clientes = await _nombres_clientes(db, org, [q.customer_id for q in elegidas])
    return [{"id": str(q.id), "title": _une(q.quote_number, clientes.get(q.customer_id)),
             "subtitle": _une(q.title, t("versión {n}", n=q.version) if q.version > 1 else None),
             "url": f"/invoices/quotes/{q.id}"} for q in elegidas]


async def _items(db, org, user, perms, patron, limit):
    from app.modules.warehouse.models import WarehouseItem

    filas = (await db.execute(
        select(WarehouseItem).where(WarehouseItem.organization_id == org, WarehouseItem.active.is_(True),
                                    or_(_like_t(WarehouseItem.name, patron), _like(WarehouseItem.sku, patron),
                                        _like(WarehouseItem.manufacturer_part, patron),
                                        _like_t(WarehouseItem.brand, patron)))
        .order_by(WarehouseItem.name).limit(limit))).scalars().all()
    return [{"id": str(i.id), "title": i.name, "subtitle": _une(i.sku, i.manufacturer_part, i.brand),
             "url": f"/warehouse/items?q={quote(i.sku or i.name)}"} for i in filas]


_ALL_RELEASES = {"warehouse.read", "warehouse.manage", "warehouse.approve_release", "warehouse.deliver"}


async def _releases(db, org, user, perms, patron, limit):
    from app.modules.field_ops.models import Project
    from app.modules.warehouse.catalogs import lbl
    from app.modules.warehouse.catalogs import RELEASE_STATUSES
    from app.modules.warehouse.models import WarehouseReleaseOrder as Orden

    obras = select(Project.id).where(Project.organization_id == org, _like_t(Project.title, patron))
    stmt = select(Orden).where(Orden.organization_id == org,
                               or_(_like(Orden.number, patron), _like_t(Orden.note, patron),
                                   Orden.project_id.in_(obras)))
    # Como en Salidas: quien no ve todas, solo las que pidió o son para él.
    if not (perms & _ALL_RELEASES):
        stmt = stmt.where(or_(Orden.requested_by_user_id == user.id, Orden.technician_user_id == user.id))
    filas = (await db.execute(stmt.order_by(Orden.created_at.desc()).limit(limit))).scalars().all()
    titulos = {}
    ids = {o.project_id for o in filas if o.project_id}
    if ids:
        titulos = dict((await db.execute(select(Project.id, Project.title).where(Project.id.in_(ids)))).all())
    return [{"id": str(o.id), "title": o.number or "Salida sin número",
             "subtitle": _une(lbl(RELEASE_STATUSES, o.status, o.status), titulos.get(o.project_id)),
             "url": f"/warehouse/releases?q={quote(o.number)}" if o.number else "/warehouse/releases"}
            for o in filas]


async def _electrical_inspections(db, org, user, perms, patron, limit):
    """Inspecciones eléctricas (22 dic 2026, pedido de Mariana), con el mismo
    recorte que su pantalla: el técnico solo las suyas."""
    from app.modules.crm.models import Customer
    from app.modules.field_ops import electrical

    # `inspections_stmt` busca por palabras; aquí llega el patrón ya armado.
    texto = _texto(patron)
    stmt = electrical.inspections_stmt(organization_id=org, user=user, q=texto)
    filas = (await db.execute(stmt.limit(limit))).all()
    ids = {c.customer_id for _, c in filas if c and c.customer_id}
    clientes = dict((await db.execute(select(Customer.id, Customer.legal_name).where(
        Customer.organization_id == org, Customer.id.in_(ids)))).all()) if ids else {}
    salida = []
    for i, c in filas:
        direccion = _direccion(c) if c else (i.independent_address or "")
        clave = (c.case_number if c else None) or i.independent_label or i.independent_address or ""
        salida.append({
            "id": str(i.id),
            "title": (clientes.get(c.customer_id) if c else None) or i.independent_label or (c.case_number if c else None)
            or t("Inspección eléctrica"),
            "subtitle": _une(t(electrical.STATUS.get(i.status, i.status)), i.scheduled_date.isoformat(), direccion),
            "url": f"/electrical-inspections?status=all&q={quote(clave)}"})
    return salida


async def _suppliers(db, org, user, perms, patron, limit):
    from app.modules.finance.models import Supplier

    filas = (await db.execute(
        select(Supplier).where(Supplier.organization_id == org,
                               or_(_like_t(Supplier.name, patron), _like_t(Supplier.legal_name, patron),
                                   _like_t(Supplier.contact_name, patron)))
        .order_by(Supplier.name).limit(limit))).scalars().all()
    return [{"id": str(s.id), "title": s.name, "subtitle": _une(s.contact_name, s.phone),
             "url": f"/payables?tab=suppliers&q={quote(s.name)}"} for s in filas]


async def _users(db, org, user, perms, patron, limit):
    filas = (await db.execute(
        select(User).where(User.organization_id == org,
                           or_(_like_t(User.full_name, patron), _like(User.email_display, patron)))
        .order_by(User.full_name).limit(limit))).scalars().all()
    return [{"id": str(u.id), "title": u.full_name, "subtitle": u.email_display,
             "url": f"/users?q={quote(u.email_display)}"} for u in filas]


# (clave, título, permisos que abren el grupo, buscador, «Ver todos» con {q})
GROUPS = (
    ("customers", N_("Clientes"), ("customers.read",), _customers, "/customers?q={q}"),
    ("cases", N_("Expedientes"), ("cases.read_own", "cases.read_all"), _cases, "/cases?q={q}"),
    ("projects", N_("Obras"), ("projects.read_all", "projects.read_assigned"), _projects, "/projects?q={q}"),
    ("invoices", N_("Facturas"), ("invoices.read",), _invoices, "/invoices?tab=invoices&q={q}"),
    ("quotes", N_("Cotizaciones"), ("quotes.manage",), _quotes, "/invoices?tab=quotes"),
    ("items", N_("Artículos de bodega"), ("warehouse.read", "warehouse.manage", "warehouse.count"), _items,
     "/warehouse/items?q={q}"),
    ("releases", N_("Salidas de bodega"), ("warehouse.read", "warehouse.manage", "warehouse.request_release",
                                       "warehouse.approve_release", "warehouse.deliver"), _releases,
     "/warehouse/releases?q={q}"),
    ("electrical_inspections", N_("Inspecciones eléctricas"),
     ("dispatch.manage", "cases.review", "cases.read_all", "checklists.complete", "electrical_inspections.schedule"),
     _electrical_inspections, "/electrical-inspections?status=all&q={q}"),
    ("suppliers", N_("Proveedores"), ("suppliers.manage", "payables.manage", "payables.approve"), _suppliers,
     "/payables?tab=suppliers&q={q}"),
    ("users", N_("Usuarios"), ("users.manage",), _users, "/users?q={q}"),
)


async def search(db: AsyncSession, *, organization_id: uuid.UUID, user: User, q: str, limit: int = 5) -> dict:
    texto = " ".join((q or "").split())[:MAX_LENGTH]
    if len(texto) < MIN_LENGTH:
        return {"q": texto, "groups": []}
    perms = get_effective_permissions(user)
    patron = _patron(texto)

    grupos = []
    for clave, titulo, permisos, buscar, ver_todos in GROUPS:
        if not _tiene(perms, *permisos):
            continue
        resultados = await buscar(db, organization_id, user, perms, patron, limit)
        if resultados:
            grupos.append({"key": clave, "label": t(titulo), "results": resultados,
                           "more_url": ver_todos.format(q=quote(texto))})
    return {"q": texto, "groups": grupos}
