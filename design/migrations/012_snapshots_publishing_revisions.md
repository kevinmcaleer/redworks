# 012 — Snapshots, publishing, revision events

Roadmap 12 (#32). Work-in-progress stops being the public truth: editors
snapshot the blueprint, restore any snapshot, and publish one as the version
viewers see, while every mutating API call lands in an attributed revision
trail.

## New tables

| Table | Holds |
|---|---|
| `snapshots` | The whole blueprint serialised into one immutable JSONB payload, with a per-map version number and `schema_version` |
| `revision_events` | Who changed what, when, on which blueprint — with the actor's name denormalised as well as referenced |

## New columns

| Table | Column | Why |
|---|---|---|
| `process_maps` | `published_snapshot_id` | The version viewers see. Null = never published = invisible to viewers. SET NULL so a snapshot delete can never take the map |

## The payload, and its versioning

A snapshot serialises milestones, lanes, nodes, edges, element property values
and every documentation column. Element ids ride along as `ref` strings, and
restore feeds them back through the canvas reconciler as `local_id`s — an
element that still exists keeps its id (and its problems, attachments, deep
links), and one deleted since the snapshot is revived *under its original id*
(the reconciler now honours a UUID-shaped `local_id` for new rows).

`schema_version` travels inside every payload. Readers lift old payloads
through `app.services.snapshots.UPGRADES` — one registered function per
version step — so later chunks (playbacks, decisions) can extend the payload
without stranding what was already published. A payload *newer* than the
reader is refused with 409 rather than misread.

## Viewer semantics

Enforced in one place: `get_owned_map` 404s a viewer asking about a
never-published or archived blueprint, which covers every map-scoped route at
once. The read surfaces (canvas, discovery, documentation, mermaid, details)
additionally serve viewers from the published snapshot — materialised into
transient model objects and pushed through the same layout/numbering/mermaid
code the live views use, so "identical on every view" is a property of the
code path. Editors get the same rendering with `?published=true`, which is
what the View mode toggle uses.

## Revision grain

One event per mutating API call. Element-scoped calls (details, problems,
attachments) attribute the element; bulk saves record what kind of save they
were. Coarse on purpose: an audit trail that invented per-element detail it
could not attribute would be worse than one honest about its resolution.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 011 → 012
```

Applied to the development database (192.168.2.3:5433) on 2026-08-09. Additive
only — no backfill; history begins when the trail does.
