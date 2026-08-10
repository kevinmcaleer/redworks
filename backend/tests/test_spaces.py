"""Spaces, privileges, groups, tags and search: the Library's access rules.

The property under test throughout: effective ability is org role ∩ space
privilege, and an artifact in a space you cannot see does not exist for you —
not in the Library, not in search, not by URL.
"""
import uuid

from app.models import roles
from tests.conftest import SYSTEM_ORG_ID, authenticate, make_user, requires_db

pytestmark = requires_db


async def make_space(client, name, parent=None) -> dict:
    response = await client.post(
        "/api/spaces", json={"name": name, "parent_space_id": parent}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def make_map_in(client, name, space_id) -> dict:
    response = await client.post(
        "/api/maps", json={"name": name, "space_id": space_id}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def sign_in_other(client, db_session, email="other@example.com", **kwargs):
    other = await make_user(
        client and db_session, email=email, is_admin=False, **kwargs
    )
    await authenticate(client, db_session, other)
    return other


async def draw_participant(client, map_id, participant) -> str:
    """One activity with a participant; returns its node id."""
    save = await client.put(
        f"/api/maps/{map_id}/canvas",
        json={
            "version": 1,
            "swimlanes": [],
            "nodes": [
                {
                    "local_id": "a",
                    "kind": "activity",
                    "subtype": "normal",
                    "label": "Reconcile accounts",
                    "participant": participant,
                    "position_x": 0,
                    "position_y": 0,
                }
            ],
            "edges": [],
        },
    )
    assert save.status_code == 200, save.text
    return save.json()["node_ids"]["a"]


# ------------------------------------------------------------- invisibility


async def test_a_space_you_are_not_in_does_not_exist_for_you(
    client, db_session
):
    """Created by the admin, so it has participant rows — and none are yours."""
    space = await make_space(client, "Finance private")
    filed = await make_map_in(client, "Budget process", space["id"])

    await sign_in_other(client, db_session)

    assert all(s["id"] != space["id"] for s in (await client.get("/api/spaces")).json())
    assert (await client.get(f"/api/maps/{filed['id']}")).status_code == 404
    assert all(
        m["id"] != filed["id"] for m in (await client.get("/api/maps")).json()
    )


async def test_a_hidden_blueprint_never_surfaces_in_search(client, db_session):
    space = await make_space(client, "Finance private")
    filed = await make_map_in(client, "Budget process", space["id"])
    await draw_participant(client, filed["id"], "Finance Dept")

    await sign_in_other(client, db_session)

    found = (await client.get("/api/search?q=Budget")).json()
    assert found["results"] == []


async def test_an_open_space_is_visible_to_the_whole_organization(
    client, db_session, process_map
):
    """The migration's General space has no rows; role alone decides."""
    await sign_in_other(client, db_session)

    listed = (await client.get("/api/maps")).json()
    assert any(m["id"] == str(process_map.id) for m in listed)


async def test_org_admins_see_every_space(client, db_session):
    creator = await make_user(
        db_session, email="creator@example.com", is_admin=False
    )
    await authenticate(client, db_session, creator)
    space = await make_space(client, "Creator's corner")

    admin = await make_user(db_session, email="admin2@example.com", is_admin=True)
    await authenticate(client, db_session, admin)

    assert any(
        s["id"] == space["id"] for s in (await client.get("/api/spaces")).json()
    )


async def test_space_privilege_gates_editing_not_just_seeing(client, db_session):
    """An org editor without Blueprint Processes on the space cannot edit there."""
    space = await make_space(client, "Guarded")
    filed = await make_map_in(client, "Guarded process", space["id"])
    # Grant the other user sight without the blueprint privilege.
    other = await make_user(db_session, email="other@example.com", is_admin=False)
    await client.put(
        f"/api/spaces/{space['id']}/members",
        json={
            "members": [
                {"user_id": str(other.id), "blueprint_processes": False},
            ]
        },
    )

    await authenticate(client, db_session, other)

    assert (await client.get(f"/api/maps/{filed['id']}")).status_code == 200
    refused = await client.put(
        f"/api/maps/{filed['id']}", json={"name": "Renamed"}
    )
    assert refused.status_code == 403
    assert "Blueprint Processes" in refused.json()["detail"]


# ------------------------------------------------------------- inheritance


async def test_children_inherit_the_parents_participants(client, db_session):
    parent = await make_space(client, "Department")
    child = await make_space(client, "Team area", parent=parent["id"])
    other = await make_user(db_session, email="other@example.com", is_admin=False)
    await client.put(
        f"/api/spaces/{parent['id']}/members",
        json={"members": [{"user_id": str(other.id)}]},
    )

    await authenticate(client, db_session, other)

    visible = {s["id"] for s in (await client.get("/api/spaces")).json()}
    assert parent["id"] in visible and child["id"] in visible


async def test_a_child_can_opt_out_of_inheritance(client, db_session):
    parent = await make_space(client, "Department")
    child = await make_space(client, "Locked room", parent=parent["id"])
    other = await make_user(db_session, email="other@example.com", is_admin=False)
    await client.put(
        f"/api/spaces/{parent['id']}/members",
        json={"members": [{"user_id": str(other.id)}]},
    )
    await client.put(
        f"/api/spaces/{child['id']}", json={"inherit_permissions": False}
    )
    # With inheritance off and its own rows empty... it would be open; lock it
    # to the admins builtin so only they see it.
    await client.put(
        f"/api/spaces/{child['id']}/members",
        json={"members": [{"builtin_group": "all_admins", "manage_space": True}]},
    )

    await authenticate(client, db_session, other)

    visible = {s["id"] for s in (await client.get("/api/spaces")).json()}
    assert parent["id"] in visible
    assert child["id"] not in visible


# ---------------------------------------------------------------- space ops


async def test_moving_a_space_takes_its_whole_subtree(client):
    top = await make_space(client, "Top")
    middle = await make_space(client, "Middle", parent=top["id"])
    leaf = await make_space(client, "Leaf", parent=middle["id"])
    elsewhere = await make_space(client, "Elsewhere")

    moved = await client.post(
        f"/api/spaces/{middle['id']}/move",
        json={"parent_space_id": elsewhere["id"]},
    )
    assert moved.status_code == 200

    spaces = {s["id"]: s for s in (await client.get("/api/spaces")).json()}
    assert spaces[middle["id"]]["parent_space_id"] == elsewhere["id"]
    # The leaf still hangs off middle: the subtree moved as one thing.
    assert spaces[leaf["id"]]["parent_space_id"] == middle["id"]


async def test_a_space_cannot_be_moved_inside_itself(client):
    top = await make_space(client, "Top")
    child = await make_space(client, "Child", parent=top["id"])

    refused = await client.post(
        f"/api/spaces/{top['id']}/move", json={"parent_space_id": child["id"]}
    )

    assert refused.status_code == 403
    assert "inside itself" in refused.json()["detail"]


async def test_copying_a_space_duplicates_blueprints_with_properties_intact(
    client,
):
    space = await make_space(client, "Original")
    filed = await make_map_in(client, "Documented process", space["id"])
    node_id = await draw_participant(client, filed["id"], "Finance Dept")
    await client.put(
        f"/api/maps/{filed['id']}/details/node/{node_id}",
        json={"properties": {"cost": 250, "systems": ["SAP"]}},
    )

    copied = await client.post(f"/api/spaces/{space['id']}/copy", json={})
    assert copied.status_code == 200
    copy_space_id = copied.json()["id"]

    maps = (await client.get("/api/maps")).json()
    duplicate = next(m for m in maps if m["space_id"] == copy_space_id)
    assert duplicate["id"] != filed["id"]

    canvas = (await client.get(f"/api/maps/{duplicate['id']}/canvas")).json()
    copied_node = next(n for n in canvas["nodes"] if n["kind"] == "activity")
    assert copied_node["id"] != node_id
    details = (
        await client.get(
            f"/api/maps/{duplicate['id']}/details/node/{copied_node['id']}"
        )
    ).json()
    assert details["properties"]["cost"] == 250
    assert details["properties"]["systems"] == ["SAP"]


async def test_deleting_a_space_refuses_while_anything_is_inside(client):
    space = await make_space(client, "Full")
    await make_map_in(client, "Occupant", space["id"])

    refused = await client.delete(f"/api/spaces/{space['id']}")

    assert refused.status_code == 409
    assert "1 blueprint" in refused.json()["detail"]


async def test_an_empty_space_deletes_cleanly(client):
    space = await make_space(client, "Empty")

    assert (await client.delete(f"/api/spaces/{space['id']}")).status_code == 204


async def test_archive_and_restore_round_trip(client):
    space = await make_space(client, "Seasonal")

    archived = await client.post(f"/api/spaces/{space['id']}/archive")
    assert archived.json()["archived"] is True

    restored = await client.post(f"/api/spaces/{space['id']}/restore")
    assert restored.json()["archived"] is False


# ------------------------------------------------------------------- groups


async def test_granting_a_group_grants_all_its_members(client, db_session):
    group = (await client.post("/api/teams", json={"name": "Finance"})).json()
    member = await make_user(db_session, email="fin@example.com", is_admin=False)
    await client.post(f"/api/teams/{group['id']}/members/{member.id}")

    space = await make_space(client, "Finance shelf")
    await client.put(
        f"/api/spaces/{space['id']}/members",
        json={"members": [{"team_id": group["id"]}]},
    )

    await authenticate(client, db_session, member)
    visible = {s["id"] for s in (await client.get("/api/spaces")).json()}
    assert space["id"] in visible


async def test_removing_someone_from_a_group_revokes_everywhere(
    client, db_session, user
):
    group = (await client.post("/api/teams", json={"name": "Finance"})).json()
    member = await make_user(db_session, email="fin@example.com", is_admin=False)
    await client.post(f"/api/teams/{group['id']}/members/{member.id}")
    space = await make_space(client, "Finance shelf")
    filed = await make_map_in(client, "Budget", space["id"])
    await client.put(
        f"/api/spaces/{space['id']}/members",
        json={"members": [{"team_id": group["id"]}]},
    )

    # In: they see it.
    await authenticate(client, db_session, member)
    assert (await client.get(f"/api/maps/{filed['id']}")).status_code == 200

    # Out: the admin removes them from the group, and it is gone everywhere.
    await authenticate(client, db_session, user)
    await client.delete(f"/api/teams/{group['id']}/members/{member.id}")

    await authenticate(client, db_session, member)
    assert (await client.get(f"/api/maps/{filed['id']}")).status_code == 404


async def test_the_builtin_all_editors_group(client, db_session):
    space = await make_space(client, "Editors' commons")
    await client.put(
        f"/api/spaces/{space['id']}/members",
        json={"members": [{"builtin_group": "all_editors"}]},
    )

    editor = await make_user(
        db_session, email="ed@example.com", role=roles.EDITOR, is_admin=False
    )
    await authenticate(client, db_session, editor)
    assert any(
        s["id"] == space["id"] for s in (await client.get("/api/spaces")).json()
    )

    contributor = await make_user(
        db_session, email="con@example.com", role=roles.CONTRIBUTOR, is_admin=False
    )
    await authenticate(client, db_session, contributor)
    assert all(
        s["id"] != space["id"] for s in (await client.get("/api/spaces")).json()
    )


# --------------------------------------------------------------------- bulk


async def test_bulk_publish_current_publishes_each_selected_blueprint(client):
    first = (await client.post("/api/maps", json={"name": "First"})).json()
    second = (await client.post("/api/maps", json={"name": "Second"})).json()

    result = await client.post(
        "/api/maps/bulk",
        json={"action": "publish_current", "map_ids": [first["id"], second["id"]]},
    )

    assert result.status_code == 200
    assert result.json()["done"] == 2
    for map_id in (first["id"], second["id"]):
        described = (await client.get(f"/api/maps/{map_id}")).json()
        assert described["published_snapshot_id"] is not None


async def test_bulk_move_files_blueprints_together(client):
    space = await make_space(client, "Destination")
    first = (await client.post("/api/maps", json={"name": "First"})).json()
    second = (await client.post("/api/maps", json={"name": "Second"})).json()

    result = await client.post(
        "/api/maps/bulk",
        json={
            "action": "move",
            "map_ids": [first["id"], second["id"]],
            "space_id": space["id"],
        },
    )

    assert result.json()["done"] == 2
    listed = (await client.get("/api/maps")).json()
    assert all(
        m["space_id"] == space["id"]
        for m in listed
        if m["id"] in (first["id"], second["id"])
    )


async def test_a_moved_blueprint_keeps_everything(client):
    """Nodes, properties, snapshots and playbacks all survive a move."""
    space = await make_space(client, "New home")
    blueprint = (await client.post("/api/maps", json={"name": "Mover"})).json()
    node_id = await draw_participant(client, blueprint["id"], "Warehouse")
    await client.put(
        f"/api/maps/{blueprint['id']}/details/node/{node_id}",
        json={"properties": {"cost": 99}},
    )
    await client.post(f"/api/maps/{blueprint['id']}/snapshots", json={"name": "V1"})
    await client.post(
        f"/api/maps/{blueprint['id']}/playbacks",
        json={"name": "Walk", "steps": [node_id]},
    )

    moved = await client.post(
        f"/api/maps/{blueprint['id']}/move", json={"space_id": space["id"]}
    )
    assert moved.status_code == 204

    canvas = (await client.get(f"/api/maps/{blueprint['id']}/canvas")).json()
    assert any(n["id"] == node_id for n in canvas["nodes"])
    details = (
        await client.get(f"/api/maps/{blueprint['id']}/details/node/{node_id}")
    ).json()
    assert details["properties"]["cost"] == 99
    assert len((await client.get(f"/api/maps/{blueprint['id']}/snapshots")).json()) == 1
    assert len((await client.get(f"/api/maps/{blueprint['id']}/playbacks")).json()) == 1


# --------------------------------------------------------------------- tags


async def test_tags_reuse_rather_than_multiply(client, process_map):
    other = (await client.post("/api/maps", json={"name": "Other"})).json()

    await client.put(
        f"/api/maps/{process_map.id}/tags", json={"names": ["Finance", "core"]}
    )
    await client.put(f"/api/maps/{other['id']}/tags", json={"names": ["finance"]})

    suggested = (await client.get("/api/tags?q=fin")).json()
    # One tag, first casing kept — not two spellings of the same label.
    assert suggested == ["Finance"]

    listed = (await client.get("/api/maps")).json()
    tagged = {m["name"]: m["tags"] for m in listed}
    # Case-insensitively alphabetical, so "core" leads "Finance" whatever
    # collation the server was initialised with.
    assert tagged["Test Map"] == ["core", "Finance"]
    assert tagged["Other"] == ["Finance"]


# ------------------------------------------------------------------- search


async def test_search_finds_a_participant_property_match(client, process_map):
    await draw_participant(client, str(process_map.id), "Finance Dept")

    found = (await client.get("/api/search?q=Finance")).json()

    assert found["total"] >= 1
    hit = next(r for r in found["results"] if r["id"] == str(process_map.id))
    assert hit["artifact_type"] == "blueprint"
    assert "property" in hit["matched_in"]


async def test_search_reaches_inside_documentation(client, process_map):
    node_id = await draw_participant(client, str(process_map.id), "Warehouse")
    await client.put(
        f"/api/maps/{process_map.id}/details/node/{node_id}",
        json={"documentation": "Escalate to the ombudsman on failure."},
    )

    found = (await client.get("/api/search?q=ombudsman")).json()

    assert [r["id"] for r in found["results"]] == [str(process_map.id)]
    assert "element" in found["results"][0]["matched_in"]


async def test_search_filters_by_publication_status(client, process_map):
    await draw_participant(client, str(process_map.id), "Finance Dept")

    unpublished = (await client.get("/api/search?q=Finance&published=true")).json()
    assert unpublished["results"] == []

    taken = (
        await client.post(f"/api/maps/{process_map.id}/snapshots", json={"name": ""})
    ).json()
    await client.post(f"/api/maps/{process_map.id}/snapshots/{taken['id']}/publish")

    published = (await client.get("/api/search?q=Finance&published=true")).json()
    assert [r["id"] for r in published["results"]] == [str(process_map.id)]


async def test_search_csv_honours_the_filters(client, process_map):
    await draw_participant(client, str(process_map.id), "Finance Dept")

    csv_out = await client.get("/api/search?q=Finance&format=csv")
    assert csv_out.status_code == 200
    assert csv_out.headers["content-type"].startswith("text/csv")
    assert "Test Map" in csv_out.text

    filtered = await client.get("/api/search?q=Finance&published=true&format=csv")
    assert "Test Map" not in filtered.text


async def test_search_scopes_to_a_space_and_its_subspaces(client):
    parent = await make_space(client, "Departments")
    child = await make_space(client, "Finance wing", parent=parent["id"])
    inside = await make_map_in(client, "Inside process", child["id"])
    await draw_participant(client, inside["id"], "Finance Dept")
    outside = (await client.post("/api/maps", json={"name": "Outside"})).json()
    await draw_participant(client, outside["id"], "Finance Dept")

    scoped = (
        await client.get(f"/api/search?q=Finance&space_id={parent['id']}")
    ).json()

    blueprints = [
        r["id"] for r in scoped["results"] if r["artifact_type"] == "blueprint"
    ]
    assert blueprints == [inside["id"]]
    # The Finance wing space itself matches the term too, inside the scope.
    assert any(
        r["artifact_type"] == "space" and r["id"] == child["id"]
        for r in scoped["results"]
    )
