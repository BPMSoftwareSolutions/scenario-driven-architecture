"""The python target's conformance bridge: a resolver body.

It reads conformance-bridge-request.v1 lines on stdin, resolves each operation
from the target's conformance bindings (module and function, through importlib),
invokes it, and answers conformance-bridge-answer.v1 lines on stdout. It holds no
comparison, no schema knowledge, no suite and no operation identity: everything
it resolves is declared in the bindings document.
"""

from __future__ import annotations

import asyncio
import base64
import copy
import dataclasses
import enum
import importlib
import inspect
import io
import json
import os
import pathlib
import re
import sys
from collections.abc import Mapping

ROOT = os.environ["SDA_CONFORMANCE_ROOT"]
with open(os.environ["SDA_CONFORMANCE_BINDINGS"], encoding="utf-8") as handle:
    BINDINGS = json.load(handle)
sys.path.insert(0, os.path.join(ROOT, BINDINGS["moduleRoot"]))
OPERATIONS = {operation["providerProfileId"]: operation for operation in BINDINGS["operations"]}
PROVIDERS: dict = {}
INSTANCES: dict = {}
# The collaborators (stubs, observers, out streams) that live as long as an
# instance: those declared in its factory or initialize arguments.
INSTANCE_COLLABORATORS: dict = {}
# Every stub call and observer emission, in order, since the last answer.
SEQUENCE: list = []
LEADING_CODE = re.compile(r"^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])")
NATIVE = object()


