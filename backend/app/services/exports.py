"""Exports: the documentation, in the formats stakeholders actually consume.

Every document builds from the same read model the Documentation view renders
(`app.services.documentation.read`), so "the export matches the view" is a
property of the code path, not a copying chore. Word and PDF walk the same
sections; Excel is the same answers pivoted one worksheet per property.

Pure-Python builders throughout (python-docx, openpyxl, fpdf2, Pillow) — no
browser engine, no system libraries, nothing for the deploy to grow.
"""
import io
import uuid

from docx import Document
from docx.shared import Inches, Pt
from fpdf import FPDF
from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Edge, Node, ProcessMap, Space, document as documents, node_kinds
from app.services import diagram_image
from app.services import documentation as documentation_service
from app.services import glossary as glossary_service
from app.services import numbering as numbering_service
from app.services import properties as properties_service
from app.services import tags as tags_service


def _minutes(value: float) -> str:
    if value < 60:
        return f"{value:g} min"
    if value < 60 * 24:
        return f"{value / 60:.1f} hours"
    return f"{value / (60 * 24):.1f} days"


def _shown(definition, value) -> str:
    if isinstance(value, list):
        return ", ".join(str(entry) for entry in value)
    if definition is not None and definition.value_type == "duration":
        try:
            return _minutes(float(value))
        except (TypeError, ValueError):
            return str(value)
    return str(value).replace("_", " ") if definition is not None and definition.value_type == "choice" else str(value)


def _category_names(definitions) -> dict[str, str]:
    """What each part of the glossary is called, documents among them."""
    names = {definition.key: definition.label for definition in definitions}
    return {documents.CATEGORY: "Documents", **names}


async def _document_model(db: AsyncSession, process_map: ProcessMap) -> dict:
    return await documentation_service.read(db, process_map)


def _walk_activities(document: dict):
    """Every activity in reading order, flattened with its depth."""

    def walk(activities, depth=0):
        for activity in activities:
            yield activity, depth
            yield from walk(activity["children"], depth + 1)

    for milestone in document["milestones"]:
        yield from walk(milestone["activities"])
    yield from walk(document["unassigned"])


async def _diagram_png(db: AsyncSession, process_map: ProcessMap, numbering: bool) -> bytes:
    nodes = list(
        await db.scalars(select(Node).where(Node.map_id == process_map.id))
    )
    edges = list(
        await db.scalars(select(Edge).where(Edge.map_id == process_map.id))
    )
    numbers = None
    if numbering:
        numbers = {
            entry.node_id: entry.number
            for entry in numbering_service.number_activities(nodes, edges)
        }
    return diagram_image.render_png(nodes, edges, numbers=numbers, scale=1.5)


async def _linked_maps(db: AsyncSession, process_map: ProcessMap) -> list[ProcessMap]:
    linked_ids = {
        linked_id
        for linked_id in await db.scalars(
            select(Node.linked_map_id).where(
                Node.map_id == process_map.id, Node.linked_map_id.is_not(None)
            )
        )
    }
    if not linked_ids:
        return []
    rows = await db.scalars(
        select(ProcessMap).where(
            ProcessMap.id.in_(linked_ids),
            ProcessMap.organization_id == process_map.organization_id,
        )
    )
    return list(rows)


# --------------------------------------------------------------------- Word


async def _decision_model(db: AsyncSession, process_map: ProcessMap) -> dict:
    """A decision artifact's content: the tree, the inputs, the tables."""
    from app.models import DecisionRule, DecisionTable, node_kinds as kinds

    nodes = list(
        await db.scalars(
            select(Node)
            .where(Node.map_id == process_map.id)
            .order_by(Node.order_index, Node.created_at, Node.id)
        )
    )
    decisions = [
        node for node in nodes
        if node.kind == kinds.DECISION_KIND and node.subtype == kinds.DECISION
    ]
    inputs = [
        node for node in nodes
        if node.kind == kinds.DECISION_KIND and node.subtype == kinds.INPUT
    ]
    tables = []
    for table in await db.scalars(
        select(DecisionTable).where(DecisionTable.map_id == process_map.id)
    ):
        rules = list(
            await db.scalars(
                select(DecisionRule)
                .where(DecisionRule.table_id == table.id)
                .order_by(DecisionRule.order_index, DecisionRule.id)
            )
        )
        tables.append((table, rules))
    labels = {node.id: node.label or "Untitled" for node in nodes}
    return {
        "decisions": decisions,
        "inputs": inputs,
        "tables": tables,
        "labels": labels,
    }


