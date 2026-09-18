"""Kernel boot configuration: the delivery's own database ground.

This is resolver (0) boot config (docs/transistor-model.md), not declared
capability meaning. The kernel names exactly one environment-variable name for
the connection string; the secret itself stays in the host environment, and no
database checkout is named here. The kernel resolves its own root from this
module's location.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

# languages/python/src/scenario_kernel/kernel/bootstrap/runtime_configuration.py
#   bootstrap -> kernel -> scenario_kernel -> src -> python -> languages -> repo
SDA_KERNEL_ROOT = Path(__file__).resolve().parents[6]

DEFAULT_CONNECTION_ENVIRONMENT_VARIABLE = "sidefx-connection-string"
DEFAULT_QUERY_ROW_LIMIT = 1000
DEFAULT_REQUEST_TIMEOUT_MS = 600000

RUNTIME_CONFIGURATION_TYPE = "sfx-database-memory-runtime.v1"


@dataclass(frozen=True)
class KernelBootConfiguration:
    """The boot's database ground: root, connection variable, read bounds."""

    sda_root: Path
    connection_environment_variable: str
    query_row_limit: int
    request_timeout_ms: int


def read_kernel_boot_configuration() -> KernelBootConfiguration:
    return KernelBootConfiguration(
        sda_root=SDA_KERNEL_ROOT,
        connection_environment_variable=DEFAULT_CONNECTION_ENVIRONMENT_VARIABLE,
        query_row_limit=DEFAULT_QUERY_ROW_LIMIT,
        request_timeout_ms=DEFAULT_REQUEST_TIMEOUT_MS,
    )


def read_runtime_configuration(configuration_file: Path) -> KernelBootConfiguration:
    """Read a declared boot configuration file.

    Only the keys above are boot config and a relative ``sdaRoot`` resolves
    against the file. Unknown keys are not retained: a former database checkout
    path has no boot meaning.
    """

    config_file = Path(configuration_file).resolve()
    declared = json.loads(config_file.read_text(encoding="utf-8"))
    if not isinstance(declared, dict) or declared.get("configurationType") != RUNTIME_CONFIGURATION_TYPE:
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    config = read_kernel_boot_configuration()
    sda_root = declared.get("sdaRoot")
    if isinstance(sda_root, str):
        config = KernelBootConfiguration(
            sda_root=(config_file.parent / sda_root).resolve(),
            connection_environment_variable=config.connection_environment_variable,
            query_row_limit=config.query_row_limit,
            request_timeout_ms=config.request_timeout_ms,
        )
    environment_variable = declared.get("connectionEnvironmentVariable", config.connection_environment_variable)
    query_row_limit = declared.get("queryRowLimit", config.query_row_limit)
    request_timeout_ms = declared.get("requestTimeoutMs", config.request_timeout_ms)
    if not isinstance(environment_variable, str):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    if not isinstance(query_row_limit, int) or isinstance(query_row_limit, bool):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    if not isinstance(request_timeout_ms, int) or isinstance(request_timeout_ms, bool):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    return KernelBootConfiguration(
        sda_root=config.sda_root,
        connection_environment_variable=environment_variable,
        query_row_limit=query_row_limit,
        request_timeout_ms=request_timeout_ms,
    )
