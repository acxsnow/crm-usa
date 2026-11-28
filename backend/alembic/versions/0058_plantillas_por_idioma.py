"""Plantillas de avisos por idioma: `notification_templates.language`.

Plan `docs/plan-ingles-espanol.md` (F4). Cada aviso editable pasa a tener un
texto por idioma: la restricción única es (organización, evento, canal,
idioma). Los textos que la organización ya había escrito están en español, así
que quedan marcados `es`; lo nuevo arranca en `en`. Quien no tenga plantilla en
el idioma de quien recibe el aviso usa el texto de fábrica traducido.

Revision ID: 0058
Revises: 0057
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0058"
down_revision: Union[str, None] = "0057"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Las filas que ya existen quedan en `es` (default temporal); lo nuevo, en `en`.
    op.add_column("notification_templates", sa.Column("language", sa.String(5), nullable=False, server_default="es"))
    with op.batch_alter_table("notification_templates") as batch:
        batch.drop_constraint("uq_notification_template", type_="unique")
        batch.create_unique_constraint("uq_notification_template",
                                       ["organization_id", "event", "channel", "language"])
        batch.alter_column("language", server_default="en")


def downgrade() -> None:
    # Si hay textos en dos idiomas, se conserva el español.
    op.execute("DELETE FROM notification_templates WHERE language <> 'es'")
    with op.batch_alter_table("notification_templates") as batch:
        batch.drop_constraint("uq_notification_template", type_="unique")
        batch.create_unique_constraint("uq_notification_template", ["organization_id", "event", "channel"])
        batch.drop_column("language")
