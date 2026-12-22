"""Guardas del tramo de campo en el motor de etapas (spec §7).

Protegen el camino manual (`POST /cases/{id}/transition`, que usa
Administración): nadie puede pasar un expediente a una etapa de campo si el
hecho que la respalda no está registrado. Los comandos de campo pasan por las
mismas guardas, así que las dos vías dicen lo mismo.

Se registran en `case_hooks.register()`. Todas son `async` porque consultan la
base (COD-08).
"""
from app.core.config import get_settings
from app.modules.field_ops.case_flow import project_for_case
from app.modules.field_ops.clock import org_today
from app.modules.field_ops.permits import permit_state
from app.shared.errors import InvalidInputError
from app.shared.i18n import N_


async def guard_has_permit(*, db, case, actor_id, reason):
    project = await project_for_case(db, case)
    # El registro viejo (cualquiera, como antes) o un documento del permiso (20 dic 2026).
    if not (await permit_state(db, project, await org_today(db, case.organization_id)))["has_any"]:
        raise InvalidInputError(
            "Sube el permiso radicado antes de pasar a «Permiso en trámite».",
            code="permit_missing",
        )


async def guard_permits_cleared(*, db, case, actor_id, reason):
    project = await project_for_case(db, case)
    if not (await permit_state(db, project, await org_today(db, case.organization_id)))["allows_install"]:
        # Con PERMIT_FILED_ALLOWS_INSTALL basta el radicado (spec 2026-10-16).
        requisito = (N_("radicados o aprobados y vigentes") if get_settings().PERMIT_FILED_ALLOWS_INSTALL
                     else N_("aprobados y vigentes"))
        raise InvalidInputError(
            "Todos los permisos deben estar {requisito}, o marcados como no "
            "requeridos, antes de pasar a «Listo para instalar».",
            code="permits_not_cleared", params={"requisito": requisito},
        )


async def guard_permit_approved_to_close(*, db, case, actor_id, reason):
    """No se cierra un expediente con obra sin el permiso municipal aprobado
    (cliente, 5 nov 2026): se instala y se cobra con el permiso radicado o en
    trámite, pero el cierre lo exige. Si la obra se canceló, o nunca llegó a
    tener permiso ni a instalarse, el cierre administrativo pasa."""
    from sqlalchemy import select

    from app.modules.field_ops.models import Project, ProjectStatus

    project = (await db.execute(select(Project).where(
        Project.case_id == case.id, Project.organization_id == case.organization_id))).scalar_one_or_none()
    if project is None or project.status == ProjectStatus.cancelled:
        return
    estado = await permit_state(db, project, await org_today(db, case.organization_id))
    if not estado["has_any"] and project.status != ProjectStatus.completed:
        return
    # Aprobado = el permiso firmado por el inspector, o el registro viejo aprobado (20 dic 2026).
    if not estado["approved"]:
        raise InvalidInputError(
            "No se puede cerrar el expediente: falta el permiso firmado por el inspector. "
            "Súbelo en el paso «Permiso municipal» de la obra.",
            code="permit_required_to_close",
        )


async def guard_installation_complete(*, db, case, actor_id, reason):
    from app.modules.field_ops.installation import installation_gaps

    project = await project_for_case(db, case)
    faltan = await installation_gaps(db, project=project)
    if faltan:
        raise InvalidInputError(
            "No se puede pasar a «Instalado». Falta: {faltan}.",
            code="installation_incomplete", params={"faltan": "; ".join(faltan)},
        )


async def guard_inspection_scheduled(*, db, case, actor_id, reason):
    from app.modules.field_ops.inspections import latest_result

    project = await project_for_case(db, case)
    if await latest_result(db, project.id) != "pending":
        raise InvalidInputError(
            "Agenda la inspección municipal antes de pasar a «Inspección pendiente».",
            code="inspection_not_scheduled",
        )


async def guard_technician_info_confirmed(*, db, case, actor_id, reason):
    """Entrada a cobro (módulo 6, spec D6.5): la información técnica tiene que
    estar recibida y confirmada por Administración. La inspección dejó de ser
    regla fija: es un requisito del cobro de cada programa (TECH puede ir solo
    con el número de permiso)."""
    project = await project_for_case(db, case)
    if not project.technician_info_confirmed:
        raise InvalidInputError(
            "Falta que Administración confirme la información técnica del acta antes de pasar a cobro.",
            code="technician_info_not_confirmed",
        )


async def guard_inspection_passed(*, db, case, actor_id, reason):
    from app.modules.field_ops.inspections import latest_result

    project = await project_for_case(db, case)
    if await latest_result(db, project.id) != "passed":
        raise InvalidInputError(
            "La inspección municipal debe estar aprobada antes de pasar a cobro.",
            code="inspection_not_passed",
        )


async def guard_inspection_failed(*, db, case, actor_id, reason):
    from app.modules.field_ops.inspections import latest_result

    project = await project_for_case(db, case)
    if await latest_result(db, project.id) != "failed":
        raise InvalidInputError(
            "Solo una inspección fallida devuelve el expediente a «Listo para instalar».",
            code="inspection_not_failed",
        )
