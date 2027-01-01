"""what a procedure says before its first step

``process_maps.procedure`` — purpose, when to do it, what is needed, who owns
it and when to check it again. The instructions themselves are in each step's
``data``, which needs no change here.

Revision ID: 021
Revises: 020
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = '021'
down_revision: Union[str, None] = '020'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'process_maps',
        sa.Column('procedure', JSONB, nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
    )


def downgrade() -> None:
    op.drop_column('process_maps', 'procedure')
