# Redworks - Task Plan

## Phase 1: Project Foundation
- [x] Set up project structure (frontend/backend directories)
- [x] Initialize FastAPI backend with uv virtual environment
- [x] Initialize React frontend with React Flow
- [x] Set up Alembic for database migrations
- [x] Create initial database schema (users, orgs, teams, process_maps)
- [x] Configure environment variables (.env template)
- [x] Set up logging configuration

## Phase 2: Authentication & Authorization
- [x] Implement JWT authentication (httpOnly cookies + CSRF, rotating refresh)
- [x] Implement OAuth integration (Google/Microsoft)
- [x] Create user registration/login endpoints
- [x] Email verification, password reset, brute-force lockout
- [x] Create organization management, invitations and the admin page
- [x] Team management — shipped with spaces in Roadmap 14 (#34). Teams are
      called groups in the UI: `GroupAdmin` on the admin page lists, creates,
      renames, describes and deletes them, and manages their membership.
- [x] Implement role-based access control (editor / contributor / viewer + admin)
- [x] Write auth tests (80%+ coverage) — 207 backend tests, 96%

## Phase 3: Process Map Core
- [x] Create process_maps CRUD endpoints
- [x] Create nodes CRUD endpoints
- [x] Create edges CRUD endpoints
- [x] Create swimlanes CRUD endpoints
- [x] Bulk canvas save with optimistic concurrency (409 on stale version)
- [x] Server-side Mermaid export endpoint
- [x] Implement map hierarchy (parent/child linking) — #29
- [x] Write API tests (80%+ coverage) — 123 tests, 99% backend coverage

## Phase 4: Frontend - Canvas Editor
- [x] Set up React Flow canvas component
- [x] Create BPMN node types (the full curated set — five tasks, three
      gateways, the limited event subset with boundary events)
- [x] Implement swimlane rendering (bands; full grid in #26)
- [x] Implement drag-drop node creation
- [x] Implement edge connections
- [x] Save/load map state to API (debounced, with 409 conflict recovery)
- [x] Implement subprocess linking (drill-down navigation) — #29

## Phase 5: Frontend - Mermaid Pane
- [x] Create collapsible code editor panel
- [x] Implement canvas-to-mermaid conversion
- [x] Live sync on canvas changes
- [x] Render the diagram, not just the source (toggle between the two)
- [x] Copy-to-clipboard functionality

## Phase 6: Frontend - UI/UX
- [x] Set up Bootstrap (React-Bootstrap)
- [x] Create layout (navbar, sidebar, main canvas)
- [x] User login/registration pages (real, plus reset and verification)
- [x] Organization management UI (admin page)
- [x] Process map listing and navigation
- [x] Map hierarchy visualization — both directions are now navigable: the
      trail going down (#29), and "A step of:" on a blueprint opened without
      one, built from `GET /maps/{id}/callers`. Note the hierarchy is
      `node.linked_map_id`, a graph rather than a tree — a blueprint can be
      called from several. `process_maps.parent_map_id` is dead: declared on
      the model and schemas, never written by anything, and misleading to
      anyone who finds it first. Drop it or use it.
      An organisation-wide view of what calls what would need a new endpoint,
      and belongs with Where Used in the post-parity backlog.

## Phase 7: Testing & Deployment
- [x] Set up backend test suite (pytest, hermetic settings via tests/conftest.py)
- [x] Set up frontend test suite (vitest + testing-library, jsdom)
- [x] Ensure 80%+ code coverage — backend 91%, frontend 89% lines / 80.3%
      branches / 81.6% functions. Both gates are enforced in CI, which is the
      part that was missing: the frontend threshold existed in
      vite.config.ts but nothing ran it, and the real figure was 75.7%.
- [x] Set up CI/CD pipeline — .github/workflows/ci.yml runs backend tests
      against a Postgres service, `alembic upgrade head` on an empty database
      followed by an autogenerate check that the models and migrations still
      agree, and the frontend suite on Node 22, on every push and PR
- [x] Document deployment steps in deployment_tasks.md (issue #19)
- [x] Production environment configuration (docker compose, Caddy TLS, backups)
- [x] Automatic deploys: CI publishes images to GHCR, Watchtower updates the node,
      the backend migrates on start (docker-compose.prod.yml)
- [x] Pass SMTP credentials to the backend, and count sign-up limits per visitor
      behind the Cloudflare Tunnel
- [ ] First public deployment: tunnel, Resend domain and `.env` on the node

## First ten minutes (2026-12-31)

Found by mapping a small process as a new user.

- [x] "Who does it?" keeps the caret on the first click
- [x] Saving a step's details no longer moves it onto another step
- [x] Steps added in the outline join the diagram, connected and in a free row
- [x] Regenerate diagram keeps decisions and hand-drawn lines
- [x] Right-click menus stay inside the window
- [x] A refused "New blueprint" says why inside the dialog
- [x] Switching views no longer reports a conflict with yourself

## Code review fixes (2026-08-02)

Full findings tracked as GitHub issues #2-#20, indexed by epic #1.

- [x] #2 Fix `AmbiguousForeignKeysError` on `ProcessMap.nodes`
- [x] #6 Keep custom labels on start/end nodes in Mermaid export
- [x] #7 Escape pipes, quotes and newlines in Mermaid labels
- [x] #8 Use `screenToFlowPosition` for drag-drop placement
- [x] #3 Replace `pass` stubs with real endpoints
- [x] #9 Use `server_default` in migrations (migration 002)
- [x] #10 Move timestamps to `timestamptz` (migration 002)
- [x] #11 `get_db` transaction management
- [x] #12 Pydantic v2 `SettingsConfigDict`
- [x] #13 Populate `models/__init__.py`
- [x] #14 Model imports under `TYPE_CHECKING`
- [x] #15 No trailing-slash 307s (`redirect_slashes=False`)
- [x] #20 `.sql` file convention (`backend/app/sql/`)
- [x] #4 80% coverage — backend 99%, frontend 89%
- [x] #5 Wire the frontend to the API
- [x] #17 eslint clean, and lint now runs as part of `npm test`
- [x] #18 Mermaid pane renders a diagram with a source toggle
- [x] #16 JWT storage decision — httpOnly cookies + double-submit CSRF
- [x] #19 deployment_tasks documentation, with containerisation and backups

## Blueworks-parity roadmap (2026-08-02)

North star: feature parity with IBM Blueworks Live. The full roadmap lives as
19 sequenced sub-issues of epic #1 (issues #21-#39), built from a sourced
98-feature survey of Blueworks Live and adversarially reviewed for
completeness and deliverability. Issues #2-#20 are nested under the chunk
that absorbs them (#21: backend, #22: frontend, #23: auth, #24: orgs/deploy).

Phases (each issue carries full scope, schema changes and acceptance criteria):

- [x] #21 Real backend: API, hygiene & tests
- [x] #22 Wired frontend: persistent canvas end-to-end
- [x] #23 Auth: accounts, sessions, OAuth & recovery
- [x] #24 Organizations, roles, admin & deployment
- [x] #25 Discovery Map & the three-view blueprint shell
- [x] #26 Create Diagram: generation, constrained auto-layout & undo
- [x] #27 Full BPMN vocabulary: task types, gateways, events, loop markers
- [x] #28 Power editing: numbering, notes, copy/paste, docking, tidy-ups
- [x] #29 Process hierarchy: subprocesses, linked processes and drill-down
- [x] #30 Element details: properties, problems, documentation, attachments
- [x] #31 Documentation view, custom properties & business glossary
- [x] #32 Versioning & publishing: snapshots, restore, publish, revision history
- [x] #33 Analysis: coloring, legends, Analyze mode & playbacks
- [x] #34 Spaces, permissions, user groups & the Library
- [x] #35 Collaboration: comments, activity stream, following & notifications
- [x] #36 Real-time co-editing & presence
- [x] #37 Documentation exports: Word, PDF, Excel & print
- [x] #38 BPMN 2.0 interchange: export with DI & normalizing import
- [x] #39 Decision artifacts: diagrams, decision tables & task linkage

Post-parity backlog (Visio import, policies, Where Used, approval workflow,
AI features, etc.) is recorded in epic #1 with deferral reasons.

## Installable app
- [x] Manifest, icons and an Install option in the account menu
- [x] Service worker: opens offline, never stores API data
- [x] Update notice, offline notice and a retry page in place of the login page
- [ ] Editing offline, with changes queued until the network is back

## Design system
- [x] Review the app's styling: stock Bootstrap, ~60 hand-written colours
- [x] Tokens for colour, type, space, radius, shadow (`styles/tokens.css`)
- [x] Bootstrap and React Flow themed from the tokens (`styles/theme.css`)
- [x] Brand mark, favicon, page title, bundled IBM Plex
- [x] Every stylesheet and inline colour moved onto tokens
- [x] A test that fails on raw colours and undefined tokens
- [x] Rules written up in `design/design-system.md`
- [ ] Dark theme
- [ ] An icon set in place of text glyphs
- [ ] Layout pass on the diagram toolbar's element palette

## Capture workspace (2026-12-31)
Approved from the mockup. Blueworks parity is no longer the goal.
- [x] One list of systems and one of roles per organisation, with other names,
      status and where used
- [x] Add a system or role while mapping, with autocomplete
- [x] Belong to several organisations and switch between them
- [x] Capture table with the discovery map and process map drawn live beside it
- [x] Decisions from a question mark, with a "no" route
- [x] Happy path and exception paths on the process map
- [x] Ranked pain points on both maps; highlight a system
- [x] Hide the pain labels on both maps
- [x] Leave no step chosen: empty map, Escape or closing the panel
- [x] Paste a list; undo
- [x] Redo, and keyboard shortcuts for both
- [x] Processes page as a table, searchable by system
- [x] Two items in the main menu; everything else under More, Share or the account
- [x] A future state linked to the current one, with what changed
- [x] Add and rename phases on the process map
- [x] Drag steps between phases, and lanes into another order
- [x] Kinds of step on the process map: decision, check, wait, automatic, message
- [ ] Load a list of systems from a file; merge two entries
- [x] Levels: areas that hold more maps, drawn from what is in them (#62)
- [x] Put areas in any order, by dragging or from the menu
- [x] Same header and view switch on Map, Documents and List, in any area
- [x] Links between processes, entered once and shown at both ends
- [x] A map below any step
- [x] A map below a step shows that step's inputs and outputs (#62)
- [x] Procedure view: instructions, screenshots, following and printing (#62)
- [ ] Instructions in the Word, PDF and Documentation exports
- [x] Links between processes in the BPMN export
- [x] BPMN-compliant process map, picked by plain questions and typed phrases
- [x] Steps that are optional, at the same time, repeated, late or called off
- [x] Who and what is outside the process; what starts and ends it
- [x] Symbol key and BPMN check
- [ ] The new shapes on the detailed diagram

## Key documents
- [x] Record what a step does to a document (`node_documents`, migration 023)
- [x] Document settings and RACI parts added by hand (migration 024)
- [x] Documents list, matrix by stage, RACI, CSV export
- [x] Document page with its life cycle and missing steps
- [ ] Document shapes on the process map and in the BPMN export