def _decision_word(docx, process_map: ProcessMap, model: dict) -> None:
    docx.add_heading(process_map.name, 0)
    if process_map.description:
        docx.add_paragraph(process_map.description)

    docx.add_heading("Decisions", 1)
    for node in model["decisions"]:
        docx.add_paragraph(node.label or "Untitled decision", style="List Bullet")
    docx.add_heading("Data inputs", 1)
    for node in model["inputs"]:
        docx.add_paragraph(node.label or "Untitled input", style="List Bullet")

    for table, rules in model["tables"]:
        docx.add_heading(
            table.name or model["labels"].get(table.node_id, "Decision table"), 1
        )
        columns = table.columns or []
        word_table = docx.add_table(rows=1, cols=len(columns) + 1)
        header = word_table.rows[0]
        for index, column in enumerate(columns):
            header.cells[index].text = column.get("label", "")
        header.cells[len(columns)].text = table.output_name
        for rule in rules:
            row = word_table.add_row()
            for index, column in enumerate(columns):
                row.cells[index].text = rule.considerations.get(
                    column.get("id", ""), ""
                )
            suffix = " (exception)" if rule.is_exception else ""
            row.cells[len(columns)].text = f"{rule.conclusion}{suffix}"


async def to_word(
    db: AsyncSession,
    process_map: ProcessMap,
    *,
    include_diagram: bool = False,
    include_linked: bool = False,
) -> bytes:
    if process_map.artifact_type == "decision":
        docx = Document()
        _decision_word(docx, process_map, await _decision_model(db, process_map))
        out = io.BytesIO()
        docx.save(out)
        return out.getvalue()

    definitions = {
        definition.key: definition
        for definition in await properties_service.definitions(
            db, process_map.organization_id
        )
    }
    docx = Document()

    async def add_blueprint(target: ProcessMap, heading_level: int) -> None:
        document = await _document_model(db, target)
        docx.add_heading(document["name"], heading_level)
        if document["description"]:
            docx.add_paragraph(document["description"])
        _word_properties(docx, definitions, document["properties"], None)
        if document["documentation"]:
            docx.add_paragraph(document["documentation"])

        if include_diagram:
            png = await _diagram_png(db, target, numbering=True)
            docx.add_picture(io.BytesIO(png), width=Inches(6.5))

        for milestone in document["milestones"]:
            docx.add_heading(milestone["name"], heading_level + 1)
            if milestone["description"]:
                docx.add_paragraph(milestone["description"])
            _word_properties(docx, definitions, milestone["properties"], None)
            if milestone["documentation"]:
                docx.add_paragraph(milestone["documentation"])
            _word_activities(docx, definitions, milestone["activities"], heading_level + 2)

        if document["unassigned"]:
            docx.add_heading("Not in a milestone", heading_level + 1)
            _word_activities(docx, definitions, document["unassigned"], heading_level + 2)

    await add_blueprint(process_map, 0)

    if include_linked:
        for linked in await _linked_maps(db, process_map):
            docx.add_page_break()
            await add_blueprint(linked, 1)

    docx.add_heading("Glossary", 1)
    categories = _category_names(definitions.values())
    for term, used in await glossary_service.browse(db, process_map.organization_id):
        category = categories.get(term.category, term.category)
        line = docx.add_paragraph()
        run = line.add_run(f"{term.value}")
        run.bold = True
        line.add_run(f" ({category})")
        if term.description:
            line.add_run(f" — {term.description}")
        _ = used

    out = io.BytesIO()
    docx.save(out)
    return out.getvalue()


