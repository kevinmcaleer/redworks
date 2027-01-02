# Redworks

A process mapping tool for the people who do the work, not for the people who
own a modelling suite.

Type what happens, who does it and in which system, and two maps draw themselves
as you type: a discovery map of what happens in each phase, and a swimlane
process map of how. Then record what hurts, document it, version it and publish
it. IBM Blueworks Live was the inspiration.

**Mermaid export** means a process can
leave as Mermaid source and live in a git repository next to the code it
describes.

## What it does

**One table, two maps.** The capture table is filled in from the keyboard during
an interview or a workshop. The *discovery map* and the *process map* are drawn
from it, so neither has to be kept up to date. A detailed BPMN diagram and a
readable document are there when they are needed.

**One list of systems and roles for each organisation**, offered as you type and
added to as you go, with every step that uses each one.

**Key documents.** Say what a step does to a document (creates, updates,
reviews, approves, uses, archives or destroys it), and the document matrix, the
RACI and each document's life cycle build themselves, with the missing steps
marked.

**Pain points**, ranked by how bad and how often, and numbered on both maps.

**A future state**, started as a copy of the process, listing what it changes
and which pain points that settles.

**A curated BPMN vocabulary** — five task types, three gateways and a limited
event subset with boundary events. Most of BPMN is deliberately missing, on the
grounds that a map people actually read is worth more than one that is
technically complete.

**Documentation that belongs to the element**: properties, problems, rich text,
attachments, and a business glossary so "Finance" means one thing across every
blueprint.

**Analysis** — colour elements by any documented value, explain the colours
with a legend, and walk a stakeholder through a story with playbacks that
accumulate cost and time as they go.

**Lifecycle and scale** — snapshots, restore, publish and revision history;
spaces, user groups and per-space permissions; comments, an activity stream,
following and notifications; and real-time co-editing.

**Interchange** — Word, PDF, Excel and print exports, BPMN 2.0 import and
export with diagram interchange, and Mermaid.

**Decisions as a second artifact type** — decision diagrams, decision tables
with rules and exceptions, and links from the tasks that make them.

## Running it

Everything is containerised. You need Docker, and a `.env`.

```sh
cp .env.example .env
# DATABASE_PASSWORD and SECRET_KEY have no defaults — set them or nothing starts.

docker compose up -d --build        # migrations run as the backend starts
```

The app is then at <http://localhost:8080>, and Mailpit — a catch-all inbox
that accepts every message and delivers none — at <http://localhost:8025>.
Register the first account through the UI; it becomes the organisation's admin,
and the verification link will be waiting in Mailpit.

Caddy fronts both services on one origin: the app at `/`, the API at `/api`.
That is not incidental — session tokens live in httpOnly SameSite cookies, so
serving the API from another host would mean CORS exceptions and looser cookie
settings for no benefit.

To publish it without opening a port — useful behind CGNAT or on a home
connection — a Cloudflare Tunnel is wired in. A production node runs the images CI publishes,
and Watchtower updates them after each merge to main; `docker-compose.prod.yml`
sets both up.

For that, TLS, real SMTP, OAuth, backups and upgrades, see
[`design/deployment_tasks.md`](design/deployment_tasks.md).

## Developing

**Backend** — FastAPI on Python 3.11+, managed with [uv](https://docs.astral.sh/uv/).

```sh
cd backend
uv sync --extra dev
uv run pytest --cov          # 711 tests, ~91% coverage, gate at 80%
uv run alembic upgrade head
```

The suite needs a PostgreSQL it can create a database on; point
`DATABASE_HOST`/`DATABASE_PORT` at one. Tests that need it are marked
`requires_db` and skip cleanly without one — which means a database-less run
passes while covering far less, so watch the coverage number rather than the
exit code.

**Frontend** — React 19 and React Flow, built with Vite.

```sh
cd frontend
npm ci
npm run dev
npm run coverage             # 1232 tests, ~89% lines, gate at 80%
```

**Node 22 or newer is required, not merely preferred.** On Node 20, jsdom loads
an undici that calls `webidl.util.markAsUncloneable`, which does not exist
there, and 43 of the test files die before running a single assertion. There is
an `.nvmrc`.

Every push and pull request runs [CI](.github/workflows/ci.yml): the backend
suite against a real PostgreSQL service, `alembic upgrade head` against an
empty database, and the frontend suite on Node 22. Both coverage gates are
enforced.

CI also autogenerates a migration against the freshly migrated schema and fails
if it is not empty. The test suite builds its tables with
`Base.metadata.create_all`, so a model changed without a migration passes every
test and only breaks on a real deployment; this is what catches it.

## How it is put together

```
backend/     FastAPI app, SQLAlchemy models, Alembic migrations, pytest suite
  app/api/       route handlers
  app/services/  the rules — everything interesting lives here
  app/sql/       queries that are better read as SQL than as ORM calls
frontend/    React app
  src/pages/       one per route
  src/components/  the canvas, the details dialog, the panels
  src/utils/       pure logic — layout, outline edits, Mermaid, BPMN
deploy/      Caddyfile, backup and restore scripts
design/      the documentation that is not the code
```

The canvas is the source of truth. Everything else — the outline, the
documentation view, Mermaid, the exports — is derived from the same nodes and
edges, which is why publishing, comments, search and snapshots did not each
need their own infrastructure.

## Design documentation

| Document | What it covers |
|---|---|
| [`design/epic.md`](design/epic.md) | How each feature works, and why it works that way |
| [`design/database.dbml`](design/database.dbml) | The schema, kept in step with the migrations |
| [`design/migrations/`](design/migrations/) | One note per migration, explaining the change |
| [`design/deployment_tasks.md`](design/deployment_tasks.md) | Deploying, TLS, mail, OAuth, backups, upgrades |
| [`design/bpmn-extension.md`](design/bpmn-extension.md) | The BPMN 2.0 extension elements Redworks writes |
| [`design/todo.md`](design/todo.md) | The plan, and what is left |

`agents.md` holds the conventions this codebase is written to; `claude.md` and
`gemini.md` are symlinks to it, so the rules cannot drift between tools.

## Status

The nineteen chunks of the first roadmap are implemented, tested and merged.
What comes next is in [`design/todo.md`](design/todo.md).

The bpmn-js and SQLite prototype this repository started as is preserved at the
tag `prototype-bpmn-js`.
