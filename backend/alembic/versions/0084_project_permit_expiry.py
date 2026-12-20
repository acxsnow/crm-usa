"""«Vence el» del permiso en la obra (respuestas de Mariana del 20 dic 2026).

El permiso municipal ya no se registra a mano: se lleva con documentos (permiso
radicado, formulario de radicación y permiso firmado por el inspector). La
única fecha que el cliente quiere conservar es la de vencimiento, opcional,
para el aviso de «permiso por vencer».

Columna vacía: ninguna obra existente cambia, y los permisos ya registrados
conservan sus fechas en `permits`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0084"
down_revision = "0083"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("projects") as batch:
        batch.add_column(sa.Column("permit_expires_on", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("projects") as batch:
        batch.drop_column("permit_expires_on")
