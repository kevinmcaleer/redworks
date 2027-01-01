# 022 — The order of areas

| Table | Column | Why |
|---|---|---|
| `spaces` | `position` | Where an area comes among its siblings. Null until somebody orders them |

Nothing is backfilled: areas nobody has ordered are still read by name.

```bash
cd backend
uv run alembic upgrade head   # 021 → 022
```
