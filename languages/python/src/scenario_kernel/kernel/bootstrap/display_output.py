"""The kernel carrier's declared-output mechanic for the Python target.

A generic emitter over the declared sfx-display-document.v1 block vocabulary.
The estate's display transformation carries every label, value, status, note and
timing; this module contributes characters, indentation and the markdown heading
style only. It holds no capability identity and no command-specific string: an
unrecognised block type is skipped, never invented around.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Mapping
from typing import Any

_GLYPHS = {"completed": "\u2713", "failed": "\u00d7", "unobserved": "\u2013"}
_CONTROL = re.compile(r"[\u0000-\u0008\u000b-\u001f\u007f-\u009f]")


class DisplayDocumentNotDeclared(RuntimeError):
    pass


def pretty(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2)


def safe(value: object) -> str:
    return _CONTROL.sub("", "" if value is None else str(value))


def glyph_of(status: object) -> str:
    return _GLYPHS.get(status, "") if isinstance(status, str) else ""


def select(value: object, path: str) -> object:
    current = value
    for segment in str(path).split("."):
        if current is None:
            return None
        if isinstance(current, Mapping):
            current = current.get(segment)
            continue
        if isinstance(current, list) and segment.isdigit() and int(segment) < len(current):
            current = current[int(segment)]
            continue
        return None
    return current


def _scalar(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, (str, int, float, bool)):
        return str(value)
    return pretty(value)


def _entry_body(entry: Mapping[str, Any]) -> str:
    body = safe(entry.get("text"))
    if entry.get("note"):
        body += f"  ({safe(entry['note'])})"
    if entry.get("admission"):
        body += f" {safe(entry['admission'])}"
    if entry.get("timing"):
        body += f"  {safe(entry['timing'])}"
    return body


def _entry_bytes(entry: Mapping[str, Any], depth: int) -> str:
    glyph = glyph_of(entry.get("status"))
    return "  " * depth + (f"{glyph} " if glyph else "") + _entry_body(entry)


def _tree_bytes(entries: object, depth: int) -> list[str]:
    lines: list[str] = []
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, Mapping):
            continue
        lines.append(_entry_bytes(entry, depth))
        lines.extend(_tree_bytes(entry.get("children"), depth + 1))
    return lines


def _block_bytes(block: Mapping[str, Any], as_format: str | None) -> str | None:
    block_type = block.get("type")
    if block_type == "heading":
        text = safe(block.get("text"))
        return f"## {text}" if as_format == "markdown" else f"{text}\n{'-' * len(text)}"
    if block_type == "field":
        line = f"{safe(block.get('label'))} {safe(block.get('value'))}"
        if block.get("note"):
            line += f"  ({safe(block['note'])})"
        return line
    if block_type == "lane":
        lines = [safe(block.get("label"))] if block.get("label") else []
        lines.extend(_entry_bytes(entry, 1) for entry in block.get("entries") or [] if isinstance(entry, Mapping))
        return "\n".join(lines)
    if block_type == "tree":
        lines = [safe(block.get("label"))] if block.get("label") else []
        lines.extend(_tree_bytes(block.get("entries"), 0))
        return "\n".join(lines)
    if block_type == "list":
        items = block.get("items") or []
        if not items:
            return safe(block.get("emptyText"))
        return "\n".join(_entry_bytes(entry, 0) for entry in items if isinstance(entry, Mapping))
    if block_type == "display":
        return pretty(block.get("value")) if block.get("as") == "json" else safe(_scalar(block.get("value")))
    if block_type == "line":
        return safe(block.get("text"))
    if block_type == "blank":
        return ""
    return None


def emit_document(document: object, as_format: str | None = None) -> str:
    blocks = document.get("blocks") if isinstance(document, Mapping) else None
    if not isinstance(blocks, list):
        raise DisplayDocumentNotDeclared("DISPLAY_DOCUMENT_MALFORMED: The declared display document carries no blocks.")
    lines: list[str] = []
    for block in blocks:
        if not isinstance(block, Mapping):
            continue
        emitted = _block_bytes(block, as_format)
        if emitted is not None:
            lines.append(emitted)
    return "\n".join(lines)


def emit_display(outcome: Mapping[str, Any], as_format: str | None = None) -> str:
    display = outcome.get("display")
    if isinstance(display, Mapping):
        document = display.get("document")
        if isinstance(document, Mapping):
            return emit_document(document, as_format)
        if isinstance(display.get("select"), str):
            value = select(outcome.get("result"), display["select"])
            return pretty(value) if display.get("as") == "json" else safe(_scalar(value))
    narrative = outcome.get("narrative")
    if isinstance(narrative, list) and all(isinstance(line, str) for line in narrative):
        return safe("\n".join(narrative))
    raise DisplayDocumentNotDeclared(
        "DISPLAY_DOCUMENT_NOT_DECLARED: The capability declares no display document for human output; "
        "use --json for the canonical result.")


def _milliseconds_text(milliseconds: float) -> str:
    # A JSON number carries no native type: an integral value renders as an
    # integer whether it arrived as an int or was computed as a float.
    if isinstance(milliseconds, float) and milliseconds.is_integer():
        return str(int(milliseconds))
    return str(milliseconds)


def scale(milliseconds: float) -> str:
    return f"{milliseconds / 1000:.2f} s" if abs(milliseconds) >= 1000 else f"{_milliseconds_text(milliseconds)} ms"


def duration(value: object) -> str:
    return scale(value) if isinstance(value, (int, float)) and math.isfinite(value) else ""


def format_gap(milliseconds: float) -> str:
    sign = "-" if milliseconds < 0 else "+"
    return f"({sign}{scale(abs(milliseconds))})"


def _event_time(event: Mapping[str, Any]) -> float | None:
    from datetime import datetime

    for name in ("observedAt", "completedAt", "startedAt"):
        value = event.get(name)
        if isinstance(value, (int, float)) and math.isfinite(value):
            return float(value)
        if isinstance(value, str):
            try:
                return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000
            except ValueError:
                continue
    return None


class StreamClock:
    """The story stream's clock: consecutive entries inside one invocation."""

    def __init__(self) -> None:
        self._first: float | None = None
        self._previous: float | None = None

    def gap(self, event: Mapping[str, Any]) -> str:
        time = _event_time(event)
        if time is None:
            return ""
        delta = None if self._previous is None else time - self._previous
        if self._first is None:
            self._first = time
        self._previous = time
        return "" if delta is None else format_gap(delta)

    def total(self) -> str:
        if self._first is None or self._previous is None or self._previous == self._first:
            return ""
        return scale(self._previous - self._first)


