"""hand-overs between processes

``process_links`` — one row for each "this process hands over to that one".
Both processes draw their end of it, and so do the maps of the areas above.

Revision ID: 020
Revises: 019
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = '020'
down_revision: Union[str, None] = '019'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'process_links',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('from_map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('to_map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('what', sa.String(255), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint('from_map_id', 'to_map_id', name='uq_process_link_pair'),
        sa.CheckConstraint('from_map_id <> to_map_id', name='ck_process_link_two_maps'),
    )
    op.create_index('ix_process_links_organization_id', 'process_links', ['organization_id'])
    op.create_index('ix_process_links_from_map_id', 'process_links', ['from_map_id'])
    op.create_index('ix_process_links_to_map_id', 'process_links', ['to_map_id'])


def downgrade() -> None:
    op.drop_table('process_links')
