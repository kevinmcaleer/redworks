# 014 — Spaces, space members, tags, search indexes

Roadmap 14 (#34). Redworks scales past one team: blueprints organise into
nested, access-controlled spaces with per-space privileges and group-based
access, artifacts take tags, and full-text indexes back account-wide search.

## New tables

| Table | Holds |
|---|---|
| `spaces` | Nested shelves with an opinion about who may look inside; `inherit_permissions` makes a child follow its parent by default |
| `space_members` | One participant's standing: a user, a group (teams reused), or a builtin group (`all_editors`, `all_admins`), with Blueworks' named privileges |
| `tags` / `artifact_tags` | Labels on blueprints and spaces, case-insensitively reused |

## New columns

| Table | Column | Why |
|---|---|---|
| `process_maps` | `space_id` | Where a blueprint lives. Null = unfiled, visible org-wide by role. SET NULL backstop; the service refuses non-empty space deletes |

## The access rule

* Org admins see every space.
* A space with **no** effective rows is open to the whole organisation by
  role — which is what the migration's per-org "General" space is, and what
  the world was before spaces existed.
* A space **with** rows is visible only to matching subjects; effective rows
  are its own plus its ancestors' while inheritance is on.
* Effective ability is org role ∩ space privilege, enforced in
  `get_owned_map` / `get_writable_map` so it holds for every map-scoped route.

## Search

GIN **expression** indexes over maps, nodes and property values — nothing is
maintained on write. The search service unions four sources (blueprint
fields, element fields, milestones, property values + the participant column)
so results say *where* a term matched, then filters everything through the
caller's space access before returning. CSV export is the same results as a
file.

## Space copy = capture + apply

Copying a blueprint reuses the snapshot machinery: capture the payload,
re-mint every internal ref (fresh ids so nothing collides with the source),
apply onto a fresh map. One copier means copy and restore can never disagree
about what "everything" is.

## Backfill

Every organisation that has blueprints gets a "General" space and its
blueprints are filed there, memberless — open to the organisation, exactly as
they were.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 013 → 014
```

Applied to the development database (192.168.2.3:5433) on 2026-08-09.
