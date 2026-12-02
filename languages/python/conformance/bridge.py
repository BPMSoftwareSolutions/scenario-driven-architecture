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
import importlib
import inspect
import json
import os
import re
import sys

ROOT = os.environ["SDA_CONFORMANCE_ROOT"]
with open(os.environ["SDA_CONFORMANCE_BINDINGS"], encoding="utf-8") as handle:
    BINDINGS = json.load(handle)
sys.path.insert(0, os.path.join(ROOT, BINDINGS["moduleRoot"]))
OPERATIONS = {operation["providerProfileId"]: operation for operation in BINDINGS["operations"]}
PROVIDERS: dict = {}
INSTANCES: dict = {}
# The stubs that live as long as an instance (declared in its factory or initialize arguments).
INSTANCE_STUBS: dict = {}
LEADING_CODE = re.compile(r"^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])")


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
    """A declared encoding turns the selected value into bytes."""
    if encoding == "utf-8":
        return str(value).encode("utf-8")
    if encoding == "json-text":
        return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if encoding == "base64":
        return base64.b64decode(str(value))
    if encoding == "hex":
        return bytes.fromhex(str(value))
    return value


def recorded(value):
    """The JSON a stub records for an argument; a value without a JSON form is {"$native": true}."""
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, (list, tuple)):
        return [recorded(item) for item in value]
    if isinstance(value, dict):
        return {str(key): recorded(member) for key, member in value.items()}
    return {"$native": True}


def same_json(left, right) -> bool:
    return json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True)


def stub_callable(stub_id, declared, request, stubs):
    """A declared stub collaborator: answers from its table and records every call."""
    answers = declared["answers"]
    if isinstance(answers, dict):
        answers = select(request.get(answers["from"]), answers.get("path")) or []
    stub = {"id": stub_id, "calls": []}
    stubs.append(stub)

    def respond(args):
        arguments = recorded(list(args))
        stub["calls"].append(arguments)
        entry = next((candidate for candidate in answers
                      if "match" in candidate and same_json(candidate["match"], arguments)), None)
        if entry is None:
            entry = next((candidate for candidate in reversed(answers) if "match" not in candidate), None)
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


class StubObject(dict):
    """A stub object: its members are reachable as keys (a carrier mapping) and as attributes."""

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as error:
            raise AttributeError(name) from error


def stub_of(declared, request, stubs):
    if "members" not in declared:
        return stub_callable(declared["id"], declared, request, stubs)
    return StubObject({member: stub_callable(f"{declared['id']}.{member}", member_declared, request, stubs)
                       for member, member_declared in declared["members"].items()})


def export_of(operation_id, module_name, export):
    try:
        exported = importlib.import_module(module_name)
        for member in export.split("."):
            exported = getattr(exported, member)
        return exported
    except (ImportError, AttributeError) as error:
        raise Fault("PROVIDER_NOT_RESOLVED", f"{operation_id}: {error}") from error


def arguments_of(declared, request, fallback, operation, stubs):
    values = []
    for argument in declared if declared is not None else [fallback]:
        if "stub" in argument:
            values.append(stub_of(argument["stub"], request, stubs))
            continue
        if "call" in argument:
            call = argument["call"]
            exported = export_of(operation["providerProfileId"], call.get("providerModule", operation["providerModule"]),
                                 call["providerExport"])
            if not callable(exported):
                raise Fault("MEMBER_NOT_CALLABLE", f"{operation['providerProfileId']}: {call['providerExport']}")
            values.append(settle(exported(*arguments_of(call.get("arguments", []), request, None, operation, stubs))))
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


def invoke(request, stubs):
    operation, exported = provider_of(request["operation"])
    callable_ = exported
    if operation.get("factory") is True:
        instance = request["instance"]
        if instance not in INSTANCES:
            lasting = INSTANCE_STUBS.setdefault(instance, [])
            # A python class is its own constructor, so construct needs nothing more.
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
    arguments = arguments_of(operation.get("arguments"), request, {"from": "input"}, operation, stubs)
    return decoded(operation, call_unchanged(operation, callable_, arguments))


def code_of(error):
    code = getattr(error, "code", None)
    if isinstance(code, str) and code:
        return code
    leading = LEADING_CODE.match(str(error))
    return leading.group(1) if leading else type(error).__name__


def drained(stubs):
    """The calls the step's stubs received while it was answered; nothing when it has none."""
    if not stubs:
        return {}
    calls: dict = {}
    for stub in stubs:
        if stub["calls"]:
            calls.setdefault(stub["id"], []).extend(stub["calls"])
            stub["calls"] = []
    return {"calls": calls}


def answer(request):
    request_id = request.get("requestId", 1)
    if "release" in request:
        INSTANCES.pop(request["release"], None)
        INSTANCE_STUBS.pop(request["release"], None)
        return {"requestId": request_id, "released": True}
    stubs: list = []

    def every_stub():
        return INSTANCE_STUBS.get(request.get("instance"), []) + stubs

    try:
        value = invoke(request, stubs)
    except Fault as fault:
        return {"requestId": request_id, "fault": {"code": fault.fault_code, "message": str(fault)}}
    except Exception as error:  # every exception the provider raises is its refusal
        return {"requestId": request_id, "refusal": {"code": code_of(error), "message": str(error)}, **drained(every_stub())}
    try:
        json.dumps(value, allow_nan=False)
    except (TypeError, ValueError) as error:
        return {"requestId": request_id, "fault": {"code": "VALUE_NOT_JSON", "message": str(error)}}
    return {"requestId": request_id, "value": value, **drained(every_stub())}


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