def _semantic_label(event: Mapping[str, Any]) -> str:
    mechanic = " ".join(str(part) for part in (event.get("mechanicId"), event.get("mechanicPath")) if part)
    role = event.get("semanticRole")
    if role == "SCENARIO_OUTCOME":
        return f"scenario {event.get('scenarioId')}"
    if role == "MECHANIC":
        return mechanic or str(event.get("cellId") or "")
    if event.get("responsibilityKind") == "invoke-scenario":
        return f"scenario {event.get('childScenarioId') or event.get('responsibilityId')}"
    return str(event.get("responsibilityId") or event.get("cellId") or event.get("edgeId") or "")


def observation_line(event: Mapping[str, Any], gap: str = "") -> str:
    observed_at = event.get("observedAt")
    when = observed_at[11:23] if isinstance(observed_at, str) and len(observed_at) >= 23 else ""
    entry = (event.get("display") or {}).get("entry") if isinstance(event.get("display"), Mapping) else None
    if isinstance(entry, Mapping):
        line = " ".join(part for part in (" ", glyph_of(entry.get("status")), when, _entry_body(entry)) if part)
    elif isinstance(event.get("semanticRole"), str):
        is_edge = isinstance(event.get("edgeId"), str)
        admission = event.get("admissionDisposition") if is_edge and isinstance(event.get("admissionDisposition"), str) else ""
        mark = "\u21b3" if is_edge else "\u00b7" if event.get("semanticRole") == "MECHANIC" else "\u2713"
        line = " ".join(part for part in (" ", mark, when, _semantic_label(event), admission, duration(event.get("durationMilliseconds"))) if part)
    else:
        subject = event.get("phase") or event.get("scenarioId") or event.get("stepId") or ""
        line = " ".join(str(part) for part in (" ", ".", when, event.get("observationType") or "", subject, event.get("status") or "") if part)
    text = safe(line)
    return f"{text} {safe(gap)}" if gap else text
