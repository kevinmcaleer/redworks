"""Decision artifacts: the tree, the tables, the else clause, the linkage."""
import io

from openpyxl import load_workbook

from app.models import roles
from tests.conftest import authenticate, make_user, requires_db

pytestmark = requires_db


async def make_decision_artifact(client, name="Credit decision") -> dict:
    response = await client.post(
        "/api/maps", json={"name": name, "artifact_type": "decision"}
    )
    assert response.status_code == 201, response.text
    return response.json()


async def draw_decision_tree(client, map_id) -> dict:
    """Root → two sub-decisions, three data inputs — the acceptance shape."""
    nodes = [
        {"local_id": "root", "kind": "decision", "subtype": "decision",
         "label": "Approve credit?", "position_x": 400, "position_y": 0},
        {"local_id": "sub1", "kind": "decision", "subtype": "decision",
         "label": "Risk acceptable?", "position_x": 200, "position_y": 150},
        {"local_id": "sub2", "kind": "decision", "subtype": "decision",
         "label": "Affordable?", "position_x": 600, "position_y": 150},
        {"local_id": "in1", "kind": "decision", "subtype": "input",
         "label": "Credit score", "position_x": 100, "position_y": 300},
        {"local_id": "in2", "kind": "decision", "subtype": "input",
         "label": "History", "position_x": 300, "position_y": 300},
        {"local_id": "in3", "kind": "decision", "subtype": "input",
         "label": "Income", "position_x": 600, "position_y": 300},
    ]
    edges = [
        {"local_id": "d1", "source_local_id": "sub1", "target_local_id": "root"},
        {"local_id": "d2", "source_local_id": "sub2", "target_local_id": "root"},
        {"local_id": "d3", "source_local_id": "in1", "target_local_id": "sub1"},
        {"local_id": "d4", "source_local_id": "in2", "target_local_id": "sub1"},
        {"local_id": "d5", "source_local_id": "in3", "target_local_id": "sub2"},
    ]
    save = await client.put(
        f"/api/maps/{map_id}/canvas",
        json={
            "version": (await client.get(f"/api/maps/{map_id}")).json()["version"],
            "swimlanes": [],
            "nodes": nodes,
            "edges": edges,
        },
    )
    assert save.status_code == 200, save.text
    return save.json()["node_ids"]


RISK_TABLE = {
    "name": "Risk acceptable?",
    "output_name": "Risk verdict",
    "columns": [
        {"id": "score", "label": "Credit score"},
        {"id": "history", "label": "History"},
    ],
    "rules": [
        {"considerations": {"score": "high", "history": "clean"},
         "conclusion": "acceptable"},
        {"considerations": {"score": "high", "history": "arrears"},
         "conclusion": "review"},
        {"considerations": {"score": "low"}, "conclusion": "unacceptable"},
        {"considerations": {}, "conclusion": "refer to underwriter",
         "is_exception": True},
    ],
}


# --------------------------------------------------------------------- tree


async def test_a_decision_tree_survives_reload(client):
    artifact = await make_decision_artifact(client)
    ids = await draw_decision_tree(client, artifact["id"])

    canvas = (await client.get(f"/api/maps/{artifact['id']}/canvas")).json()

    kinds = {(node["kind"], node["subtype"]) for node in canvas["nodes"]}
    assert kinds == {("decision", "decision"), ("decision", "input")}
    assert len(canvas["nodes"]) == 6
    assert len(canvas["edges"]) == 5
    # Dependency lines land where they were drawn.
    root = ids["root"]
    into_root = [
        edge for edge in canvas["edges"] if edge["target_node_id"] == root
    ]
    assert len(into_root) == 2


async def test_the_artifact_type_rides_the_map(client):
    artifact = await make_decision_artifact(client)

    described = (await client.get(f"/api/maps/{artifact['id']}")).json()
    assert described["artifact_type"] == "decision"

    listed = (await client.get("/api/maps")).json()
    entry = next(m for m in listed if m["id"] == artifact["id"])
    assert entry["artifact_type"] == "decision"


# ------------------------------------------------------------------- gating


