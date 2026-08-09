"""a deleted linked process leaves a flagged reference, not a crash

Roadmap 09 (#29). The issue says process hierarchy needs no new columns, and it
does not — ``parent_node_id`` and ``linked_map_id`` have both existed since the
original schema. But ``nodes.linked_map_id`` was declared with no ``ON DELETE``,
which means the database's default: refuse. Deleting a process that any other
map links to raised an IntegrityError, which reached the client as a 500.

The issue asks for the opposite behaviour in as many words — "deleting a linked
target leaves a flagged dangling reference, not a crash" — so this changes the
constraint to ``ON DELETE SET NULL``. A constraint change, not a new column.

Nulling the id alone would lose the fact that the step *was* another process,
which is the part worth keeping: the step is still real work, someone still
does it, and the map should say that its detail has gone missing rather than
quietly demoting it to an ordinary task. So ``app.services.hierarchy`` stamps
the lost target's name into ``nodes.data`` before the delete lands, and the
canvas draws the reference as broken. That needs no column either.

Revision ID: 009
Revises: 008
"""
from typing import Sequence, Union

from alembic import op

revision: str = '009'
down_revision: Union[str, None] = '008'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CONSTRAINT = 'nodes_linked_map_id_fkey'


def upgrade() -> None:
    op.drop_constraint(CONSTRAINT, 'nodes', type_='foreignkey')
    op.create_foreign_key(
        CONSTRAINT,
        'nodes',
        'process_maps',
        ['linked_map_id'],
        ['id'],
        ondelete='SET NULL',
    )


def downgrade() -> None:
    """Back to refusing the delete.

    Rows already flagged keep their ``data`` key. It is inert under the old
    constraint rather than wrong: it records that a link was lost, which
    remains true whichever way the constraint is pointing.
    """
    op.drop_constraint(CONSTRAINT, 'nodes', type_='foreignkey')
    op.create_foreign_key(
        CONSTRAINT,
        'nodes',
        'process_maps',
        ['linked_map_id'],
        ['id'],
    )
