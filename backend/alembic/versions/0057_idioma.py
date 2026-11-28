"""Idioma de la interfaz: `users.language` y `customers.preferred_language`.

Plan `docs/plan-ingles-espanol.md` (F1). Todos los usuarios existentes quedan en
inglés (`en`); quien quiera español lo cambia en el selector. El idioma del
cliente final es opcional y también arranca en `en`.

Revision ID: 0057
Revises: 0056
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0057"
down_revision: Union[str, None] = "0056"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("language", sa.String(5), nullable=False, server_default="en"))
    op.add_column("customers", sa.Column("preferred_language", sa.String(5), nullable=False, server_default="en"))


def downgrade() -> None:
    op.drop_column("customers", "preferred_language")
    op.drop_column("users", "language")
