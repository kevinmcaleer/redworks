# 018 — Future state

A process can have one future state: a copy that remembers where each part of
it came from, so what changed can be worked out rather than written down.

## New columns

| Table | Column | Why |
|---|---|---|
| `process_maps` | `current_state_id` | On a future state, the process it was proposed from. Unique, ON DELETE SET NULL |
| `improvement_areas` | `copied_from_id` | On a copied map, the problem this one was copied from. ON DELETE SET NULL |

## Not a schema change

A step on any copied map holds the step it came from as `copied_from` in
`nodes.data`. The comparison is worked out in the browser from the two outlines.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 017 → 018
```

Two nullable columns, so existing rows need nothing doing. Downgrading keeps
future states as ordinary processes and loses their links.
