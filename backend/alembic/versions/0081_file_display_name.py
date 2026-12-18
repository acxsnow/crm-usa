"""Nombre visible de los adjuntos (pedido del cliente, 9 y 16 dic 2026).

El cliente quiere cambiarle el nombre a cada archivo dentro de la app, como en
CompanyCam. Es solo el nombre que se ve: el archivo en el disco, su categoría y
las reglas que dependen de ella (qué falta del permiso, requisitos de cobro,
documentos obligatorios del formulario) no cambian.

- `evidence.display_name`: archivos de la obra (evidencias, checklist,
  permisos, acta e inspección municipal).
- `electrical_inspection_files.display_name`: adjuntos de la inspección
  eléctrica.

Los archivos del expediente (`case_files`) ya tienen `label`, que hace lo mismo.
Las dos columnas nacen vacías: los registros que ya existen siguen mostrando su
nombre original."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0081"
down_revision: Union[str, None] = "0080"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLES = ("evidence", "electrical_inspection_files")


def upgrade() -> None:
    for table in TABLES:
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column("display_name", sa.String(255), nullable=True))


def downgrade() -> None:
    for table in TABLES:
        with op.batch_alter_table(table) as batch:
            batch.drop_column("display_name")
