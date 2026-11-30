"""El expediente y su historial.

`Case` es **la puerta**, no la venta: nace cuando el vendedor toca, no cuando
alguien dice que sí. Por eso `customer_id` es nulo hasta que abren y dan sus
datos, y las tres primeras etapas (`no_contact`, `not_interested`,
`not_eligible`) existen sin que haya cliente.

Todo el flujo del PDF cuelga de aquí: los módulos 2 y 3 lo llenan, el 4 lo
revisa, el 5 lo instala, el 6 lo cobra.

Lo que NO vive en `Case` y dónde está, para no duplicarlo:

- Respuestas del formulario → `step_submissions` (módulo 2).
- T&C y firma del cliente → `case_terms_acceptances` (módulo 2).
- Documentos y fotos → `case_documents` (módulo 3).
- Evidencias de instalación, permiso, equipos → módulo 5.
- Invoices → `invoices.case_id` (módulo 6).
- Técnico asignado → `Project` (módulo 5). Tenerlo también aquí crearía dos
  verdades que se desincronizan en cada reasignación.
"""
import uuid
from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, OrgScopedMixin, TimestampMixin, UUIDPKMixin
from app.shared.i18n import N_
from app.db.types import GUID
from app.modules.crm.models import PropertyAddressMixin


class Program(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Programa de incentivos (Eficiencia de Arizona, TECH Clean California…).

    Mínimo a propósito: el catálogo completo, sus campos y sus reglas los llena
    el módulo 1. Aquí solo lo indispensable para que un `Case` pueda apuntar a
    uno y para que Mateo enganche `ChecklistTemplate` e `InvoiceTemplate`."""

    __tablename__ = "programs"
    __table_args__ = (UniqueConstraint("organization_id", "code", name="uq_program_org_code"),)

    code: Mapped[str] = mapped_column(String(100), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Plantilla compartida entre organizaciones, como los roles del sistema.
    is_system_template: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # --- Identidad frente al cliente (módulo 1, requerimientos §17.1) --------
    # La organización que opera, el programa/funder y quien factura pueden ser
    # entidades distintas (Arizona: Desert Alliance; TECH: Delta HVAC).
    description: Mapped[str | None] = mapped_column(Text)
    funder_name: Mapped[str | None] = mapped_column(String(255))
    customer_facing_name: Mapped[str | None] = mapped_column(String(255))
    logo_url: Mapped[str | None] = mapped_column(String(1024))
    authorization_text: Mapped[str | None] = mapped_column(Text)
    invoice_entity: Mapped[str | None] = mapped_column(String(255))


class ProgramVersion(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Versión del formulario y del flujo de un programa.

    Nace vacía: la llena el módulo 1. Existe desde ahora porque `Case` guarda
    con qué versión nació, y ese dato no se puede reconstruir después."""

    __tablename__ = "program_versions"
    __table_args__ = (
        UniqueConstraint("program_id", "version", name="uq_program_version"),
    )

    program_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("programs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    version: Mapped[str] = mapped_column(String(50), nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Módulo 1: draft (se edita) · published (congelada, la usan los
    # expedientes nuevos; una sola por programa) · archived (la usan solo los
    # expedientes que nacieron con ella).
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="draft", server_default="draft")
    published_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    notes: Mapped[str | None] = mapped_column(Text)
    # Los T&C que acepta el cliente con esta versión del flujo.
    terms_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("program_terms.id", ondelete="SET NULL", use_alter=True, name="fk_program_versions_terms")
    )


