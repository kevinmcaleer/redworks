"""participant, pinned, diagram_generated_at

Roadmap 06 (#26). Three columns that Create Diagram needs.

* ``nodes.participant`` — who does the work. A column rather than a corner of
  ``data`` because the whole lane coupling pivots on it: generation groups by
  it, dragging an activity into another lane rewrites it, and typing a new one
  creates a lane. The issue's schema list did not name it, but a JSONB key
  cannot carry that weight legibly.
* ``nodes.pinned`` — held where the user put it. Reset Layout leaves pinned
  elements alone, and auto-layout treats them as fixed obstacles rather than
  things to place.
* ``process_maps.diagram_generated_at`` — null until Create Diagram has run.
  It is what the Discovery Map view checks before offering the button, and it
  marks the moment after which outline edits stop propagating (see the
  one-directional sync stance in design/epic.md).

Nothing is backfilled. An existing map has no participants, is unpinned, and
has never had a diagram generated — which is all true.

Revision ID: 006
Revises: 005
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '006'
down_revision: Union[str, Sequence[str], None] = '005'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('nodes', sa.Column('participant', sa.String(length=255), nullable=True))
    op.add_column(
        'nodes',
        sa.Column('pinned', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    )
    op.add_column(
        'process_maps',
        sa.Column('diagram_generated_at', sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema.

    Participants and pins are lost, because there is nowhere in the pre-006
    schema to put them. Positions survive: a pinned node simply stops being
    marked as one and keeps the coordinates it was pinned at.
    """
    op.drop_column('process_maps', 'diagram_generated_at')
    op.drop_column('nodes', 'pinned')
    op.drop_column('nodes', 'participant')
