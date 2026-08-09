"""Exports: Word, PDF, Excel, the print PDF, and the inventories.

Every builder is fed by the Documentation view's read model, so these tests
assert the promise that matters: what the view shows is what leaves the tool.
"""
import io

from docx import Document
from openpyxl import load_workbook
from pypdf import PdfReader

from app.services import diagram_image
from tests.conftest import requires_db

pytestmark = requires_db


async def build_blueprint(client, map_id, activity_count=20) -> list[str]:
    """A numbered chain of activities with details on the first."""
    nodes = [
        {
            "local_id": "start",
            "kind": "event",
            "subtype": "start_normal",
            "position_x": 0,
            "position_y": 0,
        }
    ] + [
        {
            "local_id": f"a{index}",
            "kind": "activity",
            "subtype": "normal",
            "label": f"Step number {index + 1}",
            "participant": "Warehouse" if index == 0 else None,
            "position_x": 150 * (index + 1),
            "position_y": 0,
        }
        for index in range(activity_count)
    ]
    edges = [
        {"local_id": "e0", "source_local_id": "start", "target_local_id": "a0"}
    ] + [
        {
            "local_id": f"e{index + 1}",
            "source_local_id": f"a{index}",
            "target_local_id": f"a{index + 1}",
        }
        for index in range(activity_count - 1)
    ]
    save = await client.put(
        f"/api/maps/{map_id}/canvas",
        json={
            "version": (await client.get(f"/api/maps/{map_id}")).json()["version"],
            "swimlanes": [],
            "milestones": [{"local_id": "m1", "name": "Ordering"}],
            "nodes": [
                {**node, "milestone_local_id": "m1" if node["kind"] == "activity" else None}
                for node in nodes
            ],
            "edges": edges,
        },
    )
    assert save.status_code == 200, save.text
    ids = save.json()["node_ids"]

    first = ids["a0"]
    await client.put(
        f"/api/maps/{map_id}/details/node/{first}",
        json={
            "properties": {"cost": 250, "systems": ["SAP"]},
            "documentation": "Walk to aisle four and check the shelf.",
        },
    )
    return [ids[f"a{index}"] for index in range(activity_count)]


# --------------------------------------------------------------------- Word


async def test_word_export_matches_the_documentation_view(client, process_map):
    await build_blueprint(client, process_map.id)

    response = await client.get(f"/api/maps/{process_map.id}/export/word")

    assert response.status_code == 200
    assert "wordprocessingml" in response.headers["content-type"]

    docx = Document(io.BytesIO(response.content))
    text = "\n".join(paragraph.text for paragraph in docx.paragraphs)
    table_text = "\n".join(
        cell.text for table in docx.tables for row in table.rows for cell in row.cells
    )

    # Numbered order, details, documentation, glossary — all present.
    assert "1. Step number 1" in text
    assert "20. Step number 20" in text
    assert text.index("1. Step number 1") < text.index("2. Step number 2")
    assert "Walk to aisle four and check the shelf." in text
    assert "SAP" in table_text and "250" in table_text
    assert "Glossary" in text
    assert "Warehouse" in text  # the captured participant term


async def test_word_export_can_embed_the_diagram(client, process_map):
    await build_blueprint(client, process_map.id, activity_count=3)

    response = await client.get(
        f"/api/maps/{process_map.id}/export/word?include_diagram=true"
    )

    docx = Document(io.BytesIO(response.content))
    assert len(docx.inline_shapes) == 1


# ---------------------------------------------------------------------- PDF


async def test_pdf_export_matches_the_documentation_view(client, process_map):
    await build_blueprint(client, process_map.id)

    response = await client.get(f"/api/maps/{process_map.id}/export/pdf")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"

    reader = PdfReader(io.BytesIO(response.content))
    text = "\n".join(page.extract_text() for page in reader.pages)
    assert "Step number 1" in text and "Step number 20" in text
    assert "Walk to aisle four and check the shelf." in text
    assert "SAP" in text
    assert "Glossary" in text


# -------------------------------------------------------------------- Excel


