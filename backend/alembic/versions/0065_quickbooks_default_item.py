"""Store the default QBO sales item used for service lines."""
from alembic import op
import sqlalchemy as sa

revision = "0065"
down_revision = "0064"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("qbo_connections", sa.Column("default_item_id", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("qbo_connections", "default_item_id")
