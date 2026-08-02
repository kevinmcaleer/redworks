# Migration 002 — server defaults, timestamptz, and seeded interim identity

**Revision:** `002` · **Revises:** `001` · **Applied:** 2026-08-02
**Roadmap:** [#21](https://github.com/kevinmcaleer/redworks/issues/21) · closes
[#9](https://github.com/kevinmcaleer/redworks/issues/9),
[#10](https://github.com/kevinmcaleer/redworks/issues/10)

## Why

Three defects and one prerequisite.

### Defaults that never reached the database (#9)

Migration 001 declared defaults with SQLAlchemy's Python-side `default=`:

```python
sa.Column('is_active', sa.Boolean(), default=True)
```

`default=` is applied by the SQLAlchemy Core insert path and emits **no DDL**.
The column was created with no `DEFAULT` clause and no `NOT NULL`, so any insert
that bypassed the ORM — raw SQL, `COPY`, a seed script, psql by hand — left
`is_active` as `NULL`. Code treating it as a boolean then saw neither true nor
false.

Nine columns were affected: `users.is_active`, `process_maps.version`,
`process_maps.status`, `swimlanes.order_index`, `edges.edge_type`,
`edges.waypoints`, `nodes.data`, `improvement_areas.priority`,
`improvement_areas.status`.

### Timezone-naive timestamps (#10)

All twenty timestamp columns were `timestamp without time zone`. Redworks is
multi-tenant with organizations that may span time zones, and OAuth token
expiry is compared against wall-clock time; naive timestamps make "when did this
happen" ambiguous and raise `TypeError` when compared with aware values in
Python. Cheap to change now, expensive once there is production data.

### Interim identity

`process_maps.organization_id` and `created_by` are `NOT NULL` foreign keys, but
authentication does not land until [#23](https://github.com/kevinmcaleer/redworks/issues/23).
The API therefore needs an organization and user to attribute writes to.

## What it does

1. Adds `server_default` to the nine columns above.
2. Backfills existing `NULL`s to the new default value.
3. Makes those nine columns `NOT NULL`, matching the ORM's contract.
4. Converts all twenty timestamp columns to `timestamptz`, interpreting existing
   naive values as UTC (`AT TIME ZONE 'UTC'`) — which is what `func.now()` wrote.
5. Makes `created_at` `NOT NULL` on `oauth_accounts`, `organization_members` and
   `team_members`, which 001 left nullable despite the ORM declaring otherwise.
   Caught by `alembic check` rather than by hand.
6. Seeds the interim identity with fixed UUIDs:

   | Row | UUID | Value |
   |---|---|---|
   | Organization | `…0001` | "Default Organization", slug `default` |
   | User | `…0002` | `system@redworks.local`, "System User" |
   | Membership | generated | role `owner` |

   All three inserts are `ON CONFLICT DO NOTHING`, so re-running against a
   seeded database is a no-op.

## Ordering

Backfill happens **after** the defaults are attached but **before** `NOT NULL`
is applied — reversing any of those three steps fails on a database with
existing rows.

## Reversibility

`downgrade()` restores naive timestamps, drops the `NOT NULL` constraints and
the server defaults, and removes the seeded rows. Verified by a full
`downgrade 001` → `upgrade head` round trip against the development database:
20 timestamptz columns → 0 → 20, seed row present → absent → present.

`alembic check` reports no drift after upgrading, so the models and the database
agree exactly. Worth running in CI — it is what caught the missing `NOT NULL`
constraints in step 5.

## Follow-up

- `updated_at` still relies on the ORM's `onupdate=func.now()`; there is no
  database trigger, so a raw `UPDATE` will not advance it. Acceptable while all
  writes go through the API — revisit if that stops being true.
- Roadmap 03 (#23) migrates the seeded ownership to the first registered admin
  and removes the placeholder identity.

## Applying

```bash
cd backend
./.venv/bin/alembic upgrade head
```
