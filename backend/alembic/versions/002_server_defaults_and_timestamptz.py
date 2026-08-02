"""server defaults, timestamptz, and seeded interim identity

Corrects three defects in the initial schema and seeds the placeholder
identity the API depends on until authentication lands:

* Issue #9 — 001 used SQLAlchemy's Python-side ``default=``, which emits no
  DDL. Columns were created with no DEFAULT, so any insert outside the ORM
  (raw SQL, COPY, seed script) left them NULL.
* Issue #10 — timestamps were ``timestamp without time zone``. A multi-tenant
  tool comparing wall-clock times needs ``timestamptz``.
* Roadmap 01 — seeds a default organization and system user so the interim
  ``get_current_user`` stub has rows to point at. Roadmap 03 (#23) migrates
  this ownership to the first registered admin and removes the seed.

Revision ID: 002
Revises: 001
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "002"
down_revision: Union[str, None] = "001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Interim identity. Fixed UUIDs so the stub dependency can resolve them
# without a lookup by name, and so re-running against a seeded database is a
# no-op rather than creating duplicates.
SYSTEM_ORG_ID = "00000000-0000-0000-0000-000000000001"
SYSTEM_USER_ID = "00000000-0000-0000-0000-000000000002"

# (table, column, server_default) for columns that had a Python-side default only.
VALUE_DEFAULTS = [
    ("users", "is_active", sa.text("true")),
    ("process_maps", "version", sa.text("1")),
    ("process_maps", "status", sa.text("'draft'")),
    ("swimlanes", "order_index", sa.text("0")),
    ("edges", "edge_type", sa.text("'default'")),
    ("edges", "waypoints", sa.text("'[]'::jsonb")),
    ("nodes", "data", sa.text("'{}'::jsonb")),
    ("improvement_areas", "priority", sa.text("'medium'")),
    ("improvement_areas", "status", sa.text("'identified'")),
]

# (table, column, nullable) for every timestamp column.
TIMESTAMP_COLUMNS = [
    ("organizations", "created_at", False),
    ("organizations", "updated_at", False),
    ("users", "created_at", False),
    ("users", "updated_at", False),
    ("oauth_accounts", "token_expires_at", True),
    ("oauth_accounts", "created_at", False),
    ("teams", "created_at", False),
    ("teams", "updated_at", False),
    ("organization_members", "created_at", False),
    ("team_members", "created_at", False),
    ("process_maps", "created_at", False),
    ("process_maps", "updated_at", False),
    ("swimlanes", "created_at", False),
    ("swimlanes", "updated_at", False),
    ("nodes", "created_at", False),
    ("nodes", "updated_at", False),
    ("edges", "created_at", False),
    ("edges", "updated_at", False),
    ("improvement_areas", "created_at", False),
    ("improvement_areas", "updated_at", False),
]

# Timestamps 001 left nullable on the join/link tables. They already carry a
# server default; the ORM declares them NOT NULL, so the database must agree.
NOT_NULL_TIMESTAMPS = [
    ("oauth_accounts", "created_at"),
    ("organization_members", "created_at"),
    ("team_members", "created_at"),
]

# Columns the ORM treats as NOT NULL that 001 left nullable.
NOT_NULL_COLUMNS = [
    ("users", "is_active", sa.Boolean()),
    ("process_maps", "version", sa.Integer()),
    ("process_maps", "status", sa.String(50)),
    ("swimlanes", "order_index", sa.Integer()),
    ("edges", "edge_type", sa.String(50)),
    ("edges", "waypoints", sa.dialects.postgresql.JSONB()),
    ("nodes", "data", sa.dialects.postgresql.JSONB()),
    ("improvement_areas", "priority", sa.String(50)),
    ("improvement_areas", "status", sa.String(50)),
]


def _backfill_nulls() -> None:
    """Existing rows may hold NULL where the ORM now guarantees a value."""
    for table, column, default in VALUE_DEFAULTS:
        op.execute(
            f"UPDATE {table} SET {column} = {default.text} WHERE {column} IS NULL"
        )


def upgrade() -> None:
    for table, column, default in VALUE_DEFAULTS:
        op.alter_column(table, column, server_default=default)

    _backfill_nulls()

    for table, column, type_ in NOT_NULL_COLUMNS:
        op.alter_column(table, column, existing_type=type_, nullable=False)

    # Naive timestamps are interpreted as UTC, which is what func.now() wrote.
    for table, column, nullable in TIMESTAMP_COLUMNS:
        op.alter_column(
            table,
            column,
            type_=sa.DateTime(timezone=True),
            existing_type=sa.DateTime(),
            existing_nullable=nullable,
            postgresql_using=f"{column} AT TIME ZONE 'UTC'",
        )

    for table, column in NOT_NULL_TIMESTAMPS:
        op.execute(f"UPDATE {table} SET {column} = now() WHERE {column} IS NULL")
        op.alter_column(
            table,
            column,
            existing_type=sa.DateTime(timezone=True),
            nullable=False,
        )

    op.execute(
        f"""
        INSERT INTO organizations (id, name, slug)
        VALUES ('{SYSTEM_ORG_ID}', 'Default Organization', 'default')
        ON CONFLICT (id) DO NOTHING
        """
    )
    op.execute(
        f"""
        INSERT INTO users (id, email, display_name, is_active)
        VALUES ('{SYSTEM_USER_ID}', 'system@redworks.local', 'System User', true)
        ON CONFLICT (id) DO NOTHING
        """
    )
    op.execute(
        f"""
        INSERT INTO organization_members (id, organization_id, user_id, role)
        VALUES (gen_random_uuid(), '{SYSTEM_ORG_ID}', '{SYSTEM_USER_ID}', 'owner')
        ON CONFLICT (organization_id, user_id) DO NOTHING
        """
    )


def downgrade() -> None:
    op.execute(
        f"DELETE FROM organization_members WHERE user_id = '{SYSTEM_USER_ID}'"
    )
    op.execute(f"DELETE FROM users WHERE id = '{SYSTEM_USER_ID}'")
    op.execute(f"DELETE FROM organizations WHERE id = '{SYSTEM_ORG_ID}'")

    for table, column in NOT_NULL_TIMESTAMPS:
        op.alter_column(
            table,
            column,
            existing_type=sa.DateTime(timezone=True),
            nullable=True,
        )

    for table, column, nullable in TIMESTAMP_COLUMNS:
        op.alter_column(
            table,
            column,
            type_=sa.DateTime(),
            existing_type=sa.DateTime(timezone=True),
            existing_nullable=nullable,
        )

    for table, column, type_ in NOT_NULL_COLUMNS:
        op.alter_column(table, column, existing_type=type_, nullable=True)

    for table, column, _ in VALUE_DEFAULTS:
        op.alter_column(table, column, server_default=None)
