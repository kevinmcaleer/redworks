# Migration 006: participant, pinned, diagram_generated_at

Roadmap 06 (#26). Three columns Create Diagram needs.

## Columns added

### `nodes.participant`
Who does the work. A column rather than a corner of `data` because the whole
lane coupling pivots on it: generation groups by it, dragging an activity into
another lane rewrites it, and typing a new one creates a lane. The issue's
schema list did not name it, but a JSONB key cannot carry that weight legibly.

Captured in the discovery map, not only on the diagram — it is known during the
interview, and setting it afterwards would mean every first generation produced
a single "Unassigned" lane.

### `nodes.pinned`
Held where the user put it. Reset Layout leaves pinned elements alone, and
auto-layout treats them as fixed rather than as things to place — a pinned node
does not even take a slot in its cell's stack, because it is out of the flow.

### `process_maps.diagram_generated_at`
Null until Create Diagram has run. The Discovery Map view reads it to decide
whether the button says *Create* or *Regenerate*, and it marks the point after
which outline edits stop propagating on their own.

## No backfill

An existing map has no participants, is unpinned, and has never had a diagram
generated — all of which is true, so there is nothing to migrate.

## Downgrade

Participants and pins are lost: there is nowhere in the pre-006 schema to put
them. Positions survive — a pinned node simply stops being marked as one and
keeps the coordinates it was pinned at.

## Not in this migration

Lane height is **computed, not stored**. A band grows to hold its fullest cell,
which is a function of how many activities share a stage and a participant, and
storing a derived number is how it comes to disagree with what it was derived
from. The server reports it with the canvas so the editor snaps to the same
grid the layout was computed on.
