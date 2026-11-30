"""Migrate untouched CompanyCam cases to each program's published version.

Imported cases contain source files and notes, not answers to the CRM form. They
must follow the currently published form so a new version can make source-only
fields optional without forcing old requirements on imported work.
"""
from typing import Sequence, Union

from alembic import op


revision: str = "0067"
down_revision: Union[str, None] = "0066"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        UPDATE cases AS c
        SET program_version_id = v.id
        FROM program_versions AS v
        WHERE c.source = 'companycam'
          AND c.program_id IS NOT NULL
          AND v.program_id = c.program_id
          AND v.status = 'published'
          AND c.program_version_id IS DISTINCT FROM v.id
          AND NOT EXISTS (
              SELECT 1
              FROM case_step_submissions AS s
              WHERE s.case_id = c.id
                AND s.step_code <> '__visit__'
          )
    """)


def downgrade() -> None:
    # The previous version is not recoverable deterministically after a
    # published form changes. The runtime migration remains conservative and
    # never changes cases that already have manual answers.
    pass
