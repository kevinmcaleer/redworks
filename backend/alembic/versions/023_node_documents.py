"""what each step does to a document

``node_documents`` — one row for each "this step creates that document".
Documents themselves are ``glossary_values`` in the ``key_documents`` category.

Revision ID: 023
Revises: 022
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = '023'
down_revision: Union[str, None] = '022'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'node_documents',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('node_id', UUID(as_uuid=True),
                  sa.ForeignKey('nodes.id', ondelete='CASCADE'), nullable=False),
        sa.Column('document_id', UUID(as_uuid=True),
                  sa.ForeignKey('glossary_values.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('action', sa.String(20), nullable=False),
        sa.Column('status', sa.String(100), nullable=True),
        sa.Column('position', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('created_at', sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True),
                  server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint('node_id', 'document_id', 'action',
                            name='uq_node_document_action'),
    )
    op.create_index('ix_node_documents_node_id', 'node_documents', ['node_id'])
    op.create_index('ix_node_documents_document_id', 'node_documents', ['document_id'])


def downgrade() -> None:
    op.drop_table('node_documents')
