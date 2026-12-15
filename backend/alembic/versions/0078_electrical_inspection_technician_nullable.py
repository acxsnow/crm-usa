"""Inspección eléctrica sin técnico asignado (15 dic 2026).

El vendedor puede agendar una inspección eléctrica independiente, pero la deja
sin técnico; despacho se lo asigna después. `technician_user_id` pasa a aceptar
NULL."""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op
from app.db.types import GUID

revision: str = "0078"
down_revision: Union[str, None] = "0077"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("electrical_inspections") as batch:
        batch.alter_column("technician_user_id", existing_type=GUID(), nullable=True)


def downgrade() -> None:
    with op.batch_alter_table("electrical_inspections") as batch:
        batch.alter_column("technician_user_id", existing_type=GUID(), nullable=False)
