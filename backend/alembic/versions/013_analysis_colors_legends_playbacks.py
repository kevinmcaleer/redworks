"""element colours, colour legends, playbacks

Roadmap 13 (#33). Blueprints become analysis and storytelling tools: elements
carry classification colours a legend explains, Analyze reads the documented
properties as overlays, and playbacks step stakeholders through authored
paths.

* ``nodes.color`` — the classification colour. A column rather than a corner
  of ``data`` because it is a claim the legend explains, the snapshot
  preserves and Analyze reads — not renderer state.
* ``color_legends`` — what the colours mean. ``map_id`` null is an
  organisation template administered centrally; set, it is that blueprint's
  legend.
* ``playbacks`` — authored walks: ordered element ids in JSONB, ten per
  blueprint (Blueworks' own ceiling, enforced in the service).

Snapshot payloads grow colours and playbacks in this chunk — schema_version 2,
via the Roadmap 12 upgrade registry; no migration needed here because readers
lift v1 payloads on the way in.

Revision ID: 013
Revises: 012
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = '013'
down_revision: Union[str, None] = '012'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('nodes', sa.Column('color', sa.String(length=20), nullable=True))

    op.create_table(
        'color_legends',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'),
                  nullable=True, unique=True),
        sa.Column('name', sa.String(length=100), nullable=False),
        sa.Column('entries', JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_color_legends_organization_id', 'color_legends',
                    ['organization_id'])

    op.create_table(
        'playbacks',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(length=100), nullable=False),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('path', JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column('created_by', UUID(as_uuid=True),
                  sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('order_index', sa.Integer(), nullable=False, server_default=sa.text('0')),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_playbacks_map_id', 'playbacks', ['map_id'])


def downgrade() -> None:
    op.drop_table('playbacks')
    op.drop_table('color_legends')
    op.drop_column('nodes', 'color')
