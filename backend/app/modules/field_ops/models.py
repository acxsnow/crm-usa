import enum
import uuid
from datetime import date, datetime, time, timezone
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, OrgScopedMixin, TimestampMixin, UUIDPKMixin
from app.db.types import GUID
from app.modules.crm.models import PropertyAddressMixin

# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------

class ProjectStatus(str, enum.Enum):
    planning = "planning"
    scheduled = "scheduled"
    in_progress = "in_progress"
    completed = "completed"
    cancelled = "cancelled"


class TaskStatus(str, enum.Enum):
    pending = "pending"
    in_progress = "in_progress"
    done = "done"


# ---------------------------------------------------------------------------
# Project (one per property/space — confirmed domain model)
# ---------------------------------------------------------------------------

class Project(UUIDPKMixin, TimestampMixin, OrgScopedMixin, PropertyAddressMixin, Base):
    __tablename__ = "projects"

    customer_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # El expediente del que nace el proyecto. Reemplazó a `opportunity_id`, que
    # se retiró junto con el modelo anterior.
    case_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("cases.id"), index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    project_type: Mapped[str | None] = mapped_column(String(100))
    status: Mapped[ProjectStatus] = mapped_column(
        Enum(ProjectStatus, name="project_status"), default=ProjectStatus.planning, nullable=False
    )
    scheduled_date: Mapped[date | None] = mapped_column(Date)
    # «Vence el» del permiso (opcional, 20 dic 2026): el permiso ya no se
    # registra a mano, se lleva con documentos; esta fecha solo alimenta el aviso.
    permit_expires_on: Mapped[date | None] = mapped_column(Date)
    # Horario de la visita (1 dic 2026, como en Housecall Pro). Sin hora la obra
    # es «Todo el día» y no se cuenta como choque con otra (`schedule_conflicts`).
    scheduled_start_time: Mapped[time | None] = mapped_column(Time)
    scheduled_end_time: Mapped[time | None] = mapped_column(Time)
    completed_date: Mapped[date | None] = mapped_column(Date)
    primary_technician_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)
    notes: Mapped[str | None] = mapped_column(Text)
    # Alcance del trabajo (14 dic 2026): texto libre que Administración y el
    # técnico editan; se ve en el acta.
    scope_of_work: Mapped[str | None] = mapped_column(Text)
    # Notas internas para el técnico (14 dic 2026): las escribe y edita el equipo
    # (técnico y Administración); NUNCA salen en el acta/PDF ni las ve el cliente.
    technician_notes: Mapped[str | None] = mapped_column(Text)
    # Condiciones de ESTA casa que vuelven obligatorios ciertos ítems del
    # checklist (catálogo `INSTALLATION_CONDITIONS`, requerimientos §8.3).
    installation_conditions: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    # «Guardar equipos instalados»: el técnico da por terminada la lista. Agregar
    # o quitar un equipo lo deshace (spec 2026-10-18-guardar-equipos-y-avisos).
    equipment_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    equipment_confirmed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    # Visitas fallidas y cancelación (D-001, `visits.py`). El contador vive aquí
    # para no contar filas en cada listado; el detalle está en
    # `project_visit_attempts`. `extra_visits_authorized` son los intentos que
    # Administración autorizó por encima del límite de la organización.
    failed_visits_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    extra_visits_authorized: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    cancel_reason: Mapped[str | None] = mapped_column(Text)

    # Solo lectura: la etapa del expediente viaja con el proyecto porque el
    # técnico no puede leer expedientes (`cases.*`) y aun así necesita saber si
    # su orden está liberada o volvió por inspección fallida. `selectin` para
    # que la sesión asíncrona no intente una carga perezosa al serializar.
    case: Mapped["Case | None"] = relationship("Case", lazy="selectin", viewonly=True)

    # El nombre del cliente encabeza la obra en el listado (pedido de
    # Administración, 3 dic 2026): es como la reconocen, no por el número.
    customer: Mapped["Customer"] = relationship("Customer", lazy="selectin", viewonly=True)

    # Historial de confirmaciones y devoluciones del acta (módulo 6, D6.6).
    reviews: Mapped[list["ProjectReview"]] = relationship(
        "ProjectReview", lazy="selectin", order_by="ProjectReview.created_at", viewonly=True
    )

    # Los técnicos que van con el responsable, asignados al liberar la orden
    # (como en Housecall Pro, 1 dic 2026). `selectin`: `can_work` los consulta
    # sin ir a la base.
    crew: Mapped[list["ProjectCrewMember"]] = relationship(
        "ProjectCrewMember", lazy="selectin", viewonly=True
    )

    # Las cotizaciones de la obra: la que la hizo nacer (trabajo particular)
    # le da su identificador cuando no hay expediente (1 dic 2026).
    quotes: Mapped[list["Quote"]] = relationship(
        "Quote", primaryjoin="Quote.project_id == Project.id", foreign_keys="Quote.project_id",
        lazy="selectin", viewonly=True, order_by="Quote.created_at",
    )

    @property
    def helper_user_ids(self) -> list[uuid.UUID]:
        return [m.user_id for m in self.crew]

    @property
    def crew_members(self) -> list[dict]:
        return sorted(({"user_id": m.user_id, "name": m.user.full_name if m.user else None} for m in self.crew),
                      key=lambda x: x["name"] or "")

    @property
    def technician_info_confirmed(self) -> bool:
        """Confirmada si lo último que pasó con el acta fue una confirmación.
        Una devolución o una reapertura (inspección fallida) la invalidan."""
        return bool(self.reviews) and self.reviews[-1].action == "confirmed"

    @property
    def returned_reason(self) -> str | None:
        ultima = self.reviews[-1] if self.reviews else None
        return ultima.reason if ultima and ultima.action in ("returned", "reopened") else None

    @property
    def case_number(self) -> str | None:
        return self.case.case_number if self.case else None

    @property
    def customer_name(self) -> str | None:
        return self.customer.legal_name if self.customer else None

    @property
    def _source_quote(self):
        aceptadas = [q for q in self.quotes if q.status == "accepted"]
        return (aceptadas or self.quotes or [None])[0]

    @property
    def quote_id(self) -> uuid.UUID | None:
        q = self._source_quote
        return q.id if q else None

    @property
    def quote_number(self) -> str | None:
        q = self._source_quote
        return q.quote_number if q else None

    @property
    def case_stage_code(self) -> str | None:
        return self.case.stage_code if self.case else None

    @property
    def case_stage_label(self) -> str | None:
        return self.case.stage_label if self.case else None

    @property
    def case_substatus_code(self) -> str | None:
        return self.case.substatus_code if self.case else None


