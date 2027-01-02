# 024 — Document settings and roles

| Table | Why |
|---|---|
| `document_settings` | Whether a document needs approval, what happens to it at the end, how long it is kept, and its template. No row means the defaults |
| `document_roles` | The accountable, consulted and informed roles no step speaks for. One accountable role per document |

```bash
cd backend
uv run alembic upgrade head   # 023 → 024
```
