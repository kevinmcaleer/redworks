"""Comments, follows, notifications and the activity stream."""
import uuid

from app.config import get_settings
from app.models import roles
from tests.conftest import DEFAULT_PASSWORD, authenticate, make_user, requires_db

settings = get_settings()

KEV = "kev@example.com"


async def login(client, email: str) -> None:
    """Sign in by credentials alone.

    The ORM instances tests hold expire when an expected refusal rolls the
    session back; an email string cannot expire.
    """
    response = await client.post(
        "/api/auth/login", json={"email": email, "password": DEFAULT_PASSWORD}
    )
    assert response.status_code == 200, response.text
    client.headers[settings.csrf_header_name] = response.json()["csrf_token"]

pytestmark = requires_db


async def draw_activity(client, map_id, label="Pick stock") -> str:
    """Add one activity, keeping what is already drawn — a save is a replace."""
    canvas = (await client.get(f"/api/maps/{map_id}/canvas")).json()
    kept = [
        {
            "local_id": node["id"],
            "kind": node["kind"],
            "subtype": node["subtype"],
            "label": node["label"],
            "participant": node["participant"],
            "position_x": node["position_x"],
            "position_y": node["position_y"],
        }
        for node in canvas["nodes"]
    ]
    save = await client.put(
        f"/api/maps/{map_id}/canvas",
        json={
            "version": canvas["version"],
            "swimlanes": [
                {"local_id": lane["id"], "name": lane["name"]}
                for lane in canvas["swimlanes"]
            ],
            "nodes": kept
            + [
                {
                    "local_id": f"new-{label}",
                    "kind": "activity",
                    "subtype": "normal",
                    "label": label,
                    "position_x": len(kept) * 120,
                    "position_y": 0,
                }
            ],
            "edges": [],
        },
    )
    assert save.status_code == 200, save.text
    return save.json()["node_ids"][f"new-{label}"]


async def second_user(client, db_session, email="colleague@example.com", **kwargs):
    person = await make_user(db_session, email=email, is_admin=False, **kwargs)
    await authenticate(client, db_session, person)
    return person


# ---------------------------------------------------------------- comments


async def test_a_comment_shows_an_unread_balloon_that_clears_on_read(
    client, db_session, process_map, user
):
    node = await draw_activity(client, process_map.id)
    await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "Is this step still needed?"},
    )

    # Another user sees the balloon…
    await second_user(client, db_session)
    balloons = (
        await client.get(f"/api/maps/{process_map.id}/comments/unread")
    ).json()
    assert balloons == {node: 1}
    page = (
        await client.get(f"/api/maps/{process_map.id}/comments/node/{node}")
    ).json()
    assert page["unread"] == 1

    # …and reading clears it.
    await client.post(f"/api/maps/{process_map.id}/comments/node/{node}/read")
    assert (
        await client.get(f"/api/maps/{process_map.id}/comments/unread")
    ).json() == {}


async def test_your_own_comment_is_not_unread_to_you(client, process_map):
    node = await draw_activity(client, process_map.id)
    await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "Note to self"},
    )

    assert (
        await client.get(f"/api/maps/{process_map.id}/comments/unread")
    ).json() == {}


async def test_threads_keep_their_shape(client, db_session, process_map):
    node = await draw_activity(client, process_map.id)
    root = (
        await client.post(
            f"/api/maps/{process_map.id}/comments/node/{node}",
            json={"body": "Why two approvals?"},
        )
    ).json()
    await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "Audit asked for it.", "parent_comment_id": root["id"]},
    )

    page = (
        await client.get(f"/api/maps/{process_map.id}/comments/node/{node}")
    ).json()
    assert len(page["threads"]) == 1
    assert page["threads"][0]["body"] == "Why two approvals?"
    assert [reply["body"] for reply in page["threads"][0]["replies"]] == [
        "Audit asked for it."
    ]


