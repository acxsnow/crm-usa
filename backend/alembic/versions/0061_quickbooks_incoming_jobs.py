"""Direction and remote id for incoming QuickBooks jobs."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

from app.db.types import GUID

revision: str = "0061"
down_revision: Union[str, None] = "0060"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("qbo_sync_jobs", sa.Column("direction", sa.String(20), nullable=False, server_default="crm_to_qbo"))
    op.add_column("qbo_sync_jobs", sa.Column("qbo_id", sa.String(64)))


def downgrade() -> None:
    op.drop_column("qbo_sync_jobs", "qbo_id")
    op.drop_column("qbo_sync_jobs", "direction")
