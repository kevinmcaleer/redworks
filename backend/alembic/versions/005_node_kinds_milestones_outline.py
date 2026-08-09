"""node kind/subtype, milestones, outline columns

Roadmap 05 (#25). The structural change the next four chunks are built on, so
it lands once, here, rather than the nodes table churning through 06-09.

**``nodes.type`` becomes ``kind`` + ``subtype``.** The two halves answer
different questions and change at different rates: ``kind`` is the BPMN
category (there are three and there will not be more), ``subtype`` is the
flavour within it, and it is the half Roadmap 07 grows when the rest of the
BPMN vocabulary arrives — as data, touching no columns. See
``app.models.node_kinds``, which holds the same mapping this migration applies
so the two cannot disagree.

| Old ``type`` | ``kind`` | ``subtype`` |
|---|---|---|
| ``task`` | ``activity`` | ``normal`` |
| ``system`` | ``activity`` | ``service`` |
| ``subprocess`` | ``activity`` | ``subprocess`` |
| ``decision`` | ``gateway`` | ``exclusive`` |
| ``start`` | ``event`` | ``start_normal`` |
| ``end`` | ``event`` | ``end_normal`` |
| anything else | ``activity`` | ``normal`` |

The issue's scope note asked for ``subprocess → activity/normal``, with
``linked_map_id`` alone marking a subprocess. That is not applied: the palette
offers Subprocess as a shape and does not require a link, so an unlinked
subprocess node would come back as a plain task — a visible change, and one the
same issue's "zero data loss" criterion forbids. ``linked_map_id`` is untouched
either way.

**``milestones``** are the columns of the discovery map: stages of a process,
where swimlanes are its participants. A process has both at once.

**``nodes.milestone_id``, ``parent_node_id`` and ``order_index``** place a node
in that outline. ``order_index`` is its position within its milestone and
parent, which is not the same thing as ``position_x``/``position_y``: an
activity is third in its milestone *and* somewhere on a canvas.

Revision ID: 005
Revises: 004
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '005'
down_revision: Union[str, Sequence[str], None] = '004'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# Applied in both directions. Kept here as literals rather than imported from
# app.models.node_kinds: a migration has to keep working against the schema of
# its own moment, and importing application code couples it to whatever that
# module says years from now.
_TYPE_MAP = [
    ("task", "activity", "normal"),
    ("system", "activity", "service"),
    ("subprocess", "activity", "subprocess"),
    ("decision", "gateway", "exclusive"),
    ("start", "event", "start_normal"),
    ("end", "event", "end_normal"),
]

# Values the schema note listed but nothing ever wrote — no palette entry, no
# renderer. Translated on the way up so a row that somehow exists is not lost,
# and normalised on the way down to the name the app actually uses.
_TYPE_ALIASES = [("gateway", "gateway", "exclusive")]


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'milestones',
        sa.Column('map_id', sa.UUID(), nullable=False),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('color', sa.String(length=7), nullable=True),
        sa.Column('order_index', sa.Integer(), server_default=sa.text('0'), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('id', sa.UUID(), nullable=False),
        sa.ForeignKeyConstraint(['map_id'], ['process_maps.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'map_id', 'order_index', name='uq_milestone_order',
            deferrable=True, initially='DEFERRED',
        ),
    )
    op.create_index(op.f('ix_milestones_map_id'), 'milestones', ['map_id'], unique=False)

    # A canvas save used to delete every element and reinsert it, so a reorder
    # never had two lanes claiming one index. Saves now match elements by id
    # and rewrite indices in place, which passes through exactly that state.
    # Deferring the check to commit keeps the invariant without rejecting the
    # intermediate steps of a legitimate reorder.
    op.drop_constraint('uq_swimlane_order', 'swimlanes', type_='unique')
    op.create_unique_constraint(
        'uq_swimlane_order', 'swimlanes', ['map_id', 'order_index'],
        deferrable=True, initially='DEFERRED',
    )

    op.add_column('nodes', sa.Column('milestone_id', sa.UUID(), nullable=True))
    op.add_column('nodes', sa.Column('parent_node_id', sa.UUID(), nullable=True))
    op.add_column(
        'nodes',
        sa.Column('order_index', sa.Integer(), server_default=sa.text('0'), nullable=False),
    )
    op.create_index(op.f('ix_nodes_milestone_id'), 'nodes', ['milestone_id'], unique=False)
    op.create_index(op.f('ix_nodes_parent_node_id'), 'nodes', ['parent_node_id'], unique=False)
    op.create_foreign_key(
        'fk_nodes_milestone_id', 'nodes', 'milestones', ['milestone_id'], ['id'],
        ondelete='SET NULL',
    )
    op.create_foreign_key(
        'fk_nodes_parent_node_id', 'nodes', 'nodes', ['parent_node_id'], ['id'],
        ondelete='CASCADE',
    )

    # Added nullable, backfilled, then made NOT NULL: adding them NOT NULL
    # outright would need a default that then has to be dropped, and would
    # quietly give every existing row that default instead of its translation.
    op.add_column('nodes', sa.Column('kind', sa.String(length=50), nullable=True))
    op.add_column('nodes', sa.Column('subtype', sa.String(length=50), nullable=True))

    for legacy, kind, subtype in _TYPE_MAP + _TYPE_ALIASES:
        op.execute(
            sa.text("UPDATE nodes SET kind = :kind, subtype = :subtype WHERE type = :legacy")
            .bindparams(kind=kind, subtype=subtype, legacy=legacy)
        )
    # `type` was never constrained by the API, so a value outside the list is
    # possible. An unopenable map would be a worse outcome than a wrong shape.
    op.execute("UPDATE nodes SET kind = 'activity', subtype = 'normal' WHERE kind IS NULL")

    op.alter_column('nodes', 'kind', existing_type=sa.String(length=50), nullable=False)
    op.alter_column('nodes', 'subtype', existing_type=sa.String(length=50), nullable=False)
    op.create_index(op.f('ix_nodes_kind'), 'nodes', ['kind'], unique=False)

    op.drop_index(op.f('ix_nodes_type'), table_name='nodes')
    op.drop_column('nodes', 'type')


def downgrade() -> None:
    """Downgrade schema.

    Lossless in the round trip for every value the application produces. The
    ``gateway`` alias normalises to ``decision`` on the way back, which is the
    name the palette and the renderer use for the same thing. A pair introduced
    later — a timer event, say — has no pre-005 equivalent and becomes ``task``,
    the same fallback the upgrade uses in the other direction.
    """
    op.add_column('nodes', sa.Column('type', sa.String(length=50), nullable=True))

    for legacy, kind, subtype in _TYPE_MAP:
        op.execute(
            sa.text("UPDATE nodes SET type = :legacy WHERE kind = :kind AND subtype = :subtype")
            .bindparams(legacy=legacy, kind=kind, subtype=subtype)
        )
    op.execute("UPDATE nodes SET type = 'task' WHERE type IS NULL")

    op.alter_column('nodes', 'type', existing_type=sa.String(length=50), nullable=False)
    op.create_index(op.f('ix_nodes_type'), 'nodes', ['type'], unique=False)

    op.drop_index(op.f('ix_nodes_kind'), table_name='nodes')
    op.drop_column('nodes', 'subtype')
    op.drop_column('nodes', 'kind')

    op.drop_constraint('fk_nodes_parent_node_id', 'nodes', type_='foreignkey')
    op.drop_constraint('fk_nodes_milestone_id', 'nodes', type_='foreignkey')
    op.drop_index(op.f('ix_nodes_parent_node_id'), table_name='nodes')
    op.drop_index(op.f('ix_nodes_milestone_id'), table_name='nodes')
    op.drop_column('nodes', 'order_index')
    op.drop_column('nodes', 'parent_node_id')
    op.drop_column('nodes', 'milestone_id')

    op.drop_constraint('uq_swimlane_order', 'swimlanes', type_='unique')
    op.create_unique_constraint(
        'uq_swimlane_order', 'swimlanes', ['map_id', 'order_index']
    )

    op.drop_index(op.f('ix_milestones_map_id'), table_name='milestones')
    op.drop_table('milestones')
