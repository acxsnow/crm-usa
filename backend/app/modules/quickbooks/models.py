"""Persistence for QuickBooks Online connections and synchronization state."""
import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, OrgScopedMixin, TimestampMixin, UUIDPKMixin
from app.db.types import GUID


class QuickBooksConnection(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "qbo_connections"
    __table_args__ = (UniqueConstraint("organization_id", name="uq_qbo_connection_org"),)

    realm_id: Mapped[str] = mapped_column(String(64), nullable=False)
    environment: Mapped[str] = mapped_column(String(20), nullable=False, default="sandbox")
    access_token_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    refresh_token_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    access_token_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    refresh_token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # active | needs_reconnect | disconnected
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cdc_cursor_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    income_account_id: Mapped[str | None] = mapped_column(String(64))
    expense_account_id: Mapped[str | None] = mapped_column(String(64))
    tax_code_id: Mapped[str | None] = mapped_column(String(64))
    deposit_account_id: Mapped[str | None] = mapped_column(String(64))
    default_item_id: Mapped[str | None] = mapped_column(String(64))
    # Artículo para las facturas con equipo y los cobros a programas (cuenta Ventas).
    equipment_item_id: Mapped[str | None] = mapped_column(String(64))
    # Rentabilidad y gastos de campo (migración 0080): contratistas, gastos de
    # campo y de dónde sale el gasto (dinero propio que se reembolsa o tarjeta).
    contractor_account_id: Mapped[str | None] = mapped_column(String(64))
    field_expense_account_id: Mapped[str | None] = mapped_column(String(64))
    expense_cash_account_id: Mapped[str | None] = mapped_column(String(64))
    expense_card_account_id: Mapped[str | None] = mapped_column(String(64))
    last_error: Mapped[str | None] = mapped_column(String(500))
    connected_by_user_id: Mapped[uuid.UUID | None] = mapped_column(GUID(), ForeignKey("users.id"))


class QuickBooksOAuthState(UUIDPKMixin, Base):
    __tablename__ = "qbo_oauth_states"
    __table_args__ = (Index("ix_qbo_oauth_states_hash", "state_hash"),)

    organization_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("users.id"), nullable=False)
    state_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class QuickBooksLink(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "qbo_links"
    __table_args__ = (
        UniqueConstraint("organization_id", "local_entity_type", "local_id", name="uq_qbo_link_local"),
        UniqueConstraint("organization_id", "qbo_entity_type", "qbo_id", name="uq_qbo_link_remote"),
        Index("ix_qbo_links_org_entity", "organization_id", "local_entity_type"),
    )

    local_entity_type: Mapped[str] = mapped_column(String(80), nullable=False)
    local_id: Mapped[str] = mapped_column(String(64), nullable=False)
    qbo_entity_type: Mapped[str] = mapped_column(String(80), nullable=False)
    qbo_id: Mapped[str] = mapped_column(String(64), nullable=False)
    sync_token: Mapped[str | None] = mapped_column(String(64))
    # crm | quickbooks; determines which side owns future edits.
    source_of_truth: Mapped[str] = mapped_column(String(20), nullable=False)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class QuickBooksSyncLog(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    __tablename__ = "qbo_sync_logs"
    __table_args__ = (Index("ix_qbo_sync_logs_org_created", "organization_id", "created_at"),)

    direction: Mapped[str] = mapped_column(String(20), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(80), nullable=False)
    local_id: Mapped[str | None] = mapped_column(String(64))
    qbo_id: Mapped[str | None] = mapped_column(String(64))
    operation: Mapped[str] = mapped_column(String(30), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), index=True)
    request_id: Mapped[str | None] = mapped_column(String(128))
    error_code: Mapped[str | None] = mapped_column(String(80))
    error_message: Mapped[str | None] = mapped_column(String(500))
    details: Mapped[dict | None] = mapped_column(JSON)


class QuickBooksSyncJob(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Durable outbox consumed by Celery; web requests never wait for Redis."""

    __tablename__ = "qbo_sync_jobs"
    __table_args__ = (
        UniqueConstraint("organization_id", "dedupe_key", name="uq_qbo_sync_job_dedupe"),
        Index("ix_qbo_sync_jobs_status_next", "status", "next_attempt_at"),
    )

    entity_type: Mapped[str] = mapped_column(String(80), nullable=False)
    direction: Mapped[str] = mapped_column(String(20), nullable=False, default="crm_to_qbo")
    local_id: Mapped[str] = mapped_column(String(64), nullable=False)
    qbo_id: Mapped[str | None] = mapped_column(String(64))
    dedupe_key: Mapped[str] = mapped_column(String(180), nullable=False)
    # queued | running | succeeded | failed
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="queued")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_error: Mapped[str | None] = mapped_column(String(500))
    payload: Mapped[dict | None] = mapped_column(JSON)


class QuickBooksRemoteRecord(UUIDPKMixin, TimestampMixin, OrgScopedMixin, Base):
    """Read-only projection of records whose source of truth is QuickBooks."""
    __tablename__ = "qbo_remote_records"
    __table_args__ = (
        UniqueConstraint("organization_id", "entity_type", "qbo_id", name="uq_qbo_remote_record"),
        Index("ix_qbo_remote_records_org_entity", "organization_id", "entity_type"),
    )

    entity_type: Mapped[str] = mapped_column(String(80), nullable=False)
    qbo_id: Mapped[str] = mapped_column(String(64), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    remote_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
