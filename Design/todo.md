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
- [ ] Ensure 80%+ code coverage
- [ ] Set up CI/CD pipeline
- [ ] Document deployment steps in deployment_tasks.md
- [ ] Production environment configuration
