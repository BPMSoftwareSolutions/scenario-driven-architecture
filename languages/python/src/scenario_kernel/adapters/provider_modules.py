"""A provider module is loaded once per kernel process.

The generic resolver turns a provider entry's module into its export; the
module's own state therefore lives as long as the process and is shared by
every envelope, concurrent ones included, as a C# type's statics and a Node
module's bindings are (resident-delivery R1). A module is identified by its
resolved path; the resolver never executes a loaded module again.
"""

from __future__ import annotations

import importlib.util
import sys
import threading
from pathlib import Path
from types import ModuleType

_LOCK = threading.Lock()
_MODULES: dict[str, ModuleType] = {}


def load_module_file(candidate: Path) -> ModuleType | None:
    """The process's module for this file, executed the first time it is resolved."""

    key = str(candidate.resolve())
    with _LOCK:
        module = _MODULES.get(key)
        if module is not None:
            return module
        name = f"sda_provider_module_{len(_MODULES)}_{abs(hash(key))}"
        spec = importlib.util.spec_from_file_location(name, key)
        if spec is None or spec.loader is None:
            return None
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            spec.loader.exec_module(module)
        except BaseException:
            sys.modules.pop(name, None)
            raise
        _MODULES[key] = module
        return module
