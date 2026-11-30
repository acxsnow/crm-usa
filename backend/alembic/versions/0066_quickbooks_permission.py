"""Register and grant the QuickBooks module to existing organizations."""
import uuid
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0066"
down_revision: Union[str, None] = "0065"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PERMISSION = "quickbooks.manage"
ROLES = ("organization_admin", "admin_staff", "accounting")


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text(
        "INSERT INTO permissions (id, code, description) "
        "SELECT :id, :code, :description "
        "WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE code = :code)"
    ).bindparams(
        id=uuid.uuid4(), code=PERMISSION, description="Conectar y sincronizar QuickBooks Online"
    ))

    for role in ROLES:
        conn.execute(sa.text(
            "INSERT INTO role_permissions (role_id, permission_id) "
            "SELECT r.id, p.id FROM roles r, permissions p "
            "WHERE r.code = :role AND p.code = :permission "
            "AND NOT EXISTS (SELECT 1 FROM role_permissions rp "
            "WHERE rp.role_id = r.id AND rp.permission_id = p.id)"
        ).bindparams(role=role, permission=PERMISSION))

    # The menu/module catalog is copied per organization. Add the system
    # template and all existing organization copies without overwriting custom
    # module settings.
    module_order = conn.execute(sa.text(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM permission_modules "
        "WHERE organization_id IS NULL"
    )).scalar_one()
    organizations = [None] + [row[0] for row in conn.execute(sa.text("SELECT id FROM organizations"))]
    permission_id = conn.execute(sa.text(
        "SELECT id FROM permissions WHERE code = :code"
    ).bindparams(code=PERMISSION)).scalar_one()

    for organization_id in organizations:
        if organization_id is None:
            module_id = conn.execute(sa.text(
                "SELECT id FROM permission_modules WHERE key = :key AND organization_id IS NULL"
            ).bindparams(key="quickbooks")).scalar_one_or_none()
        else:
            module_id = conn.execute(sa.text(
                "SELECT id FROM permission_modules WHERE key = :key AND organization_id = :org"
            ).bindparams(key="quickbooks", org=organization_id)).scalar_one_or_none()
        if module_id is None:
            module_id = uuid.uuid4()
            conn.execute(sa.text(
                "INSERT INTO permission_modules "
                "(id, organization_id, key, label, sort_order, is_system, created_at, updated_at) "
                "VALUES (:id, :org, 'quickbooks', 'QuickBooks', :sort, true, now(), now())"
            ).bindparams(id=module_id, org=organization_id, sort=module_order))
        conn.execute(sa.text(
            "INSERT INTO permission_module_items (id, module_id, permission_id, sort_order) "
            "SELECT :id, :module, :permission, 0 "
            "WHERE NOT EXISTS (SELECT 1 FROM permission_module_items "
            "WHERE module_id = :module AND permission_id = :permission)"
        ).bindparams(id=uuid.uuid4(), module=module_id, permission=permission_id))


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text(
        "DELETE FROM permission_module_items WHERE permission_id IN "
        "(SELECT id FROM permissions WHERE code = :code)"
    ).bindparams(code=PERMISSION))
    conn.execute(sa.text("DELETE FROM permission_modules WHERE key = 'quickbooks'"))
    conn.execute(sa.text(
        "DELETE FROM role_permissions WHERE permission_id IN "
        "(SELECT id FROM permissions WHERE code = :code)"
    ).bindparams(code=PERMISSION))
    conn.execute(sa.text("DELETE FROM permissions WHERE code = :code").bindparams(code=PERMISSION))
