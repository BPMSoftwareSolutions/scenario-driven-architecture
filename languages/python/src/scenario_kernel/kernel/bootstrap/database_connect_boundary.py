"""The database ground's driver and connection resolution.

The connection string resolves from the declared credential vault through the
host realization (boot_credential.py) at the connect boundary: there is no
connection environment variable and no environment fallback. A sealed
realization or an absent entry fails closed with VAULT_SEALED /
CREDENTIAL_NOT_AVAILABLE. Resolution runs before any execution, and the string
lives only in the connect boundary closure -- never in an observation, a
spawned child or retained evidence.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

import pyodbc

from .boot_credential import release_boot_credential

# The boundary owns connections, never a pool. The one-shot path closes its
# pinned impersonated connection immediately; the resident path owns one
# private connection and returns it to the boot login with REVERT WITH COOKIE
# after every envelope. Driver pooling would hand a session with a reader
# identity (or a grown transaction) back out to the next connect, so pooling
# stays disabled and close() really closes.
pyodbc.pooling = False

if TYPE_CHECKING:
    from .runtime_configuration import KernelBootConfiguration

# The connection string's host keys map to the ODBC driver's own vocabulary.
_PARAMETER_NAMES = {
    "initial catalog": "Database",
    "user id": "UID",
    "password": "PWD",
    "multipleactiveresultsets": "MARS_Connection",
}

_DRIVER_PREFERENCE = (
    "ODBC Driver 18 for SQL Server",
    "ODBC Driver 17 for SQL Server",
    "ODBC Driver 13 for SQL Server",
    "SQL Server",
)


def connection_string(boot_configuration: KernelBootConfiguration) -> str:
    return release_boot_credential(
        reference_name=boot_configuration.connection_credential_reference,
        vault=boot_configuration.credential_vault,
        sda_root=boot_configuration.sda_root,
    )


def _driver_name() -> str:
    available = pyodbc.drivers()
    for driver in _DRIVER_PREFERENCE:
        if driver in available:
            return driver
    raise RuntimeError("NO_SQL_DRIVER_AVAILABLE")


def _yes_no(value: str) -> str:
    return "yes" if value.strip().lower() in ("true", "yes", "1") else "no"


def _odbc_connection_string(connection_string_value: str) -> str:
    parameters: dict[str, str] = {}
    for segment in connection_string_value.split(";"):
        if "=" not in segment:
            continue
        key, value = segment.split("=", 1)
        parameters[key.strip()] = value.strip()
    normalized: dict[str, str] = {}
    for key, value in parameters.items():
        lowered = key.lower()
        if lowered == "driver":
            normalized[key] = value
            continue
        if lowered in ("encrypt", "trustservercertificate"):
            normalized[_PARAMETER_NAMES.get(lowered, key)] = _yes_no(value)
            continue
        if lowered == "multipleactiveresultsets":
            normalized[_PARAMETER_NAMES[lowered]] = _yes_no(value)
            continue
        normalized[_PARAMETER_NAMES.get(lowered, key)] = value
    if not any(key.lower() == "driver" for key in normalized):
        normalized = {"DRIVER": _driver_name(), **normalized}
    return ";".join(f"{key}={value}" for key, value in normalized.items())


def create_database_connect_boundary(
    *, connection_string_value: str, connection_name: str, request_timeout_ms: int
) -> Callable[[], pyodbc.Connection]:
    """Parse and pool the connection at connect time, inside the boundary.

    No observation, spawned child or retained evidence can read the string, and
    a failed connect leaves no borrowed connection behind.
    """

    if not connection_string_value:
        def refuse() -> pyodbc.Connection:
            raise RuntimeError("INVALID_OR_MISSING_SQL_CONNECTION_CONFIGURATION:" + connection_name)

        return refuse

    try:
        odbc = _odbc_connection_string(connection_string_value)
    except Exception as error:  # noqa: BLE001 - the boundary owns the refusal
        raise RuntimeError("INVALID_OR_MISSING_SQL_CONNECTION_CONFIGURATION:" + connection_name) from error

    def connect() -> pyodbc.Connection:
        try:
            return pyodbc.connect(odbc, autocommit=False, timeout=max(1, request_timeout_ms // 1000))
        except pyodbc.Error as error:
            code = error.args[0] if error.args else "UNKNOWN"
            raise RuntimeError("DATABASE_CONNECTION_FAILED:" + str(code)) from error

    return connect