class ProjectTechnicianAssignment(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Quién fue el técnico responsable de la obra y desde cuándo hasta cuándo.

    El personal rota: si la obra sigue y el administrador cambia el técnico (con
    la misma «Orden liberada»), el nuevo sigue donde el otro terminó. El anterior
    no pierde la obra: la sigue viendo en solo lectura, y eso sale de aquí.
    `ended_on` nulo = es el responsable de hoy.
    """

    __tablename__ = "project_technician_assignments"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    technician_user_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("users.id"), nullable=False,
                                                          index=True)
    started_on: Mapped[date] = mapped_column(Date, nullable=False)
    ended_on: Mapped[date | None] = mapped_column(Date)
    assigned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))


class ProjectCrewMember(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Un técnico más asignado a la obra, además del responsable (cliente,
    1 dic 2026, «como Housecall Pro»). Se elige al liberar la orden: la obra le
    sale en su agenda, su calendario y su fila del despacho, y la trabaja igual
    que el responsable. Lo que pasó cada día sigue en el diario (ayudantes de
    la jornada)."""

    __tablename__ = "project_crew_members"
    __table_args__ = (UniqueConstraint("project_id", "user_id", name="uq_project_crew_member"),)

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("users.id"), nullable=False, index=True)
    assigned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))
    user: Mapped["User"] = relationship("User", lazy="selectin", viewonly=True, foreign_keys=[user_id])


# ---------------------------------------------------------------------------
# Checklists — template (org-configurable) and per-project snapshot
# ---------------------------------------------------------------------------

class ChecklistTemplate(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "checklist_templates"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    project_type: Mapped[str | None] = mapped_column(String(100))
    # La plantilla de un programa concreto. Nula = la plantilla por defecto de
    # la organización, que se usa cuando el programa no tiene la suya.
    program_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("programs.id", ondelete="SET NULL"), index=True
    )

    items: Mapped[list["ChecklistTemplateItem"]] = relationship(
        "ChecklistTemplateItem", back_populates="template", cascade="all, delete-orphan",
        order_by="ChecklistTemplateItem.sort_order", lazy="selectin",
    )


