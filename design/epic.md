# Redworks - BPMN Process Mapping Tool

An IBM Blueworks-inspired cloud-based BPMN process mapping tool.

## Overview

Redworks enables teams to visually create, manage, and collaborate on business process maps. It follows business analysis best practices for process mapping with a canvas-first approach and Mermaid code export.

## Tech Stack

- **Frontend:** React + React Flow + React-Bootstrap
- **Backend:** FastAPI (Python)
- **Database:** PostgreSQL (192.168.2.3:5433)
- **Auth:** JWT + OAuth (Google/Microsoft)
- **Migrations:** Alembic
- **Package Management:** uv

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│  Canvas Editor (React Flow)  │  Mermaid Pane           │
│  ─────────────────────────   │  ───────────────────    │
│  • Source of truth           │  • Auto-generated       │
│  • Full BPMN semantics       │  • Best-effort export   │
│  • Proper swimlanes          │  • Collapsible          │
│  • Drag-drop editing         │  • Copy-to-clipboard    │
└─────────────────────────────────────────────────────────┘
                           │
                    FastAPI Backend
                           │
                    PostgreSQL Database
```

## Core Features

### 1. User Authentication
- JWT-based authentication for API access
- OAuth integration (Google, Microsoft) for SSO
- Session management and token refresh

### 2. Multi-Tenancy
- **Organizations:** Top-level containers for teams and maps
- **Teams:** Groups within organizations for collaboration
- **Roles:** Owner, Admin, Member at org level; Lead, Member at team level
- **Permissions:** Role-based access control (RBAC)

### 3. Process Map Editor
- **Canvas-first approach:** Visual editor is source of truth
- **BPMN Node Types:**
  - Start/End events
  - Tasks (activities)
  - Decisions (gateways)
  - Systems (external system interactions)
  - Subprocesses (links to other maps)
- **Swimlanes:** Role/responsibility-based lanes
- **Connections:** Labeled edges between nodes (including Yes/No branches)

### 4. Map Hierarchy
- Process maps can link to sub-process maps
- Parent-child relationships for drill-down navigation
- Subprocess nodes link to detailed child maps

### 5. Mermaid Code Export
- Live-synced code editor panel (collapsible)
- Canvas automatically converts to Mermaid flowchart syntax
- Best-effort export (swimlanes simplified to subgraphs)
- Copy-to-clipboard for documentation use

### 6. Improvement Tracking
- Flag areas for improvement on nodes or maps
- Priority levels (low, medium, high, critical)
- Status tracking (identified, in_progress, resolved)

### 7. Visual Display
- Real-time rendering as map is created/edited
- Drag-drop node placement
- Visual connection routing
- Swimlane visual separation

## Database Schema

See `design/database.dbml` for full schema documentation.

Key tables:
- `organizations`, `teams`, `users` - Multi-tenancy
- `oauth_accounts` - OAuth provider links
- `organization_members`, `team_members` - Membership with roles
- `process_maps` - Map metadata with hierarchy support
- `swimlanes` - Role-based lanes within maps
- `nodes` - BPMN elements with position and type
- `edges` - Connections between nodes
- `improvement_areas` - Flagged improvements

## File Structure

```
redworks/
├── backend/
│   ├── app/
│   │   ├── api/           # FastAPI route handlers
│   │   ├── models/        # SQLAlchemy models
│   │   ├── schemas/       # Pydantic schemas
│   │   ├── services/      # Business logic
│   │   └── sql/           # SQL query files
│   ├── alembic/           # Database migrations
│   ├── tests/             # pytest tests
│   └── main.py
├── frontend/
│   ├── src/
│   │   ├── components/    # React components
│   │   ├── pages/         # Page components
│   │   ├── hooks/         # Custom React hooks
│   │   ├── services/      # API client
│   │   └── utils/         # Utilities (mermaid converter)
│   ├── public/
│   │   ├── css/           # Stylesheets
│   │   └── js/            # External JS if needed
│   └── index.html
├── design/
│   ├── epic.md            # This file
│   ├── todo.md            # Task tracking
│   ├── database.dbml      # Schema documentation
│   └── migrations/        # Migration documentation
└── .env.example           # Environment template
```

## Environment Variables

Required configuration (see `.env.example`):
- `DATABASE_URL` - PostgreSQL connection string
- `SECRET_KEY` - JWT signing key
- `OAUTH_GOOGLE_CLIENT_ID` / `OAUTH_GOOGLE_CLIENT_SECRET`
- `OAUTH_MICROSOFT_CLIENT_ID` / `OAUTH_MICROSOFT_CLIENT_SECRET`

## API

FastAPI serves an OpenAPI-documented REST API at `/docs`. Routes are declared
without trailing slashes and `redirect_slashes` is off, so every route has
exactly one canonical URL and no request is ever answered with a 307.

### Process maps and canvas

| Method | Path | Purpose |
|---|---|---|
| `GET` / `POST` | `/api/maps` | List and create maps (org-scoped) |
| `GET` / `PUT` / `DELETE` | `/api/maps/{id}` | Read, update, delete a map |
| `GET` | `/api/maps/{id}/canvas` | Whole canvas in one response |
| `PUT` | `/api/maps/{id}/canvas` | Bulk save (see below) |
| `GET` | `/api/maps/{id}/discovery` | The outline: milestones and their activities |
| `PUT` | `/api/maps/{id}/discovery` | Save the outline (see below) |
| `POST` | `/api/maps/{id}/diagram` | Create Diagram — build the diagram from the outline |
| `POST` | `/api/maps/{id}/layout` | Reset Layout — algorithmic positions, except what is pinned |
| `GET` | `/api/maps/{id}/mermaid?view=` | Server-rendered Mermaid, `diagram` or `discovery` |
| CRUD | `/api/maps/{id}/{nodes,edges,swimlanes,milestones}` | Per-element operations |
| `GET` / `PUT` | `/api/users/me` | Current user |

### Auth

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/auth/register` | Create an account and start a session |
| `POST` | `/api/auth/login` · `/logout` · `/refresh` | Session lifecycle |
| `GET` | `/api/auth/me` | Current user |
| `POST` | `/api/auth/verify-email` · `/resend-verification` | Address confirmation |
| `POST` | `/api/auth/forgot-password` · `/reset-password` | Recovery |
| `GET` | `/api/auth/oauth/{provider}` and `/callback` | Google and Microsoft |

Organization and team routes are declared but return **501** until Roadmap 04 —
a stub that returns `null` with HTTP 200 would let the frontend be built
against endpoints that only look like they work.

### Canvas persistence contract

The editor holds the whole graph in memory, so it saves the whole graph:
`PUT /api/maps/{id}/canvas` says what the map **is**, and anything the payload
omits is deleted.

- The payload carries `local_id`s; edges, lane and milestone assignments
  reference those. The response returns `local_id → persisted id` maps so the
  client reconciles in one round trip.
- **Elements are matched by identity, not recreated.** A client sends the
  persisted id as `local_id` for anything it loaded, and an invented string for
  anything new, so a save leaves ids alone. Until Roadmap 05 a save deleted
  everything and reinserted it — cheap when nothing outside the canvas
  referenced a node, ruinous once the discovery map held the same ones.
- `version` is an optimistic-concurrency token. The endpoint takes a row lock,
  compares, and rejects a stale save with **409** having written nothing. A
  successful save increments it.
- Improvement areas are **detached, not deleted**, when a node they annotate
  genuinely goes away — losing a user's flagged problem to a routine save would
  be worse than losing its precise anchor. A node that survives the save keeps
  its anchor.
- Roadmap 16's real-time element-level operations build on this same `version`
  column rather than replacing the save path.

### Systems, roles and organisations

| Method | Path | Purpose |
|---|---|---|
| `GET` / `POST` | `/api/organizations` | The organisations you belong to; start another |
| `POST` | `/api/organizations/switch` | Work in a different one |
| `GET` / `POST` | `/api/catalogue/{systems\|roles}` | The organisation's list, with where each is used; add to it |
| `PUT` | `/api/catalogue/{systems\|roles}/{id}` | Rename, other names, status |
| `POST` | `/api/maps/{id}/future-state` | Start a future state as a copy |
| `GET` | `/api/maps/{id}/states` | The current and future state, as far as the caller may see |
| `GET` | `/api/maps/overview` | Steps, systems and open pain points per process |

## The process blueprint

A blueprint is one process seen several ways, not several documents:

| View | What it is |
|---|---|
| **Discovery map** (`discovery`) | What happens in each phase, with who and which systems summed up below |
| **Process map** (`map`) | How it happens: every step in the lane of whoever does it |
| **Detailed diagram** (`diagram`) | The BPMN editor, for shapes and lines the capture table cannot describe |
| **Documentation** (`documentation`) | The same content as a readable document |

The first two are the workspace, below. The others are under **More**, with
versions, history, playbacks, the legend, analysis and the Mermaid source.
Publishing, the published version, the link and the exports are under **Share**.

`/maps/{id}/{view}`, defaulting to the Discovery Map because capture comes
before drawing. Each view loads and saves its own slice — the outline and the
graph are different shapes of the same activities and one loader would serve
both badly — but they share the map's `version`, so editing one while the other
is open conflicts rather than one silently winning.

### The workspace

One screen per process (`pages/Workspace.tsx`). On the left, the **capture
table**: step, who does it, which system, grouped by phase. On the right, the
discovery map or the process map. Both are drawn from the outline the table
edits, so there is one model, nothing to regenerate and nothing to keep in step.

**Capture is keyboard-first**, because the person using it is listening to
somebody at the same time:

| Key | Does |
|---|---|
| Enter | The next step, or a new one if none is waiting |
| Tab | The next box: step, who, system |
| Typing on a who or system cell | Opens the list, already searching |
| Alt + up / down | Moves the step, on into the next phase at the end |
| Alt + right / left | Makes it part of the step above, or brings it back out |
| Backspace in an empty step | Removes it, unless there are steps inside it |

A step worded as a question ("Is the data complete?") is a **decision**. Its
"yes" is the next step; the step panel asks where "no" goes. That is kept as
`no_to` in the step's `data`, and reaches the detailed diagram as a line
labelled "No" (`edge_type = "branch"`), as do the exception paths below. **Paste a list** reads one step per line,
from text or from spreadsheet cells.

