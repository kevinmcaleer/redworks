# 008 — Numbering, annotations and docking points

Adds what the power-editing pass (Roadmap 08, issue #28) needs: a place to put a
number a person chose, a switch for whether the blueprint shows numbers at all,
and a record of where a flow line meets the element it connects.

## Changes

| Table | Column | Type | Why |
|---|---|---|---|
| `nodes` | `custom_number` | `varchar(20)` nullable | The number the modeller typed, when the derived one is wrong |
| `process_maps` | `show_numbering` | `boolean not null default false` | Whether the blueprint draws numbers |
| `edges` | `source_handle` | `varchar(50)` nullable | Where the line leaves its source |
| `edges` | `target_handle` | `varchar(50)` nullable | Where it meets its target |

## Why numbers are not stored

Only the *custom* ones are. A derived number says "third activity in the flow",
and the moment anything is inserted ahead of it that stored answer is wrong
while still looking authoritative. So the sequence is computed on read —
`app/services/numbering.py` on the server, `utils/powerEditing.ts` on the client
— and `custom_number` records the one thing that cannot be recomputed, which is
a person's decision.

Two elements may end up claiming the same number. That is flagged, never
resolved: which one keeps it is a modelling decision, and renumbering silently
would make it on the modeller's behalf. `GET /maps/{id}/numbering` returns the
sequence with duplicates marked, and the canvas draws a clashing badge in red.

`show_numbering` sits on the blueprint rather than in the browser because two
people discussing "step 4" need to be looking at the same thing.

## Why the handle columns are not waypoints

The issue's schema list did not name these two columns, but docking has to live
somewhere, and `waypoints` is a list of routing points — a docking point is not
a waypoint. It is which side of the box the line is attached to, one value per
end, and it belongs next to the ends it describes. Both are nullable: null means
"wherever the layout puts it", which is what every existing line means.

## Annotations

No schema change. An annotation is a node with `kind = 'annotation'` and
`subtype = 'text'`, reusing the vocabulary added in 005 — the fourth kind, and
the first that is an artifact rather than a flow element. Nothing sequences
through it, so it has no handles and takes no number. It may sit free-floating
or point at an activity through the existing `parent_node_id`, which is also how
boundary events attach. `app/services/vocabulary.py` allows that attachment
without counting it toward the three-boundary-event limit: a note about a task
is not an event on it.

## Downgrade

Drops all four columns. Custom numbers and docking choices are lost, and the
diagram falls back to derived numbers and default docking — both of which it
already knows how to produce, so nothing becomes unreadable.
