"""element details: properties, attachments, documentation, problem severity

Roadmap 10 (#30). The metadata layer that turns a diagrammer into a process
documentation system, and that every later chunk — glossary, analysis,
exports — reads from.

Four things arrive:

* ``property_definitions`` — the questions the Details tab asks, seeded from
  ``app.models.properties`` so the migration, the API and the tests cannot
  disagree about what a property means. A table rather than an enum because
  Roadmap 11 lets an organisation add its own.
* ``element_property_values`` — the answers. The target is polymorphic
  (``target_kind`` + ``target_id``) because a milestone documents exactly as an
  activity does and so does a process; three nullable foreign keys would mean
  three code paths for one idea. Values are typed, because a due date that
  sorts and a cycle time that adds up are what later chunks need.
* ``attachments`` — files and named hyperlinks against any of the three.
* Documentation columns on nodes, milestones and process_maps, plus severity
  and frequency on ``improvement_areas``, and a polymorphic target there too so
  that a milestone or a whole process can carry a problem.

**Cycle Time is two properties**, work_time and wait_time. Blueworks asks for
them separately because the gap between them is the finding: a step that takes
ten minutes and then sits in a queue for two days is not a slow step, it is a
waiting problem, and one number hides that.

## Participant

The issue asks for participant to become a property, with an explicit data
migration and the Roadmap 06 lane coupling still working from a single source
of truth. This copies every ``nodes.participant`` into the property model and
**keeps the column as the store**, rather than dropping it.

That is a deliberate deviation, and the reasoning is: the lane coupling is not
documentation. Generation groups by participant, dragging into a lane rewrites
it, typing a new one creates a lane, and layout reads it for every node on
every render. Making that path go through a polymorphic value table would put
a join and a type-dispatch in front of the most-travelled read in the
application to gain nothing it does not already have. So the column stays
authoritative, the Participants property is a *view* onto it — the service
layer reads and writes one place, which is what single source of truth means —
and the seeded rows exist so the Details tab lists Participants alongside the
rest. ``app.services.properties`` is the one place that knows this.

Revision ID: 010
Revises: 009
"""
from typing import Sequence, Union
import uuid

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

from app.models import properties

