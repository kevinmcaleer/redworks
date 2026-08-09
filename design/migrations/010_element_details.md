# 010 — Element details: properties, attachments, documentation, problems

Roadmap 10 (#30). The metadata layer that turns a diagrammer into a process
documentation system, and that every later chunk — glossary, analysis,
exports — reads from.

## New tables

| Table | Holds |
|---|---|
| `property_definitions` | The questions the Details tab asks. Seeded from `app/models/properties.py` |
| `element_property_values` | The answers. Polymorphic target, typed value |
| `attachments` | Files and named hyperlinks against any element |

## New columns

| Table | Column | Why |
|---|---|---|
| `nodes` | `documentation` | The long-form explanation, in Markdown |
| `milestones` | `description`, `documentation` | A stage documents as an activity does |
| `process_maps` | `documentation` | So does the process as a whole |
| `improvement_areas` | `severity`, `frequency` | Two questions, not one |
| `improvement_areas` | `target_kind`, `target_id` | So a milestone or a process can carry a problem |

## Why the target is polymorphic

`target_kind` + `target_id` rather than three nullable foreign keys. A milestone
is a documentation carrier in its own right — Blueworks treats it as one, and
"the Ordering stage takes three days and everything stalls there" is a fact
about the process with nowhere else to live. Three nullable columns would mean
three code paths for one idea, and the next carrier would mean a fourth column.

The cost is that the database cannot enforce the reference, and that is paid
for deliberately: `app/services/attachments.py:sweep` clears rows whose target
has gone, run as a job (`python -m app.cli sweep-attachments`) rather than as a
cascade — hooking every element delete would put file IO inside every canvas
save, where a slow disk becomes a slow save and a failed unlink a failed save.

## Why values are typed

`value_text`, `value_number` and `value_date`, one filled per row, chosen by the
definition. A due date that sorts and a cycle time that adds up are what the
later chunks need; a table of strings would make analysis and exports parse text
back into meaning. Something unparseable is kept as text rather than dropped —
"end of Q3" in a date field is evidence that somebody answered.

**Cycle Time is two properties**, `work_time` and `wait_time`, both in minutes.
Blueworks asks for them separately because the gap between them is the finding:
a step that takes ten minutes and then sits in a queue for two days is not a
slow step, it is a waiting problem, and one number hides that. The total is
computed on read and never stored — a stored total is a third number able to
disagree with the two it came from.

## Participant: a deviation, stated

The issue asks for participant to become a property, with an explicit data
migration and the Roadmap 06 lane coupling still working from a single source of
truth. This migration **copies** every `nodes.participant` into
`element_property_values` and **keeps the column as the store**.

The reasoning: the lane coupling is not documentation. Generation groups by
participant, dragging into a lane rewrites it, typing a new one creates a lane,
and layout reads it for every node on every render. Routing that through a
polymorphic value table would put a join and a type-dispatch in front of the
most-travelled read in the application, to gain nothing it does not already
have.

So the column stays authoritative, and the Participants property is a *view*
onto it: `app/services/properties.py` reads and writes one place, which is what
single source of truth means. The Details tab lists Participants alongside
everything else, editing it moves the activity between lanes, and the seeded
rows exist so the property is defined like any other. `app/services/properties`
is the only module that knows this — see `_overlay_participant` and
`_write_participant`.

The copied rows are harmless either way: they record what each activity said at
the time of the migration.

## Attachments and the disk

Three rules, all about the fact that the database holds only the row:

- **The stored name is never the uploaded name.** An uploaded filename can be
  anything, including something with a path in it, so the file on disk is a
  uuid plus a length-capped extension.
- **There is a per-organisation quota** (`ATTACHMENTS_QUOTA_MB`, default 512)
  and a per-file limit (`ATTACHMENTS_MAX_FILE_MB`, default 25). Disk is the one
  resource a documentation tool will happily fill. A refusal is a 413 that says
  how much room is left and how big the file was, because "no room" is not
  something a person can act on.
- **Files live on a volume, and the volume is part of the backup set.** See
  `design/deployment_tasks.md`.

Images pasted into the Documentation editor are uploaded as attachments and
referenced by URL, so they appear on the Attachments tab as well — the
double-recording the issue asks for, and it keeps image bytes out of a text
column.

## Rich text: a second deviation, stated

The Documentation tab stores **Markdown**, not HTML. The issue says "rich-text
editor with embedded images"; a contenteditable produces arbitrary HTML, and
documentation is written by one person and read by everyone else in the
organisation, which is exactly the shape of a stored cross-site scripting hole.
Sanitising HTML properly is a library and a standing obligation. Markdown with a
renderer that never emits raw HTML has neither, and gives the same capability:
headings, bold, italic, lists, links and embedded images, with a toolbar and a
live preview. See `frontend/src/utils/richText.ts`, whose tests include the
attacks it is there to prevent.

## Downgrade

Drops the three tables and the added columns. Attachment **rows** go; the files
they name do not — deleting uploads on a schema downgrade would destroy the only
copy of something a person put there. The sweep is the deliberate way to remove
them.