async def test_blueprint_privilege_alone_cannot_compose_decisions(
    client, db_session
):
    """The Roadmap 14 privilege slot, activated: blueprint ≠ compose."""
    space = (await client.post("/api/spaces", json={"name": "Rules corner"})).json()
    builder = await make_user(db_session, email="builder@example.com", is_admin=False)
    await client.put(
        f"/api/spaces/{space['id']}/members",
        json={
            "members": [
                {
                    "user_id": str(builder.id),
                    "blueprint_processes": True,
                    "compose_decisions": False,
                }
            ]
        },
    )

    await authenticate(client, db_session, builder)

    allowed = await client.post(
        "/api/maps", json={"name": "A process", "space_id": space["id"]}
    )
    assert allowed.status_code == 201

    refused = await client.post(
        "/api/maps",
        json={
            "name": "A decision",
            "space_id": space["id"],
            "artifact_type": "decision",
        },
    )
    assert refused.status_code == 403
    assert "Compose Decisions" in refused.json()["detail"]


async def test_compose_privilege_composes(client, db_session):
    space = (await client.post("/api/spaces", json={"name": "Rules corner"})).json()
    author = await make_user(db_session, email="author@example.com", is_admin=False)
    await client.put(
        f"/api/spaces/{space['id']}/members",
        json={
            "members": [
                {
                    "user_id": str(author.id),
                    "blueprint_processes": False,
                    "compose_decisions": True,
                }
            ]
        },
    )

    await authenticate(client, db_session, author)
    allowed = await client.post(
        "/api/maps",
        json={
            "name": "A decision",
            "space_id": space["id"],
            "artifact_type": "decision",
        },
    )
    assert allowed.status_code == 201


# ------------------------------------------------------------------- tables


async def test_a_table_persists_and_evaluates_with_the_else_clause(client):
    artifact = await make_decision_artifact(client)
    ids = await draw_decision_tree(client, artifact["id"])

    saved = await client.put(
        f"/api/maps/{artifact['id']}/decisions/{ids['sub1']}/table",
        json=RISK_TABLE,
    )
    assert saved.status_code == 200

    read = (
        await client.get(
            f"/api/maps/{artifact['id']}/decisions/{ids['sub1']}/table"
        )
    ).json()
    assert read["table"]["output_name"] == "Risk verdict"
    assert len(read["table"]["rules"]) == 4

    async def verdict(inputs):
        response = await client.post(
            f"/api/maps/{artifact['id']}/decisions/{ids['sub1']}/table/evaluate",
            json={"inputs": inputs},
        )
        return response.json()

    # Main rows, top-down first-match.
    first = await verdict({"score": "high", "history": "clean"})
    assert first["conclusion"] == "acceptable"
    assert first["used_exception"] is False

    # A "don't care" consideration matches anything.
    low = await verdict({"score": "low", "history": "clean"})
    assert low["conclusion"] == "unacceptable"

    # No main row matches: the exception table is the documented else clause.
    odd = await verdict({"score": "medium", "history": "clean"})
    assert odd["conclusion"] == "refer to underwriter"
    assert odd["used_exception"] is True


async def test_only_decision_elements_carry_tables(client):
    artifact = await make_decision_artifact(client)
    ids = await draw_decision_tree(client, artifact["id"])

    refused = await client.put(
        f"/api/maps/{artifact['id']}/decisions/{ids['in1']}/table",
        json=RISK_TABLE,
    )

    assert refused.status_code == 422
    assert "decision element" in refused.json()["detail"]


# ------------------------------------------------------------------ linkage


async def test_a_decision_task_links_decisions_navigable_both_ways(
    client, process_map
):
    artifact = await make_decision_artifact(client)
    save = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "swimlanes": [],
            "nodes": [
                {
                    "local_id": "task",
                    "kind": "activity",
                    "subtype": "decision",
                    "label": "Decide on credit",
                    "position_x": 0,
                    "position_y": 0,
                }
            ],
            "edges": [],
        },
    )
    task_id = save.json()["node_ids"]["task"]

    linked = await client.put(
        f"/api/maps/{process_map.id}/nodes/{task_id}/decisions",
        json={"decision_map_ids": [artifact["id"]]},
    )
    assert linked.status_code == 200
    assert [entry["name"] for entry in linked.json()] == ["Credit decision"]

    # Forward: the task lists its decisions.
    forward = (
        await client.get(f"/api/maps/{process_map.id}/nodes/{task_id}/decisions")
    ).json()
    assert forward[0]["map_id"] == artifact["id"]

    # Back: the decision lists the tasks that make it.
    backward = (
        await client.get(f"/api/maps/{artifact['id']}/used-by-tasks")
    ).json()
    assert backward == [
        {
            "map_id": str(process_map.id),
            "map_name": "Test Map",
            "node_id": task_id,
            "node_label": "Decide on credit",
        }
    ]


