"""The realtime hub: presence, scoped delivery, and the publish chokepoint."""
import uuid

import pytest

from app.services import realtime
from app.services.realtime import Connection, Hub
from tests.conftest import SYSTEM_ORG_ID, requires_db


class FakeSocket:
    def __init__(self, broken: bool = False) -> None:
        self.sent: list[dict] = []
        self.broken = broken

    async def send_json(self, data: dict) -> None:
        if self.broken:
            raise RuntimeError("gone")
        self.sent.append(data)


def make_connection(hub: Hub, org=None, label="Kev") -> tuple[Connection, FakeSocket]:
    socket = FakeSocket()
    connection = Connection(socket, uuid.uuid4(), label, org or uuid.uuid4())
    hub.join(connection)
    return connection, socket


# ----------------------------------------------------------------- presence


async def test_subscribers_see_each_others_presence_and_selection():
    hub = Hub()
    org = uuid.uuid4()
    map_id = uuid.uuid4()
    kev, kev_socket = make_connection(hub, org, "Kev")
    priya, priya_socket = make_connection(hub, org, "Priya")

    await hub.subscribe(kev, map_id)
    await hub.subscribe(priya, map_id)
    await hub.set_selection(priya, ["node-1", "node-2"])

    roster = kev_socket.sent[-1]
    assert roster["type"] == "presence"
    people = {person["label"]: person for person in roster["people"]}
    assert set(people) == {"Kev", "Priya"}
    assert people["Priya"]["selection"] == ["node-1", "node-2"]
    # Colours are deterministic and carried, so both browsers agree.
    assert people["Priya"]["color"] == realtime.presence_color(priya.user_id)


async def test_leaving_updates_the_roster():
    hub = Hub()
    org = uuid.uuid4()
    map_id = uuid.uuid4()
    kev, kev_socket = make_connection(hub, org, "Kev")
    priya, _ = make_connection(hub, org, "Priya")
    await hub.subscribe(kev, map_id)
    await hub.subscribe(priya, map_id)

    await hub.leave(priya)

    roster = kev_socket.sent[-1]
    assert [person["label"] for person in roster["people"]] == ["Kev"]


async def test_moving_between_maps_moves_the_presence():
    hub = Hub()
    org = uuid.uuid4()
    first, second = uuid.uuid4(), uuid.uuid4()
    kev, _ = make_connection(hub, org, "Kev")
    watcher, watcher_socket = make_connection(hub, org, "Watcher")
    await hub.subscribe(watcher, first)
    await hub.subscribe(kev, first)

    await hub.subscribe(kev, second)

    roster = watcher_socket.sent[-1]
    assert [person["label"] for person in roster["people"]] == ["Watcher"]


# ----------------------------------------------------------------- delivery


async def test_map_messages_reach_only_that_maps_subscribers():
    hub = Hub()
    org = uuid.uuid4()
    map_id = uuid.uuid4()
    inside, inside_socket = make_connection(hub, org)
    outside, outside_socket = make_connection(hub, org)
    await hub.subscribe(inside, map_id)

    await hub.publish_map(map_id, {"type": "changed"})

    assert {"type": "changed"} in inside_socket.sent
    assert {"type": "changed"} not in outside_socket.sent


async def test_org_pings_stay_inside_the_org():
    hub = Hub()
    ours, theirs = uuid.uuid4(), uuid.uuid4()
    member, member_socket = make_connection(hub, ours)
    stranger, stranger_socket = make_connection(hub, theirs)

    await hub.publish_org(ours, {"type": "activity"})

    assert {"type": "activity"} in member_socket.sent
    assert stranger_socket.sent == []


async def test_user_messages_reach_every_tab_of_that_user_only():
    hub = Hub()
    org = uuid.uuid4()
    user_id = uuid.uuid4()
    first_tab = Connection(FakeSocket(), user_id, "Kev", org)
    second_tab = Connection(FakeSocket(), user_id, "Kev", org)
    other = Connection(FakeSocket(), uuid.uuid4(), "Priya", org)
    for connection in (first_tab, second_tab, other):
        hub.join(connection)

    await hub.publish_user(user_id, {"type": "notification"})

    assert first_tab.socket.sent == [{"type": "notification"}]
    assert second_tab.socket.sent == [{"type": "notification"}]
    assert other.socket.sent == []


async def test_a_dead_socket_never_breaks_a_broadcast():
    hub = Hub()
    org = uuid.uuid4()
    map_id = uuid.uuid4()
    healthy, healthy_socket = make_connection(hub, org)
    dead = Connection(FakeSocket(broken=True), uuid.uuid4(), "Ghost", org)
    hub.join(dead)
    await hub.subscribe(healthy, map_id)
    dead.map_id = map_id

    await hub.publish_map(map_id, {"type": "changed"})

    assert {"type": "changed"} in healthy_socket.sent
    assert dead not in hub.connections


# ------------------------------------------------------------- the chokepoint


@requires_db
async def test_every_mutation_publishes_a_live_signal(
    client, db_session, process_map, monkeypatch
):
    """The same chokepoint that notifies followers carries the live signal."""
    published: list[tuple] = []

    async def capture(organization_id, map_id, change_type, **extra):
        published.append((organization_id, map_id, change_type, extra))

    # The lazy import in revisions.record resolves the attribute at call
    # time, so patching the module function intercepts every publisher.
    monkeypatch.setattr(realtime, "publish_change", capture)

    await client.put(f"/api/maps/{process_map.id}", json={"name": "Live rename"})

    assert any(
        map_id == process_map.id and change_type == "map.updated"
        for _, map_id, change_type, _ in published
    )


@requires_db
async def test_socket_auth_rejects_a_bad_token(db_session):
    from app.api.realtime import resolve_socket_user

    assert await resolve_socket_user(db_session, None) is None
    assert await resolve_socket_user(db_session, "not-a-token") is None


@requires_db
async def test_socket_auth_resolves_a_real_session(anon_client, db_session, user):
    from app.api.realtime import resolve_socket_user
    from tests.conftest import authenticate
    from app.config import get_settings

    await authenticate(anon_client, db_session, user)
    token = anon_client.cookies.get(get_settings().session_cookie_name)

    resolved = await resolve_socket_user(db_session, token)

    assert resolved is not None
    resolved_user, membership = resolved
    assert resolved_user.id == user.id
    assert membership.organization_id == SYSTEM_ORG_ID


@requires_db
async def test_subscription_respects_the_read_rules(
    anon_client, db_session, process_map
):
    """A socket must not be a side door around space or publication rules."""
    from app.api.realtime import may_watch
    from app.models import roles
    from tests.conftest import make_user
    from sqlalchemy import select
    from app.models.membership import OrganizationMember

    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    membership = await db_session.scalar(
        select(OrganizationMember).where(OrganizationMember.user_id == viewer.id)
    )

    # Unpublished: invisible to a viewer, over any transport.
    assert await may_watch(db_session, membership, process_map.id) is False

    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    assert await may_watch(db_session, membership, process_map.id) is True
