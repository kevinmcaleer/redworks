"""The WebSocket endpoint: one connection per client, cookie-authenticated.

The same httpOnly session cookie that authenticates HTTP requests rides the
WebSocket handshake, so there is no second credential to mint or leak. An
unauthenticated socket is closed with 4401 before it hears anything.

The client speaks three verbs: subscribe to a map (verified against the same
org, publication and space rules as any HTTP read — a socket must not be a
side door), report its selection, unsubscribe. Everything else flows the
other way; see ``app.services.realtime`` for what and to whom.
"""
import uuid

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.config import get_settings
from app.database import async_session
from app.models import ProcessMap, Session, User, roles
from app.models.membership import OrganizationMember
from app.services import security
from app.services import spaces as spaces_service
from app.services.realtime import Connection, hub
from app.services.security import now

settings = get_settings()

router = APIRouter()


async def resolve_socket_user(db, token: str | None):
    """The signed-in user behind a socket, or None. Mirrors get_current_user."""
    if not token:
        return None
    claims = security.decode_access_token(token)
    if claims is None:
        return None
    try:
        user_id = uuid.UUID(claims["sub"])
        session_id = uuid.UUID(claims["sid"])
    except (KeyError, ValueError, TypeError):
        return None

    session = await db.get(Session, session_id)
    if session is None or session.user_id != user_id or not session.is_usable(now()):
        return None
    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        return None

    membership = await db.scalar(
        select(OrganizationMember)
        .where(OrganizationMember.user_id == user.id)
        .order_by(OrganizationMember.created_at)
        .limit(1)
    )
    if membership is None:
        return None
    return user, membership


async def may_watch(db, membership, map_id: uuid.UUID) -> bool:
    """The HTTP read rules, applied to a subscription."""
    process_map = await db.get(ProcessMap, map_id)
    if process_map is None or process_map.organization_id != membership.organization_id:
        return False
    if membership.role == roles.VIEWER and (
        process_map.published_snapshot_id is None or process_map.status == "archived"
    ):
        return False
    if process_map.space_id is not None:
        access = await spaces_service.access_for(db, membership)
        if not access.can_view(process_map.space_id):
            return False
    return True


@router.websocket("/api/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    token = websocket.cookies.get(settings.session_cookie_name)

    async with async_session() as db:
        resolved = await resolve_socket_user(db, token)

    if resolved is None:
        await websocket.close(code=4401)
        return

    user, membership = resolved
    await websocket.accept()

    connection = Connection(
        websocket,
        user.id,
        user.display_name or user.email,
        membership.organization_id,
    )
    hub.join(connection)

    try:
        while True:
            message = await websocket.receive_json()
            kind = message.get("type")

            if kind == "subscribe":
                try:
                    map_id = uuid.UUID(str(message.get("map_id")))
                except ValueError:
                    continue
                async with async_session() as db:
                    allowed = await may_watch(db, membership, map_id)
                if allowed:
                    await hub.subscribe(connection, map_id)

            elif kind == "unsubscribe":
                previous = connection.map_id
                connection.map_id = None
                if previous is not None:
                    await hub.broadcast_presence(previous)

            elif kind == "selection":
                raw = message.get("node_ids")
                if isinstance(raw, list):
                    await hub.set_selection(
                        connection, [str(node_id) for node_id in raw]
                    )

    except WebSocketDisconnect:
        pass
    finally:
        await hub.leave(connection)
