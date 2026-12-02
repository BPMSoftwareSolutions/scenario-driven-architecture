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
LEADING_CODE = re.compile(r"^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])")


class Fault(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.fault_code = code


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
    return value


def arguments_of(declared, request, fallback):
    values = []
    for argument in declared if declared is not None else [fallback]:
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
        try:
            module = importlib.import_module(operation["providerModule"])
            exported = module
            for member in operation["providerExport"].split("."):
                exported = getattr(exported, member)
            PROVIDERS[operation_id] = exported
        except (ImportError, AttributeError) as error:
            raise Fault("PROVIDER_NOT_RESOLVED", f"{operation_id}: {error}") from error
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


def invoke(request):
    operation, exported = provider_of(request["operation"])
    callable_ = exported
    if operation.get("factory") is True:
        instance = request["instance"]
        if instance not in INSTANCES:
            # A python class is its own constructor, so construct needs nothing more.
            created = call_unchanged(operation, exported, arguments_of(operation.get("factoryArguments"), request, {"from": "configuration"}))
            initialize = operation.get("initialize")
            if initialize:
                call_unchanged(operation, member_of(created, initialize["member"], request["operation"]),
                               arguments_of(initialize.get("arguments", []), request, None))
            INSTANCES[instance] = created
        callable_ = INSTANCES[instance]
        if operation.get("invoke"):
            callable_ = member_of(callable_, operation["invoke"], request["operation"])
        if not callable(callable_):
            raise Fault("FACTORY_RESULT_NOT_CALLABLE", request["operation"])
    return call_unchanged(operation, callable_, arguments_of(operation.get("arguments"), request, {"from": "input"}))


def code_of(error):
    code = getattr(error, "code", None)
    if isinstance(code, str) and code:
        return code
    leading = LEADING_CODE.match(str(error))
    return leading.group(1) if leading else type(error).__name__


def answer(request):
    request_id = request.get("requestId", 1)
    if "release" in request:
        INSTANCES.pop(request["release"], None)
        return {"requestId": request_id, "released": True}
    try:
        value = invoke(request)
    except Fault as fault:
        return {"requestId": request_id, "fault": {"code": fault.fault_code, "message": str(fault)}}
    except Exception as error:  # every exception the provider raises is its refusal
        return {"requestId": request_id, "refusal": {"code": code_of(error), "message": str(error)}}
    try:
        json.dumps(value, allow_nan=False)
    except (TypeError, ValueError) as error:
        return {"requestId": request_id, "fault": {"code": "VALUE_NOT_JSON", "message": str(error)}}
    return {"requestId": request_id, "value": value}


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
        sys.stdout.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
