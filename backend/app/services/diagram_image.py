"""Drawing a diagram to pixels, without a browser.

One renderer feeds both consumers: the PNG embedded in Word exports and the
tiles the print PDF spreads across pages. Deliberately simple cartography —
rounded boxes for work, diamonds for questions, circles for moments, straight
arrows for flow — because an export's job is to be read in a meeting, not to
re-implement the canvas.

Everything draws from stored geometry (positions, sizes, colours), so what
prints is what the editor laid out.
"""
import io
import math

from PIL import Image, ImageDraw, ImageFont

from app.models import node_kinds

PADDING = 60
NODE_W, NODE_H = 160, 64
EVENT_R = 26
FONT_SIZE = 13


def _font() -> ImageFont.ImageFont:
    return ImageFont.load_default(FONT_SIZE)


def _bounds(nodes) -> tuple[float, float, float, float]:
    xs, ys, x2s, y2s = [], [], [], []
    for node in nodes:
        width = node.width or NODE_W
        height = node.height or NODE_H
        xs.append(node.position_x)
        ys.append(node.position_y)
        x2s.append(node.position_x + width)
        y2s.append(node.position_y + height)
    if not xs:
        return 0, 0, 400, 200
    return min(xs), min(ys), max(x2s), max(y2s)


def _wrapped(draw: ImageDraw.ImageDraw, text: str, width: int, font) -> list[str]:
    words = (text or "").split()
    lines: list[str] = []
    current = ""
    for word in words:
        attempt = f"{current} {word}".strip()
        if draw.textlength(attempt, font=font) <= width or not current:
            current = attempt
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines[:3]


def render_png(
    nodes,
    edges,
    *,
    numbers: dict | None = None,
    scale: float = 1.0,
) -> bytes:
    """The diagram as a PNG. ``numbers`` maps node id -> the number to draw."""
    drawable = [
        node for node in nodes if node.kind != node_kinds.ANNOTATION
    ] or list(nodes)
    left, top, right, bottom = _bounds(drawable)
    width = int((right - left + 2 * PADDING) * scale)
    height = int((bottom - top + 2 * PADDING) * scale)
    width, height = max(width, 200), max(height, 120)

    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    font = _font()

    def sx(value: float) -> float:
        return (value - left + PADDING) * scale

    def sy(value: float) -> float:
        return (value - top + PADDING) * scale

    def center(node) -> tuple[float, float]:
        return (
            sx(node.position_x + (node.width or NODE_W) / 2),
            sy(node.position_y + (node.height or NODE_H) / 2),
        )

    positions = {node.id: node for node in drawable}

    # Flow first, elements on top.
    for edge in edges:
        source = positions.get(edge.source_node_id)
        target = positions.get(edge.target_node_id)
        if source is None or target is None:
            continue
        x1, y1 = center(source)
        x2, y2 = center(target)
        draw.line((x1, y1, x2, y2), fill="#495057", width=max(1, int(2 * scale)))
        angle = math.atan2(y2 - y1, x2 - x1)
        size = 8 * scale
        draw.polygon(
            [
                (x2, y2),
                (x2 - size * math.cos(angle - 0.45), y2 - size * math.sin(angle - 0.45)),
                (x2 - size * math.cos(angle + 0.45), y2 - size * math.sin(angle + 0.45)),
            ],
            fill="#495057",
        )

    for node in drawable:
        x = sx(node.position_x)
        y = sy(node.position_y)
        w = (node.width or NODE_W) * scale
        h = (node.height or NODE_H) * scale
        fill = node.color or "#ffffff"
        outline = "#343a40"

        if node.kind == node_kinds.GATEWAY:
            cx, cy = x + w / 2, y + h / 2
            half = min(w, h) / 2
            draw.polygon(
                [(cx, cy - half), (cx + half, cy), (cx, cy + half), (cx - half, cy)],
                fill=fill,
                outline=outline,
            )
        elif node.kind == node_kinds.EVENT:
            cx, cy = x + w / 2, y + h / 2
            r = EVENT_R * scale
            draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=fill, outline=outline)
        else:
            draw.rounded_rectangle(
                (x, y, x + w, y + h),
                radius=8 * scale,
                fill=fill,
                outline=outline,
                width=max(1, int(scale)),
            )

        label = node.label or ""
        if label:
            lines = _wrapped(draw, label, int(w - 12 * scale), font)
            text_y = y + h / 2 - (len(lines) * (FONT_SIZE + 2)) / 2
            for line in lines:
                text_w = draw.textlength(line, font=font)
                draw.text(
                    (x + w / 2 - text_w / 2, text_y), line, fill="#212529", font=font
                )
                text_y += FONT_SIZE + 2

        if numbers and node.id in numbers:
            draw.text((x + 4, y + 2), str(numbers[node.id]), fill="#1971c2", font=font)

    out = io.BytesIO()
    image.save(out, format="PNG")
    return out.getvalue()


#: Printable areas in points at 72dpi, portrait.
PAGE_SIZES = {
    "A4": (595, 842),
    "A3": (842, 1191),
    "Letter": (612, 792),
}


def tile_pages(
    png: bytes, page_size: str, pages_wide: int
) -> list[tuple[bytes, int, int]]:
    """Slice one big image into page tiles: (png bytes, row, column).

    The image is scaled so its width spans exactly ``pages_wide`` printable
    widths, and however many rows that implies. Tiles cover the whole image —
    the no-clipped-elements guarantee is arithmetic, not hope.
    """
    page_w, page_h = PAGE_SIZES.get(page_size, PAGE_SIZES["A4"])
    margin = 24
    printable_w = (page_w - 2 * margin) * pages_wide
    printable_h = page_h - 2 * margin

    image = Image.open(io.BytesIO(png))
    scale = printable_w / image.width
    scaled = image.resize(
        (max(1, int(image.width * scale)), max(1, int(image.height * scale)))
    )

    tile_w = (page_w - 2 * margin)
    rows = max(1, math.ceil(scaled.height / printable_h))
    tiles: list[tuple[bytes, int, int]] = []
    for row in range(rows):
        for column in range(pages_wide):
            box = (
                int(column * tile_w),
                int(row * printable_h),
                int(min((column + 1) * tile_w, scaled.width)),
                int(min((row + 1) * printable_h, scaled.height)),
            )
            if box[0] >= box[2] or box[1] >= box[3]:
                continue
            tile = scaled.crop(box)
            out = io.BytesIO()
            tile.save(out, format="PNG")
            tiles.append((out.getvalue(), row, column))
    return tiles
