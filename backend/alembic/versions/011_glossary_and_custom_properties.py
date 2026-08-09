"""glossary, custom properties, per-org property visibility

Roadmap 11 (#31). The vocabulary layer: every text answer becomes a glossary
term in a category named after its property, the type-ahead offers those terms
back, and an organisation can shape the questions themselves — add its own
Text/Number properties, hide predefined ones it never asks.

Four changes:

* ``glossary_values`` — one term per (organisation, category, value), where
  the category is the property key it was said in. Case-insensitively unique,
  because "Finance" and "finance" becoming one entry is the point of the table.
* ``property_definitions`` grows ``color`` and ``enumerated``, and its key
  uniqueness becomes per-owner: one global "participants", one "priority" per
  organisation. Two partial indexes rather than a plain unique on
  ``(organization_id, key)``, which would treat the predefined set's NULLs as
  distinct and let it carry duplicates.
* ``hidden_properties`` — an organisation's decision not to ask a predefined
  question. A row per (org, definition) rather than a flag on the definition,
  which is shared and would hide it for everyone at once.
* ``element_property_values.glossary_value_id`` — which term an answer is.
  SET NULL on delete: removing a term retracts the vocabulary, not the answer.

The backfill then reads everything already documented — text property values
and every ``nodes.participant`` — into the glossary, and links the value rows
to the terms they created. Documentation that predates the glossary is still
vocabulary; leaving it out would make the type-ahead lie about what the
organisation already says.

Revision ID: 011
Revises: 010
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = '011'
down_revision: Union[str, None] = '010'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'glossary_values',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('category', sa.String(length=50), nullable=False),
        sa.Column('value', sa.String(length=255), nullable=False),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('visibility_status', sa.String(length=20), nullable=False,
                  server_default=sa.text("'when_used'")),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('uq_glossary_org_category_value', 'glossary_values',
                    ['organization_id', 'category', sa.text('lower(value)')],
                    unique=True)
    op.create_index('ix_glossary_org_category', 'glossary_values',
                    ['organization_id', 'category'])

    op.add_column('property_definitions',
                  sa.Column('color', sa.String(length=20), nullable=True))
    op.add_column('property_definitions',
                  sa.Column('enumerated', sa.Boolean(), nullable=False,
                            server_default=sa.text('false')))

    op.drop_constraint('property_definitions_key_key', 'property_definitions',
                       type_='unique')
    op.create_index('uq_property_definitions_global_key', 'property_definitions',
                    ['key'], unique=True,
                    postgresql_where=sa.text('organization_id IS NULL'))
    op.create_index('uq_property_definitions_org_key', 'property_definitions',
                    ['organization_id', 'key'], unique=True,
                    postgresql_where=sa.text('organization_id IS NOT NULL'))

    op.create_table(
        'hidden_properties',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('definition_id', UUID(as_uuid=True),
                  sa.ForeignKey('property_definitions.id', ondelete='CASCADE'),
                  nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.UniqueConstraint('organization_id', 'definition_id',
                            name='uq_hidden_property'),
    )
    op.create_index('ix_hidden_properties_organization_id', 'hidden_properties',
                    ['organization_id'])

    op.add_column('element_property_values',
                  sa.Column('glossary_value_id', UUID(as_uuid=True),
                            sa.ForeignKey('glossary_values.id', ondelete='SET NULL'),
                            nullable=True))
    op.create_index('ix_element_property_values_glossary_value_id',
                    'element_property_values', ['glossary_value_id'])

    _capture_existing_vocabulary()
    _link_values_to_terms()


#: How a value row finds its organisation: through the map its target sits on.
#: The polymorphic target means three joins, one per kind.
_ORG_OF_TARGET = {
    'node': 'JOIN nodes t ON epv.target_id = t.id '
            'JOIN process_maps pm ON pm.id = t.map_id',
    'milestone': 'JOIN milestones t ON epv.target_id = t.id '
                 'JOIN process_maps pm ON pm.id = t.map_id',
    'map': 'JOIN process_maps pm ON pm.id = epv.target_id',
}


def _capture_existing_vocabulary() -> None:
    """Everything already said in a text property becomes a glossary term."""
    value_sources = [
        f"""
        SELECT pm.organization_id AS org_id, d.key AS category,
               epv.value_text AS value
        FROM element_property_values epv
        JOIN property_definitions d ON d.id = epv.definition_id
             AND d.value_type IN ('text', 'text_list')
        {joins}
        WHERE epv.target_kind = '{kind}'
          AND epv.value_text IS NOT NULL AND btrim(epv.value_text) <> ''
        """
        for kind, joins in _ORG_OF_TARGET.items()
    ]
    # Participants live on the node, not in the value table — see migration 010.
    value_sources.append(
        """
        SELECT pm.organization_id, 'participants', n.participant
        FROM nodes n
        JOIN process_maps pm ON pm.id = n.map_id
        WHERE n.participant IS NOT NULL AND btrim(n.participant) <> ''
        """
    )

    op.execute(
        f"""
        INSERT INTO glossary_values
            (id, organization_id, category, value, visibility_status,
             created_at, updated_at)
        SELECT gen_random_uuid(), org_id, category, min(value), 'when_used',
               now(), now()
        FROM ({' UNION ALL '.join(value_sources)}) AS said
        GROUP BY org_id, category, lower(value)
        """
    )


def _link_values_to_terms() -> None:
    """Point each text answer at the term it just created."""
    for kind, joins in _ORG_OF_TARGET.items():
        op.execute(
            f"""
            UPDATE element_property_values AS target_row
            SET glossary_value_id = matched.term_id
            FROM (
                SELECT epv.id AS value_id, gv.id AS term_id
                FROM element_property_values epv
                JOIN property_definitions d ON d.id = epv.definition_id
                     AND d.value_type IN ('text', 'text_list')
                {joins}
                JOIN glossary_values gv
                     ON gv.organization_id = pm.organization_id
                     AND gv.category = d.key
                     AND lower(gv.value) = lower(epv.value_text)
                WHERE epv.target_kind = '{kind}'
                  AND epv.value_text IS NOT NULL
            ) AS matched
            WHERE target_row.id = matched.value_id
            """
        )


def downgrade() -> None:
    op.drop_index('ix_element_property_values_glossary_value_id',
                  table_name='element_property_values')
    op.drop_column('element_property_values', 'glossary_value_id')
    op.drop_table('hidden_properties')
    op.drop_index('uq_property_definitions_org_key',
                  table_name='property_definitions')
    op.drop_index('uq_property_definitions_global_key',
                  table_name='property_definitions')
    op.create_unique_constraint('property_definitions_key_key',
                                'property_definitions', ['key'])
    op.drop_column('property_definitions', 'enumerated')
    op.drop_column('property_definitions', 'color')
    op.drop_table('glossary_values')
