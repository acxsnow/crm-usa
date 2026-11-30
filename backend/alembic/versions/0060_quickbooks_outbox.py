"""Durable QuickBooks synchronization outbox."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

from app.db.types import GUID

revision: str = "0060"
down_revision: Union[str, None] = "0059"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "qbo_sync_jobs",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("organization_id", GUID(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("entity_type", sa.String(80), nullable=False),
        sa.Column("local_id", sa.String(64), nullable=False),
        sa.Column("dedupe_key", sa.String(180), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="queued"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_error", sa.String(500)),
        sa.UniqueConstraint("organization_id", "dedupe_key", name="uq_qbo_sync_job_dedupe"),
    )
    op.create_index("ix_qbo_sync_jobs_status_next", "qbo_sync_jobs", ["status", "next_attempt_at"])


def downgrade() -> None:
    op.drop_index("ix_qbo_sync_jobs_status_next", table_name="qbo_sync_jobs")
    op.drop_table("qbo_sync_jobs")
