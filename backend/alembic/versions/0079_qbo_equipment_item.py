"""Artículo de QuickBooks para las facturas con equipo (16 dic 2026).

Lina (contadora) clasifica en QuickBooks: la factura que incluye el aire va a
«Ventas» y la de solo mano de obra a «Servicios». `equipment_item_id` es el
artículo de QuickBooks (amarrado a Ventas) que usan esas facturas y los cobros
a los programas; el resto sigue con `default_item_id`."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0079"
down_revision: Union[str, None] = "0078"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("qbo_connections") as batch:
        batch.add_column(sa.Column("equipment_item_id", sa.String(64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("qbo_connections") as batch:
        batch.drop_column("equipment_item_id")
