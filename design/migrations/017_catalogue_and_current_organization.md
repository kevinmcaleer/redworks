# 017 — Systems and roles catalogue, current organisation

For the capture workspace: one list of systems and roles per organisation, and
people who belong to more than one organisation.

## New columns

| Table | Column | Why |
|---|---|---|
| `glossary_values` | `aliases` | Other names for a term, so "APO" and "SAP APO" are one system |
| `glossary_values` | `lifecycle` | in_use, planned, being_replaced or retired |
| `users` | `current_organization_id` | Which membership requests resolve to. Null means the earliest, as before |

Systems and roles are not new tables. They are the glossary terms in the
`systems` and `participants` categories, which steps already link to, so
everything recorded before this shows up in the lists.

## Not a schema change

A decision's "no" route is `no_to` in `nodes.data`, holding a step's id.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 016 → 017
```

Additive only, with defaults, so existing rows need nothing doing. Downgrading
drops the columns and with them any aliases and statuses.