class ChecklistTemplateItem(UUIDPKMixin, Base):
    __tablename__ = "checklist_template_items"

    template_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("checklist_templates.id", ondelete="CASCADE"), nullable=False, index=True
    )
    label: Mapped[str] = mapped_column(String(500), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_required: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    requires_evidence: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    section: Mapped[str | None] = mapped_column(String(120))
    # Qué foto exige el ítem (catálogo `EVIDENCE_CATEGORIES`).
    evidence_category: Mapped[str | None] = mapped_column(String(40))
    # Solo es obligatorio si esta condición aplica a la instalación.
    condition_code: Mapped[str | None] = mapped_column(String(40))
    allows_not_applicable: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    template: Mapped["ChecklistTemplate"] = relationship("ChecklistTemplate", back_populates="items")


class ProjectChecklistItem(UUIDPKMixin, TimestampMixin, Base):
    """A snapshot copy of a template item at the moment it was applied to a
    project — later template edits must never mutate an in-progress project's
    checklist (spec 17 phase 3)."""

    __tablename__ = "project_checklist_items"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_template_item_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    label: Mapped[str] = mapped_column(String(500), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_required: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    requires_evidence: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    section: Mapped[str | None] = mapped_column(String(120))
    evidence_category: Mapped[str | None] = mapped_column(String(40))
    condition_code: Mapped[str | None] = mapped_column(String(40))
    allows_not_applicable: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_complete: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    # "No aplica" siempre con motivo: si el equipo no existe se deja constancia,
    # no se deja el ítem en blanco (requerimientos §8.3).
    not_applicable: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    not_applicable_reason: Mapped[str | None] = mapped_column(Text)
    # Observación libre del técnico en la línea (1 dic 2026): por ejemplo, la
    # distribución real de la casa si no coincide con lo que dijo el vendedor.
    note: Mapped[str | None] = mapped_column(Text)

    def counts_as_required(self, conditions: list[str]) -> bool:
        """Si este ítem bloquea el cierre de ESTA instalación."""
        if not self.is_required:
            return False
        return self.condition_code is None or self.condition_code in conditions

    @property
    def is_resolved(self) -> bool:
        return bool(self.is_complete or self.not_applicable)


# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------

class Task(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "field_tasks"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    status: Mapped[TaskStatus] = mapped_column(Enum(TaskStatus, name="task_status"), default=TaskStatus.pending, nullable=False)
    assigned_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)
    due_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    @property
    def is_overdue(self) -> bool:
        """Derived, not stored: unlike Invoice, TaskStatus has no separate
        "overdue" state to transition into (pending/in_progress/done cover
        the whole lifecycle), so this is computed on every read instead —
        same lazy-evaluation approach as Invoice._refresh_overdue_status,
        just without a status mutation to persist."""
        if self.status == TaskStatus.done or not self.due_date:
            return False
        from app.shared.datetime_utils import as_utc

        return as_utc(self.due_date) < datetime.now(timezone.utc)


class TaskComment(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "task_comments"

    task_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("field_tasks.id", ondelete="CASCADE"), nullable=False, index=True)
    author_user_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)


# ---------------------------------------------------------------------------
# Evidence — photos/videos. Confirmed requirement: GPS is captured whenever
# the browser allows it, and burned as a VISIBLE watermark into the image
# (not just stored as metadata) — see watermark.py.
# ---------------------------------------------------------------------------

class Evidence(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "evidence"

    project_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    task_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("field_tasks.id"), index=True)
    checklist_item_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("project_checklist_items.id"))
    # Código del catálogo `EVIDENCE_CATEGORIES`. Texto y no enum de Postgres:
    # agregar una categoría no debe exigir una migración.
    category: Mapped[str] = mapped_column(String(40), default="additional_photo", nullable=False)
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)  # storage-relative path
    original_filename: Mapped[str | None] = mapped_column(String(255))
    # Nombre que le pone el usuario en la app (migración 0081). Vacío: se
    # muestra el original. Solo cambia lo que se ve, nunca el archivo.
    display_name: Mapped[str | None] = mapped_column(String(255))
    mime_type: Mapped[str | None] = mapped_column(String(100))
    size_bytes: Mapped[int | None] = mapped_column(Integer)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    watermarked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    uploaded_by_user_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------------------------------------------------------------------------
# Attestation — digital signature capture (technician + customer), embedded
# into the generated attestation PDF. Confirmed requirement: replaces the
# paper signature sections on the current forms; must be app-signed, not a
# scanned/uploaded signature image of a paper form.
# ---------------------------------------------------------------------------