### Happy path and exception paths

Answering **If it goes wrong** to "When does it happen?" takes a step off the
main line. The happy path then runs straight past it, and the step is drawn on a
row below, in amber. **What happens next?**, on any other step, adds one.

- Exception steps listed together are one path. It leaves from the happy step
  above it and comes back at the happy step below.
- **Then go to** sends it somewhere else: any step, or the end of the process.
  That also finishes the path, so the next exception step starts another one
  from the same place.
- Below a decision, the path is its "no", and the "no" need not be filled in. If
  the "no" is already the happy path ("Any problems?"), the path is the "yes".
- A step that is no decision gets a small circle on its edge, saying what sets
  the path off: it fails (`trigger` is `fails`, or not said), it takes too long
  (`late`) or a message arrives (`message`), with `trigger_detail` in words. For
  the last two the step itself may carry on meanwhile (`carries_on`), and then
  the path ends by itself, because the happy path never stopped.
- Steps inside another step are its detail, so they cannot be exceptions.

Kept in the step's `data` as `exception` and `then_to` (a step's id, or `end`).
The rule is written twice, in `utils/flowPaths.ts` for the process map and in
`services/paths.py` for the lines of the detailed diagram; change them together.

**The process map is a pure drawing** (`utils/swimlaneLayout.ts`): one column per
top-level step, one lane per role in order of first mention, and a last lane,
"Who does this?", for steps nobody has been named for. Steps inside another
are shown as "2 inside". Shapes drawn by hand are not on it, and it says so
when there are any.

**Undo** covers everything in the table. A deleted step comes back with its id,
and so with its pain points and documentation. **Redo** puts back what was undone,
until something else is changed. Both last until the process is reloaded.

Ctrl+Z and Shift+Ctrl+Z (Cmd on a Mac) do the same from the keyboard on either
map, in the table and in the step panel (`hooks/useUndoKeys.ts`). A name or note
being typed goes back to how it was before the typing, and not letter by letter.
Text that is not in the outline yet keeps the browser's own undo: the role and
system search, a pain point being written, and anything in a dialog. Pain points
save on their own, so undo does not cover them.

**A step is chosen or none is.** Choosing one opens its panel and, on the process
map, the "+" that adds a step after it. A click on an empty part of either map,
Escape, or closing the panel leaves none chosen and takes the "+" away. A pain
point half typed is still there on coming back to the step.

### Levels and links between processes

Approved from a mockup on 2027-01-01. There are two kinds of thing and the
levels are never named or numbered: an **area** holds more maps (Acme Co,
Finance), a **process** holds steps (Accounts payable). They nest as deep as is
useful.

**Areas are spaces.** An area is a row of `spaces`, so it nests, moves, renames
and archives through the spaces API. One made from the map (`POST
/api/landscape/areas`) has no participants, which leaves it open to the whole
organisation by role; restricting one is still done from the Library. A process
with no area sits at the top.

**The upper maps draw themselves.** `GET /api/landscape` returns every area,
process and hand-over the caller may see, and `utils/landscape.ts` lays out one
area from it: a block per child, and an arrow wherever a process inside one
child hands over to a process inside another. A hand-over that leaves the area
shows as a chip on the block ("From Purchasing"). Blocks nothing is linked to
sit in rows underneath. Nobody maintains a separate overview drawing. `/` is the
top and `/areas/{id}` one area.

**One place, three views.** Map, Documents and List share one page
(`pages/Landscape.tsx`): the same header, switch and outline, and switching keeps
the area. Documents are at `/documents` and `/areas/{id}/documents`, the table of
processes at `/list` and `/areas/{id}/list`. An area's list includes the areas
inside it. Future states and archived processes are not on the map, so the list
puts them with their current process, their parent or their own area.

**Areas are in any order.** They go by name until somebody orders them: drag a
block on the map, or use "Move earlier" and "Move later" in its menu, which also
work by touch and keyboard. The order is saved for everybody (`spaces.position`,
migration 022, `PUT /api/landscape/areas/order`), and the map, the outline and
the Library follow it. It takes whoever may add areas there. An area made or
moved in later goes last. Arrows still win on the map: areas that hand over to
each other run in that sequence, so only blocks with no arrows can be dragged,
and the order shows for the others in the outline. Processes keep the order
they were made in, after the areas.

**Process names are unique in an organisation**, archived ones included.
"+ Process" asks for its placeholder with `number_if_taken`, so a second one is
"Untitled process 2". A name somebody typed is refused with a 409 that says why.

**A hand-over is entered once** (`process_links`, migration 020). In a process,
"+ Link to another process" says it hands over to, or picks up from, another,
and optionally what is handed over. Either end can add it, change what is
handed over, or remove it. It is drawn as a pointed shape before the first step
or after the last, and as a row in Capture; the other process shows the
matching shape, and every map above shows the arrow. A pair links once each
way. Hand-overs belong to the process and not to a version of it, so a
published process shows them as they are now.

**Any step can have a map below it.** "Create a map below this step" in the step
panel makes a process named after the step (`POST /api/maps/{id}/below`), in
the same area, with `parent_map_id` set, and points the step's `linked_map_id`
at it. The step then carries a small "+" on the process map, as a collapsed
subprocess does in BPMN. A map below sits under its parent process in the
outline and the breadcrumb, and is not a block on the area's map.

**A map below inherits its step's inputs and outputs.** The map below is the
inside of one step, so it shows what leads into that step in the process above
and what follows it: the steps either side, exception routes included. Where
the step is the first or last of its process, that process's own hand-overs
carry on through instead. They are drawn grey at the start and end of the map
and as rows in Capture, and open the process they come from. Nothing is stored:
`utils/stepContext.ts` reads them off the parent's outline each time
(`hooks/useStepContext.ts`), so they follow the parent as it changes.

**Deleting a process** is in its block's menu on an area map, in "More" inside
the process, and in the list. All three ask first with the same question
(`components/blueprint/DeleteProcess.tsx`), which names what is kept: maps below
its steps and its future state become processes of their own, and a step
elsewhere that opened it stays, flagged as having lost its map. Its hand-overs
go with it. Deleted from inside, you land one level up. There is no undo;
archiving, in the list, is the way to put a process away and keep it.

**Finding the way.** The breadcrumb on a process lists its areas, then either
the processes it was opened through or, opened directly, the process it is a
step of. The area maps carry an outline of everything beside them.

Not built: a hand-over from a particular step or to a particular step (it is
process to process), and putting processes in order.

### Procedure view

The third tab of every process says exactly how each step is done. It uses the
same steps as both maps, so there is nothing to keep in step, and no process is
marked as being "the lowest level".

- A step's instructions are in its `data`: `instructions`, a list of `id`,
  `text`, `warning` and `picture`, and `done_when`. Undo, versions, publishing
  and a future state therefore carry them without more code.
- A `picture` is the id of an attachment on the step. Taking it off leaves the
  file stored, so undo can bring it back.
- What to know first is `process_maps.procedure` (migration 021): purpose,
  when, needs, owner and the day to check it again. What comes in, what goes out
  and who does it are read from the links and steps, and never typed here.
- A step is "Not written" until an instruction has words or a screenshot. One
  with steps inside it, or a process of its own, is explained there instead.
- "Follow it" shows one step at a time and takes the same routes as the process
  map (`waysOn` in `utils/procedure.ts`). The ticks are kept in the page and
  never sent: who followed a procedure, and when, is not recorded.
- Printing uses the browser. `styles/print.css` removes the app around the page,
  for this view and Documentation.

The Word, PDF and Documentation exports do not include the instructions.

### Kinds of step

The step panel asks "What kind of step?". The answer is the step's `subtype`, so
it travels with snapshots, published versions and exports. Six, because a longer
list slows down the person capturing; the rest of BPMN is on the detailed diagram.

| Kind | `subtype` | On the process map | In BPMN |
|---|---|---|---|
| Task | `normal` | Box | Task |
| Decision | `decision`, or a name ending in "?" | Diamond | Exclusive gateway |
| Check | `check` | Box with a tick | No symbol of its own; exports as a task |
| Wait | `wait` | Double ring with a clock, or an envelope | Intermediate timer or message event |
| Automatic | `service` | Box with a gear | Service task |
| Message | `message` | Box with a filled envelope | Send task |

A question is a decision unless another kind was chosen for it (`isDecision` in
`utils/capture.ts`). Check, wait and message can be changed on the detailed
diagram, where each is a box with an icon, but are not in its palette.

### BPMN without knowing BPMN

Every shape and line on the process map is a BPMN 2.0 one. Nobody picks them:
the step panel asks plain questions, and `utils/bpmnFlow.ts` works out the
gateways and events the answers mean.

| Said about a step | `data` | Drawn as |
|---|---|---|
| Sometimes needed, and when | `optional`, `needed_when` | Exclusive gateway before it, with a way past |
| At the same time as the step above | `with_previous` | Parallel gateways either side of the run |
| Repeats until, or once for each | `loop`, `repeats_for` | Loop or multi-instance mark |
| Waits for something to arrive | `waits_for: "message"` | Message event; any other wait is a timer |
| Goes wrong | `trigger` and the rest above | Boundary event; beside a wait, an event-based gateway |
| Somebody outside | `external_participant` | Their own pool, with a message flow |

- How the process starts and ends is in `process_maps.procedure` (`start_kind`,
  `start_name`, `start_party`, `end_name`). Click either circle to change it.
- Linked processes are pools too: what it picks up from above, what it hands
  over to below (`utils/outsideParties.ts`). A dashed line is always a message.
- A small diamond with a cross stands before a parallel gateway that one of
  several lines may reach, as waiting for them all would wait for ever.
- **Typing it** works too. Capture understands "If over £50,000, ask the
  director", "Meanwhile, …", "For each line, …", "Wait 2 days", "Wait for …",
  "Email …" and "Check …" (`utils/phrases.ts`). It says what it heard under the
  row and takes it on Enter. A kind somebody has chosen is never changed.
- **BPMN compliant**, above the map, turns into a list of what only a person can
  add: a name, a second way out of a decision, when an optional step is needed.
- **What the symbols mean** explains only the symbols on this map.