async def test_only_decision_tasks_link_decisions(client, process_map):
    artifact = await make_decision_artifact(client)
    save = await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "swimlanes": [],
            "nodes": [
                {"local_id": "plain", "kind": "activity", "subtype": "normal",
                 "label": "Just work", "position_x": 0, "position_y": 0}
            ],
            "edges": [],
        },
    )
    plain = save.json()["node_ids"]["plain"]

    refused = await client.put(
        f"/api/maps/{process_map.id}/nodes/{plain}/decisions",
        json={"decision_map_ids": [artifact["id"]]},
    )
    assert refused.status_code == 422


# ------------------------------------------------------- platform behaviour


async def test_decisions_are_searchable_as_their_own_artifact_type(client):
    await make_decision_artifact(client, "Pricing decision")

    found = (await client.get("/api/search?q=Pricing")).json()
    hit = next(r for r in found["results"] if r["name"] == "Pricing decision")
    assert hit["artifact_type"] == "decision"

    filtered = (await client.get("/api/search?q=Pricing&types=decision")).json()
    assert [r["name"] for r in filtered["results"]] == ["Pricing decision"]


async def test_snapshots_carry_decision_tables_through_restore(client):
    artifact = await make_decision_artifact(client)
    ids = await draw_decision_tree(client, artifact["id"])
    await client.put(
        f"/api/maps/{artifact['id']}/decisions/{ids['sub1']}/table",
        json=RISK_TABLE,
    )

    taken = (
        await client.post(f"/api/maps/{artifact['id']}/snapshots", json={"name": ""})
    ).json()
    assert taken["schema_version"] == 3

    # The table is deleted, then the snapshot brings it back.
    await client.put(
        f"/api/maps/{artifact['id']}/decisions/{ids['sub1']}/table",
        json={"name": "", "output_name": "Gone", "columns": [], "rules": []},
    )
    await client.post(
        f"/api/maps/{artifact['id']}/snapshots/{taken['id']}/restore"
    )

    restored = (
        await client.get(
            f"/api/maps/{artifact['id']}/decisions/{ids['sub1']}/table"
        )
    ).json()
    assert restored["table"]["output_name"] == "Risk verdict"
    assert len(restored["table"]["rules"]) == 4


async def test_decisions_publish_and_take_comments_like_blueprints(client):
    artifact = await make_decision_artifact(client)
    ids = await draw_decision_tree(client, artifact["id"])

    taken = (
        await client.post(f"/api/maps/{artifact['id']}/snapshots", json={"name": ""})
    ).json()
    published = await client.post(
        f"/api/maps/{artifact['id']}/snapshots/{taken['id']}/publish"
    )
    assert published.status_code == 200

    comment = await client.post(
        f"/api/maps/{artifact['id']}/comments/node/{ids['root']}",
        json={"body": "Should income weigh more?"},
    )
    assert comment.status_code == 201


async def test_decision_exports_carry_the_rules(client):
    artifact = await make_decision_artifact(client)
    ids = await draw_decision_tree(client, artifact["id"])
    await client.put(
        f"/api/maps/{artifact['id']}/decisions/{ids['sub1']}/table",
        json=RISK_TABLE,
    )

    excel = await client.get(f"/api/maps/{artifact['id']}/export/excel")
    book = load_workbook(io.BytesIO(excel.content))
    rows = list(book["Rules"].values)
    assert rows[0] == ("Decision", "Considerations", "Conclusion", "Exception")
    assert any(row[2] == "refer to underwriter" and row[3] == "yes" for row in rows)

    from docx import Document as ReadDocx

    word = await client.get(f"/api/maps/{artifact['id']}/export/word")
    docx = ReadDocx(io.BytesIO(word.content))
    text = "\n".join(paragraph.text for paragraph in docx.paragraphs)
    table_text = "\n".join(
        cell.text for table in docx.tables for row in table.rows for cell in row.cells
    )
    assert "Approve credit?" in text
    assert "Credit score" in text or "Credit score" in table_text
    assert "refer to underwriter (exception)" in table_text
