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

See `Design/database.dbml` for full schema documentation.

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
├── Design/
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

## Notes

- Mermaid export is "best effort" - native Mermaid lacks true swimlane support
- Canvas visual editor is the authoritative source for map data
- All database changes must be managed via Alembic migrations
- Minimum 80% test coverage required
