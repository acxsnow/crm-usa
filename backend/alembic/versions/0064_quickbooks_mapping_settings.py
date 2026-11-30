"""Store the administrator-selected QuickBooks mapping ids."""
from alembic import op
import sqlalchemy as sa

revision = "0064"
down_revision = "0063"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("income_account_id", "expense_account_id", "tax_code_id", "deposit_account_id"):
        op.add_column("qbo_connections", sa.Column(name, sa.String(length=64), nullable=True))


def downgrade() -> None:
    for name in ("deposit_account_id", "tax_code_id", "expense_account_id", "income_account_id"):
        op.drop_column("qbo_connections", name)
