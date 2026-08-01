"""redworks — process mapping tool (FastAPI application entrypoint)."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .database import Base, engine
from .routers import processes

# Create tables on startup. For a single-user local app this is enough; a
# migration tool (Alembic) can be introduced when the schema starts evolving.
Base.metadata.create_all(bind=engine)

app = FastAPI(title="redworks", description="Process mapping tool")

# Permissive CORS so a separate dev frontend (if ever used) can call the API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(processes.router)


@app.get("/api/health")
def health():
    return {"status": "ok"}


# Serve the vendored bpmn-js frontend. Mounted last so /api routes win.
FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