- **Documents**, above the map, is off at first, because a step that archives a
  project touches ten of them. On, each is a page above its step
  (`utils/mapDocuments.ts`), with its status in brackets: what the step records,
  or else what the action means, such as "Approved". A dotted arrow goes in from
  what the step uses or reviews, and out to what it makes, changes, approves,
  archives or destroys. Clicking a page opens the step. The export always has
  them (`services/bpmn_documents.py`), by the same rule; change them together.

System labels, phases, amber and the tick on a check are not in BPMN. The
standard allows a tool its own marks where they do not clash with its shapes
or line styles (2.0.2, section 2.2.3).

`utils/bpmnFlow.ts` is the same rule as `services/bpmn_flow.py`, which writes the
export; change them together. Not built: these shapes on the detailed diagram,
which draws the steps and exception paths as plain lines.

### Phases on the process map

A phase's name can be typed over in the map's header. Pointing at the line
between two phases there, or at the far end of the last, brings out a "+" that
puts a phase in that place, with one blank step because the map only draws
phases that have steps. Enter goes from the name to that step.

On the discovery map every phase heading is two lines tall, so the steps below
line up. A longer name is cut short with an ellipsis, and pointing at it shows
the whole name.

### Dragging

A card on the discovery map can be dragged within its phase, to another, or in
among the steps inside another step, and takes the steps inside it along. A lane
on the process map can be dragged by its name. Alt and the arrow keys do the
same from the keyboard: on a step in the capture table, or on a lane's name.
Escape gives a drag up, and both can be undone.

The order of the lanes is `lane_order` on the process and is saved with the
outline, so versions, copies and the published map keep it. Roles it does not
mention follow in the order the process mentions them, and the lane with no role
stays last until it is moved. A detailed diagram is drawn in the same order, but
one already drawn keeps its own.

### Future state

"+ Future state" copies the process, pain points included, into a second map
that points back at the first (`current_state_id`). One per process, and a
future state cannot have its own. Each copied step holds the step it came from
(`copied_from` in its `data`), and each copied pain point the one it came from.

What changed is worked out in the browser (`utils/compareStates.ts`) from the
two outlines, so it is never out of date: steps new, removed, reworded, done by
someone else or in another system, a "no" that goes elsewhere, and steps that
join or leave the happy path. Steps that
only moved are not listed. A pain point is settled when its copy is marked
resolved or its step is gone.

### Pain points

Recorded on a step as problems (see *Problems have a severity and a frequency*).
The score is severity times frequency, each from 1 to 4, and pain points are
numbered worst first across the process. The same numbers appear on both maps.
From 8 up they are marked in red. "Hide pain labels" above the maps takes the
numbers off both, for a cleaner picture; the count and the list stay. The choice
is kept in the browser, not with the process.

### Systems and roles

One list of systems and one of roles for each organisation. They are the
glossary's `systems` and `participants` terms, so everything already recorded
against a step still counts; `aliases` and `lifecycle` were added to the term.

- **Anyone can add one**, on the page or by typing it while mapping. A name
  typed while mapping joins the list when the step is saved, and is marked
  "Added while mapping" so that somebody can tidy it later.
- **Other names find the same entry.** With "APO" listed under SAP APO, typing
  or pasting "APO" records SAP APO.
- **Renaming** changes every process that uses it. Editors only.
- **Retired** entries are no longer offered; steps that use them keep them.

### Key documents

Documents are a third list beside systems and roles: glossary terms in the
category `key_documents`, named so that a custom property called "Documents"
cannot clash. A step says what it does to each one (`node_documents`): create,
update, review, approve, use, archive or destroy. Everything below is worked out
from that, in `utils/documents.ts`, and stored nowhere.

- **Matrix.** On an area or a process, documents down the side and whatever is
  one level down across the top: areas, processes, or a process's phases.
- **RACI.** Responsible creates or updates, accountable approves (or is named by
  hand), consulted reviews, informed uses. Archiving and destroying are left
  out, or whoever files the records would be responsible for everything. Roles
  with no step can be added by hand as consulted or informed
  (`document_roles`); one accountable role at most.
- **Life cycle.** `/documents/{id}` opens with created, reviewed, approved,
  updated, archived, destroyed, and the steps behind each. A missing stage is
  marked, and can be given to a step there and then.
- **What counts as missing.** Nobody creates it; it needs approval and nobody
  approves it; it is changed after its last approval; nobody is accountable; or
  the end somebody chose for it has no step. Review is never required, and no
  archive or destroy step is asked for until an ending is chosen, so a new
  document does not start out covered in warnings.
- **Order.** Steps are read in the order of the processes, following hand-overs.
- **Future states** stand in for their current state when one is being looked
  at; otherwise only current states count. Viewers see published versions.
- **Snapshots** carry a step's documents, so publishing and restoring do too.
- A document still named by a step cannot be deleted (409).

Not here: tracking real documents, such as whether one project's brief has been
approved. This describes how documents should flow. The free-text inputs and
outputs on a step stay, because a map below reads them.

### What an outline save may not do

The discovery map and the diagram are two views of one set of activities, so
`PUT /api/maps/{id}/discovery` reconciles by identity: an activity that already
exists keeps its id, and with it its diagram position and its edges. Only what
the outline governs — label, milestone, parent, order — is written. Two rules
stop this view destroying the other:

- **Only activities are governed.** Gateways and events never appear in the
  outline, so an outline save may not delete them.
- **Nothing is deleted for being invisible.** Activities in no milestone read
  back under `unassigned` and are sent again. An activity is deleted only when
  the client had it and left it out.

The save answers with the stored outline *and* a `local_id → id` mapping. A
client that has stopped typing can adopt the outline; one that has not uses the
mapping, so a keystroke that arrives mid-save is not undone by its response.

