"""Tablero de despacho (como el «Dispatch» de Housecall Pro): una fila por
técnico y una columna por día, con sus obras y su turno de la malla, más la
bandeja de obras sin agendar.

Solo lee. Mover o asignar una obra usa la ruta de siempre
(`PATCH /projects/{id}/schedule`), con sus reglas: el técnico debe poder
instalar, las salidas de bodega siguen al técnico y un horario que se cruza con
otra obra pide confirmación. Las obras que chocan salen con `conflict`.
"""
import uuid
from collections import defaultdict, namedtuple
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.field_ops.clock import org_today
from app.modules.field_ops.installation import CLOSED_STATUSES, days_late, list_installers
from app.modules.field_ops.models import Project, ProjectStatus
from app.modules.users.models import User
from app.shared.datetime_utils import as_utc
from app.shared.errors import InvalidInputError

MAX_DAYS = 31
_Fila = namedtuple("_Fila", "id full_name")
MAX_UNSCHEDULED = 200


def _job(p: Project, case, hoy: date, *, role: str = "lead") -> dict:
    return {"project_id": str(p.id), "title": p.title, "status": p.status.value if hasattr(p.status, "value")
            else str(p.status), "scheduled_date": p.scheduled_date.isoformat() if p.scheduled_date else None,
            "technician_id": str(p.primary_technician_user_id) if p.primary_technician_user_id else None,
            "helper_ids": [str(u) for u in p.helper_user_ids],
            "crew": [{"user_id": str(m["user_id"]), "name": m["name"]} for m in p.crew_members],
            # «lead» en la fila del responsable; «helper» en la de cada técnico del equipo.
            "role": role,
            "start_time": p.scheduled_start_time.strftime("%H:%M") if p.scheduled_start_time else None,
            "end_time": p.scheduled_end_time.strftime("%H:%M") if p.scheduled_end_time else None,
            "conflict": False,
            "address": ", ".join(x for x in (p.address_street, p.address_unit, p.address_city) if x) or None,
            "case_number": case.case_number if case else None, "days_late": days_late(p, hoy)}


def mark_conflicts(obras: list[dict]) -> None:
    """Marca `conflict` en las obras de una misma persona y día cuyo horario se
    cruza. Las de «Todo el día» (sin hora) no chocan con nada."""
    con_hora = [j for j in obras if j.get("start_time") and j.get("end_time")]
    for i, a in enumerate(con_hora):
        for b in con_hora[i + 1:]:
            if a["start_time"] < b["end_time"] and b["start_time"] < a["end_time"]:
                a["conflict"] = b["conflict"] = True


async def board(db: AsyncSession, *, organization_id, date_from: date, date_to: date) -> dict:
    from app.modules.attendance.models import WorkShift
    from app.modules.cases.models import Case

    if date_to < date_from:
        raise InvalidInputError("La fecha final es anterior a la inicial.", code="agenda_range_inverted")
    if (date_to - date_from).days >= MAX_DAYS:
        raise InvalidInputError("El tablero se ve en rangos de hasta {max_days} días.", code="agenda_range_too_long",
                               params={"max_days": MAX_DAYS})
    hoy = await org_today(db, organization_id)
    dias = [date_from + timedelta(days=i) for i in range((date_to - date_from).days + 1)]
    tecnicos = await list_installers(db, organization_id=organization_id)

    agendadas = (await db.execute(select(Project, Case).outerjoin(Case, Case.id == Project.case_id).where(
        Project.organization_id == organization_id, Project.scheduled_date >= date_from,
        Project.scheduled_date <= date_to, Project.status != ProjectStatus.cancelled)
        .order_by(Project.scheduled_date, Project.created_at))).all()
    por_tecnico: dict = defaultdict(lambda: defaultdict(list))
    for p, case in agendadas:
        clave = str(p.primary_technician_user_id) if p.primary_technician_user_id else "none"
        por_tecnico[clave][p.scheduled_date.isoformat()].append(_job(p, case, hoy))
        # Como en Housecall Pro: la obra sale también en la fila de cada técnico del equipo.
        for ayudante in p.helper_user_ids:
            por_tecnico[str(ayudante)][p.scheduled_date.isoformat()].append(_job(p, case, hoy, role="helper"))

    for dias_tecnico in por_tecnico.values():
        for obras in dias_tecnico.values():
            mark_conflicts(obras)
            obras.sort(key=lambda j: (j["start_time"] is not None, j["start_time"] or ""))

    turnos: dict = defaultdict(lambda: defaultdict(list))
    for t in (await db.execute(select(WorkShift).where(
            WorkShift.organization_id == organization_id, WorkShift.shift_date >= date_from,
            WorkShift.shift_date <= date_to, WorkShift.status == "scheduled"))).scalars().all():
        turnos[str(t.user_id)][t.shift_date.isoformat()].append(
            {"starts_at": as_utc(t.starts_at).isoformat(), "ends_at": as_utc(t.ends_at).isoformat()})

    sin_agendar = (await db.execute(select(Project, Case).outerjoin(Case, Case.id == Project.case_id).where(
        Project.organization_id == organization_id, Project.status.not_in(CLOSED_STATUSES),
        (Project.scheduled_date.is_(None)) | (Project.primary_technician_user_id.is_(None)))
        .order_by(Project.created_at).limit(MAX_UNSCHEDULED))).all()

    # Quien no sale en la lista de técnicos (un Administrador) pero ya tiene
    # obras en la semana conserva su fila: si no, esas obras desaparecerían.
    vistos = {str(u.id) for u in tecnicos}
    otros = [k for k in por_tecnico if k != "none" and k not in vistos]
    if otros:
        nombres = dict((await db.execute(select(User.id, User.full_name).where(
            User.organization_id == organization_id, User.id.in_([uuid.UUID(k) for k in otros])))).all())
        tecnicos = sorted([*tecnicos, *[_Fila(uuid.UUID(k), nombres.get(uuid.UUID(k), "—")) for k in otros]],
                          key=lambda u: (u.full_name or "").lower())
    filas = [{"id": str(u.id), "name": u.full_name, "jobs": dict(por_tecnico.get(str(u.id), {})),
              "shifts": dict(turnos.get(str(u.id), {}))} for u in tecnicos]
    return {"days": [d.isoformat() for d in dias], "today": hoy.isoformat(), "technicians": filas,
            "unassigned_in_range": dict(por_tecnico.get("none", {})),
            "unscheduled": [_job(p, case, hoy) for p, case in sin_agendar]}
