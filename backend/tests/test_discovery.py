"""The discovery map: reading and saving a process as an outline.

The rules under test are the ones that stop this view damaging the other one —
identity survives a save, activities the outline never showed are not deleted,
and the diagram's gateways and events are none of its business.
"""
import uuid

from sqlalchemy import select

from app.models import Edge, ImprovementArea, Node, roles
from tests.conftest import authenticate, make_user, requires_db

pytestmark = requires_db


def activity(label: str, children: list | None = None, **extra) -> dict:
    return {"label": label, "children": children or [], **extra}


def milestone(name: str, activities: list | None = None, **extra) -> dict:
    return {"name": name, "activities": activities or [], **extra}


async def save(client, map_id, version: int, milestones=None, unassigned=None):
    return await client.put(
        f"/api/maps/{map_id}/discovery",
        json={
            "version": version,
            "milestones": milestones or [],
            "unassigned": unassigned or [],
        },
    )


async def load(client, map_id) -> dict:
    return (await client.get(f"/api/maps/{map_id}/discovery")).json()


# ------------------------------------------------------------------ reading


async def test_a_new_blueprint_has_an_empty_outline(client, process_map):
    body = await load(client, process_map.id)

    assert body["milestones"] == []
    assert body["unassigned"] == []
    assert body["version"] == 1


async def test_outline_of_unknown_map_404s(client):
    response = await client.get(f"/api/maps/{uuid.uuid4()}/discovery")

    assert response.status_code == 404


# ------------------------------------------------------------------ writing


