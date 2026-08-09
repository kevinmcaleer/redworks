"""attached_to_node_id for boundary events

Roadmap 07 (#27). One column — the rest of the chunk is data.

That is the point of the Roadmap 05 split: five task types, three gateways and
eleven event subtypes arrive as ``subtype`` values without touching the schema.
Only boundary events need somewhere to record *what they are attached to*,
because that is a relationship rather than a flavour.

``ON DELETE CASCADE``: a boundary event is something that can happen while a
particular piece of work is going on, so it has no meaning without that work.
Deleting the activity takes its boundary events with it.

**Not columns**, per the issue: loop markers, the interrupting flag and the
External Participant reference live in ``nodes.data``. Each applies to a
minority of elements, and a column that is null for nine rows in ten is a worse
record of the fact than a key that is simply absent.

Revision ID: 007
Revises: 006
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '007'
down_revision: Union[str, Sequence[str], None] = '006'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('nodes', sa.Column('attached_to_node_id', sa.UUID(), nullable=True))
    op.create_index(
        op.f('ix_nodes_attached_to_node_id'), 'nodes', ['attached_to_node_id'], unique=False
    )
    op.create_foreign_key(
        'fk_nodes_attached_to_node_id', 'nodes', 'nodes',
        ['attached_to_node_id'], ['id'], ondelete='CASCADE',
    )


def downgrade() -> None:
    """Downgrade schema.

    Boundary events survive as detached intermediate-looking events rather than
    being deleted. They record something real about the process, and dropping a
    column is no reason to lose it.
    """
    op.drop_constraint('fk_nodes_attached_to_node_id', 'nodes', type_='foreignkey')
    op.drop_index(op.f('ix_nodes_attached_to_node_id'), table_name='nodes')
    op.drop_column('nodes', 'attached_to_node_id')
