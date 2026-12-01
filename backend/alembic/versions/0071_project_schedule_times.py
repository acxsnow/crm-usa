"""Horario de la visita de la obra: hora de inicio y de fin (1 dic 2026).

Sin hora la obra queda «Todo el día», como las que ya existen.

Revision ID: 0071
Revises: 0070
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0071"
down_revision: Union[str, None] = "0070"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("projects", sa.Column("scheduled_start_time", sa.Time(), nullable=True))
    op.add_column("projects", sa.Column("scheduled_end_time", sa.Time(), nullable=True))


def downgrade() -> None:
    op.drop_column("projects", "scheduled_end_time")
    op.drop_column("projects", "scheduled_start_time")
