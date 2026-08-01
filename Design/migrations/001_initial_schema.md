# Migration 001: Initial Schema

## Description
Creates the initial database schema for Redworks BPMN process mapping tool.

## Tables Created

### Authentication & Multi-tenancy
- `organizations` - Top-level tenant containers
- `users` - User accounts (supports both password and OAuth-only)
- `oauth_accounts` - OAuth provider links (Google, Microsoft, etc.)
- `teams` - Groups within organizations
- `organization_members` - User membership in organizations with roles
- `team_members` - User membership in teams with roles

### Process Mapping
- `process_maps` - Process map metadata with hierarchy support
- `swimlanes` - Role-based lanes within maps
- `nodes` - BPMN elements (start, end, task, decision, system, subprocess)
- `edges` - Connections between nodes
- `improvement_areas` - Flagged areas for improvement

## Key Constraints
- Unique organization slugs
- Unique team names per organization
- Unique map names per organization
- Unique user membership per org/team
- Self-referential parent_map_id for hierarchy

## Indexes
- `process_maps.organization_id`
- `process_maps.parent_map_id`
- `nodes.map_id`, `nodes.swimlane_id`, `nodes.type`
- `edges.map_id`, `edges.source_node_id`, `edges.target_node_id`
- `improvement_areas.status`

## To Apply

First, create the database:
```sql
CREATE DATABASE redworks;
```

Then run:
```bash
cd backend
source .venv/bin/activate
alembic upgrade head
```
