"""Más correos y teléfonos por cliente (pedido del cliente, 17 dic 2026).

El cliente pidió 4 líneas de correo y 3 de teléfono por cliente. El principal
sigue en `customers.email` y `customers.main_phone` (lo usan los avisos, las
firmas, las campañas y QuickBooks); los adicionales van aparte, como listas:

- `customers.extra_emails`: hasta 3 correos más.
- `customers.extra_phones`: hasta 2 teléfonos más.

Columnas vacías: ningún cliente existente cambia.
"""
import sqlalchemy as sa
from alembic import op

revision = "0083"
down_revision = "0082"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("customers") as batch:
        batch.add_column(sa.Column("extra_emails", sa.JSON(), nullable=True))
        batch.add_column(sa.Column("extra_phones", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("customers") as batch:
        batch.drop_column("extra_phones")
        batch.drop_column("extra_emails")
