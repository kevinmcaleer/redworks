"""snapshots, publishing, revision events

Roadmap 12 (#32). Work-in-progress stops being the public truth: editors
snapshot the blueprint, restore any snapshot, and publish one as the version
viewers see, while every mutating API call lands in an attributed revision
trail.

* ``snapshots`` — the whole blueprint serialised into ``payload`` (JSONB),
  immutable once written. ``schema_version`` travels inside the row so later
  chunks can extend the payload without stranding old snapshots; readers
  upgrade on the way in (see ``app.services.snapshots``).
* ``process_maps.published_snapshot_id`` — the version viewers see. Null means
  never published, and never-published blueprints are entirely invisible to
  viewers. SET NULL so a snapshot delete can never take the map with it.
* ``revision_events`` — who changed what, when, on which blueprint. The actor
  name is denormalised as well as referenced, because an audit trail that lost
  its "who" when an account was removed would stop being one exactly when it
  is wanted.

Revision ID: 012
Revises: 011
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = '012'
down_revision: Union[str, None] = '011'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'snapshots',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('version', sa.Integer(), nullable=False),
        sa.Column('created_by', UUID(as_uuid=True),
                  sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('schema_version', sa.Integer(), nullable=False,
                  server_default=sa.text('1')),
        sa.Column('payload', JSONB, nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_snapshots_map_id', 'snapshots', ['map_id'])

    op.add_column(
        'process_maps',
        sa.Column('published_snapshot_id', UUID(as_uuid=True),
                  sa.ForeignKey('snapshots.id', ondelete='SET NULL',
                                name='fk_process_maps_published_snapshot'),
                  nullable=True),
    )

    op.create_table(
        'revision_events',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'), nullable=False),
        sa.Column('actor_id', UUID(as_uuid=True),
                  sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('actor_label', sa.String(length=255), nullable=False),
        sa.Column('change_type', sa.String(length=50), nullable=False),
        sa.Column('target_kind', sa.String(length=20), nullable=True),
        sa.Column('target_id', UUID(as_uuid=True), nullable=True),
        sa.Column('target_label', sa.String(length=255), nullable=True),
        sa.Column('detail', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_revision_events_map_id', 'revision_events', ['map_id'])


def downgrade() -> None:
    op.drop_table('revision_events')
    op.drop_constraint('fk_process_maps_published_snapshot', 'process_maps',
                       type_='foreignkey')
    op.drop_column('process_maps', 'published_snapshot_id')
    op.drop_table('snapshots')
