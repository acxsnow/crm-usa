"""Permiso para que el técnico agende una inspección eléctrica independiente (15 dic 2026).

Pedido del cliente: el técnico, estando en la dirección, agenda y registra una
inspección eléctrica sin esperar a Administración. Se agrega un permiso propio
`electrical_inspections.schedule` (no es `dispatch.manage`: no abre el despacho),
se da al rol Técnico de cada organización (y a la plantilla del sistema) y queda
en el módulo «Agenda y despacho»."""
import uuid
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0076"
down_revision: Union[str, None] = "0075"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PERMISSION = "electrical_inspections.schedule"
ROLES = ("field_technician",)


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text(
        "INSERT INTO permissions (id, code, description) "
        "SELECT :id, :code, :description "
        "WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE code = :code)"
    ).bindparams(id=uuid.uuid4(), code=PERMISSION,
                 description="Agendar una inspección eléctrica independiente"))

    for role in ROLES:
        conn.execute(sa.text(
            "INSERT INTO role_permissions (role_id, permission_id) "
            "SELECT r.id, p.id FROM roles r, permissions p "
            "WHERE r.code = :role AND p.code = :permission "
            "AND NOT EXISTS (SELECT 1 FROM role_permissions rp "
            "WHERE rp.role_id = r.id AND rp.permission_id = p.id)"
        ).bindparams(role=role, permission=PERMISSION))

    permission_id = conn.execute(sa.text(
        "SELECT id FROM permissions WHERE code = :code"
    ).bindparams(code=PERMISSION)).scalar_one()
    # El módulo «dispatch» ya existe (plantilla y copia por organización): solo se
    # le agrega el permiso al final, sin tocar lo que cada una configuró.
    for (module_id,) in conn.execute(sa.text(
            "SELECT id FROM permission_modules WHERE key = 'dispatch'")).all():
        conn.execute(sa.text(
            "INSERT INTO permission_module_items (id, module_id, permission_id, sort_order) "
            "SELECT :id, :module, :permission, "
            "(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM permission_module_items WHERE module_id = :module) "
            "WHERE NOT EXISTS (SELECT 1 FROM permission_module_items "
            "WHERE module_id = :module AND permission_id = :permission)"
        ).bindparams(id=uuid.uuid4(), module=module_id, permission=permission_id))


def downgrade() -> None:
    conn = op.get_bind()
    for tabla in ("permission_module_items", "role_permissions"):
        conn.execute(sa.text(
            f"DELETE FROM {tabla} WHERE permission_id IN "
            "(SELECT id FROM permissions WHERE code = :code)"
        ).bindparams(code=PERMISSION))
    conn.execute(sa.text("DELETE FROM permissions WHERE code = :code").bindparams(code=PERMISSION))
