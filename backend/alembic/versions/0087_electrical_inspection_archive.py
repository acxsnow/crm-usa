"""Archivar inspecciones eléctricas (pedido de Mariana del 24 dic 2026).

«Es solo limpiar la lista»: Administración archiva cualquier inspección, en
cualquier estado, y sale de la lista y del buscador; se ve en el filtro
«Archivadas» y se puede desarchivar. No cambia el estado ni el expediente.

Columnas vacías: ninguna inspección existente queda archivada.
"""
import sqlalchemy as sa

from alembic import op
from app.db.types import GUID

revision = "0087"
down_revision = "0086"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("electrical_inspections") as batch:
        batch.add_column(sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("archived_by_user_id", GUID(), sa.ForeignKey("users.id"), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("electrical_inspections") as batch:
        batch.drop_column("archived_by_user_id")
        batch.drop_column("archived_at")
