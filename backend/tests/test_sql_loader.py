"""The .sql-file convention (issue #20)."""
import pytest
from sqlalchemy import text

from app.api.deps import SYSTEM_ORG_ID
from app.sql import SQL_DIR, load_sql
from tests.conftest import requires_db


def test_loads_a_known_file():
    sql = load_sql("map_element_counts")

    assert "FROM process_maps" in sql
    assert ":organization_id" in sql


def test_missing_file_names_what_is_available():
    with pytest.raises(FileNotFoundError) as exc:
        load_sql("no_such_query")

    assert "map_element_counts" in str(exc.value)


def test_every_sql_file_is_loadable():
    """Guards against a file being added with a name the loader cannot find."""
    for path in SQL_DIR.glob("*.sql"):
        assert load_sql(path.stem)


@requires_db
async def test_map_element_counts_runs_against_the_schema(
    client, db_session, process_map
):
    """The point of the convention is that the SQL stays executable."""
    await client.put(
        f"/api/maps/{process_map.id}/canvas",
        json={
            "version": 1,
            "swimlanes": [{"local_id": "l", "name": "Ops"}],
            "nodes": [
                {
                    "local_id": "a",
                    "kind": "event", "subtype": "start_normal",
                    "position_x": 0,
                    "position_y": 0,
                },
                {"local_id": "b", "kind": "event", "subtype": "end_normal", "position_x": 1, "position_y": 0},
            ],
            "edges": [
                {"local_id": "e", "source_local_id": "a", "target_local_id": "b"}
            ],
        },
    )

    rows = (
        (
            await db_session.execute(
                text(load_sql("map_element_counts")),
                {"organization_id": SYSTEM_ORG_ID},
            )
        )
        .mappings()
        .all()
    )

    row = next(r for r in rows if r["map_id"] == process_map.id)
    assert row["node_count"] == 2
    assert row["edge_count"] == 1
    assert row["swimlane_count"] == 1
    assert row["version"] == 2
