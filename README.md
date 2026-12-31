# Redworks

A process mapping tool for the people who do the work, not for the people who
own a modelling suite.

Redworks is modelled on IBM Blueworks Live: capture a process as an outline in
a workshop, turn it into a BPMN diagram with one click, then document, analyse,
version and publish it. The outline and the diagram are two views of the same
thing, so the workshop notes never drift from the picture.

One deliberate divergence from Blueworks: **Mermaid export**. A blueprint can
leave as Mermaid source and live in a git repository next to the code it
describes.

## What it does

**Three views of one blueprint.** The *Discovery Map* is the outline you fill
in during a workshop — milestones across the top, activities beneath them. The
*Process Diagram* is that outline laid out as BPMN, generated rather than
redrawn. *Documentation* is the same content as a readable document.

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

Core Blueworks parity is done — all nineteen roadmap chunks are implemented,
tested and merged. What was deliberately deferred, and why, is recorded in the
post-parity backlog in [issue #1](https://github.com/kevinmcaleer/redworks/issues/1).

The bpmn-js and SQLite prototype this repository started as is preserved at the
tag `prototype-bpmn-js`.