async def test_capturing_milestones_and_activities(client, process_map):
    response = await save(
        client,
        process_map.id,
        1,
        milestones=[
            milestone("Capture", [activity("Take the order"), activity("Check stock")]),
            milestone("Fulfil", [activity("Pick")]),
        ],
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert [m["name"] for m in body["milestones"]] == ["Capture", "Fulfil"]
    assert [a["label"] for a in body["milestones"][0]["activities"]] == [
        "Take the order",
        "Check stock",
    ]
    assert body["version"] == 2


async def test_the_outline_reloads_identically(client, process_map):
    await save(
        client,
        process_map.id,
        1,
        milestones=[milestone("Capture", [activity("One"), activity("Two")])],
    )

    body = await load(client, process_map.id)

    assert [a["label"] for a in body["milestones"][0]["activities"]] == ["One", "Two"]


async def test_nesting_persists(client, process_map):
    """Tab-indenting is the whole point of the outline; it has to survive."""
    await save(
        client,
        process_map.id,
        1,
        milestones=[
            milestone(
                "Capture",
                [activity("Parent", [activity("Child", [activity("Grandchild")])])],
            )
        ],
    )

    body = await load(client, process_map.id)
    parent = body["milestones"][0]["activities"][0]
    assert parent["label"] == "Parent"
    assert parent["children"][0]["label"] == "Child"
    assert parent["children"][0]["children"][0]["label"] == "Grandchild"


async def test_order_follows_the_list_the_client_sent(client, process_map):
    saved = (
        await save(
            client,
            process_map.id,
            1,
            milestones=[milestone("M", [activity("A"), activity("B"), activity("C")])],
        )
    ).json()
    ids = [a["id"] for a in saved["milestones"][0]["activities"]]

    reordered = [
        {"id": ids[2], "label": "C", "children": []},
        {"id": ids[0], "label": "A", "children": []},
        {"id": ids[1], "label": "B", "children": []},
    ]
    await save(client, process_map.id, 2, milestones=[
        {"id": saved["milestones"][0]["id"], "name": "M", "activities": reordered}
    ])

    body = await load(client, process_map.id)
    assert [a["label"] for a in body["milestones"][0]["activities"]] == ["C", "A", "B"]


async def test_saving_again_keeps_activity_ids(client, process_map):
    """Identity is what ties an outline row to its node on the diagram."""
    first = (
        await save(client, process_map.id, 1, milestones=[milestone("M", [activity("A")])])
    ).json()
    before = first["milestones"][0]["activities"][0]["id"]

    second = (
        await save(
            client,
            process_map.id,
            2,
            milestones=[
                {
                    "id": first["milestones"][0]["id"],
                    "name": "M",
                    "activities": [{"id": before, "label": "A renamed", "children": []}],
                }
            ],
        )
    ).json()

    after = second["milestones"][0]["activities"][0]
    assert after["id"] == before
    assert after["label"] == "A renamed"


async def test_activities_get_spread_out_on_the_diagram(client, process_map, db_session):
    """Captured as text, but they still need somewhere to be on a canvas.

    All at the origin would look like one node, not ten.
    """
    await save(
        client,
        process_map.id,
        1,
        milestones=[
            milestone("One", [activity("A"), activity("B")]),
            milestone("Two", [activity("C")]),
        ],
    )

    nodes = list(
        await db_session.scalars(select(Node).where(Node.map_id == process_map.id))
    )
    positions = {(n.position_x, n.position_y) for n in nodes}
    assert len(positions) == 3, "every activity needs its own place"


async def test_an_activity_inserted_in_the_middle_does_not_land_on_another(
    client, process_map, db_session
):
    """Existing activities keep their coordinates, so the rows below shift.

    Placing the new one purely by its row would drop it exactly on top of one
    that has not moved.
    """
    first = (
        await save(
            client,
            process_map.id,
            1,
            milestones=[milestone("M", [activity("A"), activity("B")])],
        )
    ).json()
    kept = [
        {"id": a["id"], "label": a["label"], "children": []}
        for a in first["milestones"][0]["activities"]
    ]

    await save(
        client,
        process_map.id,
        2,
        milestones=[
            {
                "id": first["milestones"][0]["id"],
                "name": "M",
                "activities": [kept[0], activity("Inserted"), kept[1]],
            }
        ],
    )

    nodes = list(
        await db_session.scalars(select(Node).where(Node.map_id == process_map.id))
    )
    positions = [(n.position_x, n.position_y) for n in nodes]
    assert len(set(positions)) == len(positions), f"two activities share a spot: {positions}"


async def test_a_save_names_the_ids_it_assigned(client, process_map):
    """So an editor still being typed into can learn them without adopting
    the whole answer and undoing the keystroke that arrived mid-save."""
    response = await client.put(
        f"/api/maps/{process_map.id}/discovery",
        json={
            "version": 1,
            "milestones": [
                {
                    "local_id": "m-new",
                    "name": "Capture",
                    "activities": [{"local_id": "a-new", "label": "A", "children": []}],
                }
            ],
            "unassigned": [],
        },
    )

    body = response.json()
    assert body["milestone_ids"]["m-new"] == body["milestones"][0]["id"]
    assert body["activity_ids"]["a-new"] == body["milestones"][0]["activities"][0]["id"]


async def test_a_local_id_on_something_that_already_exists_still_maps(
    client, process_map
):
    """The editor keeps one handle per activity for its whole life."""
    first = (
        await save(client, process_map.id, 1, milestones=[milestone("M", [activity("A")])])
    ).json()
    milestone_id = first["milestones"][0]["id"]
    activity_id = first["milestones"][0]["activities"][0]["id"]

    second = (
        await client.put(
            f"/api/maps/{process_map.id}/discovery",
            json={
                "version": 2,
                "milestones": [
                    {
                        "id": milestone_id,
                        "local_id": "handle-m",
                        "name": "M",
                        "activities": [
                            {
                                "id": activity_id,
                                "local_id": "handle-a",
                                "label": "A",
                                "children": [],
                            }
                        ],
                    }
                ],
                "unassigned": [],
            },
        )
    ).json()

    assert second["milestone_ids"]["handle-m"] == milestone_id
    assert second["activity_ids"]["handle-a"] == activity_id


# ------------------------------------------------- what a save may not touch


async def test_a_save_leaves_gateways_and_events_alone(client, process_map):
    """The outline shows activities. Deleting what it cannot show would be theft."""
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                {
                    "local_id": "s",
                    "kind": "event",
                    "subtype": "start_normal",
                    "label": "Begin",
                    "position_x": 0,
                    "position_y": 0,
                },
                {
                    "local_id": "g",
                    "kind": "gateway",
                    "subtype": "exclusive",
                    "label": "Approved?",
                    "position_x": 10,
                    "position_y": 0,
                },
            ],
        },
    )

    await save(client, process_map.id, 2, milestones=[milestone("M", [activity("A")])])

    canvas = (await client.get(f"/api/maps/{process_map.id}/canvas")).json()
    labels = sorted(n["label"] for n in canvas["nodes"])
    assert labels == ["A", "Approved?", "Begin"]


