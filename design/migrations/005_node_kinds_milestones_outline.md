# Migration 005: Node kind/subtype, milestones, outline columns

Roadmap 05 (#25). The structural change Roadmaps 06-09 are built on, landed
once so the nodes table does not churn through four chunks in a row.

## Description

Splits `nodes.type` into `kind` + `subtype`, adds the `milestones` table, and
gives nodes their place in the outline.

## The vocabulary split

The two halves answer different questions and change at different rates:

- **`kind`** — the BPMN category. There are three (`activity`, `gateway`,
  `event`) and there will not be more. Layout, validation and the discovery map
  all branch on this.
- **`subtype`** — the flavour within the kind. This is the half that grows:
  Roadmap 07 (#27) adds message and timer events, parallel and inclusive
  gateways, user and manual tasks as *subtypes only*, touching no columns.

Kept in one string, every new BPMN element widened a list that layout code also
switched on.

`app/models/node_kinds.py` holds the mapping and this migration applies exactly
it, so the migration, the API schema and both Mermaid renderers cannot disagree
about what a shape means.

| Old `type` | `kind` | `subtype` |
|---|---|---|
| `task` | `activity` | `normal` |
| `system` | `activity` | `service` |
| `subprocess` | `activity` | `subprocess` |
| `decision` | `gateway` | `exclusive` |
| `gateway` | `gateway` | `exclusive` |
| `start` | `event` | `start_normal` |
| `end` | `event` | `end_normal` |
| anything else | `activity` | `normal` |

Two entries deserve their reasons:

- **`subprocess` maps to `activity/subprocess`**, not `activity/normal` as the
  issue's scope note suggested. The palette offers Subprocess as a shape and
  does not require a link, so an unlinked one would come back as a plain task —
  a visible change, and one the same issue's zero-data-loss criterion forbids.
  `linked_map_id` is untouched either way.
- **`gateway` is an alias of `decision`.** Nothing ever wrote one — no palette
  entry, no renderer — but the schema note listed it as legal, and translating a
  row that might exist costs a line while losing it costs a node.

The fallback is deliberate: `type` was never constrained by the API, so a value
outside the list is possible, and a map you cannot open is worse than a node
drawn as a box.

## Tables created

### `milestones`
The columns of the discovery map: stages of a process, where swimlanes are its
participants. A process has both at once, which is why they are separate tables
rather than one ordered grouping with an axis flag.

| Column | Notes |
|---|---|
| `map_id` | CASCADE |
| `name`, `color` | |
| `order_index` | Position across the board |

`uq_milestone_order` on `(map_id, order_index)` is **deferrable, initially
deferred** — see below.

## Columns added to `nodes`

| Column | Notes |
|---|---|
| `milestone_id` | FK, `ON DELETE SET NULL` — activities outlive the stage they sat in |
| `parent_node_id` | Self FK, `ON DELETE CASCADE` — a child is a step *of* its parent |
| `order_index` | Position within its milestone and parent |

`order_index` is not `position_x`/`position_y`: an activity is third in its
milestone *and* somewhere on a canvas.

## Constraint changed

`uq_swimlane_order` becomes deferrable, initially deferred.

Before this chunk a canvas save deleted every element and reinserted it, so a
reorder never had two lanes claiming one index. Saves now match elements by id
and rewrite indices in place, which passes through exactly that state. Deferring
the check to commit keeps the invariant without rejecting the intermediate steps
of a legitimate reorder.

## Downgrade

Lossless in the round trip for every value the application produces. The
`gateway` alias normalises to `decision`, which is the name the palette and the
renderer use for the same thing. A pair introduced later — a timer event, say —
has no pre-005 equivalent and becomes `task`, the same fallback the upgrade uses
in the other direction.

## Verification

Run against a real database rather than asserted: one node of every legacy type
seeded at revision 004, upgraded, downgraded, and diffed. Every node came back
identical — labels, positions, lane links, jsonb data, edges, and the map's
version. The only difference was the deliberately unrecognised value, which
behaved as documented.
