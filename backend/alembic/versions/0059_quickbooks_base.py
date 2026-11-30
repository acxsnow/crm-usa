"""QuickBooks Online connection and synchronization ledger (Q1)."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

from app.db.types import GUID

revision: str = "0059"
down_revision: Union[str, None] = "0058"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _org():
    return sa.Column("organization_id", GUID(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)


def upgrade() -> None:
    op.create_table(
        "qbo_connections",
        sa.Column("id", GUID(), primary_key=True), _org(),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("realm_id", sa.String(64), nullable=False),
        sa.Column("environment", sa.String(20), nullable=False, server_default="sandbox"),
        sa.Column("access_token_encrypted", sa.Text(), nullable=False),
        sa.Column("refresh_token_encrypted", sa.Text(), nullable=False),
        sa.Column("access_token_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("refresh_token_expires_at", sa.DateTime(timezone=True)),
        sa.Column("status", sa.String(24), nullable=False, server_default="active"),
        sa.Column("last_synced_at", sa.DateTime(timezone=True)),
        sa.Column("last_error", sa.String(500)),
        sa.Column("connected_by_user_id", GUID(), sa.ForeignKey("users.id")),
        sa.UniqueConstraint("organization_id", name="uq_qbo_connection_org"),
    )
    op.create_table(
        "qbo_oauth_states",
        sa.Column("id", GUID(), primary_key=True),
        _org(),
        sa.Column("user_id", GUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("state_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_qbo_oauth_states_hash", "qbo_oauth_states", ["state_hash"])
    op.create_table(
        "qbo_links",
        sa.Column("id", GUID(), primary_key=True), _org(),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("local_entity_type", sa.String(80), nullable=False),
        sa.Column("local_id", sa.String(64), nullable=False),
        sa.Column("qbo_entity_type", sa.String(80), nullable=False),
        sa.Column("qbo_id", sa.String(64), nullable=False),
        sa.Column("sync_token", sa.String(64)),
        sa.Column("source_of_truth", sa.String(20), nullable=False),
        sa.Column("last_synced_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("organization_id", "local_entity_type", "local_id", name="uq_qbo_link_local"),
        sa.UniqueConstraint("organization_id", "qbo_entity_type", "qbo_id", name="uq_qbo_link_remote"),
    )
    op.create_index("ix_qbo_links_org_entity", "qbo_links", ["organization_id", "local_entity_type"])
    op.create_table(
        "qbo_sync_logs",
        sa.Column("id", GUID(), primary_key=True), _org(),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("direction", sa.String(20), nullable=False),
        sa.Column("entity_type", sa.String(80), nullable=False),
        sa.Column("local_id", sa.String(64)),
        sa.Column("qbo_id", sa.String(64)),
        sa.Column("operation", sa.String(30), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("idempotency_key", sa.String(128)),
        sa.Column("request_id", sa.String(128)),
        sa.Column("error_code", sa.String(80)),
        sa.Column("error_message", sa.String(500)),
        sa.Column("details", sa.JSON()),
    )
    op.create_index("ix_qbo_sync_logs_org_created", "qbo_sync_logs", ["organization_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_qbo_sync_logs_org_created", table_name="qbo_sync_logs")
    op.drop_table("qbo_sync_logs")
    op.drop_index("ix_qbo_links_org_entity", table_name="qbo_links")
    op.drop_table("qbo_links")
    op.drop_index("ix_qbo_oauth_states_hash", table_name="qbo_oauth_states")
    op.drop_table("qbo_oauth_states")
    op.drop_table("qbo_connections")
