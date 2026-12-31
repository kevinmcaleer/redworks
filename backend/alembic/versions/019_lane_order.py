"""the order of the lanes on the process map

``process_maps.lane_order`` — role names, top first. Empty keeps the previous
behaviour: the order the process first mentions them.

Revision ID: 019
Revises: 018
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = '019'
down_revision: Union[str, None] = '018'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'process_maps',
        sa.Column('lane_order', JSONB, nullable=False,
                  server_default=sa.text("'[]'::jsonb")),
    )


def downgrade() -> None:
    op.drop_column('process_maps', 'lane_order')
