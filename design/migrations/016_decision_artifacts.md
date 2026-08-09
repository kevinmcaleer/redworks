# 016 — Decision artifacts: artifact_type, tables, rules, task links

Roadmap 19 (#39). The second Blueworks artifact type: business rules modeled
and governed alongside the processes that use them — completing core parity.

## New columns

| Table | Column | Why |
|---|---|---|
| `process_maps` | `artifact_type` | 'process' or 'decision'. One discriminator, because spaces, snapshots, publishing, comments, search and the revision trail all apply identically |

## New tables

| Table | Holds |
|---|---|
| `decision_tables` | One per (sub-)decision node: consideration columns (optionally mapped to data inputs), the named conclusion. One table per node |
| `decision_rules` | The rows: `considerations` (column id → condition text), conclusion, `is_exception`, order |
| `task_decision_links` | A Decision task in a process ↔ the decision artifacts it makes; navigable both ways |

## The diagram

Decision diagrams reuse nodes and edges wholesale: a new node kind
`decision` with subtypes `decision` and `input`, joined by dependency edges
(child feeds parent — the arrows run up). Root versus sub-decision is a fact
about the graph, not a subtype. Top-down auto-layout is a pure client
function (`frontend/src/utils/decisionLayout.ts`).

## Evaluation contract

Documented once, tested, and runnable via
`POST …/decisions/{node}/table/evaluate`: **main rows top-down, first match
wins; exception rows are the else clause** — consulted, also top-down, only
when no main row matched. A consideration matches on case-folded trimmed
equality; an empty consideration is "don't care"; no match anywhere concludes
nothing.

## Privileges

Roadmap 14's reserved Compose Decisions privilege activates: creating and
editing decision artifacts in a space needs it (the write dependency picks
the privilege by `artifact_type`), and Blueprint Processes alone is refused
with 403. Open spaces fall back to org role, as everywhere.

## Snapshots

Payloads move to schema_version 3 to carry decision tables — the third use of
the Roadmap 12 upgrade registry. Older payloads lift on the way in; restores
re-map table node refs through the same resolution as everything else.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 015 → 016
```

Applied to the development database (192.168.2.3:5433) on 2026-08-09.
Additive only.
