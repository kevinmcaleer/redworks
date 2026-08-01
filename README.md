# redworks

A web-based process mapping tool for capturing organisational processes, in the
spirit of IBM Blueworks Live. Draw BPMN 2.0 diagrams with role swimlanes and
decision points, organise processes into levels, and export to PDF.

## Stack

- **Backend** — FastAPI + SQLAlchemy, SQLite (`redworks.db`), served by uvicorn.
- **Frontend** — vanilla JS + [bpmn-js](https://bpmn.io/) (Camunda's BPMN 2.0
  modeler), vendored under `frontend/vendor/` so the app runs fully offline.
- FastAPI serves the frontend statically — `uvicorn` is the only process to run.

## Running it

```bash
./run.sh
```

Then open <http://127.0.0.1:8000>. First run creates a virtualenv, installs
dependencies, and creates the SQLite database automatically.

To run manually:

```bash
python3 -m venv .venv
./.venv/bin/pip install -r requirements.txt
./.venv/bin/uvicorn backend.app.main:app --reload --port 8000
```

API docs are available at <http://127.0.0.1:8000/docs>.

## Using it

1. Click **+ New** to create a process (give it a name and level 1–5).
2. Draw the flow on the canvas. Use the left palette to add tasks, gateways
   (decision points), events, and a **pool/participant** — then add lanes to it
   for role **swimlanes** (rows).
3. Click **Save** to persist the diagram.
4. Click **Export PDF** to print/save the diagram as a PDF (landscape).

## Layout

```
backend/app/
  main.py          FastAPI app; serves API + static frontend
  database.py      SQLAlchemy engine/session (SQLite)
  models.py        Process model (name, level, parent_id, bpmn_xml)
  schemas.py       Pydantic request/response schemas
  routers/
    processes.py   CRUD API for processes
frontend/
  index.html       App shell
  app.js           UI logic + bpmn-js integration
  styles.css       Styling
  vendor/          Vendored bpmn-js bundle + assets
```

## Roadmap (epics)

Process mapping features from the original brief:

- [x] Capture process **name** and metadata
- [x] Process **Level 1–5** (`level` + `parent_id` for drill-down; UI navigation pending)
- [x] Capture roles as **swimlanes** (rows) — bpmn-js pools/lanes
- [x] Capture process **activities** (BPMN tasks)
- [x] Capture **decision points** (BPMN gateways)
- [x] **BPMN 2.0** compliant diagramming (bpmn-js)
- [x] Export to **PDF**
- [ ] Capture **systems** interacted with (systems catalogue + activity linking)
- [ ] Capture **stages** as **columns** (Blueworks-style milestone overlay — not
      native to BPMN, needs a custom band on the canvas)
- [ ] Level 1–5 **drill-down navigation** in the UI (click an activity to open its
      child process)
- [ ] Multi-user: authentication, organisations, and permissions

### Current status

First vertical slice is complete and runnable: create a process, draw a BPMN 2.0
diagram with role swimlanes and decision points, save it, and export to PDF.
