"""Declared graph providers for the for-each parity fixture (Python target)."""

from __future__ import annotations


def fold_body(element: object, _context: object) -> dict[str, object]:
    assert isinstance(element, dict)
    return {"outcomeValue": {"caseId": element["caseId"], "actual": element["actual"], "expected": element["expected"]}}


def compare(results: object, _context: object) -> dict[str, object]:
    assert isinstance(results, list)
    return {
        "outcomeValue": {
            "passed": all(item["actual"] == item["expected"] for item in results),
            "cases": [item["caseId"] for item in results],
        }
    }
