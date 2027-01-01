# 021 — Procedure

| Table | Column | Why |
|---|---|---|
| `process_maps` | `procedure` | What the Procedure view says before the first step: `purpose`, `when`, `needs`, `owner`, `check_by` |

Empty by default. Snapshots carry it; older ones restore with none. The
instructions are not here: each step keeps its own in `nodes.data`, as
`instructions` and `done_when`.

```bash
cd backend
uv run alembic upgrade head   # 020 → 021
```
