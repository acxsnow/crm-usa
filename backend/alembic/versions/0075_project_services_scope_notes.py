"""Servicios del técnico, alcance del trabajo y notas internas de la obra.

Revision ID: 0075
Revises: 0074
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from app.db.types import GUID

revision: str = "0075"
down_revision: Union[str, None] = "0074"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("projects", sa.Column("scope_of_work", sa.Text(), nullable=True))
    op.add_column("projects", sa.Column("technician_notes", sa.Text(), nullable=True))
    op.create_table(
        "project_services",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("organization_id", GUID(), nullable=False),
        sa.Column("project_id", GUID(), nullable=False),
        sa.Column("description", sa.String(500), nullable=False),
        sa.Column("service_code", sa.String(50), nullable=True),
        sa.Column("quantity", sa.Numeric(10, 2), nullable=False),
        sa.Column("unit_price", sa.Numeric(12, 2), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("recorded_by_user_id", GUID(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_project_services_project_id", "project_services", ["project_id"])
    op.create_index("ix_project_services_organization_id", "project_services", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_project_services_organization_id", table_name="project_services")
    op.drop_index("ix_project_services_project_id", table_name="project_services")
    op.drop_table("project_services")
    op.drop_column("projects", "technician_notes")
    op.drop_column("projects", "scope_of_work")