revision: str = '010'
down_revision: Union[str, None] = '009'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'property_definitions',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('key', sa.String(length=50), nullable=False, unique=True),
        sa.Column('label', sa.String(length=100), nullable=False),
        sa.Column('value_type', sa.String(length=20), nullable=False),
        sa.Column('group_name', sa.String(length=50), nullable=False),
        sa.Column('help_text', sa.Text(), nullable=True),
        sa.Column('order_index', sa.Integer(), nullable=False, server_default=sa.text('0')),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_property_definitions_organization_id', 'property_definitions',
                    ['organization_id'])

    op.create_table(
        'element_property_values',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('target_kind', sa.String(length=20), nullable=False),
        sa.Column('target_id', UUID(as_uuid=True), nullable=False),
        sa.Column('definition_id', UUID(as_uuid=True),
                  sa.ForeignKey('property_definitions.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('position', sa.Integer(), nullable=False, server_default=sa.text('0')),
        sa.Column('value_text', sa.Text(), nullable=True),
        sa.Column('value_number', sa.Float(), nullable=True),
        sa.Column('value_date', sa.Date(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.UniqueConstraint('target_kind', 'target_id', 'definition_id', 'position',
                            name='uq_property_value_target'),
    )
    op.create_index('ix_property_values_target', 'element_property_values',
                    ['target_kind', 'target_id'])
    op.create_index('ix_element_property_values_definition_id', 'element_property_values',
                    ['definition_id'])

    op.create_table(
        'attachments',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('target_kind', sa.String(length=20), nullable=False),
        sa.Column('target_id', UUID(as_uuid=True), nullable=False),
        sa.Column('kind', sa.String(length=20), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('url', sa.Text(), nullable=True),
        # Never the uploaded filename: that can be anything at all, and a
        # filename is not a place to be trusting.
        sa.Column('stored_name', sa.String(length=100), nullable=True),
        sa.Column('content_type', sa.String(length=100), nullable=True),
        sa.Column('size_bytes', sa.BigInteger(), nullable=True),
        sa.Column('embedded', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('uploaded_by', UUID(as_uuid=True),
                  sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_attachments_target', 'attachments', ['target_kind', 'target_id'])
    op.create_index('ix_attachments_organization_id', 'attachments', ['organization_id'])

    # The long-form explanation, separate from the one-line description: a list
    # view showing a page, or documentation that has to be a sentence, are both
    # what folding them together would cost.
    op.add_column('nodes', sa.Column('documentation', sa.Text(), nullable=True))
    op.add_column('process_maps', sa.Column('documentation', sa.Text(), nullable=True))
    op.add_column('milestones', sa.Column('description', sa.Text(), nullable=True))
    op.add_column('milestones', sa.Column('documentation', sa.Text(), nullable=True))

    op.add_column('improvement_areas', sa.Column('severity', sa.String(length=20), nullable=True))
    op.add_column('improvement_areas', sa.Column('frequency', sa.String(length=20), nullable=True))
    op.add_column('improvement_areas', sa.Column('target_kind', sa.String(length=20), nullable=True))
    op.add_column('improvement_areas', sa.Column('target_id', UUID(as_uuid=True), nullable=True))

    _seed_definitions()
    _migrate_participants()


def _seed_definitions() -> None:
    """The predefined set every organisation gets.

    Applied from ``app.models.properties`` rather than a literal list, so the
    migration and the running application cannot describe the same property
    differently.
    """
    rows = [
        {
            'id': uuid.uuid4(),
            'key': definition.key,
            'label': definition.label,
            'value_type': definition.value_type,
            'group_name': definition.group,
            'help_text': definition.help_text or None,
            'order_index': index,
            'organization_id': None,
        }
        for index, definition in enumerate(properties.DEFINITIONS)
    ]
    op.bulk_insert(
        sa.table(
            'property_definitions',
            sa.column('id', UUID(as_uuid=True)),
            sa.column('key', sa.String),
            sa.column('label', sa.String),
            sa.column('value_type', sa.String),
            sa.column('group_name', sa.String),
            sa.column('help_text', sa.Text),
            sa.column('order_index', sa.Integer),
            sa.column('organization_id', UUID(as_uuid=True)),
        ),
        rows,
    )


def _migrate_participants() -> None:
    """Copy every participant already recorded into the property model.

    One row per node that has one, so the Details tab shows Participants
    already filled in for work that was documented before this existed. The
    column stays authoritative — see the module docstring — and
    ``app.services.properties`` keeps the two in step from here on.
    """
    op.execute(
        sa.text(
            """
            INSERT INTO element_property_values
                (id, target_kind, target_id, definition_id, position, value_text,
                 created_at, updated_at)
            SELECT gen_random_uuid(), :kind, n.id, d.id, 0, n.participant, now(), now()
            FROM nodes n
            CROSS JOIN property_definitions d
            WHERE d.key = :key
              AND d.organization_id IS NULL
              AND n.participant IS NOT NULL
              AND btrim(n.participant) <> ''
            """
        ).bindparams(kind=properties.NODE, key=properties.PARTICIPANTS)
    )


def downgrade() -> None:
    op.drop_column('improvement_areas', 'target_id')
    op.drop_column('improvement_areas', 'target_kind')
    op.drop_column('improvement_areas', 'frequency')
    op.drop_column('improvement_areas', 'severity')
    op.drop_column('milestones', 'documentation')
    op.drop_column('milestones', 'description')
    op.drop_column('process_maps', 'documentation')
    op.drop_column('nodes', 'documentation')

    # Attachment rows go; the files they name do not. Deleting uploads on a
    # schema downgrade would destroy the only copy of something a person put
    # there — see the orphan sweep in app/services/attachments.py, which is the
    # deliberate way to remove them.
    op.drop_table('attachments')
    op.drop_table('element_property_values')
    op.drop_table('property_definitions')
