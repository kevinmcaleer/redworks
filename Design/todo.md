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
- [ ] Implement JWT authentication
- [ ] Implement OAuth integration (Google/Microsoft)
- [ ] Create user registration/login endpoints
- [ ] Create organization and team management
- [ ] Implement role-based access control (RBAC)
- [ ] Write auth tests (80%+ coverage)

## Phase 3: Process Map Core
- [ ] Create process_maps CRUD endpoints
- [ ] Create nodes CRUD endpoints
- [ ] Create edges CRUD endpoints
- [ ] Create swimlanes CRUD endpoints
- [ ] Implement map hierarchy (parent/child linking)
- [ ] Write API tests (80%+ coverage)

## Phase 4: Frontend - Canvas Editor
- [x] Set up React Flow canvas component
- [x] Create BPMN node types (start, end, task, decision, system, subprocess)
- [ ] Implement swimlane rendering
- [x] Implement drag-drop node creation
- [x] Implement edge connections
- [ ] Implement subprocess linking (drill-down navigation)
- [ ] Save/load map state to API

## Phase 5: Frontend - Mermaid Pane
- [x] Create collapsible code editor panel
- [x] Implement canvas-to-mermaid conversion
- [x] Live sync on canvas changes
- [x] Copy-to-clipboard functionality

## Phase 6: Frontend - UI/UX
- [x] Set up Bootstrap (React-Bootstrap)
- [x] Create layout (navbar, sidebar, main canvas)
- [x] User login/registration pages
- [ ] Organization/team management UI
- [x] Process map listing and navigation
- [ ] Map hierarchy visualization

## Phase 7: Testing & Deployment
- [x] Set up backend test suite (pytest, hermetic settings via tests/conftest.py)
- [x] Set up frontend test suite (vitest + testing-library, jsdom)
- [ ] Ensure 80%+ code coverage — currently backend 60%, frontend 41% (issue #4)
- [ ] Set up CI/CD pipeline
- [ ] Document deployment steps in deployment_tasks.md (issue #19)
- [ ] Production environment configuration

## Code review fixes (2026-08-02)

Full findings tracked as GitHub issues #2-#20, indexed by epic #1.

- [x] #2 Fix `AmbiguousForeignKeysError` on `ProcessMap.nodes`
- [x] #6 Keep custom labels on start/end nodes in Mermaid export
- [x] #7 Escape pipes, quotes and newlines in Mermaid labels
- [x] #8 Use `screenToFlowPosition` for drag-drop placement
- [ ] #3 Replace `pass` stubs with real endpoints
- [ ] #5 Wire the frontend to the API
- [ ] #9 Use `server_default` in migrations
- [ ] #10 Move timestamps to `timestamptz`
- [ ] #11-#15 Backend hygiene
- [ ] #16-#18 Frontend and security
- [ ] #19-#20 Documentation

## Blueworks-parity roadmap (2026-08-02)

North star: feature parity with IBM Blueworks Live. The full roadmap lives as
19 sequenced sub-issues of epic #1 (issues #21-#39), built from a sourced
98-feature survey of Blueworks Live and adversarially reviewed for
completeness and deliverability. Issues #2-#20 are nested under the chunk
that absorbs them (#21: backend, #22: frontend, #23: auth, #24: orgs/deploy).

Phases (each issue carries full scope, schema changes and acceptance criteria):

- [ ] #21-#24 Foundation: real API, wired frontend, auth, orgs & deployment
- [ ] #25-#29 Modeling core: Discovery Map, Create Diagram + auto-layout,
      full BPMN vocabulary, power editing, process hierarchy
- [ ] #30-#33 Documentation & lifecycle: properties, glossary,
      versioning/publishing, analysis & playbacks
- [ ] #34-#36 Scale & multiplayer: spaces/Library, collaboration, real-time
- [ ] #37-#39 Interchange & decisions: Word/PDF/Excel exports, BPMN 2.0
      round-trip, decision artifacts

Post-parity backlog (Visio import, policies, Where Used, approval workflow,
AI features, etc.) is recorded in epic #1 with deferral reasons.
