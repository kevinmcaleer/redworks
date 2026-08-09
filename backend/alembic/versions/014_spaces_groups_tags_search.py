"""spaces, space members, tags, search indexes

Roadmap 14 (#34). Redworks scales past one team: blueprints organise into
nested, access-controlled spaces with per-space privileges and group-based
access, artifacts take tags, and full-text indexes back account-wide search.

* ``spaces`` — nested shelves with an opinion about who may look inside.
  ``inherit_permissions`` makes a child follow its parent's participants by
  default, overridable per child.
* ``space_members`` — one participant's standing: a user, a group (teams
  reused as org-level groups), or a synthetic builtin group (all_editors,
  all_admins), with Blueworks' named privileges.
* ``process_maps.space_id`` — where a blueprint lives. The migration files
  every existing blueprint into a per-organisation "General" space so nothing
  is orphaned by the feature arriving.
* ``tags`` / ``artifact_tags`` — labels on blueprints and spaces.
* GIN expression indexes for full-text search over names, labels,
  descriptions, documentation and property values — expression indexes rather
  than materialised tsvector columns, because nothing then has to be kept in
  step on every write.

Revision ID: 014
Revises: 013
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = '014'
down_revision: Union[str, None] = '013'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'spaces',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('parent_space_id', UUID(as_uuid=True),
                  sa.ForeignKey('spaces.id', ondelete='CASCADE'), nullable=True),
        sa.Column('name', sa.String(length=255), nullable=False),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('inherit_permissions', sa.Boolean(), nullable=False,
                  server_default=sa.text('true')),
        sa.Column('archived', sa.Boolean(), nullable=False,
                  server_default=sa.text('false')),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
    )
    op.create_index('ix_spaces_organization_id', 'spaces', ['organization_id'])
    op.create_index('ix_spaces_parent_space_id', 'spaces', ['parent_space_id'])

    op.create_table(
        'space_members',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('space_id', UUID(as_uuid=True),
                  sa.ForeignKey('spaces.id', ondelete='CASCADE'), nullable=False),
        sa.Column('user_id', UUID(as_uuid=True),
                  sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=True),
        sa.Column('team_id', UUID(as_uuid=True),
                  sa.ForeignKey('teams.id', ondelete='CASCADE'), nullable=True),
        sa.Column('builtin_group', sa.String(length=20), nullable=True),
        sa.Column('blueprint_processes', sa.Boolean(), nullable=False,
                  server_default=sa.text('true')),
        sa.Column('compose_decisions', sa.Boolean(), nullable=False,
                  server_default=sa.text('false')),
        sa.Column('edit_space', sa.Boolean(), nullable=False,
                  server_default=sa.text('false')),
        sa.Column('manage_space', sa.Boolean(), nullable=False,
                  server_default=sa.text('false')),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.UniqueConstraint('space_id', 'user_id', name='uq_space_member_user'),
        sa.UniqueConstraint('space_id', 'team_id', name='uq_space_member_team'),
        sa.UniqueConstraint('space_id', 'builtin_group', name='uq_space_member_builtin'),
        sa.CheckConstraint(
            'num_nonnulls(user_id, team_id, builtin_group) = 1',
            name='ck_space_member_one_subject',
        ),
    )
    op.create_index('ix_space_members_space_id', 'space_members', ['space_id'])

    op.add_column(
        'process_maps',
        sa.Column('space_id', UUID(as_uuid=True),
                  sa.ForeignKey('spaces.id', ondelete='SET NULL',
                                name='fk_process_maps_space'),
                  nullable=True),
    )
    op.create_index('ix_process_maps_space_id', 'process_maps', ['space_id'])

    op.create_table(
        'tags',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('organization_id', UUID(as_uuid=True),
                  sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('name', sa.String(length=50), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.UniqueConstraint('organization_id', 'name', name='uq_tag_org_name'),
    )
    op.create_index('ix_tags_organization_id', 'tags', ['organization_id'])

    op.create_table(
        'artifact_tags',
        sa.Column('id', UUID(as_uuid=True), primary_key=True,
                  server_default=sa.text('gen_random_uuid()')),
        sa.Column('tag_id', UUID(as_uuid=True),
                  sa.ForeignKey('tags.id', ondelete='CASCADE'), nullable=False),
        sa.Column('target_kind', sa.String(length=20), nullable=False),
        sa.Column('target_id', UUID(as_uuid=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False,
                  server_default=sa.text('now()')),
        sa.UniqueConstraint('tag_id', 'target_kind', 'target_id',
                            name='uq_artifact_tag'),
    )
    op.create_index('ix_artifact_tags_target_id', 'artifact_tags', ['target_id'])

    # Full-text search: expression indexes, so nothing is maintained on write.
    op.execute(
        "CREATE INDEX ix_maps_fts ON process_maps USING gin("
        "to_tsvector('english', coalesce(name, '') || ' ' || "
        "coalesce(description, '') || ' ' || coalesce(documentation, '')))"
    )
    op.execute(
        "CREATE INDEX ix_nodes_fts ON nodes USING gin("
        "to_tsvector('english', coalesce(label, '') || ' ' || "
        "coalesce(description, '') || ' ' || coalesce(documentation, '')))"
    )
    op.execute(
        "CREATE INDEX ix_property_values_fts ON element_property_values "
        "USING gin(to_tsvector('english', coalesce(value_text, '')))"
    )

    _file_existing_blueprints()


def _file_existing_blueprints() -> None:
    """Every blueprint gets a shelf: a per-organisation "General" space.

    Only organisations that actually have blueprints get one — an empty
    organisation starting fresh should start with an empty Library. No
    members are added: a space with no rows is visible to the organisation
    by role alone, which is exactly what those blueprints were before.
    """
    op.execute(
        """
        INSERT INTO spaces (id, organization_id, name, description)
        SELECT gen_random_uuid(), org.id, 'General',
               'Where everything lived before spaces existed'
        FROM (SELECT DISTINCT organization_id AS id FROM process_maps) AS org
        """
    )
    op.execute(
        """
        UPDATE process_maps
        SET space_id = spaces.id
        FROM spaces
        WHERE spaces.organization_id = process_maps.organization_id
          AND spaces.name = 'General'
          AND spaces.parent_space_id IS NULL
          AND process_maps.space_id IS NULL
        """
    )


def downgrade() -> None:
    op.execute('DROP INDEX IF EXISTS ix_property_values_fts')
    op.execute('DROP INDEX IF EXISTS ix_nodes_fts')
    op.execute('DROP INDEX IF EXISTS ix_maps_fts')
    op.drop_table('artifact_tags')
    op.drop_table('tags')
    op.drop_constraint('fk_process_maps_space', 'process_maps', type_='foreignkey')
    op.drop_column('process_maps', 'space_id')
    op.drop_table('space_members')
    op.drop_table('spaces')
