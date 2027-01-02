"""who answers for a document, and how it should end

``document_settings`` — whether it needs approval, what happens at the end of
its life and where its template is. ``document_roles`` — the parts of its RACI
that no step says.

Revision ID: 024
Revises: 023
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = '024'
down_revision: Union[str, None] = '023'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column(name, sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False)
        for name in ('created_at', 'updated_at')
    ]


def _term(name: str, **more) -> sa.Column:
    return sa.Column(
        name, UUID(as_uuid=True),
        sa.ForeignKey('glossary_values.id', ondelete='CASCADE'),
        nullable=False, **more,
    )


def upgrade() -> None:
    op.create_table(
        'document_settings',
        _term('document_id', primary_key=True),
        sa.Column('needs_approval', sa.Boolean(), nullable=False,
                  server_default=sa.text('false')),
        sa.Column('ending', sa.String(30), nullable=False,
                  server_default='undecided'),
        sa.Column('keep_for', sa.String(100), nullable=True),
        sa.Column('template_url', sa.String(2000), nullable=True),
        *_timestamps(),
    )
    op.create_table(
        'document_roles',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        _term('document_id'),
        _term('role_id'),
        sa.Column('part', sa.String(20), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint('document_id', 'role_id', name='uq_document_role'),
    )
    op.create_index('ix_document_roles_role_id', 'document_roles', ['role_id'])
    op.create_index(
        'uq_document_accountable', 'document_roles', ['document_id'], unique=True,
        postgresql_where=sa.text("part = 'accountable'"),
    )


def downgrade() -> None:
    op.drop_table('document_roles')
    op.drop_table('document_settings')