async def test_no_delete_once_replied_with_admin_override(
    client, db_session, process_map, user
):
    node = await draw_activity(client, process_map.id)
    author = await second_user(
        client, db_session, email="author@example.com", role=roles.CONTRIBUTOR
    )
    root = (
        await client.post(
            f"/api/maps/{process_map.id}/comments/node/{node}",
            json={"body": "Delete me if you can"},
        )
    ).json()

    # Someone replies.
    await login(client, KEV)
    await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "Too late now", "parent_comment_id": root["id"]},
    )

    # The author may no longer delete…
    await login(client, "author@example.com")
    refused = await client.delete(
        f"/api/maps/{process_map.id}/comments/{root['id']}"
    )
    assert refused.status_code == 403
    assert "replies" in refused.json()["detail"]

    # …but an admin removes the whole thread.
    await login(client, KEV)
    assert (
        await client.delete(f"/api/maps/{process_map.id}/comments/{root['id']}")
    ).status_code == 204
    page = (
        await client.get(f"/api/maps/{process_map.id}/comments/node/{node}")
    ).json()
    assert page["threads"] == []


async def test_only_the_author_edits_and_the_edit_is_flagged(
    client, db_session, process_map, user
):
    node = await draw_activity(client, process_map.id)
    root = (
        await client.post(
            f"/api/maps/{process_map.id}/comments/node/{node}",
            json={"body": "Originl"},
        )
    ).json()

    edited = await client.put(
        f"/api/maps/{process_map.id}/comments/{root['id']}",
        json={"body": "Original"},
    )
    assert edited.json()["edited"] is True

    await second_user(client, db_session, role=roles.CONTRIBUTOR)
    refused = await client.put(
        f"/api/maps/{process_map.id}/comments/{root['id']}",
        json={"body": "Hijacked"},
    )
    assert refused.status_code == 403


async def test_a_contributor_comments_a_viewer_does_not(
    client, db_session, process_map
):
    from tests.conftest import publish_map

    node = await draw_activity(client, process_map.id)
    await publish_map(db_session, process_map)

    await second_user(client, db_session, role=roles.CONTRIBUTOR)
    allowed = await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "A contributor may say this"},
    )
    assert allowed.status_code == 201

    await second_user(client, db_session, email="v@example.com", role=roles.VIEWER)
    refused = await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "A viewer may not"},
    )
    assert refused.status_code == 403


async def test_a_reply_notifies_the_thread(client, db_session, process_map, user):
    node = await draw_activity(client, process_map.id)
    author = await second_user(
        client, db_session, email="author@example.com", role=roles.CONTRIBUTOR
    )
    root = (
        await client.post(
            f"/api/maps/{process_map.id}/comments/node/{node}",
            json={"body": "Anyone know why?"},
        )
    ).json()

    await login(client, KEV)
    await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "Because of the audit.", "parent_comment_id": root["id"]},
    )

    await login(client, "author@example.com")
    page = (await client.get("/api/notifications")).json()
    assert page["unread"] == 1
    assert page["notifications"][0]["kind"] == "reply"
    assert "replied" in page["notifications"][0]["detail"]


# ------------------------------------------------------------------ follows


async def test_following_an_activity_notifies_on_that_activitys_change(
    client, db_session, process_map, user
):
    """Activity granularity: the followed step notifies; its neighbour does not."""
    followed = await draw_activity(client, process_map.id, "Followed step")
    other = await draw_activity(client, process_map.id, "Other step")

    watcher = await second_user(client, db_session, role=roles.EDITOR)
    await client.post(
        "/api/follows",
        json={
            "target_kind": "node",
            "target_id": followed,
            "map_id": str(process_map.id),
        },
    )

    # The other user changes the *other* activity: silence.
    await login(client, KEV)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{other}",
        json={"properties": {"cost": 5}},
    )
    await login(client, "colleague@example.com")
    assert (await client.get("/api/notifications")).json()["unread"] == 0

    # They change the followed activity: the watcher hears about it.
    await login(client, KEV)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{followed}",
        json={"properties": {"cost": 500}},
    )
    await login(client, "colleague@example.com")
    page = (await client.get("/api/notifications")).json()
    assert page["unread"] == 1
    assert page["notifications"][0]["kind"] == "followed_change"
    assert page["notifications"][0]["target_id"] == followed


async def test_following_a_blueprint_hears_every_change(
    client, db_session, process_map, user
):
    watcher = await second_user(client, db_session, role=roles.EDITOR)
    await client.post(
        "/api/follows",
        json={
            "target_kind": "map",
            "target_id": str(process_map.id),
            "map_id": str(process_map.id),
        },
    )

    await login(client, KEV)
    await client.put(f"/api/maps/{process_map.id}", json={"name": "Renamed Map"})

    await login(client, "colleague@example.com")
    assert (await client.get("/api/notifications")).json()["unread"] == 1