def _word_properties(docx, definitions, answers: dict, cycle_time) -> None:
    entries = [(key, value) for key, value in answers.items()]
    if not entries and cycle_time is None:
        return
    table = docx.add_table(rows=0, cols=2)
    for key, value in entries:
        definition = definitions.get(key)
        row = table.add_row()
        row.cells[0].text = definition.label if definition else key
        row.cells[1].text = _shown(definition, value)
    if cycle_time is not None:
        row = table.add_row()
        row.cells[0].text = "Cycle Time"
        row.cells[1].text = _minutes(cycle_time)


def _word_activities(docx, definitions, activities: list, level: int) -> None:
    def add(activity: dict, depth: int) -> None:
        heading = docx.add_heading(
            f"{activity['number']}. {activity['label']}"
            if activity["number"]
            else activity["label"],
            min(level + depth, 9),
        )
        _ = heading
        if activity["participant"]:
            paragraph = docx.add_paragraph()
            run = paragraph.add_run(f"Participant: {activity['participant']}")
            run.font.size = Pt(9)
        _word_properties(docx, definitions, activity["properties"], activity["cycle_time"])
        if activity["documentation"]:
            docx.add_paragraph(activity["documentation"])
        for note in activity["annotations"]:
            docx.add_paragraph(f"Note: {note}", style="Intense Quote")
        for child in activity["children"]:
            add(child, depth + 1)

    for activity in activities:
        add(activity, 0)


# ---------------------------------------------------------------------- PDF


class _Pdf(FPDF):
    def header(self) -> None:  # pragma: no cover - cosmetic
        pass


async def to_pdf(
    db: AsyncSession,
    process_map: ProcessMap,
    *,
    include_diagram: bool = False,
    include_linked: bool = False,
) -> bytes:
    """The documentation pack as a PDF.

    Built from the same read model as the Documentation view and the Word
    export — programmatically rather than through a browser engine, which is
    a deliberate deviation: content parity is what the export promises, and
    a headless renderer would be the deploy's heaviest dependency by far.
    """
    definitions = {
        definition.key: definition
        for definition in await properties_service.definitions(
            db, process_map.organization_id
        )
    }

    pdf = _Pdf()
    pdf.set_auto_page_break(True, margin=18)

    def title(text: str, size: int, style: str = "B") -> None:
        pdf.set_font("Helvetica", style, size)
        pdf.multi_cell(0, size * 0.55, text, new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)

    def body(text: str) -> None:
        pdf.set_font("Helvetica", "", 10)
        pdf.multi_cell(0, 5, text, new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)

    def properties_block(answers: dict, cycle_time=None) -> None:
        rows = list(answers.items())
        if not rows and cycle_time is None:
            return
        pdf.set_font("Helvetica", "", 9)
        for key, value in rows:
            definition = definitions.get(key)
            label = definition.label if definition else key
            pdf.multi_cell(0, 4.5, f"{label}: {_shown(definition, value)}", new_x="LMARGIN", new_y="NEXT")
        if cycle_time is not None:
            pdf.multi_cell(0, 4.5, f"Cycle Time: {_minutes(cycle_time)}", new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)

    async def add_blueprint(target: ProcessMap) -> None:
        document = await _document_model(db, target)
        pdf.add_page()
        title(document["name"], 18)
        if document["description"]:
            body(document["description"])
        properties_block(document["properties"])
        if document["documentation"]:
            body(document["documentation"])

        if include_diagram:
            png = await _diagram_png(db, target, numbering=True)
            pdf.image(io.BytesIO(png), w=pdf.epw)

        for milestone in document["milestones"]:
            title(milestone["name"], 14)
            if milestone["description"]:
                body(milestone["description"])
            properties_block(milestone["properties"])
            if milestone["documentation"]:
                body(milestone["documentation"])
            for activity, depth in _walk_flat(milestone["activities"]):
                _pdf_activity(pdf, title, body, properties_block, activity, depth)

        if document["unassigned"]:
            title("Not in a milestone", 14)
            for activity, depth in _walk_flat(document["unassigned"]):
                _pdf_activity(pdf, title, body, properties_block, activity, depth)

    await add_blueprint(process_map)
    if include_linked:
        for linked in await _linked_maps(db, process_map):
            await add_blueprint(linked)

    pdf.add_page()
    title("Glossary", 14)
    categories = _category_names(definitions.values())
    for term, _used in await glossary_service.browse(db, process_map.organization_id):
        category = categories.get(term.category, term.category)
        line = f"{term.value} ({category})"
        if term.description:
            line += f" — {term.description}"
        body(line)

    return bytes(pdf.output())


