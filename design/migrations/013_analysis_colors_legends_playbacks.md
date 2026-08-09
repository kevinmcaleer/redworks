# 013 — Element colours, colour legends, playbacks

Roadmap 13 (#33). Blueprints become analysis and storytelling tools: elements
carry classification colours a legend explains, Analyze reads the documented
properties as overlays with per-attribute totals, and playbacks step
stakeholders through authored paths.

## New tables

| Table | Holds |
|---|---|
| `color_legends` | What the colours mean. `map_id` null = an organisation template administered centrally; set = that blueprint's legend (one per map) |
| `playbacks` | Authored walks: name, description, ordered element ids in JSONB. Ten per blueprint — Blueworks' own ceiling, enforced in the service |

## New columns

| Table | Column | Why |
|---|---|---|
| `nodes` | `color` | The classification colour. A column rather than a corner of `data` because it is a claim the legend explains, the snapshot preserves and Analyze reads |

## Snapshot payload: schema_version 2

Payloads now carry node colours and the playback list. This is the first real
use of Roadmap 12's reader-migration machinery: `UPGRADES[2]` lifts a v1
payload by giving it the empty playbook list it implicitly had (colours need
no touch — readers use `.get`). Every snapshot taken before this chunk keeps
restoring, and restores re-map playbook step ids through the same ref
resolution the canvas restore uses.

## Analyze

No schema of its own: Analyze is a *read* of `element_property_values`
(`GET /maps/{id}/analyze`). Numbers and durations total and carry a `max` so
bars can be sized against the map's biggest value; choices and text count
occurrences instead — a sum of "high" would be nonsense, but "high appears
four times" is a finding. Cycle Time appears as a derived attribute, work plus
wait per element, exactly as the Details dialog derives it. Viewers get the
published snapshot's numbers, materialised through the same builder.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 012 → 013
```

Applied to the development database (192.168.2.3:5433) on 2026-08-09. Additive
only.