class Fault(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.fault_code = code


class StubRefusal(RuntimeError):
    """A declared stub collaborator's refusal; its code is the message's leading code."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.code = re.match(r"^[A-Z][A-Z0-9_]*", message).group(0)


def select(source, member_path):
    if member_path is None:
        return source
    current = source
    for member in member_path.split("."):
        if not isinstance(current, dict):
            return None
        current = current.get(member)
    return current


def encoded(value, encoding):
    """A declared encoding turns the selected value into bytes, or a repository path into an absolute one."""
    if encoding == "utf-8":
        return str(value).encode("utf-8")
    if encoding == "json-text":
        return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if encoding == "base64":
        return base64.b64decode(str(value))
    if encoding == "hex":
        return bytes.fromhex(str(value))
    if encoding == "path":
        return os.path.normpath(os.path.join(ROOT, str(value)))
    return value


def directory_path(request, declared):
    """A fresh directory of the vector, or a file inside it: <name> or <name>/<relative path>."""
    name, *inside = declared.split("/")
    directory = (request.get("directories") or {}).get(name)
    if not isinstance(directory, str):
        raise Fault("DIRECTORY_NOT_DECLARED", name)
    return os.path.join(directory, *inside)


def json_form(value, native):
    """A value as JSON by the bridges' one rule: a record or plain object as its public
    members, a path as its string with / separators, a pattern as its pattern, an enum
    as its name. A value without a JSON form is native(value)."""
    if isinstance(value, enum.Enum):
        return value.name
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, pathlib.PurePath):
        return value.as_posix()
    if isinstance(value, re.Pattern):
        return value.pattern
    if isinstance(value, Mapping):
        return {str(key): json_form(member, native) for key, member in value.items()}
    if isinstance(value, tuple) and hasattr(value, "_fields"):
        return {field: json_form(getattr(value, field), native) for field in value._fields}
    if isinstance(value, (list, tuple)):
        return [json_form(item, native) for item in value]
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {field.name: json_form(getattr(value, field.name), native) for field in dataclasses.fields(value)}
    if not callable(value) and hasattr(value, "__dict__") and not isinstance(value, (type, io.IOBase)):
        return {key: json_form(member, native) for key, member in vars(value).items() if not key.startswith("_")}
    return native(value)


def recorded(value):
    """The JSON a collaborator records; a value without a JSON form is {"$native": true}."""
    return json_form(value, lambda _: {"$native": True})


def answered_value(value):
    def no_form(native):
        raise Fault("VALUE_NOT_JSON", f"{type(native).__name__} has no JSON form")
    return json_form(value, no_form)


def same_json(left, right) -> bool:
    return json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True)


def stub_callable(stub_id, declared, request, collaborators):
    """A declared stub collaborator: answers from its table and records every call."""
    answers = declared["answers"]
    if isinstance(answers, dict):
        answers = select(request.get(answers["from"]), answers.get("path")) or []
    stub = {"kind": "stub", "id": stub_id, "received": [], "count": 0}
    collaborators.append(stub)

    def respond(args):
        arguments = recorded(list(args))
        index = stub["count"]
        stub["count"] += 1
        stub["received"].append(arguments)
        SEQUENCE.append(stub_id)

        def matches(candidate):
            return "match" in candidate and same_json(candidate["match"], arguments)

        entry = (next((c for c in answers if c.get("call") == index and matches(c)), None)
                 or next((c for c in answers if c.get("call") == index and "match" not in c), None)
                 or next((c for c in answers if "call" not in c and matches(c)), None)
                 or next((c for c in reversed(answers) if "call" not in c and "match" not in c), None))
        if entry is None:
            raise StubRefusal(f"STUB_UNANSWERED: {stub_id} {json.dumps(arguments)}")
        if "refusal" in entry:
            raise StubRefusal(entry["refusal"])
        return copy.deepcopy(entry.get("value"))

    if declared.get("async") is True:
        async def answer_async(*args, **_):
            return respond(args)
        return answer_async

    def answer_now(*args, **_):
        return respond(args)
    return answer_now


class CollaboratorObject(dict):
    """A stub or observer object: its members are reachable as keys (a carrier mapping) and as attributes."""

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as error:
            raise AttributeError(name) from error


def stub_of(declared, request, collaborators):
    if "members" not in declared:
        return stub_callable(declared["id"], declared, request, collaborators)
    return CollaboratorObject({member: stub_callable(f"{declared['id']}.{member}", member_declared, request, collaborators)
                               for member, member_declared in declared["members"].items()})


def observer_callable(observer_id, collaborators):
    """An observer: a sink that records each emission and answers nothing."""
    observer = {"kind": "observer", "id": observer_id, "received": []}
    collaborators.append(observer)

    def emit(*args, **_):
        observer["received"].append(recorded(args[0] if len(args) == 1 else list(args)))
        SEQUENCE.append(observer_id)
    return emit


def observer_of(declared, collaborators):
    if "members" not in declared:
        return observer_callable(declared["id"], collaborators)
    return CollaboratorObject({member: observer_callable(f"{declared['id']}.{member}", collaborators)
                               for member in declared["members"]})


def stream_of(declared, request, collaborators):
    """A captured text stream: a readable holding the declared text, or a writable whose text is captured."""
    if "in" in declared:
        text = declared["in"]
        if isinstance(text, dict):
            text = select(request.get(text["from"]), text.get("path"))
        return io.StringIO("" if text is None else str(text))
    written = io.StringIO()
    collaborators.append({"kind": "stream", "id": declared["out"], "stream": written, "taken": 0})
    return written


def export_of(operation_id, module_name, export):
    try:
        exported = importlib.import_module(module_name)
        for member in export.split("."):
            exported = getattr(exported, member)
        return exported
    except (ImportError, AttributeError) as error:
        raise Fault("PROVIDER_NOT_RESOLVED", f"{operation_id}: {error}") from error


def arguments_of(declared, request, fallback, operation, collaborators):
    values = []
    for argument in declared if declared is not None else [fallback]:
        if "stub" in argument:
            values.append(stub_of(argument["stub"], request, collaborators))
            continue
        if "observer" in argument:
            values.append(observer_of(argument["observer"], collaborators))
            continue
        if "stream" in argument:
            values.append(stream_of(argument["stream"], request, collaborators))
            continue
        if "call" in argument:
            call = argument["call"]
            exported = export_of(operation["providerProfileId"], call.get("providerModule", operation["providerModule"]),
                                 call["providerExport"])
            if not callable(exported):
                raise Fault("MEMBER_NOT_CALLABLE", f"{operation['providerProfileId']}: {call['providerExport']}")
            values.append(settle(exported(*arguments_of(call.get("arguments", []), request, None, operation, collaborators))))
            continue
        if argument.get("from") == "directory":
            values.append(directory_path(request, argument["path"]))
            continue
        if "literal" in argument:
            value = copy.deepcopy(argument["literal"])
        else:
            source = request.get("input") if argument["from"] == "input" else request.get("configuration")
            value = select(copy.deepcopy(source), argument.get("path"))
        values.append(encoded(value, argument.get("encoding")))
    return values


def member_of(instance, member, operation_id):
    found = getattr(instance, member, None)
    if not callable(found):
        raise Fault("MEMBER_NOT_CALLABLE", f"{operation_id}: {member}")
    return found


def provider_of(operation_id):
    operation = OPERATIONS.get(operation_id)
    if operation is None:
        raise Fault("OPERATION_NOT_BOUND", operation_id)
    if operation_id not in PROVIDERS:
        PROVIDERS[operation_id] = export_of(operation_id, operation["providerModule"], operation["providerExport"])
    return operation, PROVIDERS[operation_id]


def settle(value):
    return asyncio.run(value) if inspect.isawaitable(value) else value


def call_unchanged(operation, callable_, arguments):
    """A provider declared pure may not change what it was given."""
    before = json.dumps(arguments, default=repr) if operation.get("effectClassification") == "pure" else None
    result = settle(callable_(*arguments))
    if before is not None and json.dumps(arguments, default=repr) != before:
        raise Fault("ARGUMENT_MUTATED", f"{operation['providerProfileId']} is declared pure but changed its arguments")
    return result


def decoded(operation, result):
    """A declared result decoding turns a byte result into text."""
    decoding = operation.get("result")
    if decoding is None:
        return result
    if not isinstance(result, (bytes, bytearray, memoryview)):
        raise Fault("RESULT_NOT_BYTES", f"{operation['providerProfileId']} declares a {decoding} result")
    if decoding == "hex":
        return bytes(result).hex()
    try:
        return bytes(result).decode("utf-8", errors="strict")
    except UnicodeDecodeError as error:
        raise Fault("RESULT_NOT_UTF8", f"{operation['providerProfileId']}: {error}") from error


def invoke(request, collaborators):
    operation, exported = provider_of(request["operation"])
    # A python class is its own constructor, so construct needs nothing more, with or without factory.
    callable_ = exported
    if operation.get("factory") is True:
        instance = request["instance"]
        if instance not in INSTANCES:
            lasting = INSTANCE_COLLABORATORS.setdefault(instance, [])
            created = call_unchanged(operation, exported, arguments_of(operation.get("factoryArguments"), request,
                                                                       {"from": "configuration"}, operation, lasting))
            initialize = operation.get("initialize")
            if initialize:
                call_unchanged(operation, member_of(created, initialize["member"], request["operation"]),
                               arguments_of(initialize.get("arguments", []), request, None, operation, lasting))
            INSTANCES[instance] = created
        callable_ = INSTANCES[instance]
        if operation.get("invoke"):
            callable_ = member_of(callable_, operation["invoke"], request["operation"])
        if not callable(callable_):
            raise Fault("FACTORY_RESULT_NOT_CALLABLE", request["operation"])
    arguments = arguments_of(operation.get("arguments"), request, {"from": "input"}, operation, collaborators)
    return decoded(operation, call_unchanged(operation, callable_, arguments))


def code_of(error):
    code = getattr(error, "code", None)
    if isinstance(code, str) and code:
        return code
    leading = LEADING_CODE.match(str(error))
    return leading.group(1) if leading else type(error).__name__


def drained(collaborators):
    """What the step's collaborators received while it was answered: calls of its stubs,
    emissions of its observers, the order of both, and the text of its out streams;
    nothing for a kind the step does not have."""
    order = list(SEQUENCE)
    SEQUENCE.clear()
    result: dict = {}

    def received(kind):
        found = [collaborator for collaborator in collaborators if collaborator["kind"] == kind]
        if not found:
            return None
        by_id: dict = {}
        for collaborator in found:
            if collaborator["received"]:
                by_id.setdefault(collaborator["id"], []).extend(collaborator["received"])
                collaborator["received"] = []
        return by_id

    calls = received("stub")
    observed = received("observer")
    if calls is not None:
        result["calls"] = calls
    if observed is not None:
        result["observed"] = observed
    if calls is not None or observed is not None:
        result["sequence"] = order
    streams = [collaborator for collaborator in collaborators if collaborator["kind"] == "stream"]
    if streams:
        texts: dict = {}
        for stream in streams:
            text = stream["stream"].getvalue()
            if len(text) > stream["taken"]:
                texts[stream["id"]] = texts.get(stream["id"], "") + text[stream["taken"]:]
                stream["taken"] = len(text)
        result["streams"] = texts
    return result


def answer(request):
    request_id = request.get("requestId", 1)
    if "release" in request:
        INSTANCES.pop(request["release"], None)
        INSTANCE_COLLABORATORS.pop(request["release"], None)
        return {"requestId": request_id, "released": True}
    collaborators: list = []

    def every_collaborator():
        return INSTANCE_COLLABORATORS.get(request.get("instance"), []) + collaborators

    try:
        value = invoke(request, collaborators)
    except Fault as fault:
        SEQUENCE.clear()
        return {"requestId": request_id, "fault": {"code": fault.fault_code, "message": str(fault)}}
    except Exception as error:  # every exception the provider raises is its refusal
        return {"requestId": request_id, "refusal": {"code": code_of(error), "message": str(error)}, **drained(every_collaborator())}
    try:
        value = answered_value(value)
        json.dumps(value, allow_nan=False)
    except Fault as fault:
        SEQUENCE.clear()
        return {"requestId": request_id, "fault": {"code": fault.fault_code, "message": str(fault)}}
    except (TypeError, ValueError) as error:
        SEQUENCE.clear()
        return {"requestId": request_id, "fault": {"code": "VALUE_NOT_JSON", "message": str(error)}}
    return {"requestId": request_id, "value": value, **drained(every_collaborator())}


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            request = json.loads(line)
        except ValueError as error:
            result = {"requestId": 1, "fault": {"code": "REQUEST_NOT_JSON", "message": str(error)}}
        else:
            result = answer(request)
        # Escaped, so a lone surrogate a provider echoes crosses as JSON text, not as unencodable bytes.
        sys.stdout.write(json.dumps(result, separators=(",", ":")) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
