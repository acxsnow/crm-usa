"""Permiso para cambiar la contraseña de cualquier usuario (1 dic 2026).

Pedido del cliente: Administrador y Administración cambian la contraseña de
otra persona sin mandarle enlace. Lo reciben esos dos roles en las
organizaciones que ya existen y queda en el módulo «Usuarios y roles» de cada
una (y en la plantilla del sistema)."""
import uuid
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0072"
down_revision: Union[str, None] = "0071"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PERMISSION = "users.set_password"
ROLES = ("organization_admin", "admin_staff")


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text(
        "INSERT INTO permissions (id, code, description) "
        "SELECT :id, :code, :description "
        "WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE code = :code)"
    ).bindparams(id=uuid.uuid4(), code=PERMISSION,
                 description="Cambiar la contraseña de cualquier usuario"))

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
    # El módulo «team» ya existe (plantilla y copia por organización): solo se
    # le agrega el permiso al final, sin tocar lo que cada una configuró.
    for (module_id,) in conn.execute(sa.text(
            "SELECT id FROM permission_modules WHERE key = 'team'")).all():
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
