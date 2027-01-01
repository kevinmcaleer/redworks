"""the order of areas among their siblings

``spaces.position``: null until somebody orders them, which keeps the previous
behaviour of reading them by name.

Revision ID: 022
Revises: 021
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = '022'
down_revision: Union[str, None] = '021'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('spaces', sa.Column('position', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('spaces', 'position')