def _walk_flat(activities: list, depth: int = 0):
    for activity in activities:
        yield activity, depth
        yield from _walk_flat(activity["children"], depth + 1)


def _pdf_activity(pdf, title, body, properties_block, activity: dict, depth: int) -> None:
    name = (
        f"{activity['number']}. {activity['label']}"
        if activity["number"]
        else activity["label"]
    )
    indent = "    " * depth
    title(f"{indent}{name}", 11)
    if activity["participant"]:
        body(f"{indent}Participant: {activity['participant']}")
    properties_block(activity["properties"], activity["cycle_time"])
    if activity["documentation"]:
        body(f"{indent}{activity['documentation']}")
    for note in activity["annotations"]:
        body(f"{indent}Note: {note}")


# -------------------------------------------------------------------- Excel


async def to_excel(db: AsyncSession, process_map: ProcessMap) -> bytes:
    """One worksheet per property type, plus elements, glossary, annotations."""
    if process_map.artifact_type == "decision":
        model = await _decision_model(db, process_map)
        book = Workbook()
        sheet = book.active
        sheet.title = "Rules"
        sheet.append(["Decision", "Considerations", "Conclusion", "Exception"])
        for table, rules in model["tables"]:
            decision_name = table.name or model["labels"].get(table.node_id, "")
            for rule in rules:
                sheet.append(
                    [
                        decision_name,
                        "; ".join(
                            f"{column.get('label', '')}={rule.considerations.get(column.get('id', ''), '')}"
                            for column in (table.columns or [])
                        ),
                        rule.conclusion,
                        "yes" if rule.is_exception else "no",
                    ]
                )
        out = io.BytesIO()
        book.save(out)
        return out.getvalue()

    document = await _document_model(db, process_map)
    definitions = await properties_service.definitions(
        db, process_map.organization_id
    )

    book = Workbook()
    elements = book.active
    elements.title = "Elements"
    elements.append(["Number", "Activity", "Type", "Participant", "Milestone"])

    milestone_of: dict[str, str] = {}
    for milestone in document["milestones"]:
        for activity, _depth in _walk_flat(milestone["activities"]):
            milestone_of[str(activity["id"])] = milestone["name"]

    rows = list(_walk_activities(document))
    for activity, _depth in rows:
        elements.append(
            [
                activity["number"],
                activity["label"],
                activity["subtype"],
                activity["participant"] or "",
                milestone_of.get(str(activity["id"]), ""),
            ]
        )

    for definition in definitions:
        holders = [
            (activity, activity["properties"].get(definition.key))
            for activity, _depth in rows
            if activity["properties"].get(definition.key) not in (None, [])
        ]
        if not holders:
            continue
        sheet = book.create_sheet(definition.label[:31])
        sheet.append(["Number", "Activity", definition.label])
        for activity, value in holders:
            cell = (
                value
                if isinstance(value, (int, float)) and not isinstance(value, bool)
                else _shown(definition, value)
            )
            sheet.append([activity["number"], activity["label"], cell])

    glossary_sheet = book.create_sheet("Glossary")
    glossary_sheet.append(["Term", "Category", "Description", "Visibility", "Used"])
    label_of = _category_names(definitions)
    for term, used in await glossary_service.browse(db, process_map.organization_id):
        glossary_sheet.append(
            [
                term.value,
                label_of.get(term.category, term.category),
                term.description or "",
                term.visibility_status,
                used,
            ]
        )

    notes = book.create_sheet("Annotations")
    notes.append(["Activity", "Note"])
    for activity, _depth in rows:
        for note in activity["annotations"]:
            notes.append([activity["label"], note])

    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


# ---------------------------------------------------------------- print PDF


