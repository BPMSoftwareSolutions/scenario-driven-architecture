"""A host's own authority, pinned by digest (ADR-0020).

Rules H1-H10 of
kernel/semantic-authority/execution/host-authority-bundle.semantic-authority.json.
The manifest names the subjects the bundle serves and, for every declared read
those deliveries make, the read id, its exact input and the document holding
exactly what the read returns. The kernel admits the bundle once, before it
serves anything, and answers a served delivery's declared reads from it with no
estate read.
"""

from __future__ import annotations

import base64
import copy
import hashlib
import json
import os
import re
import threading
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .command_timeline import span
from .data_access import DataAccess
from .declaration_cache import uncached_declarations

HOST_AUTHORITY_BUNDLE_TYPE = "host-authority-bundle.v1"
_DIGEST_PATTERN = re.compile(r"sha256:[0-9a-f]{64}")


class HostAuthorityError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.exit_code = 4


def host_authority_digest(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def _text(value: object) -> bool:
    return isinstance(value, str) and len(value) > 0


def _canonical(value: object) -> str:
    """Members sorted, so member order never distinguishes two inputs."""

    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def _parse(data: bytes) -> object:
    try:
        return json.loads(data.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        raise HostAuthorityError("HOST_AUTHORITY_MALFORMED", "A host authority document is not JSON.") from error


def _document(root: Path, declared: Mapping[str, Any]) -> object:
    path_value = declared.get("path")
    digest_value = declared.get("digest")
    if not _text(path_value) or not isinstance(digest_value, str) or not _DIGEST_PATTERN.fullmatch(digest_value):
        raise HostAuthorityError("HOST_AUTHORITY_MALFORMED", "Every document names its path and sha256 digest.")
    resolved = Path(os.path.normpath(root / str(path_value)))
    relative = os.path.relpath(resolved, root)
    if os.path.isabs(relative) or relative == ".." or relative.startswith(".." + os.sep):
        raise HostAuthorityError(
            "HOST_AUTHORITY_MALFORMED", "A document path leaves the manifest's directory: " + str(path_value)
        )
    if not resolved.is_file():
        raise HostAuthorityError("HOST_AUTHORITY_NOT_FOUND", "A host authority document is missing: " + str(path_value))
    data = resolved.read_bytes()
    if host_authority_digest(data) != digest_value:
        raise HostAuthorityError(
            "HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH",
            "A host authority document does not match its digest: " + str(path_value),
        )
    return _parse(data)


@dataclass(frozen=True)
class HostAuthorityAnswer:
    read: str
    input: object
    result: Mapping[str, Any]
    digest: str


@dataclass(frozen=True)
class HostAuthorityBundle:
    bundle_id: str
    bundle_digest: str
    serves: frozenset[str]
    # The boot's read declarations, as the bundle pinned them.
    data_access_authority: Mapping[str, Any]
    answers: tuple[HostAuthorityAnswer, ...]

    @staticmethod
    def admit(manifest_path: str | Path, pinned_digest: str) -> "HostAuthorityBundle":
        """Admit the manifest against its pinned digest (H1).

        Every document's digest and shape is checked, and any failure refuses
        with a named code before anything is served.
        """

        manifest_file = Path(os.path.abspath(manifest_path))
        if not manifest_file.is_file():
            raise HostAuthorityError("HOST_AUTHORITY_NOT_FOUND", "The host authority manifest is missing: " + str(manifest_file))
        manifest_bytes = manifest_file.read_bytes()
        if host_authority_digest(manifest_bytes) != pinned_digest:
            raise HostAuthorityError(
                "HOST_AUTHORITY_DIGEST_MISMATCH", "The host authority manifest does not match its pinned digest."
            )
        manifest = _parse(manifest_bytes)
        if (
            not isinstance(manifest, dict)
            or manifest.get("bundleType") != HOST_AUTHORITY_BUNDLE_TYPE
            or not _text(manifest.get("bundleId"))
            or not isinstance(manifest.get("serves"), list)
            or not manifest["serves"]
            or not isinstance(manifest.get("dataAccessAuthority"), dict)
            or not isinstance(manifest.get("documents"), list)
        ):
            raise HostAuthorityError(
                "HOST_AUTHORITY_MALFORMED", "The host authority manifest does not have the host-authority-bundle.v1 shape."
            )
        serves: set[str] = set()
        for subject in manifest["serves"]:
            if not _text(subject) or subject in serves:
                raise HostAuthorityError("HOST_AUTHORITY_MALFORMED", "Every served subject is a distinct non-empty string.")
            serves.add(subject)
        root = manifest_file.parent
        data_access_authority = _document(root, manifest["dataAccessAuthority"])
        if not isinstance(data_access_authority, dict) or not isinstance(data_access_authority.get("reads"), list):
            raise HostAuthorityError("HOST_AUTHORITY_MALFORMED", "The pinned data-access authority declares no reads.")
        answers: list[HostAuthorityAnswer] = []
        for declared in manifest["documents"]:
            if not isinstance(declared, dict) or not _text(declared.get("read")) or "input" not in declared:
                raise HostAuthorityError("HOST_AUTHORITY_MALFORMED", "Every document names its read and input.")
            result = _document(root, declared)
            if not isinstance(result, dict):
                raise HostAuthorityError("HOST_AUTHORITY_MALFORMED", "A read document is not an object: " + declared["read"])
            if any(answer.read == declared["read"] and _canonical(answer.input) == _canonical(declared["input"]) for answer in answers):
                raise HostAuthorityError(
                    "HOST_AUTHORITY_MALFORMED", "Two documents answer the same read and input: " + declared["read"]
                )
            answers.append(HostAuthorityAnswer(declared["read"], copy.deepcopy(declared["input"]), result, declared["digest"]))
        return HostAuthorityBundle(
            bundle_id=manifest["bundleId"],
            bundle_digest=pinned_digest,
            serves=frozenset(serves),
            data_access_authority=data_access_authority,
            answers=tuple(answers),
        )

    def serves_envelope(self, envelope: Mapping[str, Any]) -> bool:
        """Whether the bundle serves this delivery: its request subject is one the bundle declares (H3)."""

        request = envelope.get("request")
        subject = request.get("subject") if isinstance(request, Mapping) else None
        return _text(subject) and subject in self.serves

    def find(self, read_id: str, input_value: object) -> HostAuthorityAnswer | None:
        """The pinned answer to one declared read, matched by read id and exact input."""

        key = _canonical(input_value)
        return next((answer for answer in self.answers if answer.read == read_id and _canonical(answer.input) == key), None)


@dataclass
class HostAuthorityView:
    """The bundle a served delivery resolves from, and every document it used."""

    bundle: HostAuthorityBundle
    resolutions: list[dict[str, str]] = field(default_factory=list)

    def evidence(self) -> dict[str, Any]:
        return {
            "bundleId": self.bundle.bundle_id,
            "bundleDigest": self.bundle.bundle_digest,
            "resolutions": [dict(item) for item in self.resolutions],
        }


def served_data_access(bundle: HostAuthorityBundle) -> DataAccess:
    """A served delivery's data access (H3, H5).

    Every declared read is answered by the pinned bundle, and one it does not
    hold is refused, never read from the estate.
    """

    view = HostAuthorityView(bundle)

    def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        with span("declared-read:" + read_id):
            answer = bundle.find(read_id, input_value)
            if answer is None:
                raise RuntimeError("HOST_AUTHORITY_READ_NOT_DECLARED:" + read_id)
            if not any(item["digest"] == answer.digest for item in view.resolutions):
                view.resolutions.append({"read": read_id, "digest": answer.digest})
            return copy.deepcopy(answer.result)

    return DataAccess(
        authority=bundle.data_access_authority,
        read=read,
        declarations=uncached_declarations(),
        host_authority=view,
    )


def host_authority_evidence(data_access: DataAccess) -> dict[str, Any] | None:
    """The bundle and every document a served delivery used (H8); None for any other delivery."""

    view = data_access.host_authority
    return view.evidence() if isinstance(view, HostAuthorityView) else None


class HostAuthorityRecorder:
    """Records a host authority bundle.

    While the kernel serves the declared subjects from the estate, every
    declared read those deliveries make is kept with its exact input and result.
    The kernel writes no file: ``attach_to`` puts the whole bundle, every file
    with its bytes and digest, in a recorded delivery's evidence, and the host
    persists it. A read recorded twice with different results makes the
    recording incoherent, and no bundle is produced.
    """

    def __init__(self, bundle_id: str, serves: Iterable[str]) -> None:
        self.bundle_id = bundle_id
        self.serves = frozenset(serves)
        self._lock = threading.Lock()
        self._reads: list[tuple[str, object, Mapping[str, Any]]] = []
        self._authority: Mapping[str, Any] | None = None
        self._conflict: str | None = None

    def records_envelope(self, envelope: Mapping[str, Any]) -> bool:
        request = envelope.get("request")
        subject = request.get("subject") if isinstance(request, Mapping) else None
        return _text(subject) and subject in self.serves

    def record_authority(self, authority: Mapping[str, Any]) -> None:
        with self._lock:
            if self._authority is None:
                self._authority = copy.deepcopy(authority)

    def record(self, read_id: str, input_value: object, result: Mapping[str, Any]) -> None:
        key = _canonical(input_value)
        with self._lock:
            existing = next((item for item in self._reads if item[0] == read_id and _canonical(item[1]) == key), None)
            if existing is None:
                self._reads.append((read_id, copy.deepcopy(input_value), copy.deepcopy(result)))
            elif _canonical(existing[2]) != _canonical(result) and self._conflict is None:
                self._conflict = read_id

    def recording(self, data_access: DataAccess) -> DataAccess:
        """A recording view of ``data_access``: every read it serves is kept."""

        self.record_authority(data_access.authority)

        def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
            result = data_access.read(read_id, input_value, options)
            if isinstance(result, Mapping):
                self.record(read_id, input_value, result)
            return result

        return DataAccess(authority=data_access.authority, read=read, declarations=data_access.declarations)

    def snapshot(self) -> dict[str, Any]:
        """The bundle recorded so far: ``{bundleId, manifestDigest, files: [{path, digest, base64}]}``.

        The manifest comes first; its digest is the pin the host declares.
        """

        with self._lock:
            if self._conflict is not None:
                raise HostAuthorityError(
                    "HOST_AUTHORITY_RECORDING_INCOHERENT", "A read was recorded twice with different results: " + self._conflict
                )
            if self._authority is None:
                raise HostAuthorityError("HOST_AUTHORITY_RECORDING_EMPTY", "No served delivery was recorded.")
            files: list[dict[str, str]] = []

            def file(relative: str, data: bytes) -> dict[str, str]:
                digest = host_authority_digest(data)
                if not any(item["path"] == relative for item in files):
                    files.append({"path": relative, "digest": digest, "base64": base64.b64encode(data).decode("ascii")})
                return {"path": relative, "digest": digest}

            def document(value: object) -> dict[str, str]:
                data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                return file("reads/" + host_authority_digest(data)[len("sha256:"):] + ".json", data)

            documents = [
                {"read": read_id, "input": input_value, **document(result)}
                for read_id, input_value, result in sorted(
                    self._reads,
                    key=lambda item: (item[0], json.dumps(item[1], ensure_ascii=False, separators=(",", ":"))),
                )
            ]
            manifest = {
                "bundleType": HOST_AUTHORITY_BUNDLE_TYPE,
                "bundleId": self.bundle_id,
                "serves": sorted(self.serves),
                "dataAccessAuthority": document(self._authority),
                "documents": documents,
            }
            manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
            manifest_digest = host_authority_digest(manifest_bytes)
            files.insert(0, {"path": "manifest.json", "digest": manifest_digest,
                             "base64": base64.b64encode(manifest_bytes).decode("ascii")})
            return {"bundleId": self.bundle_id, "manifestDigest": manifest_digest, "files": files}

    def attach_to(self, result: dict[str, Any]) -> None:
        """Put the bundle recorded so far, or the refusal that stopped it, in ``outcome.evidence.hostAuthorityRecording`` (H9)."""

        outcome = result.get("outcome")
        if not isinstance(outcome, dict):
            return
        evidence = outcome.get("evidence")
        if not isinstance(evidence, dict):
            evidence = outcome["evidence"] = {}
        try:
            evidence["hostAuthorityRecording"] = self.snapshot()
        except HostAuthorityError as refused:
            evidence["hostAuthorityRecording"] = {"refused": refused.code, "message": str(refused)}
