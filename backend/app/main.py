import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware

from app.config import get_settings
from app.api import (
    analysis,
    auth,
    catalogue,
    collaboration,
    decisions,
    details,
    exports,
    realtime,
    elements,
    glossary,
    landscape,
    organizations,
    process_maps,
    snapshots,
    spaces,
    teams,
    users,
)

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
    # Session cookies only travel cross-origin with this on, and it is why
    # allow_origins must stay an explicit list rather than "*".
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Authlib keeps the OAuth state and PKCE verifier here between the redirect out
# and the callback. Not used for application sessions — those are the httpOnly
# cookies in app.services.cookies.
app.add_middleware(
    SessionMiddleware,
    secret_key=settings.secret_key,
    session_cookie="redworks_oauth",
    max_age=600,
    same_site="lax",
    https_only=settings.cookie_secure,
)

app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(users.router, prefix="/api/users", tags=["users"])
app.include_router(organizations.router, prefix="/api/organizations", tags=["organizations"])
app.include_router(teams.router, prefix="/api/teams", tags=["teams"])
app.include_router(process_maps.router, prefix="/api/maps", tags=["process_maps"])
app.include_router(elements.router, prefix="/api/maps", tags=["canvas_elements"])
app.include_router(details.router, prefix="/api/maps", tags=["element_details"])
app.include_router(snapshots.router, prefix="/api/maps", tags=["snapshots"])
app.include_router(analysis.router, prefix="/api/maps", tags=["analysis"])
app.include_router(analysis.templates_router, prefix="/api/legends", tags=["analysis"])
app.include_router(spaces.router, prefix="/api/spaces", tags=["library"])
app.include_router(spaces.maps_router, prefix="/api/maps", tags=["library"])
app.include_router(spaces.search_router, prefix="/api/search", tags=["library"])
app.include_router(spaces.tags_router, prefix="/api/tags", tags=["library"])
app.include_router(collaboration.router, prefix="/api/maps", tags=["collaboration"])
app.include_router(collaboration.follows_router, prefix="/api/follows", tags=["collaboration"])
app.include_router(
    collaboration.notifications_router, prefix="/api/notifications", tags=["collaboration"]
)
app.include_router(collaboration.stream_router, prefix="/api/stream", tags=["collaboration"])
app.include_router(realtime.router, tags=["realtime"])
app.include_router(exports.maps_router, prefix="/api/maps", tags=["exports"])
app.include_router(exports.spaces_router, prefix="/api/spaces", tags=["exports"])
app.include_router(exports.glossary_router, prefix="/api/glossary", tags=["exports"])
app.include_router(decisions.router, prefix="/api/maps", tags=["decisions"])
app.include_router(
    details.definitions_router, prefix="/api/property-definitions", tags=["element_details"]
)
app.include_router(catalogue.router, prefix="/api/catalogue", tags=["catalogue"])
app.include_router(landscape.router, prefix="/api/landscape", tags=["landscape"])
app.include_router(landscape.links_router, prefix="/api/maps", tags=["landscape"])
app.include_router(glossary.router, prefix="/api/glossary", tags=["glossary"])


@app.get("/health")
async def health_check():
    return {"status": "healthy"}
