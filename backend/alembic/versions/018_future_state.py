"""future state: a process that proposes to replace another

* ``process_maps.current_state_id`` — on a future state, the process it was
  proposed from. Unique: a process has one future state.
* ``improvement_areas.copied_from_id`` — on a copy, the problem it came from.

Revision ID: 018
Revises: 017
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = '018'
down_revision: Union[str, None] = '017'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'process_maps', sa.Column('current_state_id', UUID(as_uuid=True), nullable=True)
    )
    op.create_foreign_key(
        'process_maps_current_state_id_fkey', 'process_maps', 'process_maps',
        ['current_state_id'], ['id'], ondelete='SET NULL',
    )
    op.create_unique_constraint(
        'process_maps_current_state_id_key', 'process_maps', ['current_state_id']
    )
    op.add_column(
        'improvement_areas', sa.Column('copied_from_id', UUID(as_uuid=True), nullable=True)
    )
    op.create_foreign_key(
        'improvement_areas_copied_from_id_fkey', 'improvement_areas', 'improvement_areas',
        ['copied_from_id'], ['id'], ondelete='SET NULL',
    )


def downgrade() -> None:
    op.drop_column('improvement_areas', 'copied_from_id')
    op.drop_column('process_maps', 'current_state_id')