async def test_an_activity_added_on_the_diagram_reads_back_as_unassigned(
    client, process_map
):
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                {
                    "local_id": "n",
                    "kind": "activity",
                    "subtype": "normal",
                    "label": "Drawn on the canvas",
                    "position_x": 0,
                    "position_y": 0,
                }
            ],
        },
    )

    body = await load(client, process_map.id)

    assert [a["label"] for a in body["unassigned"]] == ["Drawn on the canvas"]


async def test_sending_unassigned_back_keeps_it(client, process_map):
    """The editor shows them, so it sends them; that is what saves them."""
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "nodes": [
                {
                    "local_id": "n",
                    "kind": "activity",
                    "subtype": "normal",
                    "label": "Loose",
                    "position_x": 0,
                    "position_y": 0,
                }
            ],
        },
    )
    body = await load(client, process_map.id)
    loose_id = body["unassigned"][0]["id"]

    await save(
        client,
        process_map.id,
        2,
        milestones=[milestone("M", [activity("A")])],
        unassigned=[{"id": loose_id, "label": "Loose", "children": []}],
    )

    after = await load(client, process_map.id)
    assert [a["label"] for a in after["unassigned"]] == ["Loose"]


async def test_leaving_an_activity_out_deletes_it(client, process_map):
    """The contract is that a save says what the outline *is*."""
    first = (
        await save(
            client,
            process_map.id,
            1,
            milestones=[milestone("M", [activity("Keep"), activity("Drop")])],
        )
    ).json()
    milestone_id = first["milestones"][0]["id"]
    keep_id = first["milestones"][0]["activities"][0]["id"]

    await save(
        client,
        process_map.id,
        2,
        milestones=[
            {
                "id": milestone_id,
                "name": "M",
                "activities": [{"id": keep_id, "label": "Keep", "children": []}],
            }
        ],
    )

    body = await load(client, process_map.id)
    assert [a["label"] for a in body["milestones"][0]["activities"]] == ["Keep"]


async def test_deleting_an_activity_takes_its_edges_with_it(
    client, process_map, db_session
):
    """An edge with one end missing is not a diagram."""
    first = (
        await save(
            client,
            process_map.id,
            1,
            milestones=[milestone("M", [activity("A"), activity("B")])],
        )
    ).json()
    ids = [a["id"] for a in first["milestones"][0]["activities"]]
    db_session.add(
        Edge(
            id=uuid.uuid4(),
            map_id=process_map.id,
            source_node_id=uuid.UUID(ids[0]),
            target_node_id=uuid.UUID(ids[1]),
        )
    )
    await db_session.flush()

    await save(
        client,
        process_map.id,
        2,
        milestones=[
            {
                "id": first["milestones"][0]["id"],
                "name": "M",
                "activities": [{"id": ids[0], "label": "A", "children": []}],
            }
        ],
    )

    remaining = await db_session.scalar(
        select(Edge).where(Edge.map_id == process_map.id)
    )
    assert remaining is None


async def test_deleting_an_activity_detaches_rather_than_deletes_its_flag(
    client, process_map, db_session
):
    first = (
        await save(client, process_map.id, 1, milestones=[milestone("M", [activity("A")])])
    ).json()
    node_id = uuid.UUID(first["milestones"][0]["activities"][0]["id"])
    db_session.add(
        ImprovementArea(
            id=uuid.uuid4(),
            map_id=process_map.id,
            node_id=node_id,
            created_by=process_map.created_by,
            title="Too slow",
        )
    )
    await db_session.flush()

    await save(
        client,
        process_map.id,
        2,
        milestones=[{"id": first["milestones"][0]["id"], "name": "M", "activities": []}],
    )

    area = await db_session.scalar(
        select(ImprovementArea).where(ImprovementArea.map_id == process_map.id)
    )
    await db_session.refresh(area)
    assert area.title == "Too slow"
    assert area.node_id is None


async def test_deleting_a_parent_can_promote_its_child_rather_than_taking_it(
    client, process_map
):
    """The FK cascades, so the re-parenting has to happen before the delete.

    Outdenting the last step of a task and then deleting the task is an
    ordinary edit; it must not take the step with it.
    """
    first = (
        await save(
            client,
            process_map.id,
            1,
            milestones=[milestone("M", [activity("Parent", [activity("Child")])])],
        )
    ).json()
    milestone_id = first["milestones"][0]["id"]
    child_id = first["milestones"][0]["activities"][0]["children"][0]["id"]

    await save(
        client,
        process_map.id,
        2,
        milestones=[
            {
                "id": milestone_id,
                "name": "M",
                "activities": [{"id": child_id, "label": "Child", "children": []}],
            }
        ],
    )

    body = await load(client, process_map.id)
    assert [a["label"] for a in body["milestones"][0]["activities"]] == ["Child"]


