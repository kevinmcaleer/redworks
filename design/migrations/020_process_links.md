# 020 — Hand-overs between processes

| Table | Column | Why |
|---|---|---|
| `process_links` | `from_map_id`, `to_map_id` | One process handing over to another. Said once, drawn in both, and as an arrow on every map above them |
| `process_links` | `what` | What is handed over, such as "Approved invoices". Optional |
| `process_links` | `organization_id` | The organisation both processes belong to |

A pair of processes links once each way, and a process cannot link to itself.
Deleting either process deletes the link. Nothing is backfilled.

```bash
cd backend
uv run alembic upgrade head   # 019 → 020
```
