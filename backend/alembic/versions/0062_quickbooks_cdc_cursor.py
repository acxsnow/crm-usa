"""Store the QuickBooks CDC cursor per connection."""
from alembic import op
import sqlalchemy as sa

revision = "0062"
down_revision = "0061"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("qbo_connections", sa.Column("cdc_cursor_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("qbo_connections", "cdc_cursor_at")
