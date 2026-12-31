"""systems and roles catalogue; the organization a user is working in

* ``glossary_values.aliases`` / ``lifecycle`` — a system or role is a glossary
  term with other names and a place in its life. Extending the row keeps every
  answer already linked to it linked.
* ``users.current_organization_id`` — which of their organizations a user last
  switched to. Null keeps the previous behaviour: their earliest membership.

Revision ID: 017
Revises: 016
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision: str = '017'
down_revision: Union[str, None] = '016'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'glossary_values',
        sa.Column('aliases', JSONB, nullable=False,
                  server_default=sa.text("'[]'::jsonb")),
    )
    op.add_column(
        'glossary_values',
        sa.Column('lifecycle', sa.String(length=20), nullable=False,
                  server_default=sa.text("'in_use'")),
    )
    op.add_column(
        'users',
        sa.Column('current_organization_id', UUID(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        'users_current_organization_id_fkey', 'users', 'organizations',
        ['current_organization_id'], ['id'], ondelete='SET NULL',
    )


def downgrade() -> None:
    op.drop_column('users', 'current_organization_id')
    op.drop_column('glossary_values', 'lifecycle')
    op.drop_column('glossary_values', 'aliases')
