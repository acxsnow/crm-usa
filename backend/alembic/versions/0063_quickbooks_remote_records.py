"""Persist read-only projections received from QuickBooks."""
from alembic import op
import sqlalchemy as sa
from app.db.types import GUID

revision = "0063"
down_revision = "0062"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("qbo_sync_jobs", sa.Column("payload", sa.JSON(), nullable=True))
    op.create_table(
        "qbo_remote_records",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("organization_id", GUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("entity_type", sa.String(length=80), nullable=False),
        sa.Column("qbo_id", sa.String(length=64), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("remote_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "entity_type", "qbo_id", name="uq_qbo_remote_record"),
    )
    op.create_index("ix_qbo_remote_records_org_entity", "qbo_remote_records", ["organization_id", "entity_type"])


def downgrade() -> None:
    op.drop_index("ix_qbo_remote_records_org_entity", table_name="qbo_remote_records")
    op.drop_table("qbo_remote_records")
    op.drop_column("qbo_sync_jobs", "payload")
