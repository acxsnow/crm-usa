"""Inspección eléctrica independiente: sin expediente.

Revision ID: 0074
Revises: 0073
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from app.db.types import GUID

revision: str = "0074"
down_revision: Union[str, None] = "0073"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column("electrical_inspections", "case_id", existing_type=GUID(),
                    nullable=True)
    op.add_column("electrical_inspections", sa.Column("independent_label", sa.String(200), nullable=True))
    op.add_column("electrical_inspections", sa.Column("independent_address", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("electrical_inspections", "independent_address")
    op.drop_column("electrical_inspections", "independent_label")
    # Falla si hay inspecciones independientes (case_id NULL); es aceptable.
    op.alter_column("electrical_inspections", "case_id", existing_type=GUID(),
                    nullable=False)