async def test_the_actor_never_notifies_themselves(client, process_map):
    await client.post(
        "/api/follows",
        json={
            "target_kind": "map",
            "target_id": str(process_map.id),
            "map_id": str(process_map.id),
        },
    )

    await client.put(f"/api/maps/{process_map.id}", json={"name": "My own edit"})

    assert (await client.get("/api/notifications")).json()["unread"] == 0


async def test_unfollow_goes_quiet(client, db_session, process_map, user):
    watcher = await second_user(client, db_session, role=roles.EDITOR)
    await client.post(
        "/api/follows",
        json={
            "target_kind": "map",
            "target_id": str(process_map.id),
            "map_id": str(process_map.id),
        },
    )
    await client.delete(f"/api/follows/map/{process_map.id}")

    await login(client, KEV)
    await client.put(f"/api/maps/{process_map.id}", json={"name": "Renamed"})

    await login(client, "colleague@example.com")
    assert (await client.get("/api/notifications")).json()["unread"] == 0


async def test_notifications_mark_read(client, db_session, process_map, user):
    watcher = await second_user(client, db_session, role=roles.EDITOR)
    await client.post(
        "/api/follows",
        json={
            "target_kind": "map",
            "target_id": str(process_map.id),
            "map_id": str(process_map.id),
        },
    )
    await login(client, KEV)
    await client.put(f"/api/maps/{process_map.id}", json={"name": "One"})
    await client.put(f"/api/maps/{process_map.id}", json={"name": "Two"})

    await login(client, "colleague@example.com")
    assert (await client.get("/api/notifications")).json()["unread"] == 2

    await client.post("/api/notifications/read", json={})
    assert (await client.get("/api/notifications")).json()["unread"] == 0


# ------------------------------------------------------------------- stream


async def test_the_stream_shows_attributed_deep_linkable_entries(
    client, process_map
):
    node = await draw_activity(client, process_map.id)
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{node}",
        json={"properties": {"cost": 12}},
    )

    stream = (await client.get("/api/stream")).json()

    entry = next(
        e for e in stream["entries"] if e["change_type"] == "details.updated"
    )
    assert entry["actor_label"] == "Kev"
    assert entry["map_id"] == str(process_map.id)
    assert entry["map_name"] == "Test Map"
    assert entry["target_id"] == node
    assert entry["created_at"]


async def test_the_followed_filter_narrows_the_stream(
    client, db_session, process_map, user
):
    # The fixture map arrives with no history; give each map one entry.
    await client.put(f"/api/maps/{process_map.id}", json={"name": "Followed Map"})
    other = (await client.post("/api/maps", json={"name": "Unfollowed"})).json()
    await client.put(f"/api/maps/{other['id']}", json={"name": "Unfollowed v2"})

    watcher = await second_user(client, db_session, role=roles.EDITOR)
    await client.post(
        "/api/follows",
        json={
            "target_kind": "map",
            "target_id": str(process_map.id),
            "map_id": str(process_map.id),
        },
    )
    everything = (await client.get("/api/stream")).json()
    followed = (await client.get("/api/stream?followed=true")).json()

    assert {e["map_id"] for e in everything["entries"]} >= {
        str(process_map.id),
        other["id"],
    }
    assert {e["map_id"] for e in followed["entries"]} == {str(process_map.id)}


async def test_the_stream_respects_space_invisibility(
    client, db_session, process_map
):
    space = (
        await client.post("/api/spaces", json={"name": "Private"})
    ).json()
    hidden = (
        await client.post(
            "/api/maps", json={"name": "Hidden work", "space_id": space["id"]}
        )
    ).json()
    await client.put(f"/api/maps/{hidden['id']}", json={"name": "Hidden work v2"})

    await second_user(client, db_session, role=roles.EDITOR)
    stream = (await client.get("/api/stream")).json()

    assert all(e["map_id"] != hidden["id"] for e in stream["entries"])


async def test_comments_appear_in_the_stream(client, process_map):
    node = await draw_activity(client, process_map.id)
    await client.post(
        f"/api/maps/{process_map.id}/comments/node/{node}",
        json={"body": "Worth discussing"},
    )

    stream = (await client.get("/api/stream")).json()

    assert any(e["change_type"] == "comment.added" for e in stream["entries"])
