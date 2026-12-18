"""Logo y licencia de la empresa en los documentos (pedido del cliente, 17 dic 2026).

El acta de instalación salía con «Demo Organization» y sin logo. Los datos de la
empresa se llenan en la pantalla «Datos de la empresa»; aquí solo se agregan dos
columnas vacías:

- `organizations.logo_path`: ruta en el almacenamiento del logo subido (PNG
  normalizado). `logo_url` se deja como estaba: era un enlace externo que nada
  usaba y un PDF no debe depender de que otra página esté en línea.
- `organizations.license_number`: número de licencia del contratista, que en
  California va en los contratos y documentos.

No toca ningún registro existente.
"""
import sqlalchemy as sa
from alembic import op

revision = "0082"
down_revision = "0081"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("organizations") as batch:
        batch.add_column(sa.Column("logo_path", sa.String(length=1024), nullable=True))
        batch.add_column(sa.Column("license_number", sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("organizations") as batch:
        batch.drop_column("license_number")
        batch.drop_column("logo_path")
