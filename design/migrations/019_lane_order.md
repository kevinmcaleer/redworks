# 019 — Lane order

| Table | Column | Why |
|---|---|---|
| `process_maps` | `lane_order` | Role names in the order the lanes were dragged into, top first. `""` is the lane with no role |

Empty by default, which draws lanes in the order the process first mentions
them, as before. Snapshots carry it; older ones restore with none.

```bash
cd backend
uv run alembic upgrade head   # 018 → 019
```
