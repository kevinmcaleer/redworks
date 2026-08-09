"""The realtime hub: who is connected, and telling them things.

In-process pub/sub over WebSockets. Three delivery scopes, matching what may
be known:

* **Map channel** — presence and change signals for one blueprint, delivered
  only to connections *subscribed* to it. Subscribing verifies space access,
  so a hidden blueprint's activity cannot leak by side channel.
* **Org channel** — a bare "something happened" ping for the activity stream.
  No content rides in it; clients refetch through the permission-filtered
  endpoint, which is where visibility is decided.
* **User channel** — "you have a notification", to that user's connections.

Messages are signals, not state: the client's next fetch is the truth. That
is what makes socket loss a degradation rather than a divergence — a client
that misses a signal is merely as stale as one that never connected, and the
debounced-save flow with its 409 conflict prompt still holds underneath.

Single-process by design. A second app instance would need a shared bus
(Redis pub/sub) behind the same interface; the deployment runs one.
"""
import uuid
from typing import Protocol


class Sendable(Protocol):
    async def send_json(self, data: dict) -> None: ...


#: Deterministic presence colours: the same person is the same colour in
#: every browser, without anything to store.
PRESENCE_COLORS = (
    "#e03131", "#c2255c", "#9c36b5", "#6741d9", "#3b5bdb",
    "#1971c2", "#0c8599", "#099268", "#2f9e44", "#e8590c",
)


def presence_color(user_id: uuid.UUID) -> str:
    return PRESENCE_COLORS[int(user_id.int) % len(PRESENCE_COLORS)]


class Connection:
    __slots__ = ("socket", "user_id", "label", "organization_id", "map_id", "selection")

    def __init__(
        self,
        socket: Sendable,
        user_id: uuid.UUID,
        label: str,
        organization_id: uuid.UUID,
    ) -> None:
        self.socket = socket
        self.user_id = user_id
        self.label = label
        self.organization_id = organization_id
        self.map_id: uuid.UUID | None = None
        self.selection: list[str] = []


class Hub:
    def __init__(self) -> None:
        self.connections: set[Connection] = set()

    # ------------------------------------------------------------ lifecycle

    def join(self, connection: Connection) -> None:
        self.connections.add(connection)

    async def leave(self, connection: Connection) -> None:
        self.connections.discard(connection)
        if connection.map_id is not None:
            map_id = connection.map_id
            connection.map_id = None
            await self.broadcast_presence(map_id)

    async def subscribe(self, connection: Connection, map_id: uuid.UUID) -> None:
        previous = connection.map_id
        connection.map_id = map_id
        connection.selection = []
        if previous is not None and previous != map_id:
            await self.broadcast_presence(previous)
        await self.broadcast_presence(map_id)

    async def set_selection(self, connection: Connection, selection: list[str]) -> None:
        connection.selection = selection[:50]
        if connection.map_id is not None:
            await self.broadcast_presence(connection.map_id)

    # ------------------------------------------------------------- delivery

    async def _send(self, connection: Connection, message: dict) -> None:
        try:
            await connection.socket.send_json(message)
        except Exception:
            # A dead socket is the disconnect handler's problem; a broadcast
            # must never fail because one listener went away mid-send.
            self.connections.discard(connection)

    def _map_subscribers(self, map_id: uuid.UUID) -> list[Connection]:
        return [c for c in self.connections if c.map_id == map_id]

    async def broadcast_presence(self, map_id: uuid.UUID) -> None:
        subscribers = self._map_subscribers(map_id)
        roster = {
            "type": "presence",
            "map_id": str(map_id),
            "people": [
                {
                    "user_id": str(c.user_id),
                    "label": c.label,
                    "color": presence_color(c.user_id),
                    "selection": c.selection,
                }
                for c in subscribers
            ],
        }
        for connection in subscribers:
            await self._send(connection, roster)

    async def publish_map(self, map_id: uuid.UUID, message: dict) -> None:
        for connection in self._map_subscribers(map_id):
            await self._send(connection, message)

    async def publish_org(self, organization_id: uuid.UUID, message: dict) -> None:
        for connection in list(self.connections):
            if connection.organization_id == organization_id:
                await self._send(connection, message)

    async def publish_user(self, user_id: uuid.UUID, message: dict) -> None:
        for connection in list(self.connections):
            if connection.user_id == user_id:
                await self._send(connection, message)


#: The process-wide hub every publisher and the endpoint share.
hub = Hub()


async def publish_change(
    organization_id: uuid.UUID,
    map_id: uuid.UUID,
    change_type: str,
    *,
    actor_id: uuid.UUID,
    target_kind: str | None = None,
    target_id: uuid.UUID | None = None,
) -> None:
    """One mutation happened: tell the map's watchers, ping the org's stream."""
    await hub.publish_map(
        map_id,
        {
            "type": "changed",
            "map_id": str(map_id),
            "change_type": change_type,
            "target_kind": target_kind,
            "target_id": str(target_id) if target_id else None,
            "actor_id": str(actor_id),
        },
    )
    await hub.publish_org(organization_id, {"type": "activity"})


async def publish_notification(user_id: uuid.UUID) -> None:
    await hub.publish_user(user_id, {"type": "notification"})
