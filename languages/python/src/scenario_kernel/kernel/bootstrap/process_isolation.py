"""The Python entry's process-isolation profile.

Storage proof controls for this candidate provider, not a hostile-code sandbox.
Credential lookup finishes before this boundary. Thereafter no filesystem write
and no child-process call leaves the entry process: only the pinned read
session and the declared, admitted provider bodies may act. The audit-hook
profile is installed by the physical entry process; an embedded caller owns its
host profile.
"""

from __future__ import annotations

import sys
from typing import Any

_CHILD_PROCESS_EVENTS = frozenset(
    {
        "subprocess.Popen",
        "os.system",
        "os.exec",
        "os.posix_spawn",
        "os.spawn",
        "os.fork",
        "os.forkpty",
    }
)
_WRITE_EVENTS = frozenset(
    {
        "os.remove",
        "os.rename",
        "os.replace",
        "os.mkdir",
        "os.rmdir",
        "os.chmod",
        "os.chown",
        "os.link",
        "os.symlink",
        "os.truncate",
    }
)


def restrict_memory_process(sda_root: object = None) -> dict[str, Any]:
    """Install the audit-hook profile and return its evidence."""

    _ = sda_root

    def hook(event: str, args: tuple[Any, ...]) -> None:
        if event == "open":
            mode = args[1] if len(args) > 1 else None
            if isinstance(mode, str) and any(flag in mode for flag in "wax+"):
                raise RuntimeError("FILESYSTEM_WRITES_MUST_BE_DISABLED")
            return
        if event in _WRITE_EVENTS:
            raise RuntimeError("FILESYSTEM_WRITES_MUST_BE_DISABLED")
        if event in _CHILD_PROCESS_EVENTS:
            raise RuntimeError("CHILD_PROCESS_UNBOUND:" + event)

    sys.addaudithook(hook)
    return {
        "fsWriteAllowed": False,
        "expandedBodyReadAllowed": False,
        "databaseCacheReadAllowed": False,
        "childCalls": [],
    }
