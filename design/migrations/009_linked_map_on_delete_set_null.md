# 009 — A deleted linked process leaves a flagged reference

Roadmap 09 (#29) is process hierarchy: subprocesses, linked processes and
drill-down. The issue says it needs no new columns, and it does not —
`parent_node_id` and `linked_map_id` have both existed since the original
schema. This migration changes one constraint.

## The change

`nodes.linked_map_id` was declared with no `ON DELETE`, which means the
database's default: refuse. Deleting a process that any other map linked to
raised an `IntegrityError`, which reached the client as a 500. The issue asks
for the opposite in as many words — "deleting a linked target leaves a flagged
dangling reference, not a crash" — so the constraint becomes `ON DELETE SET
NULL`.

| Table | Constraint | Was | Is |
|---|---|---|---|
| `nodes` | `nodes_linked_map_id_fkey` | no action (refuse) | `ON DELETE SET NULL` |

## Why the id alone is not enough

Nulling the id would lose the fact that the step *was* another process, and
that is the part worth keeping. The step is still real work, someone still does
it, and the map should say its detail has gone missing rather than quietly
demoting it to an ordinary task.

So `DELETE /api/maps/{id}` stamps the lost process's **name** into `nodes.data`
under `linked_map_deleted` before the delete lands — afterwards the name is
gone, and "a process that no longer exists" is far less use to whoever finds it
than "Credit check, which no longer exists". The canvas draws an amber ⚠ on the
step and offers "Link again (Credit check is gone)". That needs no column
either: it is a fact about a minority of nodes, which is what `data` is for.

The application clears `linked_map_id` itself at the same time rather than
leaving it to the constraint. The constraint is the backstop for rows deleted
by another route; without the explicit write, a session already holding that
node would go on reporting a target that no longer exists.

## Other hierarchy facts, also in `data`

| Key | On | Meaning |
|---|---|---|
| `collapsed` | subprocesses | drawn shut, hiding the steps inside |
| `linked_map_deleted` | steps that called a deleted process | the name of what was lost |

`collapsed` is stored on the map rather than per browser deliberately. Someone
who collapses a subprocess is saying which level this map should be read at,
not tidying their own screen.

## Downgrade

Puts the refusing constraint back. Rows already flagged keep their `data` key,
which is inert under the old constraint rather than wrong: it records that a
link was lost, and that stays true whichever way the constraint points.
