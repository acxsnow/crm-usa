"""Cuentas de QuickBooks para gastos de campo y rentabilidad (17 dic 2026).

Decisión de José: QuickBooks lleva todo el dinero y el CRM solo calcula la
rentabilidad de cada obra. Los gastos de campo aprobados viajan a QuickBooks
como gasto (Purchase) marcado a la obra, y la rentabilidad lee de QuickBooks lo
que Lina marque al proyecto, separado en material y contratistas.

- `contractor_account_id`: cuenta de contratistas externos (costo de la obra).
- `field_expense_account_id`: cuenta de gasolina, comida, hotel y viáticos.
- `expense_cash_account_id`: cuenta (tipo banco) de donde sale el gasto que el
  técnico pagó con su dinero y se le reembolsa.
- `expense_card_account_id`: cuenta de la tarjeta de crédito de la empresa."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0080"
down_revision: Union[str, None] = "0079"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

COLUMNS = ("contractor_account_id", "field_expense_account_id", "expense_cash_account_id", "expense_card_account_id")


def upgrade() -> None:
    with op.batch_alter_table("qbo_connections") as batch:
        for column in COLUMNS:
            batch.add_column(sa.Column(column, sa.String(64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("qbo_connections") as batch:
        for column in reversed(COLUMNS):
            batch.drop_column(column)
