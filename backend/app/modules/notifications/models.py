"""Notificaciones (módulo 7, spec `2026-10-07-modulo-7-notificaciones-design.md`).

- `Notification`: el aviso en la app de una persona. Siempre se crea.
- `NotificationDelivery`: cada envío por correo o SMS de ese aviso, con su
  estado e intentos. Es la cola: el worker toma las pendientes.
- `NotificationTemplate`: el texto que la organización cambió para un evento,
  canal e idioma. Sin fila en el idioma de quien recibe, se usa el texto de
  fábrica traducido.
- `NotificationPreference`: si la persona quiere también correo o SMS.
- `NotificationSettings`: ajustes de la organización (umbral de días en
  aprobación, SMS al cliente apagado).
"""
import uuid
from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, OrgScopedMixin, TimestampMixin, UUIDPKMixin
from app.db.types import GUID

CHANNELS = ("in_app", "email", "sms")
DELIVERY_STATUSES = ("pending", "sent", "failed", "skipped")
MAX_ATTEMPTS = 5


class Notification(UUIDPKMixin, OrgScopedMixin, Base):
    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_user_unread", "user_id", "read_at"),
        # Las alertas diarias no se repiten: una por persona y clave.
        UniqueConstraint("user_id", "dedupe_key", name="uq_notification_user_dedupe"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    event: Mapped[str] = mapped_column(String(60), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    link: Mapped[str | None] = mapped_column(String(500))
    entity_type: Mapped[str | None] = mapped_column(String(40))
    entity_id: Mapped[str | None] = mapped_column(String(64))
    dedupe_key: Mapped[str | None] = mapped_column(String(200))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class NotificationDelivery(UUIDPKMixin, OrgScopedMixin, Base):
    __tablename__ = "notification_deliveries"
    __table_args__ = (Index("ix_notification_deliveries_queue", "status", "next_attempt_at"),)

    notification_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("notifications.id", ondelete="CASCADE"), nullable=False, index=True
    )
    channel: Mapped[str] = mapped_column(String(10), nullable=False)
    to: Mapped[str] = mapped_column(String(255), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(255))
    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="pending")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(String(500))
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class NotificationTemplate(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "notification_templates"
    __table_args__ = (
        UniqueConstraint("organization_id", "event", "channel", "language", name="uq_notification_template"),
    )

    event: Mapped[str] = mapped_column(String(60), nullable=False)
    channel: Mapped[str] = mapped_column(String(10), nullable=False)
    # Idioma de quien recibe el aviso (`users.language`): un texto por idioma.
    language: Mapped[str] = mapped_column(String(5), nullable=False, default="en", server_default="en")
    subject: Mapped[str | None] = mapped_column(String(255))
    body: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class NotificationPreference(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "notification_preferences"
    __table_args__ = (UniqueConstraint("user_id", name="uq_notification_preference_user"),)

    user_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    email_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    sms_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    sms_phone: Mapped[str | None] = mapped_column(String(30))


class NotificationSettings(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "notification_settings"
    __table_args__ = (UniqueConstraint("organization_id", name="uq_notification_settings_org"),)

    approval_alert_business_days: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    permit_expiry_alert_days: Mapped[int] = mapped_column(Integer, nullable=False, default=7)
    # SMS al cliente final: apagado hasta registrar su consentimiento.
    customer_sms_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


# ---------------------------------------------------------------------------
# Campañas de SMS (spec `2026-10-07-campanas-sms-design.md`)
# ---------------------------------------------------------------------------

CAMPAIGN_STATUSES = ("draft", "scheduled", "sending", "sent", "cancelled")
RECIPIENT_STATUSES = ("pending", "sent", "failed", "skipped")


class Product(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Lo que se ofrece en una campaña. Catálogo libre de la organización."""

    __tablename__ = "products"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    price: Mapped[str | None] = mapped_column(String(50))  # texto libre: "$99", "desde $1,200"
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class MarketingConsent(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Permiso de un número para recibir promociones por SMS (TCPA). Una fila
    por número: si responde STOP queda revocado y no se le vuelve a escribir
    aunque alguien lo registre de nuevo sin una nueva fuente."""

    __tablename__ = "marketing_consents"
    __table_args__ = (UniqueConstraint("organization_id", "phone", name="uq_marketing_consent_phone"),)

    phone: Mapped[str] = mapped_column(String(20), nullable=False)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)
    status: Mapped[str] = mapped_column(String(10), nullable=False)  # granted | revoked
    source: Mapped[str | None] = mapped_column(String(255))
    granted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    granted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(String(255))


class Campaign(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "campaigns"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    product_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("products.id", ondelete="SET NULL"))
    # sms | email | both. El correo usa `subject` y el mismo `message` como cuerpo.
    channel: Mapped[str] = mapped_column(String(10), nullable=False, default="sms", server_default="sms")
    subject: Mapped[str | None] = mapped_column(String(255))
    message: Mapped[str] = mapped_column(Text, nullable=False)
    audience: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="draft")
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())


class CampaignRecipient(UUIDPKMixin, OrgScopedMixin, Base):
    __tablename__ = "campaign_recipients"
    __table_args__ = (
        UniqueConstraint("campaign_id", "channel", "address", name="uq_campaign_recipient_address"),
        Index("ix_campaign_recipients_queue", "status", "next_attempt_at"),
    )

    campaign_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("campaigns.id", ondelete="CASCADE"), nullable=False, index=True
    )
    customer_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    contact_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    name: Mapped[str | None] = mapped_column(String(255))
    # El número o correo al que va: evita mandar dos veces lo mismo a la misma dirección.
    address: Mapped[str] = mapped_column(String(255), nullable=False)
    channel: Mapped[str] = mapped_column(String(10), nullable=False, default="sms", server_default="sms")
    phone: Mapped[str | None] = mapped_column(String(20))
    email: Mapped[str | None] = mapped_column(String(255))
    timezone: Mapped[str] = mapped_column(String(40), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(255))
    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="pending")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(String(500))
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class EmailMarketingConsent(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Permiso de un correo para recibir promociones (CAN-SPAM). Cada fila
    tiene un enlace de baja propio (`unsubscribe_token`) que va en cada correo."""

    __tablename__ = "email_marketing_consents"
    __table_args__ = (UniqueConstraint("organization_id", "email", name="uq_email_consent"),)

    email: Mapped[str] = mapped_column(String(255), nullable=False)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), index=True)
    status: Mapped[str] = mapped_column(String(10), nullable=False)  # granted | revoked
    source: Mapped[str | None] = mapped_column(String(255))
    granted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    granted_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(String(255))
    unsubscribe_token: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)


class MarketingContact(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Número o correo que no es cliente del sistema (lista propia del dueño)
    y que puede recibir campañas. Su permiso se registra al cargarlo."""

    __tablename__ = "marketing_contacts"

    name: Mapped[str | None] = mapped_column(String(255))
    phone: Mapped[str | None] = mapped_column(String(20), index=True)
    email: Mapped[str | None] = mapped_column(String(255), index=True)
    notes: Mapped[str | None] = mapped_column(String(255))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())


