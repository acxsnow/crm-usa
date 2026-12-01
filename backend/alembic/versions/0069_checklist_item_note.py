"""Observación del técnico en cada línea del checklist (1 dic 2026).

Revision ID: 0069
Revises: 0068
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0069"
down_revision: Union[str, None] = "0068"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("project_checklist_items", sa.Column("note", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("project_checklist_items", "note")
