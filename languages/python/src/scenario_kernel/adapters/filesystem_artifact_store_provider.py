"""Provider boundary for sda-filesystem-artifact-store.v1.

A faithful port of the Node filesystem artifact store provider: it materializes
one artifact with same-volume atomic replacement, rejects escapes and symbolic
links, and binds a content-addressed reference back into the carrier.
"""

from __future__ import annotations

import copy
import hashlib
import os
import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

JsonValue = None | bool | int | float | str | list["JsonValue"] | dict[str, "JsonValue"]


def _at_path(value: JsonValue, declared_path: str) -> JsonValue | None:
    if not isinstance(declared_path, str) or declared_path == "":
        return None
    segments = declared_path[1:].split("/") if declared_path.startswith("/") else declared_path.split(".")
    current: JsonValue | None = value
    for raw in filter(None, segments):
        segment = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(current, list) and segment.isdigit():
            current = current[int(segment)]
        elif isinstance(current, dict):
            current = current.get(segment)
        else:
            return None
    return current


def _file_path(reference: object) -> str:
    if isinstance(reference, Path):
        return str(reference)
    text = str(reference)
    parsed = urlparse(text)
    if parsed.scheme == "file":
        return unquote(parsed.path)
    return text


def _resolve_test_artifact_root(test_artifact_context: object) -> str:
    if not isinstance(test_artifact_context, Mapping) or test_artifact_context.get("testExecution") is not True:
        raise RuntimeError("TEST_ARTIFACT_ROOT_CONTEXT_INVALID")
    root = test_artifact_context.get("testArtifactRoot")
    marker_value = test_artifact_context.get("testArtifactRootMarker")
    if not isinstance(root, str) or not isinstance(marker_value, str) or not os.path.isabs(root):
        raise RuntimeError("TEST_ARTIFACT_ROOT_INVALID")
    if not os.path.isdir(root) or os.path.islink(root):
        raise RuntimeError("TEST_ARTIFACT_ROOT_INVALID")
    marker_path = os.path.join(root, ".sda-test-artifact-root.json")
    if not os.path.isfile(marker_path) or os.path.islink(marker_path):
        raise RuntimeError("TEST_ARTIFACT_ROOT_NOT_OWNED")
    import json

    try:
        marker = json.loads(Path(marker_path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise RuntimeError("TEST_ARTIFACT_ROOT_NOT_OWNED") from error
    if marker.get("marker") != marker_value or marker.get("root") != root:
        raise RuntimeError("TEST_ARTIFACT_ROOT_NOT_OWNED")
    return os.path.realpath(root)


def store_artifact(
    configuration: Mapping[str, Any],
    input_value: JsonValue,
    context: Mapping[str, Any] | None = None,
    binding_url: object = None,
    test_artifact_context: object = None,
) -> JsonValue:
    content = _at_path(input_value, str(configuration.get("contentPath", "")))
    if not isinstance(content, str):
        raise RuntimeError("ARTIFACT_CONTENT_MISSING")
    content_encoding = configuration.get("encoding") or "utf-8"
    content_bytes = content.encode(str(content_encoding))
    content_byte_digest = hashlib.sha256(content_bytes).hexdigest()
    if test_artifact_context is None and isinstance(context, Mapping):
        test_artifact_context = context.get("testArtifactContext")
    projected_root = (
        os.path.dirname(_file_path(binding_url))
        if test_artifact_context is None
        else _resolve_test_artifact_root(test_artifact_context)
    )
    dynamic_directory = None if configuration.get("directoryPath") is None else _at_path(input_value, str(configuration["directoryPath"]))
    declared_directory = configuration.get("directory") if configuration.get("directory") is not None else dynamic_directory
    if not isinstance(declared_directory, str) or declared_directory == "" or os.path.isabs(declared_directory):
        raise RuntimeError("ARTIFACT_DIRECTORY_INVALID")
    directory = os.path.join(projected_root, declared_directory)
    if not (directory + os.sep).startswith(projected_root + os.sep):
        raise RuntimeError("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.")
    segments = [segment for segment in declared_directory.replace("\\", "/").split("/") if segment != ""]
    if any(segment in (".", "..") for segment in segments):
        raise RuntimeError("ARTIFACT_DIRECTORY_INVALID")
    if os.path.islink(directory):
        raise RuntimeError("ARTIFACT_DIRECTORY_SYMLINK_REJECTED")
    cursor = projected_root
    for segment in segments:
        cursor = os.path.join(cursor, segment)
        if os.path.islink(cursor):
            raise RuntimeError("ARTIFACT_DIRECTORY_SYMBOLIC_LINK_REJECTED")
    os.makedirs(directory, exist_ok=True)
    dynamic_name = None if configuration.get("logicalNamePath") is None else _at_path(input_value, str(configuration["logicalNamePath"]))
    if configuration.get("logicalNameFromContentSha256") is True:
        logical_name = f"{content_byte_digest}{configuration.get('logicalNameSuffix') or ''}"
    elif configuration.get("logicalName") is not None:
        logical_name = configuration.get("logicalName")
    elif isinstance(dynamic_name, str):
        logical_name = f"{dynamic_name}{configuration.get('logicalNameSuffix') or ''}"
    else:
        logical_name = None
    if not isinstance(logical_name, str) or logical_name == "" or logical_name != os.path.basename(logical_name):
        raise RuntimeError("ARTIFACT_LOGICAL_NAME_INVALID")
    destination = os.path.join(directory, logical_name)
    if os.path.islink(destination):
        raise RuntimeError("ARTIFACT_DESTINATION_SYMBOLIC_LINK_REJECTED")
    if configuration.get("existingDestinationPolicy") == "reject" and os.path.exists(destination):
        raise RuntimeError("ARTIFACT_DESTINATION_EXISTS")
    descriptor, temporary = tempfile.mkstemp(dir=directory, prefix=f"{logical_name}.", suffix=".tmp")
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(content_bytes)
        os.replace(temporary, destination)
    except BaseException:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise
    result = copy.deepcopy(input_value)
    target = _at_path(result, str(configuration.get("targetPath", "")))
    if not isinstance(target, dict):
        raise RuntimeError("ARTIFACT_REFERENCE_TARGET_MISSING")
    target["path"] = destination
    target["sha256"] = hashlib.sha256(content.encode("utf-8")).hexdigest()
    target["byteSha256"] = "sha256:" + content_byte_digest
    target["byteLength"] = len(content_bytes)
    target["rootExecutionId"] = context.get("rootExecutionId") if isinstance(context, Mapping) else None
    return result