class CampaignAutomation(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Mensaje que sale solo N días después de cerrar una obra: «gracias» el
    mismo día, recordatorio de mantenimiento a los 6 meses. Usa la misma cola,
    permisos de mercadeo, horario y bajas que las campañas; `campaign_id` es
    la campaña contenedora (estado «auto») donde caen sus envíos."""

    __tablename__ = "campaign_automations"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    # job_completed | maintenance_due (mismo mecanismo; cambia el texto y el plazo sugerido)
    trigger: Mapped[str] = mapped_column(String(30), nullable=False)
    delay_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    channel: Mapped[str] = mapped_column(String(10), nullable=False, default="sms")
    subject: Mapped[str | None] = mapped_column(String(255))
    message: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Solo cuenta obras cerradas desde esta fecha: activar una automatización
    # no le escribe a todos los clientes viejos de una vez.
    starts_on: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    campaign_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("campaigns.id"), nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID())


class CampaignAutomationSend(UUIDPKMixin, OrgScopedMixin, Base):
    """Una obra ya procesada por una automatización: nunca se repite."""

    __tablename__ = "campaign_automation_sends"
    __table_args__ = (UniqueConstraint("automation_id", "project_id", name="uq_automation_project"),)

    automation_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("campaign_automations.id", ondelete="CASCADE"), nullable=False, index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    # queued (entró a la cola) | no_consent | no_contact
    result: Mapped[str] = mapped_column(String(20), nullable=False)
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
