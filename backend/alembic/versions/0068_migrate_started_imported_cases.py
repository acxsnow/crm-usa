"""Move imported cases that were already opened to the current form version."""
from typing import Sequence, Union

from alembic import op


revision: str = "0068"
down_revision: Union[str, None] = "0067"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Keep all existing answers and files. CaseStepSubmission is historical;
    # the new form simply evaluates the keys that exist in its own definition.
    op.execute("""
        UPDATE cases AS c
        SET program_version_id = v.id
        FROM program_versions AS v
        WHERE c.source = 'companycam'
          AND c.program_id IS NOT NULL
          AND v.program_id = c.program_id
          AND v.status = 'published'
          AND c.program_version_id IS DISTINCT FROM v.id
    """)


def downgrade() -> None:
    # The old version cannot be inferred safely after this data migration.
    pass
