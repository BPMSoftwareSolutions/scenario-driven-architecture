"""Locates the shared conformance corpus/expectations by walking up from
this file's own location rather than a hardcoded relative depth, so it
resolves correctly regardless of how pytest is invoked.
"""

from __future__ import annotations

from pathlib import Path


def _find_repository_root(start: Path) -> Path:
    current = start
    while True:
        if (current / "conformance").is_dir() and (current / "kernel").is_dir():
            return current
        if current.parent == current:
            raise RuntimeError(
                "Could not locate the repository root (expected sibling 'conformance' and "
                f"'kernel' directories) walking up from {start}."
            )
        current = current.parent


REPOSITORY_ROOT = _find_repository_root(Path(__file__).resolve().parent)


def declared_cli_invocation_contract() -> dict:
    """The declared CLI invocation contract, as the estate retains it."""

    import json

    return json.loads((REPOSITORY_ROOT / "kernel" / "contracts" / "cli" / "cli-invocation-contract.v1.json")
                      .read_text(encoding="utf-8"))
CORPUS_EXECUTION_DIRECTORY = REPOSITORY_ROOT / "conformance" / "corpus" / "execution"
EXPECTATIONS_EXECUTION_DIRECTORY = REPOSITORY_ROOT / "conformance" / "expectations" / "execution"