An activity captured as text still needs somewhere to be on the canvas, so new
ones are placed by their position in the outline, skipping any spot already
taken. Roadmap 06 (#26) replaces that with real auto-layout.

## Create Diagram

The outline becomes a swimlane diagram the first time one is needed: on opening
the detailed diagram, or on taking a version or an export. Everything the diagram
needs is already implied by what the interview captured, so generation is a
*reading* of the outline rather than a second authoring step:

| Diagram element | Comes from |
|---|---|
| Swimlanes | The distinct participants, in first-appearance order |
| Columns | The milestones, unchanged |
| Flow | The order the outline reads in — stage by stage, a parent immediately before its children |
| Start and end | Exactly one of each, bracketing the flow |

An activity with no participant lands in an **Unassigned** lane. Leaving it off
would hide work, which is worse than an untidy lane.

Regeneration reuses activities, lanes and events rather than rebuilding them.
Activities carry descriptions, participants and everything else the outline
captured; recreating them would throw that away to save a join. Lanes are
matched by name, so one the user reordered by hand is not renumbered, and one
they made and filled is not generation's to delete.

### The outline keeps the diagram current

The outline and the diagram share their steps, so saving the outline finishes
the job on a diagram that already exists (`services/outline_sync.py`):

| In the outline | On the diagram |
|---|---|
| Add a step | It joins the flow beside its neighbours, in its participant's lane |
| Remove a step | The line either side of it is joined up |
| Change who does it, or its stage | It moves to that lane or column |
| Move it inside another step | It leaves the main flow for that subprocess |
| Reorder steps | Nothing |

Only the steps that changed move. The rest shift only when a lane band grows or
shrinks around them, and a step always lands on a free row. Where the flow
branches on both sides of a new step it is left unconnected, because choosing a
branch would be a guess.

This replaces the earlier one-directional stance, which copied Blueworks Live.
In practice new steps did appear, unconnected and on top of others.

`POST /api/maps/{id}/diagram` on a diagram that exists lays it out again,
discarding manual layout. The app no longer has a button for it, because the
process map always follows the table. It also
rebuilds the flow in reading order, unless the flow has been shaped by hand: a
gateway, an intermediate event, a labelled path or a drawn line. The outline
cannot hold any of those, so that flow is kept (`services/flow.py`). Lines that
Redworks wrote carry `edge_type = "flow"`; anything else was drawn or imported.

`process_maps.diagram_generated_at` records when it last happened, and is null
until there is a diagram.

### Auto-layout

Positions are computed, not remembered. That is the whole reason a generated
diagram stays readable — the same structure gives the same coordinates, every
time, so nothing can drift into spaghetti.

The grid is milestone columns across and lane rows down, which makes a diagram's
shape a direct reading of the two questions the discovery map already asked:
when does this happen, and who does it. Activities sharing a cell stack
downwards in outline order, and **a lane band grows to hold its fullest cell** —
a third activity spilling into the band below would read as somebody else's
work.

Two deliberate exceptions: pinned nodes keep the coordinates they were pinned
at, and gateways are left where they are until Roadmap 07 makes them real rather
than having a grid rule invented for them now.

One implementation, on the server. Unlike Mermaid — which the editor renders
live as you type — nothing needs a layout before a save. The geometry it works
in travels to the client with the canvas rather than being restated there, so
the editor snaps to exactly the grid the server laid out on.

### What a manual move is allowed to mean

A generated diagram is worth having because it never turns into spaghetti, and
that only holds if the editor refuses arbitrary placement. Two moves are
allowed, and they mean different things:

- **Into another lane** — "someone else does this". It rewrites the activity's
  Participant, which is the property the lane was derived from.
- **Stacked onto a directly-connected neighbour** — "these two happen at the
  same point in the flow". Only directly connected: stacking things with
  nothing between them would claim an ordering that does not exist.

Anything else snaps back, with a line saying why. React Flow moves a node as
you drag it, so refusing means actively restoring it to where the drag started.
A legal stack shows a positioning bar while you hold it there — seeing the bar
*is* the confirmation that the drop will be accepted.

The coupling runs both ways and cannot be separately true: dragging into a lane
rewrites the Participant, and typing a Participant moves the activity into that
lane, creating it if nobody has used the name yet.

**Pin** holds an element against Reset Layout, which otherwise puts everything
back where the algorithm says. A pinned node is out of the flow entirely — it
does not even take a slot in its cell's stack.

### The grid is the canvas

The lanes and milestone columns are not objects on an endless plane — they are
the canvas's extent, and there is nothing beyond them. Panning and element
placement both stop at the diagram's edges, and when the diagram is smaller
than the window the bands stretch to cover the rest of the pane, so there is
no bare canvas to see. Only the backdrop stretches: elements are still bounded
by the grid itself, and the stretched bands are exempt from that element bound
— clamping a band's box into it would shove the band off the grid, milestone
name and all.

Opening a diagram frames the grid — not the elements, which start a little
below the top edge where the milestone names live, and not the bands, which
are deliberately wider than the diagram. The frame is then pinned inside the
canvas's edges rather than centred, because React Flow constrains only
gestures: a centred fit would open with bare canvas above the top lane that
snapped away on the first scroll. The room a fit has to spare all falls below
and to the right, where the bands cover it. The fit-view button reframes the
same way.

### Undo

Session-scoped undo and redo over whole snapshots of the canvas, at least fifty
deep. Snapshots rather than reversible commands: a canvas is plain data, so
remembering what it looked like is both simpler and impossible to get subtly
wrong, where a command that failed to invert itself exactly would corrupt the
document in a way nobody would notice until much later.

Not deferred to a later chunk, because a constrained-layout editor without undo
destroys work: the one thing you cannot do is put an element back by hand.

## The element set

Deliberately curated, not all of BPMN. Blueworks omits most of the
specification on the grounds that a process map read by the people who do the
work is worth more than one that is technically complete, and this follows it.
Nothing here is a placeholder for "the rest of BPMN later".

| Kind | Subtypes |
|---|---|
| Activity | normal, decision, user, service, robot, subprocess, check, wait, message |
| Gateway | exclusive, parallel, inclusive |
| Event | start (normal/message/timer), end (normal/message/error), intermediate (message/timer), boundary (message/timer/error) |

Every activity type is the same box with a different icon, because they are all
"work that gets done" and differ only in who or what does it — different shapes
would suggest a difference in kind that is not there. Gateways are one diamond
with ×, + or ○, which is what BPMN uses. Events are circles whose ring says
*when* (thin start, thick end, doubled intermediate) and whose symbol says
*what*; that is the part of BPMN people actually recognise.

### Rules worth enforcing

Three, each describing a diagram that would be **wrong** rather than merely
untidy:

- **One normal start per process.** Two unconditional starts means nobody can
  say where the process begins. Message and timer starts may repeat — a process
  genuinely can begin because a message arrived *or* a date passed.
- **At most three boundary events per activity.** A limit rather than a truth,
  but an activity ringed with exceptions has stopped communicating.
- **Error boundary events always interrupt.** An error is the work having
  failed; there is no version of it where the activity carries on regardless.
  The toggle is a contradiction, not a preference.

Plus one structural: a boundary event attaches only to an activity, because
"while this is happening" only means something for work.

They live in `app/services/vocabulary.py` and run on the bulk canvas save and
the per-element endpoints alike, so they hold whichever way an element arrives.
The editor applies the same rules first, so a refusal is immediate and explained
rather than arriving as a 422 after a save — but the server is the authority.

### Where the detail lives

Migration 007 adds exactly one column, `nodes.attached_to_node_id`. Everything
else is `subtype` values, which is what the Roadmap 05 split was for.

Loop markers, the interrupting flag and the External Participant live in
`nodes.data`: each applies to a minority of elements, and a column null for
nine rows in ten is a worse record than an absent key. Every write normalises
the blob, dropping keys that mean nothing for the element they are on — a loop
marker on a gateway, an External Participant on a timer — because a value
nobody will ever read is one that gets believed eventually.

**External Participant** is how a message event names the party outside the
process it exchanges with. Blueworks does not do multiple pools, so the
counterparty is a name on the event rather than a second swimlane diagram
nobody asked for.

### Editing

- **The palette** carries every type, grouped by kind. Boundary events are not
  in it: they attach to an activity, and one dropped on empty canvas is not a
  thing.
- **A chip is dragged out with the pointer**, not HTML5 drag-and-drop: the
  page draws the chip stuck to the cursor, so a drag visibly *is* one, where
  native drag showed only the browser's faint snapshot — or nothing — at the
  browser's discretion. A press that never moves past the click threshold is a
  click and adds nothing, releasing anywhere but the canvas abandons the drag,
  and each chip's tooltip says what dragging it will do.
- **A connection may end anywhere on an element**, not only on its handle
  dots — those are eight pixels wide, and a line that must end on one is a
  game of darts. Released on the body, the line flows into the element's
  beginning; dragged backwards out of a target handle, it leaves the
  element's end — which is what the direction of the drag already said.
- **Right-click an element** to change its type in place — within its own kind
  only, because converting across kinds changes what the element *is* while
  keeping its connections, and a gateway with one outgoing path is not a
  gateway. The same menu sets loop markers and attaches boundary events.
- **Right-click a flow line** to insert any element into it. The line becomes
  two, and the label stays on the first half: a flow-line label describes the
  condition that led out of the source, and inserting something after it has
  not changed the condition.
- **A new gateway arrives with Yes and No paths**, because a gateway with no
  outgoing paths is a question nobody answers. Both are renamed by
  double-clicking the line or from its menu — plenty of decisions are not
  yes/no.

Mermaid renders the whole set. It has fewer shapes than BPMN, so several types
share one and are told apart by a prefix on the label; boundary events are drawn
as a dotted line back to their activity. That is honest about what Mermaid can
express — the canvas is the source of truth and this has been a best-effort
export since Roadmap 01.

### The node vocabulary

`nodes.kind` is the BPMN category — `activity`, `gateway`, `event` for flow
elements, plus `annotation` for artifacts (added in Roadmap 08). Roadmap 05 said
there were three and there would not be more; that was about flow elements, and
the claim was worded too broadly rather than wrongly. `nodes.subtype` is the
flavour within a kind, and is the half that grows: Roadmap 07 adds the rest of the BPMN vocabulary as
subtypes, touching no columns. Kept in one string, every new element widened a
list that layout code also switched on.

`app/models/node_kinds.py` holds the vocabulary and migration 005 applies
exactly it, so the migration, the schema and both Mermaid renderers cannot
disagree about what a shape means. Writes reject an undefined pair; reads
tolerate one, so a map authored by a newer version opens looking wrong rather
than refusing to open.

## Power editing

Roadmap 08 (#28) is about the difference between a diagram you can draw and one
you can work on. Everything here is a pure function over nodes and edges —
`utils/powerEditing.ts` on the client, `app/services/numbering.py` on the server
— so each rule is testable without a canvas and the editor stays a thin layer of
gestures over them.

### Numbering

Activities can be numbered, and the numbers are drawn as a badge on the box.
The sequence is walked from the start events, so a number says where in the
*process* something is rather than where on the canvas it was dropped. Work the
flow never reaches is still numbered — it is still work.

Only *custom* numbers are stored (`nodes.custom_number`). A derived number means
"third activity in the flow", and the moment anything is inserted ahead of it a
stored copy is wrong while still looking authoritative. So the sequence is
computed on read, in two mirrored implementations kept in step by equivalent
tests: `GET /maps/{id}/numbering` for the server's answer, and the client's copy
so the canvas can renumber without a round trip per keystroke.

Derived numbers count only the activities that take one, so a custom `3a`
leaves no hole in the sequence around it. Two elements may end up claiming the
same number; that is flagged in red with a tooltip, never resolved. Which one
keeps it is a modelling decision, and renumbering silently would make it for
the modeller.

`process_maps.show_numbering` is per blueprint, not per browser: two people
discussing "step 4" need to be looking at the same thing.

### Notes

A note is a node with `kind = 'annotation'`, the first kind that is an artifact
rather than a flow element. Nothing sequences through it, so it has no
connection handles and takes no number, and BPMN's open bracket — three sides of
a box — is kept precisely because it does not read as something the process
passes through.

Added from the canvas menu ("Add a note here") or against an element ("Add a
note about this", which attaches it through `parent_node_id`). An attached note
does not count toward an activity's three-boundary-event limit: a note about a
task is not an event on it. Double-clicking a note asks for its text, which is
what the empty note itself says to do; flow elements are not renamed this way,
because they carry their name from the discovery map.

### Copy and paste, across blueprints

Elements are multi-selected by marquee or modifier-click, and copied with the
usual shortcut. The copy keeps only the flow lines *wholly inside* the
selection: a line with one end outside describes a relationship to something
that is not being copied, so pasting it would invent a connection to whatever
happened to be nearby.

The clipboard lives in `sessionStorage`, not a module variable, because a
selection has to survive navigating to another blueprint — which unmounts
everything. Pasting is done onto a flow line: the line is split and the
fragment spliced in, source → first pasted → … → last pasted → target. "First"
and "last" are the ends of the fragment, which is what it means to insert a
piece of process into a sequence. Everything comes with it — types, labels,
participants, loop markers, custom numbers — because a paste that dropped
properties would be a paste of the shapes only.

The whole paste is one undo. So is every other multi-element operation: history
is snapshot-based, so what gets reversed is an *operation*, not a node.

### Docking points and the tidy-ups

`edges.source_handle` and `target_handle` record which side of each element a
line is attached to. A docking point is not a waypoint — a waypoint is somewhere
the line passes through — so it gets its own pair of columns next to the ends it
describes. Null means "wherever the layout puts it", which is what every line
means until someone says otherwise.

Two tidy-ups sit on the canvas menu:

- **Align parallel flows** straightens a fan. Lines sharing both ends dock to
  the same points so they run parallel instead of splaying, taking the first
  line's docking as the intended one. This is the tidy-up a constrained layout
  cannot do for you: which side a line leaves from is a choice, not a
  consequence of position.
- **Resize all item names to fit** widens every element whose label is clipped,
  and says how many there are before you run it. It only widens — narrowing
  elements to their text would make the grid ragged, and the grid is what keeps
  a large diagram legible.

## Process hierarchy

Roadmap 09 (#29). Real process landscapes are levels — a value chain at the top,
task detail at the bottom — so a tool that only draws one canvas makes you
choose between a map nobody can read and one that leaves things out. There are
two ways down a level, and they are not the same promise.

### A subprocess holds its detail here

Steps nested under an activity through `parent_node_id`. That is the same
nesting the discovery map writes when you press Tab: one structure, two views
of it. An activity with steps under it *is* a subprocess and is drawn as one —
generation promotes a plain task to the subprocess shape, and leaves a
deliberate type alone, because someone who said "User task" and then broke it
down meant both things.

Nesting is structure, not sequence. Before #29 a nested step was spliced into
the main flow; now the level above runs straight past the subprocess and the
steps inside run in their own chain. That is what makes collapsing coherent: a
subprocess drawn shut hides its steps and the line through the diagram still
joins up.

Collapsing is stored on the map (`data.collapsed`), not per browser. Someone
who collapses a subprocess is saying which level this map should be read at —
that is a statement about the process, not about their screen. The Mermaid
export agrees: what is inside a collapsed subprocess is left out entirely, and
an expanded one is drawn as a subgraph, because flow lines have to cross into
and out of it and a box is the only thing in Mermaid they can cross.

**Make a subprocess of the selection** folds a contiguous run into one. It is
refused unless the selection is one connected run with a single way in and a
single way out — those are the conditions under which "this piece of process"
is a thing that can be a level of its own — and the refusal names which
condition failed, because the person who made the selection is the only one who
can fix it. A run that loops back on itself is fine: looping back is a fact
about the process, not a reason to refuse.

The conversion happens on the server, in one transaction. It re-parents the
selected steps (they keep their ids, positions and everything pointing at
them — it is the same work, with a level added above it) and moves the lines
crossing the boundary onto the new subprocess, leaving the lines inside
untouched, since those are the child process now.

### A linked process is somewhere else

`linked_map_id` points at another blueprint: BPMN's call activity. The child is
a process in its own right, so it can be called from several parents — which is
exactly why it is referenced rather than contained.

That has a consequence for navigation: a linked process has no single parent,
so "up" means whichever parent you came down from, and the child cannot know
that. The trail is therefore carried in the address (`?trail=a,b`) rather than
in memory — it belongs to the visit, not to the process. The back button, a
reload and a pasted link then all behave the same way, and a process that calls
back into one already on the trail truncates it rather than growing it forever.
`GET /maps/{id}/callers` lists every step that calls a blueprint, which is how
you find the parents you did not come from.

**Deleting a linked process does not delete the step that called it.** The work
still happens; it is the reference that is broken. So the caller keeps the lost
process's *name* (`data.linked_map_deleted`), draws an amber warning, and offers
to link again — see `design/migrations/009_linked_map_on_delete_set_null.md`
for why the name is captured before the delete rather than after.

## Element details

Roadmap 10 (#30). The point at which Redworks stops being a diagrammer: every
activity, milestone and process carries the business documentation that the
glossary, the analysis views and the exports all read from. One dialog, four
tabs — Details, Problems, Documentation, Attachments — and the same shape for
all three kinds of element.

### One model, three carriers

`element_property_values`, `attachments` and problems all use a polymorphic
target: `target_kind` plus `target_id`, covering nodes, milestones and maps
equally. A milestone is a documentation carrier in its own right — "the
Ordering stage takes three days and everything stalls there" is a fact about
the process, and a model that only documented activities would leave it
nowhere to live. Three nullable foreign keys would have been three code paths
for one idea, and the next carrier a fourth column.

### The questions, and their answers

`property_definitions` holds what the Details tab asks — Participants, Business
Owners, Experts, Inputs, Outputs, Systems, Suppliers, Customers, Due Date, Work
Time, Wait Time, Cost, Risk, Value Add — seeded from
`app/models/properties.py`, so the migration, the API and the tests cannot
describe a property differently. It is a table rather than an enum because
Roadmap 11 lets an organisation add its own, and the dialog renders whatever
the server returns rather than a list of its own, so those will appear without
the client changing.

Answers are typed: `value_text`, `value_number`, `value_date`. A due date that
sorts and a cycle time that adds up are what the later chunks need; a table of
strings would make every one of them parse text back into meaning. Something
unparseable is kept as text rather than dropped, because what somebody typed is
evidence that they answered.

**Cycle Time is two properties.** Work Time and Wait Time, both in minutes,
asked separately because the gap between them is the finding: a step that takes
ten minutes and then sits in a queue for two days is not a slow step, it is a
waiting problem, and one number hides that entirely. The total is computed on
read and never stored — a stored total is a third number able to disagree with
the two it came from.

### Participant stays where the lanes read it

Participants is a documented property like the rest, but its store is still
`nodes.participant`. The lane coupling from Roadmap 06 reads it for every node
on every render, and routing that through a polymorphic value table would put a
join and a type-dispatch in front of the most-travelled read in the application
to gain nothing. So `app/services/properties.py` reads and writes the column
when asked about Participants on an activity — one place, which is what single
source of truth means — and migration 010 copies the existing values across so
the property is populated for work documented before it existed. Editing
Participants in the dialog still moves the activity between lanes: the write
applies the lane coupling on the server — reusing a lane by exact name,
creating one at the bottom for a new name, moving the node's row and leaving
its column alone — so every writer of the property keeps the diagram true,
including the Documentation view, which has no canvas open to do it for them.

### Problems have a severity *and* a frequency

Two questions, because they have two answers: a daily annoyance and a rare
catastrophe are both worth fixing, for different reasons, and one priority
cannot say which this is. An unrecognised value is dropped rather than stored —
a severity of "quite bad" would sort and group as its own category forever —
while the problem itself is still recorded, which is the part that matters. An
element carrying problems is marked on the canvas with the count, loaded with
the canvas rather than per node.

### Documentation is Markdown, deliberately

The issue asks for a rich-text editor with embedded images. This stores
Markdown, and the reason is safety rather than taste: a contenteditable
produces arbitrary HTML, documentation is written by one person and read by
everyone else in the organisation, and storing what one browser produced and
replaying it into another's is the shape of a stored cross-site scripting hole.
Sanitising HTML properly is a library and a standing obligation; Markdown with
a renderer that never emits raw HTML has neither, and gives the same capability
— headings, bold, italic, lists, links, images — with a toolbar and a live
preview. `frontend/src/utils/richText.ts` renders it, and its tests include the
attacks it exists to prevent.

An image dropped or pasted into the editor is uploaded as an attachment and
referenced by URL. So it appears on the Attachments tab as well, which is the
double-recording the issue asks for, and image bytes never live inside a text
column.

### Attachments, and the disk

Files and named hyperlinks, because process documentation lives in two places:
some of it is a file someone has, and most of it is already in SharePoint or a
wiki, where copying it in would create a second copy to go stale.

The database holds only the row describing a file, so three rules apply. The
name on disk is never the uploaded name — an uploaded filename can be anything,
including a path. There is a per-organisation quota and a per-file limit, since
disk is the one resource a documentation tool will happily fill; a refusal says
how much room is left and how big the file was, because "no room" is not
something a person can act on. And rows and files can drift apart, so
`python -m app.cli sweep-attachments` clears rows whose element has gone and
files nothing points at — a job rather than a cascade, because hooking every
element delete would put file IO inside every canvas save.

## Documentation view, custom properties & the glossary

Roadmap 11 (#31). The third blueprint view goes live, an organisation shapes
the questions its Details tab asks, and every text answer feeds a business
glossary that powers type-ahead everywhere — which is how "Finance Dept" and
"finance" stop becoming two participants.

### The Documentation view

`GET /api/maps/{id}/documentation` (`app/services/documentation.py`) assembles
the whole blueprint for reading: the process at the head, milestones in order,
activities under them in **activity-number order** — the flow walk the numbers
come from, not creation order or canvas position — with subprocess steps nested
under their parent and diagram-only work in a "Not in a milestone" section at
the end. Each entry carries its properties, cycle time, Markdown documentation,
problems and docked notes inline, batch-loaded in a fixed number of queries
rather than one per element.

The page (`frontend/src/pages/DocumentationView.tsx`) keeps details tucked
behind a **Show All Details** switch with per-element expand overrides, and a
hover action menu on every entry: edit details (the same four-tab dialog),
collapse/expand, copy deep link, show/hide notes. A deep link is
`/maps/{id}/documentation#el-{targetId}`; arriving on one expands the element,
scrolls to it and highlights it briefly. Collapsed bodies stay in the DOM as
`d-none d-print-block`, so **printing always produces the whole document**;
`frontend/src/styles/documentation.css` sets A4 margins, undoes every
fixed-height scroll region between the page and the document (a scrollbar on
screen is a clipped element on paper), strips the app chrome, and keeps entries
from splitting across page breaks.

### Property administration

An organisation admin defines custom **Text** or **Number** properties — with a
tooltip (`help_text`), an optional colour swatch, and an Enumerated flag — and
hides predefined questions the organisation never asks. Custom definitions live
in the same `property_definitions` table with `organization_id` set, in a
"Custom" group; the dialog and the Documentation view render whatever the
server returns, so they appear everywhere without client changes. The richer
predefined types (dates, durations, fixed choices) stay curated: each carries
behaviour a custom definition cannot describe yet.

Hiding is a row in `hidden_properties`, not a flag — the predefined rows are
shared, and a flag would hide "Suppliers" for every organisation at once.
Hidden properties vanish from dialogs, reads and writes org-wide, but their
stored answers survive; unhide and they are back. Keys are generated by
slugging the label and never collide with the global set (a custom
"Participants" becomes `participants_2`), because answers are keyed by key and
a shadowed predefined property would be unreachable. The predefined set itself
can only be hidden — relabelling or deleting it is refused with 403.

### The glossary

Writing is capture: every text and text-list answer lands in `glossary_values`
under a category named after its property key, case-insensitively unique per
organisation with first-seen casing kept. Participants are captured wherever
they are typed — the dialog, the discovery outline, the diagram's lanes —
because "typing a new participant creates a glossary entry" is a promise about
all of them. Numbers, durations and dates are never captured: measurements, not
vocabulary. Each value row links its term (`glossary_value_id`, SET NULL on
delete) so usage counts are queries, not bookkeeping.

Reading is the type-ahead: `GET /api/glossary/suggest` backs every text
property field (`frontend/src/components/details/GlossaryField.tsx`, which for
list fields completes the entry after the last comma). Visibility is a status,
not a boolean: `when_used` terms (the captured default) are offered while
something still uses them, `always` terms are vocabulary ahead of use — how an
enumerated set is built — and `preferred` terms sort first, the nudge toward
the wording the organisation wants without forbidding the rest.

An **enumerated** property inverts the loop: nothing is captured; the value
must already be a term in its category or the write is refused with 422 —
checked before the old answer is deleted, so a typo cannot erase what an
element said. The dialog renders those as a select over the defined set (plus
the stored value if it has since left the set, because hiding it would make
the dialog lie).

The glossary page (`/glossary`) shows every term by category with usage counts;
admins curate there — descriptions, visibility, adding ahead of use, removal
(which retracts the term, never the answers that were it). Glossary merge,
warn-on-non-preferred and import/export are deferred until the daily-use basics
prove out; Where Used waits for multiple artifact types (post Roadmap 19).

## Versioning & publishing

Roadmap 12 (#32). Work-in-progress stops being the public truth: editors
snapshot the blueprint, restore any snapshot, and publish one as the version
viewers see, while every mutating API call lands in an attributed revision
trail.

### Snapshots

A snapshot (`app/services/snapshots.py`) serialises the whole blueprint —
milestones, lanes, nodes, edges, property values, every documentation column —
into one immutable JSONB payload. Immutable by construction: the API offers no
route that accepts a payload, so a PUT against a snapshot is 405 from the
framework itself. Each carries a per-map version number ("Version 3") that is
never reused, and taking one bumps the map's optimistic-concurrency version
like any other change.

Payloads carry `schema_version`. Readers lift old payloads through
`UPGRADES` — one registered function per version step — so later chunks
(playbacks, decisions) can extend the payload without stranding anything
already published; a payload *newer* than the reader is refused with 409
("upgrade the server") rather than misread.

**Restore goes through the canvas reconciler**, not truncate-and-insert.
Element ids ride in the payload as refs and come back as `local_id`s: an
element that still exists keeps its id — and with it its problems, attachments
and deep links — and one deleted since the snapshot is revived under its
original id (the reconciler honours a UUID-shaped `local_id` for new rows).
Property values are restored as raw rows, deliberately bypassing enumerated
validation and glossary capture: a restore is not someone typing, and the
snapshot is the authority being restored. A rejected schema is refused before
anything is deleted.

### Publishing, and what viewers are

`process_maps.published_snapshot_id` names the version viewers see. The rule —
**a never-published blueprint is entirely invisible to viewers** — is enforced
in `get_owned_map`, the one dependency every map-scoped route resolves, so the
Library, the reads and the API cannot disagree about it. Archived blueprints
are equally invisible to viewers, and hidden from everyone else's list unless
asked for (`?include_archived=true`).

Viewer reads (canvas, discovery, documentation, mermaid, details) are served
from the published snapshot: `app/services/published.py` materialises the
payload into transient model objects and pushes them through the same layout,
numbering and mermaid code the live views use — "identical on every view" is a
property of the code path, not a promise. Problems and attachments are absent
from published views on purpose; they live with the working version. Editors
get the same rendering with `?published=true`.

### View / Edit mode

Editors work on the working copy, and **Share > See the published version**
shows the published snapshot, read-only, as viewers see it. Viewers only have
that one. The Versions panel (snapshot list: create, restore with confirm,
publish/unpublish, delete-unless-published) and the History panel are under
**More** for editors. Pain points are not part of the published maps.

### Revision history

`revision_events` records one attributed event per mutating API call —
element-scoped calls (details, problems, attachments) name the element, bulk
saves say what kind of save they were. Coarse at the save level on purpose: an
audit trail that invented per-element detail it could not attribute would be
worse than one honest about its grain. The actor's name is denormalised as
well as referenced, so the trail keeps its "who" even if the account goes.
Viewers never see the history: the working copy's past is itself
work-in-progress.

## Analysis: colours, legends, Analyze mode & playbacks

Roadmap 13 (#33). Blueprints become analysis and storytelling tools: spot the
cost bottleneck visually, then walk the CFO through the happy path click by
click.

### Colours and legends

`nodes.color` is the classification — applied from the element context menu
(activities, gateways and events; multi-select paints them all), rendered as
the element's fill, carried through canvas saves and snapshots. The legend is
what stops a colour being a private code: each blueprint carries one
(`color_legends.map_id` set), the organisation administers house templates
centrally (`map_id` null, admin-only CRUD under `/api/legends`), and adopting
a template is a copy, not a reference — a blueprint's published claim must not
change because an admin re-edited the template. The palette's menu entries
carry the legend's meaning ("Colour: Red — Costly"), and a Show Colour Legend
toggle floats the legend box over the diagram.

### Analyze mode

`GET /maps/{id}/analyze` reads the documented properties as overlays: every
attribute with values, a per-map total where totalling means something
(numbers, durations, and derived Cycle Time), occurrence counts where it does
not (choices, text — a sum of "high" is nonsense; "high appears four times" is
a finding), and per-element values with a `max` so bars are sized against the
map's biggest value. The Analyze toggle in the blueprint header swaps the
diagram for a read-only render with value bars on exactly the elements holding
values, and the discovery view for an annotated outline with property-value
filtering. Viewers analyze the published snapshot, materialised through the
same builder.

### Playbacks

Up to ten authored walks per blueprint (Blueworks' own ceiling), each an
ordered list of element ids with a name and the story in its description.
Authoring happens on the diagram: click connected elements to walk the path,
shift-click an end to infer the most direct route, Ctrl/Cmd-click to prune a
step or switch an exclusive gateway's branch — the downstream path re-infers.
The rules are pure functions in `frontend/src/utils/playbackPath.ts`, tested
without a canvas, including the numeric guarantee that a run's accumulated
totals equal the sum of the stepped activities exactly.

Run mode dims everything off the path, steps forward and back, shows the
current element's details and documentation in the right panel, accumulates
numeric properties along the stepped path, and descends into subprocesses
(basic, depth-first). A copied link (`?playback=<id>`) opens directly in run
mode for anyone the blueprint is visible to; viewers run the published
snapshot's playbacks. Snapshot payloads moved to schema_version 2 to carry
colours and playbacks — the first real use of Roadmap 12's reader-migration
machinery, with v1 payloads lifted on the way in.

## Spaces, permissions, user groups & the Library

Roadmap 14 (#34). Redworks scales past one team: private work areas, a
browsable process architecture, and search that reaches inside process
documentation.

### The access rule

Spaces nest, and each has an opinion about who may look inside. Org admins
see everything. A space with **no** effective participant rows is open to the
whole organisation by role — the migration's per-org "General" space, and the
pre-spaces world. A space **with** rows is visible only to matching subjects:
named users, members of named groups (teams, reused as org-level groups with
a real admin CRUD at `/api/teams`), or the builtin everyone-of-a-kind groups
(`all_editors`, `all_admins`). Children inherit their parent's participants
while `inherit_permissions` is on, overridable per child.

Privileges follow Blueworks: Blueprint Processes (create/edit blueprints
here), Compose Decisions (reserved until Roadmap 19), Edit Space (create
children), Manage Space (participants and the space operations). **Effective
ability is org role ∩ space privilege**, enforced in `get_owned_map` /
`get_writable_map` — the two dependencies every map-scoped route resolves —
so a blueprint in a space you cannot see 404s by URL, never appears in the
Library or lists, and never surfaces in search.

### Space operations, complete

Create, rename, move (re-parents the whole subtree, cycle-checked), copy
(deep: subtree spaces plus contained blueprints), archive/restore, delete
(refused with 409 while anything is inside — a space is never deleted with
work in it). Blueprint copy reuses the snapshot machinery: capture the
payload, re-mint every internal ref, apply onto a fresh map — one copier, so
copy and restore can never disagree about what "everything" is. Blueprint
multi-select in the Library offers Blueworks' documented set: Move, Copy,
Archive, Publish current version (snapshot now + publish), with per-map
refusals rather than all-or-nothing.

### Tags and search

Tags reuse case-insensitively ("finance" typed where "Finance" exists is the
same tag), apply to blueprints and spaces, and are clickable filters in the
Library. Global search (`/api/search`) runs Postgres full-text over GIN
expression indexes across four sources — blueprint fields, element labels and
documentation, milestones, property values (including the participant
column) — so results say *where* a term matched. Filters: artifact type,
space (with or without subspaces), status, publication status. Every result
is filtered through the caller's space access before returning, and the CSV
export is the same results as a file.

## Collaboration: comments, activity stream, following & notifications

Roadmap 15 (#35). The social layer that made Blueworks a collaboration
product: conversations happen on the process, not in email threads about it.

**Comments** are threaded (one level — replying to a reply joins its thread)
and live on elements: a Comments tab in the Details dialog for activities,
milestones and the process itself. Unread state is a per-user watermark per
element; opening the tab marks the conversation read, and a per-element
unread endpoint feeds balloons. Authors edit their own (flagged as edited);
no-delete-once-replied is enforced because a reply is a claim about what it
answered — the admin override removes whole threads. Commenting is the
contributor tier's whole point, so writes require contributor, not editor.

**Follows** work at two granularities — a whole blueprint, or one activity —
and notification fan-out lives inside `revisions.record`, the chokepoint
every mutation already passes through, so "changes to followed items notify"
is a property of the system rather than a per-endpoint chore. Following an
activity notifies on exactly that activity's events (tested at that
granularity); the actor never notifies themselves. The Followed Items filter
narrows both the activity stream and the Library.

**The activity stream** (`/activity`) is a read of the revision trail — every
mutation already lands there attributed and timestamped — filtered through
the caller's space access, with All Activity / Followed Items, by-person and
by-space filters, and deep links to the changed blueprint (element-level ones
land on the Documentation view's anchor). Comments appear via a
`comment.added` revision event.

**Notifications** are in-app rows behind a navbar bell: replies to your
threads, comments on followed items, changes to followed items. Opening the
menu shows them; closing it marks them read. Email digests are deferred until
a scheduler exists; Roadmap 16 makes all of this push rather than poll.

## Real-time co-editing & presence

Roadmap 16 (#36). The shared-cloud-workspace promise: a workshop where the
whole room watches the model evolve as it is captured.

### The socket, and what rides it

One WebSocket per client (`/api/ws`), authenticated by the same httpOnly
session cookie as every HTTP request — no second credential. Subscribing to a
blueprint's channel is verified against the same org, publication and space
rules as any HTTP read: a socket must not be a side door. Three delivery
scopes: map channels (presence and change signals, subscribers only), an org
channel (a bare "something happened" ping for the stream), and per-user
delivery ("you have a notification").

**Messages are signals, not state.** Every handler responds by refetching
through the permission-checked HTTP API, so a client that misses a signal is
merely as stale as one that never connected. That is the whole degradation
story: socket loss changes nothing about correctness — the debounced-save
flow and its 409 conflict prompt still hold underneath, and reconnection
(backoff, resubscribe) is invisible to everything else. jsdom and old
browsers without WebSocket simply poll on load. Publishing hooks the same
chokepoint as follower notifications: `revisions.record`, which every
mutation already passes through. Single-process by design; a second app
instance would put Redis pub/sub behind the same Hub interface.

### Convergence: element-level last-write-wins

The documented conflict policy, matching Blueworks: **per element, the last
writer wins.** Concretely: when another editor's save lands, the client
adopts the server's canvas wholesale *except* for elements this editor has
touched since their own last save (including local adds and deletes) — those
stay local, and the imminent debounced save writes them over the top. Two
editors touching different elements both keep their work; two touching the
same element resolve to whoever saved last; the canvas is never a mixture
within one element. The merge is a pure function
(`frontend/src/utils/realtimeMerge.ts`) with the policy spelled out in unit
tests, including the corner cases: a local edit survives a remote delete
(the pending write wins), a local delete survives a remote edit arriving
late.

### Presence

Each subscriber's name, deterministic colour and current selection are
broadcast to the room: avatars over the canvas, coloured rings on the
elements other editors have selected. Comments, notifications and the
activity stream update live through the same signals — a comment posted in
one browser appears in the other's open dialog without a refresh.

## Documentation exports: Word, PDF, Excel & print

Roadmap 17 (#37). Process documentation that leaves the tool in the formats
stakeholders actually consume.

Every builder feeds from the same read model the Documentation view renders
(`app.services.documentation.read`), so **the export matching the view is a
property of the code path**, not a copying chore — and every builder is pure
Python (python-docx, openpyxl, fpdf2, Pillow): no browser engine, no system
libraries, nothing for the deploy to grow.

- **Word** (`…/export/word`): the blueprint as a document — milestones,
  activities in numbered order with property tables, documentation,
  annotations as quotes, the glossary as a closing section; options to embed
  a rendered diagram image and to append linked processes.
- **PDF** (`…/export/pdf`): the same sections, built programmatically. A
  deliberate deviation from "rendered from the HTML": content parity is what
  the export promises, and a headless browser would be the deploy's heaviest
  dependency by far.
- **Excel** (`…/export/excel`): the same answers pivoted — an Elements sheet,
  one worksheet per property that holds values (numbers kept numeric), the
  glossary, the annotations.
- **Print PDF** (`…/export/print`): the diagram drawn from stored geometry
  by the shared Pillow renderer and tiled across pages. `pages_wide` (1–4) is
  the scale-across-pages slider; A4/A3/Letter; numbering toggle; linked
  processes appended. Tiling covers the whole rendered image, so
  no-clipped-elements is arithmetic, not hope.
- **Space export** (`/api/spaces/{id}/export`): the whole-space artifact
  inventory with subspace rollup — spaces and blueprints with status,
  publication, activity counts, tags, dates. Permission-aware: the subtree
  exported is the subtree the caller can see.
- **Glossary export** (`/api/glossary/export`): every term with category,
  description, visibility and usage.
- **Mermaid** stays as Redworks' lightweight text interchange (the diagram's
  source pane) — a deliberate differentiator Blueworks does not have.

Deferred, per the issue: PowerPoint (lowest-value cell of the matrix),
user-group export. BPMN 2.0 XML is Roadmap 18's whole subject.

## BPMN 2.0 interchange

Roadmap 18 (#38). Blueprints stop being locked in: exchange with every other
BPM tool, including handoff toward execution engines.

**Export** (`…/export/bpmn`) writes standard BPMN 2.0 — process, lane sets,
the full vocabulary mapping (task subtypes to BPMN task types, linked
processes to `callActivity`, boundary events with `attachedToRef`,
annotations with associations), and Diagram Interchange coordinates straight
from the stored layout. Everything BPMN has no word for — milestones,
documented properties, colours, custom numbers, participants, subprocess
nesting — rides in the documented **Redworks extension namespace**
(`design/bpmn-extension.md`, with its XSD), inside standard
`extensionElements` that other tools must ignore. A Redworks → Redworks round
trip is lossless: the automated round-trip suite exports a 20-element
blueprint and asserts elements, lanes, milestones, properties, positions,
colours and documentation all survive reimport.

**Import** (`POST /api/maps/import/bpmn`) creates a new blueprint from any
BPMN file, normalizing the way Blueworks does: event and complex gateways,
data objects and stores, send/receive/manual tasks, transactions, throw
events and exotic event flavours become the nearest supported elements;
lane-less files get an Unassigned swimlane and a single milestone;
coordinate-less files get grid positions. **Every transformation lands in the
per-import report**, shown to the importer — a file that imported silently
changed would be a file that lied. Garbage is refused whole with 422, never
half-imported.

External-tool compatibility targets bpmn.io / Camunda Modeler; the manual
open-it-elsewhere check is a release checklist item in
`design/deployment_tasks.md`. Deferred per the issue: Visio `.vsdx`
(strongest post-parity candidate), XPDL, DMN XML (after Roadmap 19).

## Decision artifacts

Roadmap 19 (#39). The second Blueworks artifact type: business rules get the
same modeling, governance and lifecycle as processes — completing core parity.

**One discriminator, the whole platform.** A decision is a `process_maps` row
with `artifact_type = 'decision'` (migration 016). That single column buys
spaces, publishing, snapshots/restore, comments, following, search (filterable
as its own `decision` type), the revision trail and realtime — nothing was
reimplemented. The Library gains a "New decision" button and badges the type.

**The diagram** reuses nodes and edges too: node kind `decision` with subtypes
`decision` (rounded diamond) and `input` (document shape), joined by dependency
edges — child feeds parent, so the arrows run up the tree. Root vs sub-decision
is a fact about the graph, not a stored subtype. `DecisionEditor.tsx` renders
it in React Flow with top-down auto-layout from the pure, tested
`layoutDecisionTree` (`frontend/src/utils/decisionLayout.ts`).

**Decision tables** (`decision_tables` + `decision_rules`) attach one-per-node
to decision elements only: consideration columns (creatable in one click from
the inputs feeding that node), rule rows, and exception rows. The evaluation
contract is documented, tested, and runnable via
`POST …/decisions/{node}/table/evaluate`: main rows top-down, first match
wins; exception rows are the else clause, consulted only when nothing above
matched. Empty consideration = don't-care; matching is case-folded.

**Task linkage** (`task_decision_links`): a Decision task in a process map
links to the decision artifacts it makes (Decisions tab in element details),
and a decision artifact answers "which tasks use me?" via
`GET …/used-by-tasks` — navigable in both directions.

**Privileges**: Roadmap 14's reserved Compose Decisions space privilege
activates. `get_writable_map` picks compose vs blueprint by `artifact_type`,
so Blueprint-only members get 403 on decision writes; open spaces fall back to
org role as everywhere.

**Snapshots** move to `schema_version` 3 to carry decision tables through
version history, restore, copy and publish — the third use of the Roadmap 12
upgrade registry; older payloads lift on read. Word and Excel exports include
the rules (Excel gains a Rules sheet). DMN XML interchange stays deferred
post-parity, per Roadmap 18's notes.

## Authentication

**Issue #16 decision: tokens live in httpOnly cookies, not `localStorage`.**
`localStorage` is readable by any script on the origin, so a single XSS — in a
dependency, or in a node label rendered unsafely — hands over a token valid for
its whole lifetime. httpOnly cookies are unreachable from JavaScript, at the
cost of needing CSRF protection.

### Sessions

| | |
|---|---|
| Access token | Short-lived signed JWT in an httpOnly cookie; carries `sub` and `sid` |
| Refresh token | Opaque random value, **stored only as a SHA-256 hash** in `sessions` |
| CSRF token | Double-submit: a deliberately *readable* cookie the client echoes in `X-CSRF-Token` |

Sessions are rows rather than stateless JWTs **so that signing out actually
revokes access** — a stateless refresh token cannot be withdrawn before it
expires. Because the access token carries its session id, revoking the session
also kills access tokens already issued from it.

Refresh **rotates**: a stolen refresh token works at most once before the real
client's next refresh invalidates it. Completing a password reset revokes every
session for that user.

CSRF is checked inside `get_current_user` rather than in middleware, so it
applies to exactly the routes that need a user and cannot be forgotten on a new
endpoint. Safe methods are exempt.

### Verification policy

An unverified account **may sign in and read, but not create or change
anything**. That gives verification teeth without locking someone out of an
account they have just made. Set `REQUIRE_EMAIL_VERIFICATION=false` for a local
instance with no mail path.

With no SMTP host configured, messages are **logged at WARNING** instead of
sent, link included — loud rather than silent, because logging a password-reset
link is not something that should pass unnoticed in production.

For local development, **Mailpit** gives a real inbox without a mail provider:

```bash
brew install mailpit && brew services start mailpit
# then in backend/.env
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USE_TLS=false   # Mailpit listens in the clear; STARTTLS would fail
```

It catches every message and delivers none, with a web inbox at
<http://localhost:8025>. Both the verification and reset journeys were verified
end to end through it.

For real delivery, any transactional provider's SMTP credentials work; the
one-off cost is adding their SPF and DKIM DNS records, without which mail sends
but lands in spam.

### Brute force

Login locks the *account* after `LOGIN_MAX_ATTEMPTS` failures in a window,
because an attacker varies the password against one address. Registration and
reset throttle the *client IP*, because there the attacker varies the address.
Behind the Cloudflare Tunnel that address is `Cf-Connecting-Ip`, which Caddy
passes to the backend; the connection itself always comes from `cloudflared`.

Two rules that are easy to get wrong and are covered by tests:

- **A failed attempt must commit.** `get_db` rolls back when an endpoint
  raises, so recording a failure and then returning 401 in the same transaction
  would erase the counter and the lockout would never fire.
- **A successful login forgives earlier failures.** Otherwise one typo after a
  lock expires re-locks immediately, and anyone who knows an address can keep
  its owner out indefinitely with a single guess per window.

### No user enumeration

Login answers identically for an unknown address and a wrong password, and
verifies a password even when no user was found so the timings resemble each
other. Password reset always reports success. Registration is the one exception
— the address genuinely cannot be reused, so it says so.

### OAuth

Google and Microsoft via authlib (OIDC discovery). **Account linking happens
only on a provider-verified address**: linking on an unproven one would be
account takeover, so the claim is checked rather than assumed. A Microsoft work
or school tenant counts as verified because the tenant owns the domain; a
personal account does not.

### Organizations and roles

Roles are org-wide (spaces arrive in Roadmap 14), mirroring Blueworks user
types but **decoupled from billing** — they describe what someone may do, not
what a seat costs:

| Role | May |
|---|---|
| `editor` | Create and change process maps |
| `contributor` | Comment and edit element details (Roadmap 10/15); today, read |
| `viewer` | Read only; Roadmap 12 narrows this to published versions |

`is_admin` is a separate flag, not a fourth role: administering the
organization is orthogonal to what you may do to its content. **The last
administrator cannot be demoted, deactivated or removed** — without that guard
nobody can ever invite, change a role or recover the organization again.

Roles are enforced by a `require_role` dependency rather than an in-handler
check, so a new endpoint has to state its level: a missing dependency is
visible in the signature, a forgotten `if` is not. Unknown role values rank
below viewer, so the pre-migration vocabulary fails closed.

Invitations reuse the Roadmap 03 email-token shape — opaque secret, stored
hashed, single use, expiring — and are **bound to the invited address**, so a
forwarded link cannot be redeemed by someone else. Registering *from* an
invitation deliberately creates no personal organization: it would be the
earliest membership and therefore the one every request resolves to, making
acceptance appear to work while changing nothing.

Role and status changes take effect on the subject's **next request** — they
are read from the database per request rather than baked into the session
token, so an access token issued minutes earlier carries no stale authority.
Verified against a live session: the same cookies that were refused a write as
a viewer succeeded once the role was changed in the admin page, and stopped
authenticating at all the moment the account was deactivated.

The admin page reloads from the server after every change rather than trusting
its own optimistic state, so a refused change — demoting the last
administrator, say — leaves the table showing what is actually true.

### Identity

The first person to register **claims the placeholder** seeded by migration
002 — inheriting its maps, becoming owner of its organization, and deleting the
system user. Everyone after that gets a personal organization, without which an
account could sign in and reach nothing. Cross-organization reads return **404**
rather than 403, so an id's existence is never confirmed to someone who cannot
see it.

### SQL convention

Raw SQL lives in `backend/app/sql/*.sql` and is read through `app.sql.load_sql`,
never inlined in Python. Everything the API needs today is expressible through
the ORM; `map_element_counts.sql` is the worked example and is executed by a
test so it cannot silently rot.

**Belonging to several.** `users.current_organization_id` is the one you are
working in; without it, the earliest membership. The switcher in the top bar
changes it and reloads the app, because everything on the screen belongs to the
organisation being left. Accepting an invitation switches to the new one. Anyone
with a verified address can start another organisation, and is its first admin.

## Frontend

React 19 + TypeScript + Vite, Bootstrap via react-bootstrap, React Flow
(`@xyflow/react`) for the canvas. `npm test` runs eslint then vitest; `npm run
coverage` enforces 80% on statements, branches, functions and lines.

### Design system

The app has one look, decided in one place. The reasoning and the rules are in
[`design-system.md`](design-system.md); in short:

- **Tokens** (`frontend/src/styles/tokens.css`) hold every colour, type size,
  space, radius and shadow as `--rw-*` custom properties, in two layers: a
  palette of ramps, and the roles a stylesheet actually reaches for.
- **Bootstrap is themed, not replaced** (`styles/theme.css`). Bootstrap asks
  for its colours through custom properties of its own, and the theme answers
  them with tokens — so `<Button variant="primary">` is on-system everywhere
  with no component restyling itself. React Flow is themed the same way,
  through its `--xy-*` variables.
- **Ink acts, blue points, red marks.** The primary button is ink rather than
  the brand red because Open and Delete sit side by side; red is kept for the
  mark, the line under the current page, and anything destructive.
- **Typefaces are bundled** (IBM Plex via `@fontsource`), not fetched, because
  a self-hosted instance may have no route to a font host.
- **Colours a modeller paints with are data**, saved as hex with the
  blueprint, so they live in `styles/highlights.ts` and stay as they are.
- **The system is fenced.** `styles/tokens.test.ts` fails on a raw colour in
  any stylesheet or `style` prop, and on any `--rw-*` token that is used but
  never defined.

### Installing it as an app

Redworks is a progressive web app. The parts are in `frontend/src/pwa`:

- **Installing.** `public/manifest.webmanifest` and the icons make the browser
  offer it. Chromium's prompt is held back and offered as *Install Redworks* in
  the account menu. Safari sends no prompt: *File → Add to Dock* on a Mac,
  *Share → Add to Home Screen* on an iPhone or iPad. Needs https or localhost.
- **Opening without a network.** The build writes `dist/sw.js` from `sw.js`,
  listing every built file. The worker serves those from its cache and never
  touches `/api`, so no blueprint or account data is stored by it. Blueprints
  live on the server, so offline Redworks opens, says it cannot reach the
  server, and carries on when it can.
- **Losing the network mid-edit.** A notice says changes cannot be saved.
  There is no offline editing or save queue.
- **Updates.** A new build waits behind a *Reload* notice. Reloading lets
  pending saves finish, and moves only the window that asked.

The worker runs only in a production build (`npm run build`, then
`npm run preview`). The PNG icons are `redworks.svg` rendered at size; the
maskable and Apple ones run the red to the edges and shrink the mark, because
the system cuts its own corners. Redraw all four if the mark changes.

### Canvas editing

`useCanvas(mapId)` owns the persistence lifecycle — load, debounced save,
conflict recovery — so `MapEditor` stays presentational:

- **Debounced autosave.** An edit marks the canvas dirty and schedules a save
  800ms later; rapid edits coalesce into one request. The toolbar shows
  idle / unsaved / saving / saved / conflict / error.
- **Conflict recovery.** A 409 puts the editor in a conflict state that stops
  autosaving entirely — retrying would either fail again or, once the version
  moved on, overwrite the other editor's work. The user resolves it by
  reloading, which discards local edits and re-reads the server's copy.
- **Id reconciliation.** A full-replace save issues fresh ids, so
  `applySaveResult` rewrites client ids (and both endpoints of every edge) to
  the ids the server assigned. Without it the canvas drifts from the database.
- **What counts as an edit.** Only add / remove / replace / drag-end. React
  Flow's mount-time `dimensions` measurement and plain selection are ignored,
  otherwise merely opening a map would autosave it and bump the version.

### Swimlanes

Lanes render as horizontal bands (`LANE_HEIGHT` = 180px) behind the canvas, and
a node belongs to whichever band it sits in — dragging a node into a lane *is*
the assignment. Roadmap 06 (#26) replaces this with the full Blueworks
constrained grid and participant coupling; bands are the honest minimum until
then.

### Mermaid pane

Renders the live diagram with a source toggle, plus copy-to-clipboard that
reports failure (the Clipboard API is unavailable on insecure origins). Node
ids become short aliases `n1`, `n2`, … because raw ids are UUIDs once a map is
saved, which makes the source unreadable. `frontend/src/utils/mermaidGenerator.ts`
and `backend/app/services/mermaid.py` are deliberate mirrors, each with
equivalent tests so a drift between them fails a build.

### Power Tools switcher

`AppSwitcher` sits before the wordmark and links to Kev's other tools. It shows
the list bundled in `services/powerTools.ts` at once, and reads the shared list
at `https://kevspowertools.com/apps.json` each time it opens, keeping the bundled
one when that fails. The shared list lives in the kevspowertools.com repo
(`site/apps.json`), so tools are added there. Only https addresses on Kev's own
sites are accepted, and tools outside kevspowertools.com open in a new tab.

## Origins: IBM Blueworks Live

Redworks started as a match for IBM Blueworks Live, feature for feature. That
goal was dropped on 2026-12-31: Blueworks Live is an inspiration, and the aim is
the quickest and clearest way to map a process. The first version was built from
19 sequenced sub-issues of GitHub epic #1 (issues #21-#39):

1. **Foundation** (#21-#24) — real API + tests, wired persistent canvas,
   auth (httpOnly JWT + OAuth + recovery), organizations/roles/deployment
2. **Modeling core** (#25-#29) — the signature Discovery Map ↔ Process
   Diagram dual view, one-click Create Diagram with constrained auto-layout,
   Blueworks' curated BPMN vocabulary, power editing, process hierarchy
3. **Documentation & lifecycle** (#30-#33) — per-element business
   properties, Documentation view + glossary, snapshots/publishing with
   revision history, Analyze mode + playbacks
4. **Scale & multiplayer** (#34-#36) — spaces/Library/search, comments and
   activity stream, real-time co-editing
5. **Interchange & decisions** (#37-#39) — Word/PDF/Excel exports,
   BPMN 2.0 round-trip, DMN-style decision artifacts

Architectural decisions locked by the roadmap:

- **Interim identity (until #23):** a migration seeds a default org + system
  user; `get_current_user` is stubbed. #23 migrates ownership to the first
  registered admin.
- **Persistence contract (#21):** per-entity CRUD plus a version-checked
  transactional canvas-save endpoint; real-time ops (#36) build on the same
  version field.
- **Node vocabulary (#25):** one-time refactor to kind + subtype columns
  with an explicit remapping; later chunks extend data, never restructure.
- **Snapshots (#32):** payloads carry a `schema_version` so later chunks can
  extend them without stranding old snapshots.
- **Diagram sync stance:** revised. Outline edits reach an existing diagram;
  see *The outline keeps the diagram current*.

## Notes

- Mermaid export is "best effort" - native Mermaid lacks true swimlane support.
  It is a deliberate Redworks differentiator (Blueworks has no equivalent)
  and stays through parity.
- Canvas visual editor is the authoritative source for map data
- All database changes must be managed via Alembic migrations
- Minimum 80% test coverage required