async def to_print_pdf(
    db: AsyncSession,
    process_map: ProcessMap,
    *,
    page_size: str = "A4",
    pages_wide: int = 1,
    numbering: bool = True,
    include_linked: bool = False,
) -> bytes:
    """The diagram, tiled across pages at the chosen width.

    ``pages_wide`` is the scale-across-pages slider: 1 shrinks to one page
    wide, 4 spreads the drawing over four. Tiling covers the whole rendered
    image, so nothing is clipped — the guarantee is arithmetic.
    """
    pdf = FPDF(unit="pt", format=page_size)
    pdf.set_auto_page_break(False)
    margin = 24

    async def add_map(target: ProcessMap) -> None:
        png = await _diagram_png(db, target, numbering=numbering)
        for tile, _row, _column in diagram_image.tile_pages(
            png, page_size, max(1, min(4, pages_wide))
        ):
            pdf.add_page()
            pdf.set_font("Helvetica", "", 8)
            pdf.text(margin, margin - 8, target.name)
            pdf.image(io.BytesIO(tile), x=margin, y=margin)

    await add_map(process_map)
    if include_linked:
        for linked in await _linked_maps(db, process_map):
            await add_map(linked)

    return bytes(pdf.output())


# -------------------------------------------------------------- inventories


async def space_inventory(
    db: AsyncSession, organization_id: uuid.UUID, space: Space, space_ids: set[uuid.UUID]
) -> bytes:
    """The whole-space artifact inventory, subspaces rolled up."""
    spaces = {
        row.id: row
        for row in await db.scalars(
            select(Space).where(Space.id.in_(space_ids))
        )
    }
    maps = list(
        await db.scalars(
            select(ProcessMap).where(ProcessMap.space_id.in_(space_ids))
        )
    )
    tag_names = await tags_service.tags_for(
        db, tags_service.MAP, [process_map.id for process_map in maps]
    )
    counts: dict[uuid.UUID, int] = {}
    if maps:
        activity_rows = await db.execute(
            select(Node.map_id, Node.id).where(
                Node.map_id.in_([process_map.id for process_map in maps]),
                Node.kind == node_kinds.ACTIVITY,
            )
        )
        for map_id, _node_id in activity_rows:
            counts[map_id] = counts.get(map_id, 0) + 1

    book = Workbook()
    sheet = book.active
    sheet.title = "Inventory"
    sheet.append(
        [
            "Artifact",
            "Name",
            "Space",
            "Status",
            "Published",
            "Activities",
            "Tags",
            "Updated",
        ]
    )
    for row in sorted(spaces.values(), key=lambda entry: entry.name.lower()):
        sheet.append(
            [
                "Space",
                row.name,
                spaces[row.parent_space_id].name
                if row.parent_space_id in spaces
                else "",
                "archived" if row.archived else "active",
                "",
                "",
                "",
                row.updated_at.date().isoformat() if row.updated_at else "",
            ]
        )
    for process_map in sorted(maps, key=lambda entry: entry.name.lower()):
        sheet.append(
            [
                "Blueprint",
                process_map.name,
                spaces[process_map.space_id].name
                if process_map.space_id in spaces
                else "",
                process_map.status,
                "yes" if process_map.published_snapshot_id else "no",
                counts.get(process_map.id, 0),
                ", ".join(tag_names.get(process_map.id, [])),
                process_map.updated_at.date().isoformat()
                if process_map.updated_at
                else "",
            ]
        )

    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


async def glossary_workbook(db: AsyncSession, organization_id: uuid.UUID) -> bytes:
    definitions = await properties_service.definitions(db, organization_id)
    label_of = _category_names(definitions)

    book = Workbook()
    sheet = book.active
    sheet.title = "Glossary"
    sheet.append(["Term", "Category", "Description", "Visibility", "Used"])
    for term, used in await glossary_service.browse(db, organization_id):
        sheet.append(
            [
                term.value,
                label_of.get(term.category, term.category),
                term.description or "",
                term.visibility_status,
                used,
            ]
        )

    out = io.BytesIO()
    book.save(out)
    return out.getvalue()
