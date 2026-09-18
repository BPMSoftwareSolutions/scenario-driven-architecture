"""The database ground's driver and connection resolution.

The connection string is resolved through one declared environment-variable
name: the process environment first, then the Windows User and Machine scopes.
Resolution runs before any execution, and the string lives only in the connect
boundary closure -- never in an observation, a spawned child or retained
evidence.
"""

from __future__ import annotations

import os
import re
import sys
from collections.abc import Callable

import pyodbc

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


def _windows_environment_value(name: str) -> str | None:
    if sys.platform != "win32":
        return None
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", name):
        raise RuntimeError("INVALID_CONNECTION_VARIABLE_NAME")
    import winreg  # noqa: PLC0415 - Windows-only host seam

    def read(root: int, sub_key: str) -> str | None:
        try:
            with winreg.OpenKey(root, sub_key) as key:
                value, _ = winreg.QueryValueEx(key, name)
        except OSError:
            return None
        return value if isinstance(value, str) and value else None

    return read(winreg.HKEY_CURRENT_USER, "Environment") or read(
        winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"
    )


def connection_string(name: str) -> str:
    value = os.environ.get(name)
    if value:
        return value
    value = _windows_environment_value(name)
    if value:
        return value
    raise RuntimeError("CONNECTION_VARIABLE_NOT_FOUND:" + name)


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
