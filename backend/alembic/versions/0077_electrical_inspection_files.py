"""Adjuntos de la inspección eléctrica: fotos (cualquier formato) y PDF (15 dic 2026).

Pedido del cliente: la inspección eléctrica debe tener su espacio de evidencias,
con la misma mecánica que los demás módulos. Cuelgan de la inspección, no de la
obra, porque la inspección puede ser independiente (sin expediente)."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op
from app.db.types import GUID

revision: str = "0077"
down_revision: Union[str, None] = "0076"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "electrical_inspection_files",
        sa.Column("id", GUID(), primary_key=True),
        sa.Column("organization_id", GUID(), sa.ForeignKey("organizations.id", ondelete="CASCADE"),
                  nullable=False, index=True),
        sa.Column("inspection_id", GUID(),
                  sa.ForeignKey("electrical_inspections.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("file_path", sa.String(500), nullable=False),
        sa.Column("original_filename", sa.String(255)),
        sa.Column("mime_type", sa.String(100)),
        sa.Column("size_bytes", sa.Integer()),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column("captured_at", sa.DateTime(timezone=True)),
        sa.Column("watermarked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("uploaded_by_user_id", GUID(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("electrical_inspection_files")