class ProgramZone(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Zona geográfica donde aplica un programa (decisión D5).

    Nace vacía; la llena el módulo 1."""

    __tablename__ = "program_zones"
    __table_args__ = (
        UniqueConstraint("organization_id", "code", name="uq_program_zone_org_code"),
    )

    program_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("programs.id", ondelete="SET NULL"), index=True
    )
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    # Módulo 1: dónde queda el parque o comunidad (CA, AZ, NV).
    state: Mapped[str | None] = mapped_column(String(2))
    city: Mapped[str | None] = mapped_column(String(120))
    notes: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, server_default="true")


class Case(UUIDPKMixin, TimestampMixin, OrgScopedMixin, PropertyAddressMixin, Base):
    __tablename__ = "cases"
    __table_args__ = (
        UniqueConstraint("organization_id", "case_number", name="uq_case_org_number"),
        # Para reconocer la puerta repetida (decisión D6). NO es unique: una
        # propiedad puede tener un expediente cerrado y otro abierto años
        # después. La regla "un solo expediente abierto por propiedad" vive en
        # el service, que sí conoce las etapas.
        Index("ix_case_org_property", "organization_id", "normalized_address", "address_unit"),
        Index("ix_case_org_stage", "organization_id", "stage_code"),
        # Un expediente importado se reconoce por su origen y su id allá; sin
        # `external_ref` (nulo) no cuenta para la restricción.
        UniqueConstraint("organization_id", "source", "external_ref", name="uq_case_org_source_ref"),
    )

    # Legible para la gente: CASE-2026-0001. Lo genera el service al crear y no
    # se edita nunca; es lo que el vendedor le dice por teléfono a Administración.
    case_number: Mapped[str] = mapped_column(String(30), nullable=False)
    # visit = puerta tocada · import = CSV · manual = lo creó Administración
    # migration = venía del modelo anterior
    source: Mapped[str] = mapped_column(String(20), nullable=False, server_default="visit")
    # Id del expediente en el sistema de origen (`companycam`): solo lo llena la
    # importación (`service.import_case`).
    external_ref: Mapped[str | None] = mapped_column(String(64))

    # Nulos mientras la puerta no responde: sin cliente no hay programa que elegir.
    program_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("programs.id", ondelete="SET NULL"), index=True
    )
    # La versión del flujo con la que nació. Se fija al pasar a `new_prospect` y
    # no cambia: si el programa publica otra versión, este expediente sigue con
    # la suya y las reglas con las que se firmó siguen valiendo.
    program_version_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("program_versions.id", ondelete="SET NULL"), index=True
    )
    zone_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("program_zones.id", ondelete="SET NULL"), index=True
    )

    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("customers.id", ondelete="SET NULL"), index=True
    )
    assigned_salesperson_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)
    assigned_admin_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)

    # Calculada con `shared/normalize.py` al guardar, para que "123 Main St." y
    # "123 main street" sean la misma puerta.
    normalized_address: Mapped[str | None] = mapped_column(String(500), index=True)

    stage_code: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    substatus_code: Mapped[str | None] = mapped_column(String(40))
    # Motivo del último cambio, copiado del último `case_stage_events`. Está
    # duplicado a propósito: el tablero lo muestra en cada tarjeta y no vale la
    # pena una consulta al historial por fila.
    stage_reason: Mapped[str | None] = mapped_column(Text)

    # Los llena Administración (módulo 4).
    application_number: Mapped[str | None] = mapped_column(String(100))
    approval_code: Mapped[str | None] = mapped_column(String(100))
    # Código plano, no FK: `funder_statuses` queda como catálogo de etiquetas.
    # Un join menos en cada consulta y comparable entre organizaciones.
    funder_status_code: Mapped[str | None] = mapped_column(String(50), index=True)

    # Fechas hito. Denormalizadas para no recorrer el historial en cada consulta.
    # **Solo las escribe `transition()`**: si un endpoint las tocara directo, se
    # desincronizarían de `case_stage_events` y los reportes de tiempos del
    # PDF §7 dirían una cosa y el historial otra.
    first_contact_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # La fija el módulo 5 como dato de agenda, no como consecuencia de una etapa.
    scheduled_install_date: Mapped[date | None] = mapped_column(Date)


    @property
    def stage_label(self) -> str:
        """La etiqueta de la etapa actual, en el idioma de la petición.

        Viaja en la respuesta para que el frontend no repita el diccionario de
        etapas ni se desactualice cuando cambie."""
        from app.modules.cases.stages import stage_label

        return stage_label(self.stage_code)


class CaseProgram(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Los programas de un expediente (cliente, 28 nov 2026): una misma
    instalación puede ir a varios programas, cada uno con su solicitud y su
    pago (por ejemplo TECH y GoZero).

    `Case.program_id` sigue siendo el programa **principal**: el que manda en el
    formulario del vendedor y el checklist. Aquí está siempre también el
    principal (`is_primary`) más los adicionales."""

    __tablename__ = "case_programs"
    __table_args__ = (UniqueConstraint("case_id", "program_id", name="uq_case_program"),)

    case_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, index=True
    )
    program_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("programs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default="false")
    # De dónde salió: `companycam` (etiqueta del proyecto) o `manual`.
    source: Mapped[str] = mapped_column(String(20), nullable=False, server_default="manual")
    # Decisión del programa: `pending`, `approved` o `rejected`. El principal la
    # copia del expediente (aprobar o rechazar el expediente); cada adicional se
    # decide aparte (`cases/multiprogram.decide`). Solo un aprobado se cobra.
    status: Mapped[str] = mapped_column(String(20), nullable=False, server_default="pending")
    approval_code: Mapped[str | None] = mapped_column(String(100))
    application_number: Mapped[str | None] = mapped_column(String(100))
    decision_reason: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())


