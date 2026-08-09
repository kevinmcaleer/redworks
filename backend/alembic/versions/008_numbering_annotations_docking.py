"""numbering, annotations and docking points

Roadmap 08 (#28). Power editing needs somewhere to keep four things.

* ``nodes.custom_number`` — a number the modeller chose, overriding the one
  derived from flow order. **Free text, not an integer**: real numbering
  schemes look like "3a" and "2.1", and forcing them into an int would mean
  refusing the ones people actually use. Duplicates are allowed and flagged in
  the editor rather than rejected, because a clash is a decision the modeller
  has to make and silently renumbering would make it for them.
* ``process_maps.show_numbering`` — whether numbers are drawn. Per blueprint
  rather than per user: two people discussing "step 4" need to be looking at
  the same thing.
* ``edges.source_handle`` / ``target_handle`` — which point on each element a
  line docks to. The issue's schema list did not name these, but docking has to
  live somewhere and ``waypoints`` is a list of routing points; a docking point
  is not a waypoint. Null means "wherever the renderer would put it", which is
  what every line drawn before this migration means.

**Annotations need no column at all.** They are a fourth ``kind`` — an artifact
rather than a flow element, which is a distinction BPMN itself makes. Roadmap 05
said there were three kinds and there would not be more; that was about flow
elements, and those three are indeed closed. See ``app.models.node_kinds``.

Revision ID: 008
Revises: 007
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '008'
down_revision: Union[str, Sequence[str], None] = '007'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('nodes', sa.Column('custom_number', sa.String(length=20), nullable=True))
    op.add_column(
        'process_maps',
        sa.Column(
            'show_numbering', sa.Boolean(), server_default=sa.text('false'), nullable=False
        ),
    )
    op.add_column('edges', sa.Column('source_handle', sa.String(length=50), nullable=True))
    op.add_column('edges', sa.Column('target_handle', sa.String(length=50), nullable=True))


def downgrade() -> None:
    """Downgrade schema.

    Custom numbers and docking choices are lost — there is nowhere in the
    pre-008 schema to put them. Annotations survive as nodes of a kind the
    older code does not recognise, which it renders as a plain box rather than
    refusing to open the map.
    """
    op.drop_column('edges', 'target_handle')
    op.drop_column('edges', 'source_handle')
    op.drop_column('process_maps', 'show_numbering')
    op.drop_column('nodes', 'custom_number')
