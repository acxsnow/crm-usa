"""Foto de referencia por artículo de bodega (4 dic 2026).

Seis columnas en `warehouse_items`: la ruta de la miniatura guardada, de dónde
salió, su licencia, la atribución y el estado de la búsqueda (`none`,
`found`, `failed` o `manual`)."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0073"
down_revision: Union[str, None] = "0072"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("warehouse_items", sa.Column("image_path", sa.String(512), nullable=True))
    op.add_column("warehouse_items", sa.Column("image_source_url", sa.String(1024), nullable=True))
    op.add_column("warehouse_items", sa.Column("image_license", sa.String(40), nullable=True))
    op.add_column("warehouse_items", sa.Column("image_attribution", sa.String(1024), nullable=True))
    op.add_column("warehouse_items", sa.Column("image_status", sa.String(16), nullable=False,
                                               server_default="none"))
    op.add_column("warehouse_items", sa.Column("image_fetched_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    for col in ("image_fetched_at", "image_status", "image_attribution", "image_license",
                "image_source_url", "image_path"):
        op.drop_column("warehouse_items", col)
