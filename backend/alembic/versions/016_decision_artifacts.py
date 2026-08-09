"""decision artifacts: artifact_type, tables, rules, task links

Roadmap 19 (#39). The second Blueworks artifact type: business rules modeled
and governed alongside the processes that use them — completing core parity.

* ``process_maps.artifact_type`` — 'process' or 'decision'. One discriminator
  rather than a second table, because spaces, snapshots, publishing,
  comments, search and the revision trail all apply identically. The
  diagram's own elements are ordinary nodes of the new ``decision`` kind.
* ``decision_tables`` — one per (sub-)decision node: consideration columns
  (mapped to data inputs), the named conclusion.
* ``decision_rules`` — the rows. Main rows evaluate top-down first-match;
  exception rows are the documented else clause, consulted only when no main
  row matched.
* ``task_decision_links`` — a Decision task in a process, linked to the
  decision artifacts it makes; navigable both directions.

Snapshot payloads move to schema_version 3 to carry decision tables — via
the Roadmap 12 upgrade registry; older payloads lift on the way in.

Revision ID: 016
Revises: 015
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = '016'
down_revision: Union[str, None] = '015'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'process_maps',
        sa.Column('artifact_type', sa.String(length=20), nullable=False,
                  server_default=sa.text("'process'")),
    )

    op.create_table(
        'decision_tables',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'), nullable=False),
        sa.Column('node_id', UUID(as_uuid=True),
                  sa.ForeignKey('nodes.id', ondelete='CASCADE'),
                  nullable=False, unique=True),
        sa.Column('name', sa.String(length=255), nullable=False,
                  server_default=sa.text("''")),
        sa.Column('output_name', sa.String(length=255), nullable=False,
                  server_default=sa.text("'Conclusion'")),
        sa.Column('columns', JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_decision_tables_map_id', 'decision_tables', ['map_id'])

    op.create_table(
        'decision_rules',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('table_id', UUID(as_uuid=True),
                  sa.ForeignKey('decision_tables.id', ondelete='CASCADE'), nullable=False),
        sa.Column('considerations', JSONB, nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column('conclusion', sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column('is_exception', sa.Boolean(), nullable=False,
                  server_default=sa.text('false')),
        sa.Column('order_index', sa.Integer(), nullable=False, server_default=sa.text('0')),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_decision_rules_table_id', 'decision_rules', ['table_id'])

    op.create_table(
        'task_decision_links',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('node_id', UUID(as_uuid=True),
                  sa.ForeignKey('nodes.id', ondelete='CASCADE'), nullable=False),
        sa.Column('decision_map_id', UUID(as_uuid=True),
                  sa.ForeignKey('process_maps.id', ondelete='CASCADE'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.UniqueConstraint('node_id', 'decision_map_id', name='uq_task_decision'),
    )
    op.create_index('ix_task_decision_links_node_id', 'task_decision_links', ['node_id'])
    op.create_index(
        'ix_task_decision_links_decision_map_id', 'task_decision_links',
        ['decision_map_id'],
    )


def downgrade() -> None:
    op.drop_table('task_decision_links')
    op.drop_table('decision_rules')
    op.drop_table('decision_tables')
    op.drop_column('process_maps', 'artifact_type')
