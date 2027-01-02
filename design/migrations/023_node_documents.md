# 023 — What steps do to documents

| Table | Why |
|---|---|
| `node_documents` | One row for each thing a step does to a document: create, update, review, approve, use, archive, destroy |

Documents themselves are `glossary_values` in the category `key_documents`, so
there is no table for them. Nothing is backfilled: free-text inputs and outputs
stay as they are.

```bash
cd backend
uv run alembic upgrade head   # 022 → 023
```
