#!/usr/bin/env python3
"""Build the formal Enterprise Capability Operating System reference architecture.

The Markdown source remains the content authority. This script renders three
repo-local diagrams and creates a styled DOCX with deterministic table geometry,
real Word numbering, hyperlinks, bookmarks, headers, footers, and image alt text.
"""

from __future__ import annotations

import re
import textwrap
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches, Pt, RGBColor


REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE = REPO_ROOT / "docs" / "enterprise-capability-operating-system-reference-architecture.md"
OUTPUT = REPO_ROOT / "docs" / "enterprise-capability-operating-system-reference-architecture.docx"
ASSET_DIR = REPO_ROOT / "docs" / "assets" / "enterprise-capability-operating-system"

NAVY = "0B2545"
BLUE = "2E74B5"
DARK_BLUE = "1F4D78"
INK = "1F2937"
MUTED = "667085"
LIGHT_GRAY = "F2F4F7"
CALLOUT = "F4F6F9"
RULE = "D0D5DD"
WHITE = "FFFFFF"
GREEN = "176B55"
LIGHT_GREEN = "E9F5F0"
GOLD = "9A6700"
LIGHT_GOLD = "FFF7DF"
LIGHT_BLUE = "EAF2F8"
RED = "9B1C1C"

CONTENT_WIDTH_DXA = 9360
TABLE_INDENT_DXA = 120
CELL_MARGINS = {"top": 100, "bottom": 100, "start": 120, "end": 120}


@dataclass
class Block:
    kind: str
    value: object
    meta: object | None = None


def _font_path(bold: bool = False, mono: bool = False) -> str:
    candidates = []
    if mono:
        candidates = [r"C:\Windows\Fonts\consola.ttf", r"C:\Windows\Fonts\cour.ttf"]
    elif bold:
        candidates = [r"C:\Windows\Fonts\calibrib.ttf", r"C:\Windows\Fonts\arialbd.ttf"]
    else:
        candidates = [r"C:\Windows\Fonts\calibri.ttf", r"C:\Windows\Fonts\arial.ttf"]
    for candidate in candidates:
        if Path(candidate).exists():
            return candidate
    raise FileNotFoundError("No suitable Windows font found")