class CaseStageEvent(UUIDPKMixin, OrgScopedMixin, Base):
    """Historial inmutable: una fila por cada cambio de etapa o sub-estado.

    De aquí salen los días en cada etapa, el tiempo hasta aprobación, la tasa de
    rechazo y la productividad por zona (PDF §7). **Es la pieza que no se puede
    reconstruir después**: si no se guarda desde el primer día, esos reportes
    quedan sin datos para siempre.

    Sin `TimestampMixin` a propósito: un evento no se actualiza nunca, así que
    `updated_at` sería una mentira. Lleva su propio `occurred_at`."""

    __tablename__ = "case_stage_events"
    __table_args__ = (Index("ix_case_stage_event_case_time", "case_id", "occurred_at"),)

    case_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, index=True
    )
    from_stage_code: Mapped[str | None] = mapped_column(String(40))
    to_stage_code: Mapped[str] = mapped_column(String(40), nullable=False)
    from_substatus_code: Mapped[str | None] = mapped_column(String(40))
    to_substatus_code: Mapped[str | None] = mapped_column(String(40))
    reason: Mapped[str | None] = mapped_column(Text)
    # Nulo si lo hizo el sistema (una migración, una tarea programada).
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # Verdadero solo en el evento único que crea un expediente importado: los
    # reportes de tiempos y rechazos lo excluyen.
    imported: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)



# ---------------------------------------------------------------------------
# Módulo 2: lo que el vendedor captura en la puerta (spec
# `2026-10-04-modulo-2-vendedor-design.md`).
# ---------------------------------------------------------------------------

VISIT_STEP = "__visit__"
VISIT_RESULTS = {
    "no_contact": N_("No abrió"),
    "not_interested": N_("No le interesa"),
    "not_eligible": N_("No califica"),
    "cancelled": N_("Registro cancelado"),
    "opened": N_("Abrió y sigue"),
}


class CaseStepSubmission(UUIDPKMixin, OrgScopedMixin, Base):
    """Las respuestas de un paso, tal como se guardaron (D2.2). No se edita:
    una corrección es otro registro y el anterior queda como historial (§13).
    La visita a la puerta también es uno, con `step_code = "__visit__"`."""

    __tablename__ = "case_step_submissions"
    __table_args__ = (Index("ix_case_step_submission_case_step", "case_id", "step_code", "submitted_at"),)

    case_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, index=True
    )
    version_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("program_versions.id", ondelete="SET NULL")
    )
    step_code: Mapped[str] = mapped_column(String(50), nullable=False)
    answers: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    submitted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)


class CaseFile(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Foto, documento, video o firma de un campo del formulario (D2.5). La
    respuesta del paso guarda el `id`. Es la base del módulo 3."""

    __tablename__ = "case_files"

    case_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, index=True
    )
    field_key: Mapped[str] = mapped_column(String(100), nullable=False)
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    original_filename: Mapped[str | None] = mapped_column(String(255))
    mime_type: Mapped[str | None] = mapped_column(String(100))
    size_bytes: Mapped[int | None] = mapped_column(Integer)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    watermarked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    # Revisión de Administración (módulo 3). Un documento rechazado no se
    # borra: el vendedor sube otro y el nuevo entra como pendiente.
    label: Mapped[str | None] = mapped_column(String(255))  # solo documentos adicionales
    review_status: Mapped[str] = mapped_column(String(20), default="pending", server_default="pending",
                                               nullable=False)
    review_notes: Mapped[str | None] = mapped_column(Text)
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Solo archivos importados (CompanyCam): id de origen, quién lo tomó y etiquetas.
    external_ref: Mapped[str | None] = mapped_column(String(64))
    author_name: Mapped[str | None] = mapped_column(String(255))
    tags: Mapped[list | None] = mapped_column(JSON)


EXTRA_DOCUMENT_KEY = "__extra__"
DOCUMENT_REVIEW_STATUSES = {"pending": N_("Por revisar"), "accepted": N_("Aceptado"), "rejected": N_("Rechazado")}


class CaseTermsAcceptance(UUIDPKMixin, OrgScopedMixin, Base):
    """Qué términos aceptó el cliente y su firma (D2.6, §3.5). Separado de la
    identidad del vendedor que lo acompañó. Inmutable."""

    __tablename__ = "case_terms_acceptances"

    case_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, index=True
    )
    terms_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("program_terms.id", ondelete="SET NULL")
    )
    terms_version: Mapped[str | None] = mapped_column(String(30))
    terms_language: Mapped[str | None] = mapped_column(String(5))
    customer_name: Mapped[str] = mapped_column(String(255), nullable=False)
    signature_path: Mapped[str] = mapped_column(String(500), nullable=False)
    accepted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    salesperson_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    ip_address: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(500))
    # Una sola firma vale para todos los programas del expediente (cliente, 28
    # nov 2026): la constancia guarda cuáles cubrió, el principal primero.
    program_codes: Mapped[list | None] = mapped_column(JSON)


class CaseNote(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Nota de texto de un expediente importado (bloc de notas, comentarios y
    listas de CompanyCam). Solo se escribe desde la importación; el expediente
    nativo no las usa."""

    __tablename__ = "case_notes"
    __table_args__ = (
        UniqueConstraint("case_id", "kind", "external_ref", name="uq_case_note_ref"),
    )

    case_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("cases.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # notepad | comment | checklist
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    author_name: Mapped[str | None] = mapped_column(String(255))
    author_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="companycam")
    external_ref: Mapped[str] = mapped_column(String(64), nullable=False)
    payload: Mapped[dict | list | None] = mapped_column(JSON)
    occurred_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