class Attestation(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "attestations"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, unique=True, index=True
    )
    technician_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    technician_signature_path: Mapped[str | None] = mapped_column(String(500))
    technician_signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    customer_name: Mapped[str | None] = mapped_column(String(255))
    customer_signature_path: Mapped[str | None] = mapped_column(String(500))
    customer_signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    pdf_path: Mapped[str | None] = mapped_column(String(500))
    generated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    @property
    def is_fully_signed(self) -> bool:
        return bool(self.technician_signed_at and self.customer_signed_at)


class CustomerSignatureToken(UUIDPKMixin, TimestampMixin, Base):
    """Hashed, single-use link allowing a customer to sign without CRM access."""
    __tablename__ = "customer_signature_tokens"

    attestation_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("attestations.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    organization_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    recipient_email: Mapped[str] = mapped_column(String(255), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


# ---------------------------------------------------------------------------
# Módulo 5 — permiso municipal, inspección, equipos y materiales
# ---------------------------------------------------------------------------

class Permit(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Permiso municipal de una instalación. Solo registro: el trámite se hace
    en el portal de la ciudad. Puede haber varios por proyecto (eléctrico y
    mecánico, por ejemplo)."""

    __tablename__ = "permits"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    permit_number: Mapped[str | None] = mapped_column(String(100))
    # Ciudad o condado que lo emite.
    jurisdiction: Mapped[str] = mapped_column(String(150), nullable=False)
    permit_type: Mapped[str | None] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="submitted")
    filed_on: Mapped[date | None] = mapped_column(Date)
    approved_on: Mapped[date | None] = mapped_column(Date)
    expires_on: Mapped[date | None] = mapped_column(Date)
    not_required_reason: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)

    def is_expired_on(self, day: date) -> bool:
        """Calculado, no guardado, como `Task.is_overdue`: un estado "vencido"
        necesitaría una tarea que lo actualice y, si no corre, el dato miente.
        Recibe el día porque "hoy" es el de la organización, no el del
        servidor (`field_ops/clock.py`)."""
        return self.expires_on is not None and self.expires_on < day

    def is_cleared_on(self, day: date) -> bool:
        """Si este permiso deja avanzar a "Listo para instalar"."""
        from app.modules.field_ops.catalogs import PermitStatus

        if self.status == PermitStatus.not_required:
            return True
        return self.status == PermitStatus.approved and not self.is_expired_on(day)


class Inspection(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Un intento de inspección. Los fallidos se conservan: son el único dato
    para medir cuántas inspecciones fallan."""

    __tablename__ = "inspections"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    scheduled_for: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    inspector_name: Mapped[str | None] = mapped_column(String(255))
    result: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    result_recorded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    observations: Mapped[str | None] = mapped_column(Text)


class InstalledEquipment(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Equipo instalado como dato. El cobro al programa necesita marca, modelo y
    serial, no solo la foto de la etiqueta."""

    __tablename__ = "installed_equipment"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    equipment_type: Mapped[str] = mapped_column(String(40), nullable=False)
    brand: Mapped[str] = mapped_column(String(100), nullable=False)
    model: Mapped[str] = mapped_column(String(100), nullable=False)
    serial_number: Mapped[str | None] = mapped_column(String(100), index=True)
    quantity: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    # En qué unidad o espacio quedó (casa principal, espacio 14…).
    unit_label: Mapped[str | None] = mapped_column(String(100))
    notes: Mapped[str | None] = mapped_column(Text)
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())


class ProjectService(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Servicio que el técnico/Administración registra en una obra PARTICULAR
    (reparar, mantenimiento, cambiar algo): nombre, precio y cantidad. Alimenta
    el cobro cuando la oficina importa estos servicios al borrador de la factura
    particular. `amount` lo calcula el servidor en Decimal, nunca el cliente."""

    __tablename__ = "project_services"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    service_code: Mapped[str | None] = mapped_column(String(50))
    quantity: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False, default=Decimal("1"))
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())


class ProjectMaterial(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Lo que la orden necesita (PDF §5.1). No es inventario."""

    __tablename__ = "project_materials"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    description: Mapped[str] = mapped_column(String(255), nullable=False)
    sku: Mapped[str | None] = mapped_column(String(100))
    quantity: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    unit: Mapped[str | None] = mapped_column(String(30))
    notes: Mapped[str | None] = mapped_column(Text)
    # La línea de la orden de salida que lo entregó, cuando vino de bodega: es
    # lo que deja decir de qué orden salió cada material (punto 1 del
    # cuestionario del 19 de octubre). Nulo = lo agregó una persona a mano.
    warehouse_release_line_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)


class ProjectReview(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Revisión administrativa del acta (módulo 6, spec D6.6).

    - `confirmed`: Administración recibió y confirmó la información técnica.
    - `returned`: la devolvió al técnico con motivo; el acta se reabre.
    - `reopened`: el sistema la reabrió (inspección fallida o rechazo técnico
      del programa); también exige confirmar de nuevo.
    Nunca se borran: son el historial de la corrección."""

    __tablename__ = "project_reviews"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    action: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())


class ProjectVisitAttempt(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Una visita de instalación que no se pudo hacer (D-001).

    El técnico llega y el cliente no está, no lo dejan entrar o falta algo: deja
    escrito qué pasó, con el GPS de donde lo registró, y la obra vuelve a quedar
    sin fecha para agendarla otra vez. Nunca se borran: son la historia de los
    reagendamientos y la base del límite de la organización."""

    __tablename__ = "project_visit_attempts"

    project_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    technician_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))
    # La fecha que estaba agendada y no se cumplió.
    scheduled_date: Mapped[date | None] = mapped_column(Date)
    reason_code: Mapped[str] = mapped_column(String(40), nullable=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)


class FieldOpsSettings(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Reglas de campo de cada organización (D-001). Se cambian en pantalla,
    sin código: hoy, cuántas visitas fallidas se reagendan sin pedir permiso."""

    __tablename__ = "field_ops_settings"
    __table_args__ = (UniqueConstraint("organization_id", name="uq_field_ops_settings_org"),)

    max_failed_visits: Mapped[int] = mapped_column(Integer, default=2, server_default="2", nullable=False)


class ElectricalInspection(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Inspección eléctrica (cliente, 5 nov 2026): la visita del técnico antes
    de la instalación, aparte de ella, para saber si la casa es viable y a qué
    beneficios aplica (toneladas del aire, calentador de agua, cocina de
    inducción). Cuelga del expediente, no de la obra: puede hacerse antes de la
    aprobación del programa. No mueve la etapa del expediente."""

    __tablename__ = "electrical_inspections"

    case_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("cases.id", ondelete="CASCADE"), index=True)
    # Inspección independiente (sin expediente): nombre y dirección propios.
    independent_label: Mapped[str | None] = mapped_column(String(200))
    independent_address: Mapped[str | None] = mapped_column(Text)
    # Nullable: el vendedor agenda una independiente sin técnico; despacho lo asigna después (15 dic 2026).
    technician_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"), index=True)
    scheduled_date: Mapped[date] = mapped_column(Date, nullable=False)
    # scheduled → done | cancelled
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="scheduled", server_default="scheduled")
    notes: Mapped[str | None] = mapped_column(Text)
    scheduled_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))
    # Resultado del técnico.
    panel_amperage: Mapped[str | None] = mapped_column(String(20))
    viability: Mapped[str | None] = mapped_column(String(20))
    tons: Mapped[float | None] = mapped_column(Numeric(4, 1))
    water_heater_eligible: Mapped[bool | None] = mapped_column(Boolean)
    induction_eligible: Mapped[bool | None] = mapped_column(Boolean)
    result_notes: Mapped[str | None] = mapped_column(Text)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))
    cancel_reason: Mapped[str | None] = mapped_column(Text)
    # Archivada (24 dic 2026): sale de la lista y del buscador, sin cambiar el estado.
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    archived_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))


class ElectricalInspectionFile(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Evidencias de la inspección eléctrica (fotos de cualquier formato y PDF),
    con la misma mecánica que las evidencias de la obra. Cuelgan de la inspección,
    no de la obra, porque la inspección puede ser independiente (sin expediente)."""

    __tablename__ = "electrical_inspection_files"

    inspection_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("electrical_inspections.id", ondelete="CASCADE"), nullable=False, index=True)
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    original_filename: Mapped[str | None] = mapped_column(String(255))
    # Nombre que le pone el usuario en la app (migración 0081). Vacío: se
    # muestra el original. Solo cambia lo que se ve, nunca el archivo.
    display_name: Mapped[str | None] = mapped_column(String(255))
    mime_type: Mapped[str | None] = mapped_column(String(100))
    size_bytes: Mapped[int | None] = mapped_column(Integer)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    watermarked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    uploaded_by_user_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
