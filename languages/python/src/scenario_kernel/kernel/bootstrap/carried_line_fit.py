"""Resident delivery R7, the carried line.

kernel/semantic-authority/execution/resident-delivery.semantic-authority.json:
no line a resident kernel writes is longer than another kernel can carry it in,
half the resident line. An answer over it is written without its execution
record and an observation record over it as its identifying members, each with
truncated: true and the bytes it would have written. An answer without an
execution record is written whole.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Mapping
from typing import Any

#: The resident input line bound: an envelope line over it is refused with INPUT_TOO_LARGE.
RESIDENT_LINE_BYTES = 8 * 1024 * 1024

#: Half the resident line, so a host can carry the line inside another kernel's envelope line.
CARRIED_LINE_BYTES = RESIDENT_LINE_BYTES // 2

_OUTCOME_RECORD = ("executions", "observations", "display", "overlay", "story")
_RESULT_RECORD = ("cellTestimony", "edgeTestimony")
_OBSERVATION_MEMBERS = ("observationType", "testimonyType", "graphId", "rootExecutionId", "cellId", "phase", "status")


def compact(value: Any) -> str:
    """The value's compact JSON, as the kernel writes its lines."""

    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _utf8_bytes(text: str) -> int:
    return len(text.encode("utf-8", "surrogatepass"))


def size(value: Any) -> int:
    """The UTF-8 bytes of the value's compact JSON."""

    return _utf8_bytes(compact(value))


def over(text: str, bound: int = CARRIED_LINE_BYTES) -> bool:
    """Whether compact JSON already written is over the carried line; a short
    text is not counted (a code point is at most four UTF-8 bytes)."""

    return len(text) * 4 > bound and _utf8_bytes(text) > bound


def fit_answer(answer: Mapping[str, Any], bound: int = CARRIED_LINE_BYTES) -> Mapping[str, Any]:
    """The answer as R7 writes it under the bound: itself, or without its
    execution record. The answer itself is never changed."""

    byte_length = size(answer)
    if byte_length <= bound:
        return answer
    shortened = dict(answer)
    removed = False
    outcome = shortened.get("outcome")
    if isinstance(outcome, dict):
        outcome = shortened["outcome"] = dict(outcome)
        for member in _OUTCOME_RECORD:
            if member in outcome:
                del outcome[member]
                removed = True
        result = outcome.get("result")
        if isinstance(result, dict):
            result = outcome["result"] = dict(result)
            for member in _RESULT_RECORD:
                if member in result:
                    del result[member]
                    removed = True
    if not removed:
        return answer
    shortened["truncated"] = True
    shortened["byteLength"] = byte_length
    return shortened


def fit_observation(record: Mapping[str, Any], bound: int = CARRIED_LINE_BYTES) -> Mapping[str, Any]:
    """The observation record as R7 writes it under the bound: itself, or its
    identifying members."""

    byte_length = size(record)
    if byte_length <= bound:
        return record
    shortened = {member: copy.deepcopy(record[member])
                 for member in _OBSERVATION_MEMBERS if record.get(member) is not None}
    shortened["truncated"] = True
    shortened["byteLength"] = byte_length
    return shortened
