"""The landscape: areas, processes and the hand-overs between them."""
from app.models import roles
from tests.conftest import authenticate, make_user, publish_map, requires_db

pytestmark = requires_db


async def make_map(client, name, **more) -> dict:
    response = await client.post("/api/maps", json={"name": name, **more})
    assert response.status_code == 201, response.text
    return response.json()


async def make_area(client, name, parent_id=None) -> dict:
    response = await client.post(
        "/api/landscape/areas", json={"name": name, "parent_id": parent_id}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def link(client, source, target, what=None, direction="out"):
    return await client.post(
        f"/api/maps/{source['id']}/links",
        json={"direction": direction, "other_map_id": target["id"], "what": what},
    )


async def landscape(client) -> dict:
    response = await client.get("/api/landscape")
    assert response.status_code == 200, response.text
    return response.json()


async def test_landscape_lists_areas_processes_and_links(client):
    finance = await make_area(client, "Finance")
    payables = await make_map(client, "Accounts payable", space_id=finance["id"])
    payments = await make_map(client, "Payment run", space_id=finance["id"])
    made = await link(client, payables, payments, " Approved invoices ")
    assert made.status_code == 201, made.text

    found = await landscape(client)

    assert found["organization_name"] == "Default Organization"
    assert found["can_add"] is True
    assert [(area["name"], area["parent_id"]) for area in found["areas"]] == [
        ("Finance", None)
    ]
    assert {row["name"]: row["area_id"] for row in found["processes"]} == {
        "Accounts payable": finance["id"],
        "Payment run": finance["id"],
    }
    assert found["links"] == [
        {
            "id": made.json()["id"],
            "from_map_id": payables["id"],
            "to_map_id": payments["id"],
            "what": "Approved invoices",
        }
    ]


async def test_landscape_counts_steps_and_roles(client):
    payables = await make_map(client, "Accounts payable")
    saved = await client.put(
        f"/api/maps/{payables['id']}/discovery",
        json={
            "version": 1,
            "milestones": [
                {
                    "local_id": "m",
                    "name": "Pay",
                    "activities": [
                        {"local_id": "a", "label": "Enter invoice", "participant": "AP clerk"},
                        {"local_id": "b", "label": "Match invoice", "participant": "AP clerk"},
                        {"local_id": "c", "label": "Approve", "participant": "Budget holder"},
                    ],
                }
            ],
        },
    )
    assert saved.status_code == 200, saved.text

    (row,) = (await landscape(client))["processes"]

    assert (row["steps"], row["roles"], row["pain_points"]) == (3, 2, 0)


async def test_a_link_can_be_said_from_the_receiving_end(client):
    orders = await make_map(client, "Raise a purchase order")
    payables = await make_map(client, "Accounts payable")

    made = await link(client, payables, orders, "Purchase order", direction="in")

    assert made.status_code == 201
    assert made.json()["from_map_id"] == orders["id"]
    assert made.json()["to_map_id"] == payables["id"]


async def test_the_same_link_is_refused_twice_but_the_way_back_is_not(client):
    a = await make_map(client, "A")
    b = await make_map(client, "B")
    assert (await link(client, a, b)).status_code == 201

    again = await link(client, a, b)
    back = await link(client, b, a)

    assert again.status_code == 409
    assert "already hands over" in again.json()["detail"]
    assert back.status_code == 201


async def test_a_process_cannot_hand_over_to_itself_or_to_a_decision(client):
    a = await make_map(client, "A")
    rules = await make_map(client, "Rules", artifact_type="decision")

    assert (await link(client, a, a)).status_code == 409
    assert (await link(client, a, rules)).status_code == 409


async def test_what_is_handed_over_can_be_changed_from_either_end(client):
    a = await make_map(client, "A")
    b = await make_map(client, "B")
    made = (await link(client, a, b, "Invoices")).json()

    changed = await client.put(
        f"/api/maps/{b['id']}/links/{made['id']}", json={"what": "Approved invoices"}
    )
    cleared = await client.put(f"/api/maps/{a['id']}/links/{made['id']}", json={"what": " "})

    assert changed.json()["what"] == "Approved invoices"
    assert cleared.json()["what"] is None


async def test_a_link_is_removed_only_through_one_of_its_processes(client):
    a = await make_map(client, "A")
    b = await make_map(client, "B")
    c = await make_map(client, "C")
    made = (await link(client, a, b)).json()

    stranger = await client.delete(f"/api/maps/{c['id']}/links/{made['id']}")
    owner = await client.delete(f"/api/maps/{b['id']}/links/{made['id']}")

    assert stranger.status_code == 404
    assert owner.status_code == 204
    assert (await landscape(client))["links"] == []


async def test_deleting_a_process_takes_its_links_with_it(client):
    a = await make_map(client, "A")
    b = await make_map(client, "B")
    await link(client, a, b)

    assert (await client.delete(f"/api/maps/{b['id']}")).status_code == 204

    found = await landscape(client)
    assert [row["name"] for row in found["processes"]] == ["A"]
    assert found["links"] == []


async def test_future_states_decisions_and_archived_processes_are_left_out(client):
    current = await make_map(client, "Accounts payable")
    await client.put(
        f"/api/maps/{current['id']}/discovery",
        json={
            "version": 1,
            "milestones": [
                {"local_id": "m", "name": "Pay", "activities": [{"local_id": "a", "label": "Pay"}]}
            ],
        },
    )
    future = await client.post(f"/api/maps/{current['id']}/future-state")
    assert future.status_code == 201, future.text
    await make_map(client, "Rules", artifact_type="decision")
    old = await make_map(client, "Old way")
    await client.put(f"/api/maps/{old['id']}", json={"status": "archived"})

    names = [row["name"] for row in (await landscape(client))["processes"]]

    assert names == ["Accounts payable"]


async def test_the_level_below_a_step_names_the_process_above_it(client):
    payables = await make_map(client, "Accounts payable")
    matching = await make_map(client, "3-way match", parent_map_id=payables["id"])

    rows = {row["id"]: row for row in (await landscape(client))["processes"]}

    assert rows[matching["id"]]["parent_map_id"] == payables["id"]
    assert rows[payables["id"]]["parent_map_id"] is None


async def test_a_new_area_is_open_to_the_other_editors(client, db_session):
    finance = await make_area(client, "Finance")
    payables = await make_area(client, "Payables", finance["id"])
    await make_map(client, "Accounts payable", space_id=payables["id"])

    other = await make_user(db_session, email="other@example.com", is_admin=False)
    await authenticate(client, db_session, other)
    found = await landscape(client)

    assert {area["name"]: area["can_add"] for area in found["areas"]} == {
        "Finance": True,
        "Payables": True,
    }
    assert [row["name"] for row in found["processes"]] == ["Accounts payable"]


async def test_an_archived_area_goes_with_everything_in_it(client):
    finance = await make_area(client, "Finance")
    payables = await make_area(client, "Payables", finance["id"])
    await make_map(client, "Accounts payable", space_id=payables["id"])
    archived = await client.post(f"/api/spaces/{finance['id']}/archive")
    assert archived.status_code == 200, archived.text

    found = await landscape(client)

    assert found["areas"] == []
    assert found["processes"] == []


async def test_an_area_needs_a_place_that_exists(client):
    import uuid

    response = await client.post(
        "/api/landscape/areas", json={"name": "Nowhere", "parent_id": str(uuid.uuid4())}
    )

    assert response.status_code == 404


async def test_a_viewer_sees_published_processes_without_sums_and_adds_nothing(
    client, db_session
):
    finance = await make_area(client, "Finance")
    shown = await make_map(client, "Accounts payable", space_id=finance["id"])
    hidden = await make_map(client, "Payment run")
    await link(client, shown, hidden)
    from app.models import ProcessMap

    await publish_map(db_session, await db_session.get(ProcessMap, shown["id"]))

    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(client, db_session, viewer)
    found = await landscape(client)

    assert found["can_add"] is False
    assert [(row["name"], row["steps"]) for row in found["processes"]] == [
        ("Accounts payable", None)
    ]
    assert found["links"] == []
    refused = await client.post("/api/landscape/areas", json={"name": "Mine"})
    assert refused.status_code == 403
    assert (await link(client, shown, shown)).status_code == 403


async def test_a_map_below_a_step_is_filed_with_its_parent_under_a_free_name(client):
    finance = await make_area(client, "Finance")
    payables = await make_map(client, "Accounts payable", space_id=finance["id"])
    await make_map(client, "3-way match")

    made = await client.post(
        f"/api/maps/{payables['id']}/below", json={"name": " 3-way match "}
    )
    unnamed = await client.post(f"/api/maps/{payables['id']}/below", json={})

    assert made.status_code == 201, made.text
    assert made.json()["name"] == "3-way match 2"
    assert made.json()["parent_map_id"] == payables["id"]
    assert made.json()["space_id"] == finance["id"]
    assert unnamed.json()["name"] == "Part of Accounts payable"


async def order(client, areas, parent_id=None):
    return await client.put(
        "/api/landscape/areas/order",
        json={"parent_id": parent_id, "area_ids": [area["id"] for area in areas]},
    )


async def area_names(client) -> list[str]:
    return [area["name"] for area in (await landscape(client))["areas"]]


async def test_areas_go_by_name_until_they_are_put_in_order(client):
    projects = await make_area(client, "Projects")
    initiation = await make_area(client, "Initiation", projects["id"])
    start_up = await make_area(client, "Start-Up", projects["id"])
    assert await area_names(client) == ["Initiation", "Projects", "Start-Up"]

    saved = await order(client, [start_up, initiation], projects["id"])

    assert saved.status_code == 204, saved.text
    names = await area_names(client)
    assert names.index("Start-Up") < names.index("Initiation")
    library = [row["name"] for row in (await client.get("/api/spaces")).json()]
    assert library.index("Start-Up") < library.index("Initiation")


async def test_a_new_or_moved_area_goes_after_the_ordered_ones(client):
    b = await make_area(client, "B")
    c = await make_area(client, "C")
    inside = await make_area(client, "Aardvark", b["id"])
    assert (await order(client, [c, b])).status_code == 204

    await make_area(client, "A")
    moved = await client.post(
        f"/api/spaces/{inside['id']}/move", json={"parent_space_id": None}
    )

    assert moved.status_code == 200, moved.text
    assert await area_names(client) == ["C", "B", "A", "Aardvark"]


async def test_copying_an_area_keeps_the_order_inside_it(client):
    top = await make_area(client, "Top")
    a = await make_area(client, "A", top["id"])
    b = await make_area(client, "B", top["id"])
    await order(client, [b, a], top["id"])

    copied = await client.post(f"/api/spaces/{top['id']}/copy", json={})

    assert copied.status_code == 200, copied.text
    inside = [
        area["name"]
        for area in (await landscape(client))["areas"]
        if area["parent_id"] == copied.json()["id"]
    ]
    assert inside == ["B", "A"]


async def test_an_order_that_names_other_areas_is_refused(client):
    import uuid

    a = await make_area(client, "A")
    b = await make_area(client, "B")
    inside = await make_area(client, "Inside", a["id"])

    assert (await order(client, [b])).status_code == 409
    assert (await order(client, [b, a, inside])).status_code == 409
    assert (await order(client, [b, b])).status_code == 409
    assert (await order(client, [b, a], str(uuid.uuid4()))).status_code == 404


async def test_an_area_out_of_sight_keeps_its_place(client):
    a = await make_area(client, "A")
    hidden = await make_area(client, "B")
    c = await make_area(client, "C")
    await client.post(f"/api/spaces/{hidden['id']}/archive")

    assert (await order(client, [c, a])).status_code == 204
    await client.post(f"/api/spaces/{hidden['id']}/restore")

    assert await area_names(client) == ["C", "B", "A"]


async def test_a_viewer_cannot_change_the_order(client, db_session):
    a = await make_area(client, "A")
    b = await make_area(client, "B")
    viewer = await make_user(
        db_session, email="viewer@example.com", role=roles.VIEWER, is_admin=False
    )
    await authenticate(client, db_session, viewer)

    assert (await order(client, [b, a])).status_code == 403


async def test_a_map_below_outlives_the_process_it_was_below(client):
    parent = await make_map(client, "Accounts payable")
    below = (
        await client.post(f"/api/maps/{parent['id']}/below", json={"name": "Match invoice"})
    ).json()

    gone = await client.delete(f"/api/maps/{parent['id']}")

    assert gone.status_code == 204, gone.text
    kept = (await client.get(f"/api/maps/{below['id']}")).json()
    assert kept["parent_map_id"] is None