async def test_excel_export_pivots_one_sheet_per_property(client, process_map):
    await build_blueprint(client, process_map.id)

    response = await client.get(f"/api/maps/{process_map.id}/export/excel")

    book = load_workbook(io.BytesIO(response.content))
    assert "Elements" in book.sheetnames
    assert "Systems" in book.sheetnames
    assert "Cost" in book.sheetnames
    assert "Glossary" in book.sheetnames
    assert "Annotations" in book.sheetnames

    elements = list(book["Elements"].values)
    assert elements[0] == ("Number", "Activity", "Type", "Participant", "Milestone")
    assert len(elements) == 21  # header + 20 activities
    assert elements[1][1] == "Step number 1"
    assert elements[1][4] == "Ordering"

    systems = list(book["Systems"].values)
    assert systems[1][1] == "Step number 1"
    assert systems[1][2] == "SAP"

    cost = list(book["Cost"].values)
    assert cost[1][2] == 250


# ---------------------------------------------------------------- print PDF


async def test_print_pdf_paginates_across_the_chosen_width(client, process_map):
    await build_blueprint(client, process_map.id)

    one_wide = await client.get(f"/api/maps/{process_map.id}/export/print")
    two_wide = await client.get(
        f"/api/maps/{process_map.id}/export/print?pages_wide=2"
    )

    assert one_wide.status_code == 200
    pages_one = len(PdfReader(io.BytesIO(one_wide.content)).pages)
    pages_two = len(PdfReader(io.BytesIO(two_wide.content)).pages)
    assert pages_one >= 1
    assert pages_two >= 2
    assert pages_two > pages_one


def test_tiling_covers_the_whole_image():
    """No clipped elements: the tiles' union is the scaled image, by arithmetic."""
    from PIL import Image

    image = Image.new("RGB", (2000, 900), "white")
    out = io.BytesIO()
    image.save(out, format="PNG")

    tiles = diagram_image.tile_pages(out.getvalue(), "A4", 2)

    page_w, page_h = diagram_image.PAGE_SIZES["A4"]
    printable_w = (page_w - 48) * 2
    scale = printable_w / 2000
    scaled_h = int(900 * scale)
    covered_h = 0
    rows = {row for _tile, row, _column in tiles}
    for row in sorted(rows):
        row_tiles = [t for t, r, _c in tiles if r == row]
        first = Image.open(io.BytesIO(row_tiles[0]))
        covered_h += first.height
    assert covered_h >= scaled_h


def test_the_renderer_produces_a_png():
    png = diagram_image.render_png([], [])
    assert png[:8] == b"\x89PNG\r\n\x1a\n"


# -------------------------------------------------------------- inventories


async def test_space_export_lists_the_subtree(client, process_map):
    parent = (await client.post("/api/spaces", json={"name": "Departments"})).json()
    child = (
        await client.post(
            "/api/spaces", json={"name": "Finance wing", "parent_space_id": parent["id"]}
        )
    ).json()
    inside = (
        await client.post(
            "/api/maps", json={"name": "Inside process", "space_id": child["id"]}
        )
    ).json()
    await client.put(f"/api/maps/{inside['id']}/tags", json={"names": ["core"]})
    (
        await client.post("/api/maps", json={"name": "Elsewhere process"})
    ).json()

    response = await client.get(f"/api/spaces/{parent['id']}/export")

    assert response.status_code == 200
    book = load_workbook(io.BytesIO(response.content))
    rows = list(book["Inventory"].values)
    names = [row[1] for row in rows]
    assert "Departments" in names
    assert "Finance wing" in names
    assert "Inside process" in names
    assert "Elsewhere process" not in names

    blueprint = next(row for row in rows if row[1] == "Inside process")
    assert blueprint[0] == "Blueprint"
    assert blueprint[2] == "Finance wing"
    assert blueprint[3] == "draft"
    assert blueprint[6] == "core"


async def test_glossary_export(client, process_map):
    await build_blueprint(client, process_map.id, activity_count=2)

    response = await client.get("/api/glossary/export")

    book = load_workbook(io.BytesIO(response.content))
    rows = list(book["Glossary"].values)
    assert rows[0] == ("Term", "Category", "Description", "Visibility", "Used")
    terms = {row[0] for row in rows[1:]}
    assert "SAP" in terms and "Warehouse" in terms
