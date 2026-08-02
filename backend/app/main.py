import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.api import auth, elements, organizations, process_maps, teams, users

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level),
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="Redworks API",
    description="BPMN Process Mapping Tool API",
    version="0.1.0",
    # Issue #15: one canonical URL per route. Without this, `/api/maps/` 307s to
    # `/api/maps`, and some clients drop auth headers or downgrade the method
    # across a redirect.
    redirect_slashes=False,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(users.router, prefix="/api/users", tags=["users"])
app.include_router(organizations.router, prefix="/api/organizations", tags=["organizations"])
app.include_router(teams.router, prefix="/api/teams", tags=["teams"])
app.include_router(process_maps.router, prefix="/api/maps", tags=["process_maps"])
app.include_router(elements.router, prefix="/api/maps", tags=["canvas_elements"])


@app.get("/health")
async def health_check():
    return {"status": "healthy"}