def _pil_font(size: int, bold: bool = False, mono: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(_font_path(bold=bold, mono=mono), size=size)


def _wrap(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, width: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        trial = word if not current else f"{current} {word}"
        if draw.textbbox((0, 0), trial, font=font)[2] <= width:
            current = trial
        else:
            if current:
                lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines or [""]


def _centered_text(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    title: str,
    body: str = "",
    title_color: str = NAVY,
    body_color: str = INK,
    title_size: int = 36,
    body_size: int = 25,
) -> None:
    x1, y1, x2, y2 = box
    width = x2 - x1 - 50
    title_font = _pil_font(title_size, bold=True)
    body_font = _pil_font(body_size)
    title_lines = _wrap(draw, title, title_font, width)
    body_lines: list[str] = []
    for segment in body.split("\n") if body else []:
        body_lines.extend(_wrap(draw, segment, body_font, width))
    title_h = len(title_lines) * int(title_size * 1.15)
    body_h = len(body_lines) * int(body_size * 1.25)
    gap = 16 if body_lines else 0
    y = y1 + ((y2 - y1) - title_h - body_h - gap) // 2
    for line in title_lines:
        bbox = draw.textbbox((0, 0), line, font=title_font)
        draw.text(((x1 + x2 - (bbox[2] - bbox[0])) / 2, y), line, font=title_font, fill=f"#{title_color}")
        y += int(title_size * 1.15)
    y += gap
    for line in body_lines:
        bbox = draw.textbbox((0, 0), line, font=body_font)
        draw.text(((x1 + x2 - (bbox[2] - bbox[0])) / 2, y), line, font=body_font, fill=f"#{body_color}")
        y += int(body_size * 1.25)


def _rounded_box(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    fill: str,
    outline: str = BLUE,
    width: int = 4,
    radius: int = 22,
) -> None:
    draw.rounded_rectangle(box, radius=radius, fill=f"#{fill}", outline=f"#{outline}", width=width)


def _down_arrow(draw: ImageDraw.ImageDraw, x: int, y1: int, y2: int, color: str = BLUE, width: int = 5) -> None:
    draw.line((x, y1, x, y2 - 16), fill=f"#{color}", width=width)
    draw.polygon([(x - 13, y2 - 22), (x + 13, y2 - 22), (x, y2)], fill=f"#{color}")


def draw_reference_architecture(path: Path) -> None:
    image = Image.new("RGB", (1500, 1900), f"#{WHITE}")
    draw = ImageDraw.Draw(image)
    title_font = _pil_font(34, bold=True)
    label_font = _pil_font(24, bold=True)
    small = _pil_font(22)
    draw.text((100, 55), "AUTHORITY DOWN", font=title_font, fill=f"#{BLUE}")
    draw.text((1085, 55), "EVIDENCE UP", font=title_font, fill=f"#{GOLD}")
    boxes = [
        ((240, 115, 1130, 315), LIGHT_BLUE, "CAPABILITY AUTHORITY", "Gherkin | contracts | obligations | promised experiences | evidence requirements | interface intent"),
        ((240, 365, 1130, 575), NAVY, "SDA CONTROL PLANE", "canonical authority | compatibility | policy | signatures | provider requirements | projection | release admission"),
        ((240, 625, 1130, 785), LIGHT_GRAY, "INTERFACE PROFILES", "HTTP / RPC | message / event | MCP / agent | CLI / SDK / UI"),
        ((240, 835, 1130, 1055), LIGHT_BLUE, "SDA EXECUTION PLANE", "identity / tenancy | idempotency | durable orchestration | provider resolution | outcome admission | policy"),
        ((240, 1105, 1130, 1315), LIGHT_GRAY, "PROVIDER ECOSYSTEM", "Python AI | Java streaming | C# enterprise | Node interfaces | Go operators | data / queues / SaaS"),
        ((240, 1365, 1130, 1565), LIGHT_GREEN, "KUBERNETES", "scheduling | placement | replicas | health | autoscaling | networking | resource lifecycle | readiness"),
        ((240, 1615, 1130, 1805), LIGHT_GOLD, "EVIDENCE SPINE", "provider testimony -> candidate outcome -> admitted outcome -> obligation evaluation -> experience realization"),
    ]
    for index, (box, fill, title, body) in enumerate(boxes):
        outline = BLUE if fill != LIGHT_GOLD else GOLD
        _rounded_box(draw, box, fill, outline)
        _centered_text(
            draw,
            box,
            title,
            body,
            title_color=WHITE if fill == NAVY else (GOLD if fill == LIGHT_GOLD else NAVY),
            body_color=WHITE if fill == NAVY else INK,
            title_size=35,
            body_size=24,
        )
        if index < len(boxes) - 1:
            _down_arrow(draw, 685, box[3] + 4, boxes[index + 1][0][1] - 4)
    draw.line((1255, 1710, 1255, 185), fill=f"#{GOLD}", width=8)
    draw.polygon([(1237, 210), (1273, 210), (1255, 175)], fill=f"#{GOLD}")
    labels = [
        (1570, "physical status"),
        (1310, "provider testimony"),
        (1060, "candidate outcome"),
        (800, "outcome admission"),
        (540, "obligation evaluation"),
        (300, "experience realized"),
    ]
    for y, text in labels:
        draw.rounded_rectangle((1170, y - 28, 1435, y + 30), radius=12, fill=f"#{WHITE}", outline=f"#{GOLD}", width=2)
        bbox = draw.textbbox((0, 0), text, font=small)
        draw.text((1303 - (bbox[2] - bbox[0]) / 2, y - 18), text, font=small, fill=f"#{GOLD}")
    image.save(path, dpi=(240, 240), optimize=True)


def draw_semantic_stack(path: Path) -> None:
    image = Image.new("RGB", (1500, 1120), f"#{WHITE}")
    draw = ImageDraw.Draw(image)
    title = _pil_font(32, bold=True)
    row_title = _pil_font(28, bold=True)
    row_body = _pil_font(24)
    draw.text((120, 45), "DOWNWARD: AUTHORITY AND ADMISSION", font=title, fill=f"#{BLUE}")
    draw.text((870, 45), "UPWARD: EVIDENCE AND CLOSURE", font=title, fill=f"#{GOLD}")
    rows = [
        ("WHY", "Promised experience", "Experience realized"),
        ("WHAT", "Capability / obligation", "Obligation evaluation"),
        ("RESPONSIBILITY", "Scenario / event", "Outcome admission"),
        ("HOW", "Admitted platform mechanic", "Provider testimony"),
        ("WHERE", "Provider + Kubernetes", "Kubernetes status"),
        ("PHYSICS", "CPU / GPU / network / storage", "Physical evidence"),
    ]
    top = 135
    height = 135
    for index, (level, authority, evidence) in enumerate(rows):
        y1 = top + index * 155
        y2 = y1 + height
        _rounded_box(draw, (110, y1, 725, y2), LIGHT_BLUE if index < 3 else LIGHT_GRAY, BLUE, width=3, radius=16)
        _rounded_box(draw, (775, y1, 1390, y2), LIGHT_GOLD if index < 3 else LIGHT_GREEN, GOLD, width=3, radius=16)
        draw.text((140, y1 + 20), level, font=row_title, fill=f"#{NAVY}")
        draw.text((140, y1 + 68), authority, font=row_body, fill=f"#{INK}")
        bbox = draw.textbbox((0, 0), evidence, font=row_body)
        draw.text((1360 - (bbox[2] - bbox[0]), y1 + 50), evidence, font=row_body, fill=f"#{INK}")
        if index < len(rows) - 1:
            _down_arrow(draw, 700, y2 + 4, y2 + 18, BLUE, 4)
            draw.line((800, y2 + 18, 800, y2 + 4), fill=f"#{GOLD}", width=4)
            draw.polygon([(789, y2 + 14), (811, y2 + 14), (800, y2 - 1)], fill=f"#{GOLD}")
    image.save(path, dpi=(240, 240), optimize=True)


def draw_promotion_law(path: Path) -> None:
    image = Image.new("RGB", (1500, 1650), f"#{WHITE}")
    draw = ImageDraw.Draw(image)
    heading = _pil_font(34, bold=True)
    body = _pil_font(27, bold=True)
    small = _pil_font(22)
    draw.text((115, 45), "PROMOTION LAW", font=heading, fill=f"#{NAVY}")
    draw.text((1035, 52), "NO STEP MAY BE SKIPPED", font=_pil_font(25, bold=True), fill=f"#{RED}")
    steps = [
        ("1", "Intent", LIGHT_BLUE, BLUE),
        ("2", "Capability authority", LIGHT_BLUE, BLUE),
        ("3", "Scenario responsibility", LIGHT_BLUE, BLUE),
        ("4", "Admitted execution request", LIGHT_GRAY, BLUE),
        ("5", "Authorized provider binding", LIGHT_GRAY, BLUE),
        ("6", "Physical execution", LIGHT_GREEN, GREEN),
        ("7", "Provider testimony", LIGHT_GOLD, GOLD),
        ("8", "Candidate outcome", LIGHT_GOLD, GOLD),
        ("9", "Outcome admission", LIGHT_GOLD, GOLD),
        ("10", "Obligation evaluation", LIGHT_GOLD, GOLD),
        ("11", "Experience realization", LIGHT_GOLD, GOLD),
    ]
    x1, x2 = 260, 1240
    y = 125
    box_h = 105
    gap = 30
    for index, (number, label, fill, outline) in enumerate(steps):
        box = (x1, y, x2, y + box_h)
        _rounded_box(draw, box, fill, outline, width=4, radius=18)
        draw.ellipse((150, y + 22, 220, y + 92), fill=f"#{outline}")
        nb = draw.textbbox((0, 0), number, font=body)
        draw.text((185 - (nb[2] - nb[0]) / 2, y + 40), number, font=body, fill=f"#{WHITE}")
        lb = draw.textbbox((0, 0), label, font=body)
        draw.text(((x1 + x2 - (lb[2] - lb[0])) / 2, y + 32), label, font=body, fill=f"#{NAVY}")
        if index < len(steps) - 1:
            _down_arrow(draw, 750, y + box_h + 3, y + box_h + gap - 2, outline, 4)
        y += box_h + gap
    draw.text((118, 1585), "Every edge records identities, digests, policy, disposition, and evidence.", font=small, fill=f"#{MUTED}")
    image.save(path, dpi=(240, 240), optimize=True)


def generate_diagrams() -> None:
    ASSET_DIR.mkdir(parents=True, exist_ok=True)
    draw_reference_architecture(ASSET_DIR / "reference-architecture.png")
    draw_semantic_stack(ASSET_DIR / "semantic-stack.png")
    draw_promotion_law(ASSET_DIR / "evidence-promotion-law.png")


def parse_markdown(text: str) -> list[Block]:
    lines = text.splitlines()
    blocks: list[Block] = []
    i = 0
    paragraph: list[str] = []

    def flush() -> None:
        nonlocal paragraph
        if paragraph:
            blocks.append(Block("paragraph", " ".join(line.strip() for line in paragraph)))
            paragraph = []

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if stripped.startswith("```"):
            flush()
            lang = stripped[3:].strip()
            code: list[str] = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            blocks.append(Block("code", "\n".join(code), lang))
        elif stripped.startswith("#"):
            flush()
            match = re.match(r"^(#{1,6})\s+(.*)$", stripped)
            if match:
                blocks.append(Block("heading", match.group(2), len(match.group(1))))
        elif stripped == "---":
            flush()
            blocks.append(Block("rule", ""))
        elif stripped.startswith("!["):
            flush()
            match = re.match(r"!\[(.*?)\]\((.*?)\)", stripped)
            if match:
                blocks.append(Block("image", match.group(2), match.group(1)))
        elif stripped.startswith(">"):
            flush()
            quote: list[str] = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(lines[i].strip()[1:].strip())
                i += 1
            blocks.append(Block("callout", " ".join(quote)))
            i -= 1
        elif stripped.startswith("|") and i + 1 < len(lines) and re.match(r"^\s*\|?\s*:?-{3,}", lines[i + 1]):
            flush()
            table_lines = [line]
            i += 1
            while i < len(lines) and lines[i].strip().startswith("|"):
                table_lines.append(lines[i])
                i += 1
            rows: list[list[str]] = []
            for idx, table_line in enumerate(table_lines):
                if idx == 1:
                    continue
                cells = [cell.strip() for cell in table_line.strip().strip("|").split("|")]
                rows.append(cells)
            blocks.append(Block("table", rows))
            i -= 1
        elif re.match(r"^[-*]\s+", stripped):
            flush()
            blocks.append(Block("bullet", re.sub(r"^[-*]\s+", "", stripped)))
        elif re.match(r"^\d+\.\s+", stripped):
            flush()
            match = re.match(r"^(\d+)\.\s+(.*)$", stripped)
            if match:
                blocks.append(Block("number", match.group(2), int(match.group(1))))
        elif not stripped:
            flush()
        else:
            paragraph.append(line)
        i += 1
    flush()
    return blocks


def set_run_font(run, name: str = "Calibri", size: float | None = None, color: str | None = None, bold: bool | None = None, italic: bool | None = None) -> None:
    run.font.name = name
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    rfonts.set(qn("w:ascii"), name)
    rfonts.set(qn("w:hAnsi"), name)
    rfonts.set(qn("w:eastAsia"), name)
    if size is not None:
        run.font.size = Pt(size)
    if color is not None:
        run.font.color.rgb = RGBColor.from_string(color)
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic


def add_hyperlink(paragraph, text: str, url: str, color: str = BLUE, underline: bool = True):
    part = paragraph.part
    rel_id = part.relate_to(url, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", is_external=True)
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("r:id"), rel_id)
    run = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    rfonts = OxmlElement("w:rFonts")
    rfonts.set(qn("w:ascii"), "Calibri")
    rfonts.set(qn("w:hAnsi"), "Calibri")
    rpr.append(rfonts)
    c = OxmlElement("w:color")
    c.set(qn("w:val"), color)
    rpr.append(c)
    if underline:
        u = OxmlElement("w:u")
        u.set(qn("w:val"), "single")
        rpr.append(u)
    run.append(rpr)
    t = OxmlElement("w:t")
    t.text = text
    run.append(t)
    hyperlink.append(run)
    paragraph._p.append(hyperlink)
    return hyperlink


def add_internal_hyperlink(paragraph, text: str, anchor: str):
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("w:anchor"), anchor)
    hyperlink.set(qn("w:history"), "1")
    run = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    c = OxmlElement("w:color")
    c.set(qn("w:val"), BLUE)
    rpr.append(c)
    u = OxmlElement("w:u")
    u.set(qn("w:val"), "none")
    rpr.append(u)
    run.append(rpr)
    t = OxmlElement("w:t")
    t.text = text
    run.append(t)
    hyperlink.append(run)
    paragraph._p.append(hyperlink)
    return hyperlink


INLINE_PATTERN = re.compile(r"(\[[^\]]+\]\([^\)]+\)|\*\*[^*]+\*\*|`[^`]+`)")


def add_inline(paragraph, text: str, *, size: float | None = None, color: str = INK) -> None:
    position = 0
    for match in INLINE_PATTERN.finditer(text):
        if match.start() > position:
            run = paragraph.add_run(text[position:match.start()])
            set_run_font(run, size=size, color=color)
        token = match.group(0)
        link_match = re.match(r"\[([^\]]+)\]\(([^\)]+)\)", token)
        if link_match:
            add_hyperlink(paragraph, link_match.group(1), link_match.group(2))
        elif token.startswith("**"):
            run = paragraph.add_run(token[2:-2])
            set_run_font(run, size=size, color=color, bold=True)
        else:
            run = paragraph.add_run(token[1:-1])
            set_run_font(run, name="Consolas", size=(size or 11) - 0.5, color=DARK_BLUE)
            shade = OxmlElement("w:shd")
            shade.set(qn("w:fill"), LIGHT_GRAY)
            run._element.get_or_add_rPr().append(shade)
        position = match.end()
    if position < len(text):
        run = paragraph.add_run(text[position:])
        set_run_font(run, size=size, color=color)


def set_cell_margins(cell, **kwargs: int) -> None:
    tc = cell._tc
    tc_pr = tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for margin in ("top", "start", "bottom", "end"):
        if margin in kwargs:
            node = tc_mar.find(qn(f"w:{margin}"))
            if node is None:
                node = OxmlElement(f"w:{margin}")
                tc_mar.append(node)
            node.set(qn("w:w"), str(kwargs[margin]))
            node.set(qn("w:type"), "dxa")


def set_cell_width(cell, width_dxa: int) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.find(qn("w:tcW"))
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    tc_w.set(qn("w:w"), str(width_dxa))
    tc_w.set(qn("w:type"), "dxa")


def table_widths(rows: list[list[str]]) -> list[int]:
    columns = max(len(row) for row in rows)
    max_lengths = []
    for col in range(columns):
        length = max((len(re.sub(r"[`*]", "", row[col])) if col < len(row) else 0) for row in rows)
        max_lengths.append(max(8, min(length, 44)))
    if columns == 2:
        first_ratio = min(0.38, max(0.23, max_lengths[0] / max(1, sum(max_lengths))))
        first = int(CONTENT_WIDTH_DXA * first_ratio)
        return [first, CONTENT_WIDTH_DXA - first]
    if columns == 3:
        total = sum(max_lengths)
        raw = [max(1500, int(CONTENT_WIDTH_DXA * value / total)) for value in max_lengths]
    else:
        total = sum(max_lengths)
        raw = [max(1050, int(CONTENT_WIDTH_DXA * value / total)) for value in max_lengths]
    difference = CONTENT_WIDTH_DXA - sum(raw)
    raw[-1] += difference
    if raw[-1] < 900:
        deficit = 900 - raw[-1]
        donor = max(range(len(raw) - 1), key=lambda idx: raw[idx])
        raw[donor] -= deficit
        raw[-1] = 900
    return raw


def apply_table_geometry(table, widths: list[int]) -> None:
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    table.autofit = False
    tbl_pr = table._tbl.tblPr
    tbl_w = tbl_pr.find(qn("w:tblW"))
    if tbl_w is None:
        tbl_w = OxmlElement("w:tblW")
        tbl_pr.append(tbl_w)
    tbl_w.set(qn("w:w"), str(CONTENT_WIDTH_DXA))
    tbl_w.set(qn("w:type"), "dxa")
    tbl_ind = tbl_pr.find(qn("w:tblInd"))
    if tbl_ind is None:
        tbl_ind = OxmlElement("w:tblInd")
        tbl_pr.append(tbl_ind)
    tbl_ind.set(qn("w:w"), str(TABLE_INDENT_DXA))
    tbl_ind.set(qn("w:type"), "dxa")
    layout = tbl_pr.find(qn("w:tblLayout"))
    if layout is None:
        layout = OxmlElement("w:tblLayout")
        tbl_pr.append(layout)
    layout.set(qn("w:type"), "fixed")
    grid = table._tbl.tblGrid
    for child in list(grid):
        grid.remove(child)
    for width in widths:
        col = OxmlElement("w:gridCol")
        col.set(qn("w:w"), str(width))
        grid.append(col)
    for row in table.rows:
        for index, cell in enumerate(row.cells):
            set_cell_width(cell, widths[index])
            set_cell_margins(cell, **CELL_MARGINS)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER


def set_table_borders(table, color: str = RULE, size: str = "4") -> None:
    tbl_pr = table._tbl.tblPr
    borders = tbl_pr.first_child_found_in("w:tblBorders")
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tbl_pr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        tag = borders.find(qn(f"w:{edge}"))
        if tag is None:
            tag = OxmlElement(f"w:{edge}")
            borders.append(tag)
        tag.set(qn("w:val"), "single")
        tag.set(qn("w:sz"), size)
        tag.set(qn("w:space"), "0")
        tag.set(qn("w:color"), color)


def shade_cell(cell, fill: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)


def mark_header_row(row) -> None:
    tr_pr = row._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    tr_pr.append(header)


def prevent_row_split(row) -> None:
    tr_pr = row._tr.get_or_add_trPr()
    cant_split = tr_pr.find(qn("w:cantSplit"))
    if cant_split is None:
        cant_split = OxmlElement("w:cantSplit")
        tr_pr.append(cant_split)
    cant_split.set(qn("w:val"), "true")


def add_table(doc: Document, rows: list[list[str]]) -> None:
    if not rows:
        return
    columns = max(len(row) for row in rows)
    table = doc.add_table(rows=len(rows), cols=columns)
    widths = table_widths(rows)
    apply_table_geometry(table, widths)
    set_table_borders(table)
    mark_header_row(table.rows[0])
    for row_index, source_row in enumerate(rows):
        prevent_row_split(table.rows[row_index])
        for col_index, cell in enumerate(table.rows[row_index].cells):
            cell.text = ""
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.paragraph_format.line_spacing = 1.05
            text = source_row[col_index] if col_index < len(source_row) else ""
            add_inline(paragraph, text, size=9.2, color=INK)
            if row_index == 0:
                shade_cell(cell, LIGHT_GRAY)
                for run in paragraph.runs:
                    run.bold = True
                    set_run_font(run, size=9.2, color=NAVY, bold=True)
            elif col_index > 0 and len(text) < 16 and not re.search(r"\s", text.strip()):
                paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_before = Pt(0)
    spacer.paragraph_format.space_after = Pt(2)


def paragraph_shading(paragraph, fill: str, left_border: str | None = None) -> None:
    ppr = paragraph._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    ppr.append(shd)
    if left_border:
        p_bdr = ppr.find(qn("w:pBdr"))
        if p_bdr is None:
            p_bdr = OxmlElement("w:pBdr")
            ppr.append(p_bdr)
        left = OxmlElement("w:left")
        left.set(qn("w:val"), "single")
        left.set(qn("w:sz"), "18")
        left.set(qn("w:space"), "8")
        left.set(qn("w:color"), left_border)
        p_bdr.append(left)


def add_callout(doc: Document, text: str) -> None:
    paragraph = doc.add_paragraph(style="Callout")
    paragraph_shading(paragraph, CALLOUT, BLUE)
    add_inline(paragraph, text, color=NAVY)


def add_bookmark(paragraph, name: str, bookmark_id: int) -> None:
    start = OxmlElement("w:bookmarkStart")
    start.set(qn("w:id"), str(bookmark_id))
    start.set(qn("w:name"), name)
    end = OxmlElement("w:bookmarkEnd")
    end.set(qn("w:id"), str(bookmark_id))
    paragraph._p.insert(0, start)
    paragraph._p.append(end)


def add_page_field(paragraph) -> None:
    paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = paragraph.add_run()
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = " PAGE "
    fld_sep = OxmlElement("w:fldChar")
    fld_sep.set(qn("w:fldCharType"), "separate")
    text = OxmlElement("w:t")
    text.text = "1"
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run._r.extend([fld_begin, instr, fld_sep, text, fld_end])
    set_run_font(run, size=9, color=MUTED)


def add_numbering(doc: Document) -> tuple[int, int]:
    numbering = doc.part.numbering_part.element
    abstract_ids = [int(el.get(qn("w:abstractNumId"))) for el in numbering.findall(qn("w:abstractNum"))]
    num_ids = [int(el.get(qn("w:numId"))) for el in numbering.findall(qn("w:num"))]
    next_abstract = max(abstract_ids or [0]) + 1
    next_num = max(num_ids or [0]) + 1

    def create(abstract_id: int, num_id: int, fmt: str, text: str, font: str | None = None) -> None:
        abstract = OxmlElement("w:abstractNum")
        abstract.set(qn("w:abstractNumId"), str(abstract_id))
        multi = OxmlElement("w:multiLevelType")
        multi.set(qn("w:val"), "singleLevel")
        abstract.append(multi)
        lvl = OxmlElement("w:lvl")
        lvl.set(qn("w:ilvl"), "0")
        start = OxmlElement("w:start")
        start.set(qn("w:val"), "1")
        lvl.append(start)
        num_fmt = OxmlElement("w:numFmt")
        num_fmt.set(qn("w:val"), fmt)
        lvl.append(num_fmt)
        lvl_text = OxmlElement("w:lvlText")
        lvl_text.set(qn("w:val"), text)
        lvl.append(lvl_text)
        suff = OxmlElement("w:suff")
        suff.set(qn("w:val"), "tab")
        lvl.append(suff)
        ppr = OxmlElement("w:pPr")
        tabs = OxmlElement("w:tabs")
        tab = OxmlElement("w:tab")
        tab.set(qn("w:val"), "num")
        tab.set(qn("w:pos"), "720")
        tabs.append(tab)
        ppr.append(tabs)
        ind = OxmlElement("w:ind")
        ind.set(qn("w:left"), "720")
        ind.set(qn("w:hanging"), "360")
        ppr.append(ind)
        spacing = OxmlElement("w:spacing")
        spacing.set(qn("w:after"), "160")
        spacing.set(qn("w:line"), "280")
        spacing.set(qn("w:lineRule"), "auto")
        ppr.append(spacing)
        lvl.append(ppr)
        if font:
            rpr = OxmlElement("w:rPr")
            rfonts = OxmlElement("w:rFonts")
            rfonts.set(qn("w:ascii"), font)
            rfonts.set(qn("w:hAnsi"), font)
            rpr.append(rfonts)
            lvl.append(rpr)
        abstract.append(lvl)
        numbering.append(abstract)
        num = OxmlElement("w:num")
        num.set(qn("w:numId"), str(num_id))
        abstract_ref = OxmlElement("w:abstractNumId")
        abstract_ref.set(qn("w:val"), str(abstract_id))
        num.append(abstract_ref)
        numbering.append(num)

    create(next_abstract, next_num, "bullet", "•", "Calibri")
    create(next_abstract + 1, next_num + 1, "decimal", "%1.")
    return next_num, next_num + 1


def apply_num(paragraph, num_id: int) -> None:
    ppr = paragraph._p.get_or_add_pPr()
    num_pr = ppr.find(qn("w:numPr"))
    if num_pr is None:
        num_pr = OxmlElement("w:numPr")
        ppr.append(num_pr)
    ilvl = OxmlElement("w:ilvl")
    ilvl.set(qn("w:val"), "0")
    num = OxmlElement("w:numId")
    num.set(qn("w:val"), str(num_id))
    num_pr.extend([ilvl, num])


def restart_numbering(doc: Document, template_num_id: int, start_at: int = 1) -> int:
    numbering = doc.part.numbering_part.element
    template = next(
        element
        for element in numbering.findall(qn("w:num"))
        if int(element.get(qn("w:numId"))) == template_num_id
    )
    abstract_id = template.find(qn("w:abstractNumId")).get(qn("w:val"))
    next_num_id = max(
        [int(element.get(qn("w:numId"))) for element in numbering.findall(qn("w:num"))] or [0]
    ) + 1
    num = OxmlElement("w:num")
    num.set(qn("w:numId"), str(next_num_id))
    abstract_ref = OxmlElement("w:abstractNumId")
    abstract_ref.set(qn("w:val"), abstract_id)
    num.append(abstract_ref)
    override = OxmlElement("w:lvlOverride")
    override.set(qn("w:ilvl"), "0")
    start = OxmlElement("w:startOverride")
    start.set(qn("w:val"), str(start_at))
    override.append(start)
    num.append(override)
    numbering.append(num)
    return next_num_id


def add_alt_text(picture_run, title: str, description: str) -> None:
    doc_prs = picture_run._element.xpath(".//wp:docPr")
    if doc_prs:
        doc_prs[0].set("title", title)
        doc_prs[0].set("descr", description)


def configure_styles(doc: Document) -> None:
    styles = doc.styles
    normal = styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    normal.font.color.rgb = RGBColor.from_string(INK)
    normal._element.rPr.rFonts.set(qn("w:ascii"), "Calibri")
    normal._element.rPr.rFonts.set(qn("w:hAnsi"), "Calibri")
    normal.paragraph_format.space_before = Pt(0)
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.line_spacing = 1.10
    for style_name, size, color, before, after in (
        ("Heading 1", 16, BLUE, 16, 8),
        ("Heading 2", 13, BLUE, 12, 6),
        ("Heading 3", 12, DARK_BLUE, 8, 4),
    ):
        style = styles[style_name]
        style.font.name = "Calibri"
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = RGBColor.from_string(color)
        style._element.rPr.rFonts.set(qn("w:ascii"), "Calibri")
        style._element.rPr.rFonts.set(qn("w:hAnsi"), "Calibri")
        style.paragraph_format.space_before = Pt(before)
        style.paragraph_format.space_after = Pt(after)
        style.paragraph_format.keep_with_next = True
        style.paragraph_format.keep_together = True
    caption = styles["Caption"]
    caption.font.name = "Calibri"
    caption.font.size = Pt(9)
    caption.font.italic = True
    caption.font.color.rgb = RGBColor.from_string(MUTED)
    caption.paragraph_format.space_before = Pt(4)
    caption.paragraph_format.space_after = Pt(10)
    caption.paragraph_format.keep_together = True
    if "Callout" not in styles:
        callout = styles.add_style("Callout", 1)
    else:
        callout = styles["Callout"]
    callout.font.name = "Calibri"
    callout.font.size = Pt(11)
    callout.font.color.rgb = RGBColor.from_string(NAVY)
    callout.paragraph_format.left_indent = Inches(0.16)
    callout.paragraph_format.right_indent = Inches(0.10)
    callout.paragraph_format.space_before = Pt(8)
    callout.paragraph_format.space_after = Pt(10)
    callout.paragraph_format.line_spacing = 1.12


def configure_document(doc: Document) -> None:
    section = doc.sections[0]
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.top_margin = Inches(1)
    section.bottom_margin = Inches(1)
    section.left_margin = Inches(1)
    section.right_margin = Inches(1)
    section.header_distance = Inches(0.492)
    section.footer_distance = Inches(0.492)
    section.different_first_page_header_footer = True
    header = section.header
    p = header.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p.paragraph_format.space_after = Pt(0)
    r = p.add_run("ENTERPRISE CAPABILITY OPERATING SYSTEM")
    set_run_font(r, size=8.5, color=MUTED, bold=True)
    r = p.add_run("   |   REFERENCE ARCHITECTURE v0.1")
    set_run_font(r, size=8.5, color=MUTED)
    first_header = section.first_page_header
    first_header.paragraphs[0].text = ""
    footer = section.footer
    p = footer.paragraphs[0]
    p.paragraph_format.space_before = Pt(0)
    p.add_run("Scenario-Driven Architecture  |  2026-08-10")
    set_run_font(p.runs[0], size=8.5, color=MUTED)
    tab_stops = p.paragraph_format.tab_stops
    tab_stops.add_tab_stop(Inches(6.2))
    p.add_run("\t")
    add_page_field(p)
    first_footer = section.first_page_footer
    first_footer.paragraphs[0].text = ""

    settings = doc.settings._element
    update = settings.find(qn("w:updateFields"))
    if update is None:
        update = OxmlElement("w:updateFields")
        settings.append(update)
    update.set(qn("w:val"), "true")


def add_cover(doc: Document) -> None:
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_after = Pt(96)
    kicker = doc.add_paragraph()
    kicker.alignment = WD_ALIGN_PARAGRAPH.CENTER
    kicker.paragraph_format.space_after = Pt(18)
    r = kicker.add_run("SDA ENTERPRISE VISION")
    set_run_font(r, size=11, color=GOLD, bold=True)
    title = doc.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title.paragraph_format.space_after = Pt(10)
    title.paragraph_format.keep_with_next = True
    r = title.add_run("Enterprise Capability\nOperating System")
    set_run_font(r, size=28, color=NAVY, bold=True)
    subtitle = doc.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle.paragraph_format.space_after = Pt(8)
    r = subtitle.add_run("Scenario-Driven Architecture above Kubernetes")
    set_run_font(r, size=15, color=DARK_BLUE, bold=True)
    deck = doc.add_paragraph()
    deck.alignment = WD_ALIGN_PARAGRAPH.CENTER
    deck.paragraph_format.space_after = Pt(72)
    r = deck.add_run("Reference architecture, governance model, and enterprise evolution strategy")
    set_run_font(r, size=11, color=MUTED, italic=True)
    meta = [
        "Proposed vision and reference architecture | Version 0.1",
        "10 August 2026",
        "Repository baseline 74af99f | main",
    ]
    for line in meta:
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(4)
        r = p.add_run(line)
        set_run_font(r, size=10, color=MUTED, bold=line.startswith("Proposed"))
    statement = doc.add_paragraph()
    statement.alignment = WD_ALIGN_PARAGRAPH.CENTER
    statement.paragraph_format.space_before = Pt(54)
    statement.paragraph_format.left_indent = Inches(0.55)
    statement.paragraph_format.right_indent = Inches(0.55)
    statement.paragraph_format.space_after = Pt(0)
    statement.paragraph_format.line_spacing = 1.2
    r = statement.add_run(
        "An enterprise expresses capabilities as governed promises. SDA determines and proves how responsibility closes those promises. Kubernetes maintains the physical provider ecosystem capable of realizing them."
    )
    set_run_font(r, size=12, color=NAVY, italic=True)
    paragraph_shading(statement, LIGHT_BLUE, BLUE)
    doc.add_page_break()


def add_contents(doc: Document, sections: list[tuple[str, str]]) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(10)
    r = p.add_run("Contents")
    set_run_font(r, size=20, color=NAVY, bold=True)
    for title, anchor in sections:
        p = doc.add_paragraph()
        p.paragraph_format.left_indent = Inches(0.08)
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(4)
        p.paragraph_format.line_spacing = 1.0
        add_internal_hyperlink(p, title, anchor)
        for run in p.runs:
            set_run_font(run, size=10.2, color=BLUE)
    doc.add_page_break()


def image_dimensions(name: str) -> tuple[float, float]:
    if name == "reference-architecture.png":
        return 5.65, 7.15
    if name == "evidence-promotion-law.png":
        return 5.65, 6.22
    return 5.85, 4.35


def build_docx() -> None:
    generate_diagrams()
    blocks = parse_markdown(SOURCE.read_text(encoding="utf-8"))
    # Cover/front matter in Markdown is represented by the designed cover instead.
    body_start = next(index for index, block in enumerate(blocks) if block.kind == "heading" and block.value == "Executive summary")
    body_blocks = blocks[body_start:]
    top_headings = [block for block in body_blocks if block.kind == "heading" and block.meta == 2]
    anchors = [(str(block.value), f"sec{index:03d}") for index, block in enumerate(top_headings, start=1)]

    doc = Document()
    configure_styles(doc)
    configure_document(doc)
    doc.core_properties.title = "Enterprise Capability Operating System"
    doc.core_properties.subject = "Scenario-Driven Architecture above Kubernetes"
    doc.core_properties.author = "Scenario-Driven Architecture project"
    doc.core_properties.comments = "Formal reference architecture generated from the repository Markdown authority."
    bullet_num, decimal_num = add_numbering(doc)
    add_cover(doc)
    add_contents(doc, anchors)

    heading_counter = 0
    figure_counter = 0
    bookmark_id = 100
    page_break_headings = {
        "Governed AI and agent execution",
        "Normative architecture requirements",
    }

    previous_kind: str | None = None
    active_decimal_num = decimal_num
    for block in body_blocks:
        if block.kind == "heading":
            level = int(block.meta)
            text = str(block.value)
            if level == 2:
                if text in page_break_headings and len(doc.paragraphs) > 3:
                    doc.add_page_break()
                heading_counter += 1
                p = doc.add_paragraph(style="Heading 1")
                add_inline(p, text, size=16, color=BLUE)
                add_bookmark(p, f"sec{heading_counter:03d}", bookmark_id)
                bookmark_id += 1
            elif level == 3:
                p = doc.add_paragraph(style="Heading 2")
                add_inline(p, text, size=13, color=BLUE)
            else:
                p = doc.add_paragraph(style="Heading 3")
                add_inline(p, text, size=12, color=DARK_BLUE)
        elif block.kind == "paragraph":
            p = doc.add_paragraph()
            add_inline(p, str(block.value))
        elif block.kind == "callout":
            add_callout(doc, str(block.value))
        elif block.kind == "bullet":
            p = doc.add_paragraph()
            apply_num(p, bullet_num)
            p.paragraph_format.space_after = Pt(8)
            p.paragraph_format.line_spacing = 1.167
            add_inline(p, str(block.value))
        elif block.kind == "number":
            if previous_kind != "number":
                active_decimal_num = restart_numbering(doc, decimal_num, int(block.meta or 1))
            p = doc.add_paragraph()
            apply_num(p, active_decimal_num)
            p.paragraph_format.space_after = Pt(8)
            p.paragraph_format.line_spacing = 1.167
            add_inline(p, str(block.value))
        elif block.kind == "table":
            add_table(doc, block.value)  # type: ignore[arg-type]
        elif block.kind == "code":
            code_lines = str(block.value).splitlines() or [""]
            for index, line in enumerate(code_lines):
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Inches(0.15)
                p.paragraph_format.right_indent = Inches(0.08)
                p.paragraph_format.space_before = Pt(4 if index == 0 else 0)
                p.paragraph_format.space_after = Pt(4 if index == len(code_lines) - 1 else 0)
                p.paragraph_format.line_spacing = 1.0
                if len(code_lines) <= 14:
                    p.paragraph_format.keep_together = True
                r = p.add_run(line if line else " ")
                set_run_font(r, name="Consolas", size=8.5, color=INK)
                paragraph_shading(p, LIGHT_GRAY)
        elif block.kind == "image":
            relative = Path(str(block.value))
            image_path = SOURCE.parent / relative
            figure_counter += 1
            width, height = image_dimensions(image_path.name)
            p = doc.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(6)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.keep_with_next = True
            run = p.add_run()
            run.add_picture(str(image_path), width=Inches(width), height=Inches(height))
            add_alt_text(run, f"Figure {figure_counter}", str(block.meta))
            caption = doc.add_paragraph(style="Caption")
            caption.alignment = WD_ALIGN_PARAGRAPH.CENTER
            caption.add_run(f"Figure {figure_counter}. {block.meta}")
            if image_path.name == "semantic-stack.png":
                doc.add_page_break()
        elif block.kind == "rule":
            # Front-matter rules are semantic separators in Markdown; Word uses spacing and hierarchy.
            pass

        previous_kind = block.kind

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUTPUT)
    print(f"Built {OUTPUT}")


if __name__ == "__main__":
    build_docx()