async def test_a_child_follows_its_parent_into_a_milestone(client, process_map):
    """A step cannot sit in a different stage from the work it is part of."""
    first = (
        await save(
            client,
            process_map.id,
            1,
            milestones=[
                milestone("One", [activity("Parent", [activity("Child")])]),
                milestone("Two"),
            ],
        )
    ).json()
    parent = first["milestones"][0]["activities"][0]

    await save(
        client,
        process_map.id,
        2,
        milestones=[
            {"id": first["milestones"][0]["id"], "name": "One", "activities": []},
            {
                "id": first["milestones"][1]["id"],
                "name": "Two",
                "activities": [
                    {
                        "id": parent["id"],
                        "label": "Parent",
                        "children": [
                            {
                                "id": parent["children"][0]["id"],
                                "label": "Child",
                                "children": [],
                            }
                        ],
                    }
                ],
            },
        ],
    )

    body = await load(client, process_map.id)
    assert body["milestones"][0]["activities"] == []
    moved = body["milestones"][1]["activities"][0]
    assert moved["children"][0]["label"] == "Child"


async def test_deleting_a_milestone_leaves_its_activities_unassigned(
    client, process_map
):
    """Losing the work because a stage was dragged away would be a lot of damage."""
    first = (
        await save(client, process_map.id, 1, milestones=[milestone("M", [activity("A")])])
    ).json()
    activity_id = first["milestones"][0]["activities"][0]["id"]

    await save(
        client,
        process_map.id,
        2,
        unassigned=[{"id": activity_id, "label": "A", "children": []}],
    )

    body = await load(client, process_map.id)
    assert body["milestones"] == []
    assert [a["label"] for a in body["unassigned"]] == ["A"]


# -------------------------------------------------------------- concurrency


async def test_a_stale_outline_save_is_rejected(client, process_map):
    await save(client, process_map.id, 1, milestones=[milestone("M")])

    stale = await save(client, process_map.id, 1, milestones=[milestone("Other")])

    assert stale.status_code == 409
    assert "version" in stale.json()["detail"].lower()


async def test_the_outline_and_the_canvas_share_one_version(client, process_map):
    """Editing the same blueprint in two views conflicts rather than one winning."""
    await save(client, process_map.id, 1, milestones=[milestone("M")])

    stale_canvas = await client.put(
        f"/api/maps/{process_map.id}/canvas", json={"version": 1, "nodes": []}
    )

    assert stale_canvas.status_code == 409


# ----------------------------------------------------------------- refusals


async def test_an_activity_from_another_map_is_refused(client, process_map, db_session):
    """Silently creating a duplicate would hide a client bug."""
    elsewhere = await client.post("/api/maps", json={"name": "Elsewhere"})
    other = Node(
        id=uuid.uuid4(),
        map_id=uuid.UUID(elsewhere.json()["id"]),
        kind="activity",
        subtype="normal",
        position_x=0,
        position_y=0,
    )
    db_session.add(other)
    await db_session.flush()

    response = await save(
        client,
        process_map.id,
        1,
        milestones=[milestone("M", [{"id": str(other.id), "label": "A", "children": []}])],
    )

    assert response.status_code == 422
    assert "not on this map" in response.json()["detail"]


async def test_a_non_activity_subtype_is_refused(client, process_map):
    response = await save(
        client,
        process_map.id,
        1,
        milestones=[milestone("M", [activity("A", subtype="exclusive")])],
    )

    assert response.status_code == 422


async def test_absurd_nesting_is_refused(client, process_map):
    """Recursion has to stop before it stops in the database driver."""
    deepest = activity("bottom")
    for _ in range(12):
        deepest = activity("wrapper", [deepest])

    response = await save(client, process_map.id, 1, milestones=[milestone("M", [deepest])])

    assert response.status_code == 422


async def test_a_viewer_cannot_save_the_outline(anon_client, db_session, process_map):
    from tests.conftest import publish_map

    await publish_map(db_session, process_map)
    viewer = await make_user(
        db_session,
        email="viewer@example.com",
        role=roles.VIEWER,
        is_admin=False,
    )
    await authenticate(anon_client, db_session, viewer)

    response = await save(anon_client, process_map.id, 1, milestones=[milestone("M")])

    assert response.status_code == 403
