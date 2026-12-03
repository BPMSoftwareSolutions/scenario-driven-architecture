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
import threading
import time
import typing
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone

ROOT = os.environ["SDA_CONFORMANCE_ROOT"]
with open(os.environ["SDA_CONFORMANCE_BINDINGS"], encoding="utf-8") as handle:
    BINDINGS = json.load(handle)
sys.path.insert(0, os.path.join(ROOT, BINDINGS["moduleRoot"]))
OPERATIONS = {operation["providerProfileId"]: operation for operation in BINDINGS["operations"]}
PROVIDERS: dict = {}
INSTANCES: dict = {}
# The collaborators (stubs, observers, out streams, clocks) that live as long as
# an instance: those declared in its factory or initialize arguments.
INSTANCE_COLLABORATORS: dict = {}
# The native results steps kept, by instance, then by name.
KEPT: dict = {}
# Every stub call, observer emission and gate opening, in order, since the last answer.
SEQUENCE: list = []
LEADING_CODE = re.compile(r"^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])")
NATIVE = object()
MISSING = object()
# Collaborators record from the provider's own threads in a gated step.
LOCK = threading.RLock()
# The step being answered: its request, its operation and its own collaborators;
# its gates; and a fault a collaborator raised inside the provider (reported
# instead of its outcome).
CURRENT: dict = {"request": None, "operation": None, "collaborators": []}
GATES: dict | None = None
STEP_FAULT: list = [None]
# Cancellation tokens waiting for a gate to open, by gate.
ON_GATE_OPEN: dict = {}

# A gated step opens the next declared gate once it has been idle this long; a
# hold waits at most HOLD_BOUND; an abandoned call gets ABANDON to unwind.
QUIET = 0.1
POLL = 0.005
ABANDON = 5.0
HOLD_BOUND = 30.0
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


class Fault(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.fault_code = code


class StubRefusal(RuntimeError):
    """A declared stub collaborator's refusal; its code is the message's leading code,
    and an object refusal carries its details and exit code."""

    def __init__(self, declared) -> None:
        message = declared["message"] if isinstance(declared, dict) else declared
        super().__init__(message)
        self.code = re.match(r"^[A-Z][A-Z0-9_]*", message).group(0)
        if isinstance(declared, dict):
            if "details" in declared:
                self.details = copy.deepcopy(declared["details"])
            if "exitCode" in declared:
                self.exit_code = declared["exitCode"]


def fault_inside(code, message):
    """A collaborator's fault inside the provider: the step answers it, and the
    collaborator refuses so the provider unwinds."""
    with LOCK:
        if STEP_FAULT[0] is None:
            STEP_FAULT[0] = Fault(code, message)
    return StubRefusal(f"{code}: {message}")


def select(source, member_path):
    if member_path is None:
        return source
    current = source
    for member in member_path.split("."):
        if not isinstance(current, dict):
            return None
        current = current.get(member)
    return current


def selected(declared, request):
    return select(request.get(declared["from"]), declared.get("path"))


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
        return {camel_case(field.name): json_form(getattr(value, field.name), native) for field in dataclasses.fields(value)}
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


def kept_value(value):
    """A kept result answers its JSON form, or {"$native": true} when it has none."""
    try:
        form = answered_value(value)
        json.dumps(form, allow_nan=False)
        return form
    except (Fault, TypeError, ValueError, RecursionError):
        return {"$native": True}


def same_json(left, right) -> bool:
    return json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True)


def snake_case(name):
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def camel_case(name):
    first, *rest = name.split("_")
    return first + "".join(part[:1].upper() + part[1:] for part in rest)


class TypedValue:
    """A typed value declared as data: it becomes the native value of the parameter's own type."""

    def __init__(self, value):
        self.value = value


def typed_from(cls, declared, label):
    """A dataclass from its declared members (camelCase as snake_case): a member the value omits takes the
    type's default, or None where the type declares none."""
    if not (inspect.isclass(cls) and dataclasses.is_dataclass(cls)) or not isinstance(declared, dict):
        raise Fault("ARGUMENT_NOT_CONVERTIBLE", f"{label}: a typed value is not a dataclass built from an object")
    fields = {field.name: field for field in dataclasses.fields(cls)}
    given = {snake_case(member): value for member, value in declared.items()}
    unknown = sorted(set(given) - set(fields))
    if unknown:
        raise Fault("ARGUMENT_NOT_CONVERTIBLE", f"{label}: {cls.__name__} has no member {unknown[0]}")
    arguments = {name: given[name] for name in fields if name in given}
    for name, field in fields.items():
        if name not in given and field.default is dataclasses.MISSING and field.default_factory is dataclasses.MISSING:
            arguments[name] = None
    return cls(**arguments)


def typed_arguments(callable_, arguments, label):
    """Typed values built for the callable: its class when one is the only argument of a construction, else
    the dataclass its parameter's annotation names. Returns (arguments, built) where built is MISSING unless
    the construction was the whole call."""
    if not any(isinstance(argument, TypedValue) for argument in arguments):
        return arguments, MISSING
    if inspect.isclass(callable_) and len(arguments) == 1:
        return arguments, typed_from(callable_, arguments[0].value, label)
    try:
        parameters = list(inspect.signature(callable_).parameters.values())
        hints = typing.get_type_hints(callable_)
    except (TypeError, ValueError, NameError) as error:
        raise Fault("ARGUMENT_NOT_CONVERTIBLE", f"{label}: {error}") from error
    built = []
    for index, argument in enumerate(arguments):
        if isinstance(argument, TypedValue):
            if index >= len(parameters) or parameters[index].name not in hints:
                raise Fault("ARGUMENT_NOT_CONVERTIBLE", f"{label}: typed argument {index} has no annotated parameter")
            argument = typed_from(hints[parameters[index].name], argument.value, label)
        built.append(argument)
    return built, MISSING


# ---- gates ----

def activity():
    with LOCK:
        if GATES is not None:
            GATES["last"] = time.monotonic()


def open_gate(name):
    with LOCK:
        fires = ON_GATE_OPEN.pop(name, [])
    for fire in fires:
        fire()
    with LOCK:
        gates = GATES
        if gates is None or name in gates["open"]:
            return
        gates["open"].add(name)
        SEQUENCE.append(f"release:{name}")
        gates["last"] = time.monotonic()
        gates["events"].setdefault(name, threading.Event()).set()


def _held(name):
    """Registers a hold at a gate of the step: None when the gate is already open."""
    with LOCK:
        gates = GATES
        if gates is None:
            raise fault_inside("GATE_NOT_DECLARED", f"a call holds at '{name}' in a step that declares no gates")
        if name in gates["open"]:
            return None
        event = gates["events"].setdefault(name, threading.Event())
        gates["held"].append(name)
        gates["last"] = time.monotonic()
        return gates, event


def _unheld(gates, name, opened):
    with LOCK:
        gates["held"].remove(name)
        gates["last"] = time.monotonic()
    if not opened:
        raise fault_inside("GATE_NEVER_RELEASED", f"'{name}' did not open within {HOLD_BOUND:g} s")
    if gates["abandoned"]:
        raise StubRefusal(f"GATE_NEVER_RELEASED: '{name}'")


def hold(name):
    """A synchronous hold: the calling thread waits until the gate opens."""
    registered = _held(name)
    if registered is None:
        return
    gates, event = registered
    opened = False
    try:
        opened = event.wait(HOLD_BOUND)
    finally:
        _unheld(gates, name, opened or event.is_set())


async def hold_async(name):
    """An asynchronous hold: the coroutine waits without blocking its loop."""
    registered = _held(name)
    if registered is None:
        return
    gates, event = registered
    deadline = time.monotonic() + HOLD_BOUND
    try:
        while not event.is_set() and time.monotonic() < deadline:
            await asyncio.sleep(POLL)
    finally:
        _unheld(gates, name, event.is_set())


def gated(request, run):
    """A gated step: the call runs on its own thread while the bridge opens the
    declared gates in order, each once the step is idle (the call has not settled,
    a call is held, and nothing happened for the quiet interval). Idle with the
    order exhausted and a call still held, the step faults GATE_NEVER_RELEASED."""
    global GATES
    gates = {"open": set(), "events": {}, "held": [], "order": list(request["gates"]),
             "last": time.monotonic(), "abandoned": False}
    with LOCK:
        GATES = gates
    outcome: dict = {}

    def target():
        try:
            outcome["value"] = run()
        except BaseException as error:  # the step's outcome, crossed back to this thread
            outcome["error"] = error

    worker = threading.Thread(target=target, daemon=True)
    worker.start()
    while worker.is_alive():
        worker.join(POLL)
        if not worker.is_alive():
            break
        with LOCK:
            if not gates["held"] or time.monotonic() - gates["last"] < QUIET:
                continue
            while gates["order"] and gates["order"][0] in gates["open"]:
                gates["order"].pop(0)
            following = gates["order"].pop(0) if gates["order"] else None
            held = list(dict.fromkeys(gates["held"]))
        if following is not None:
            open_gate(following)
            continue
        with LOCK:
            if STEP_FAULT[0] is None:
                STEP_FAULT[0] = Fault("GATE_NEVER_RELEASED", "held at " + ", ".join(f"'{name}'" for name in held))
            gates["abandoned"] = True
            events = list(gates["events"].values())
        for event in events:
            event.set()
        worker.join(ABANDON)
        break
    # An abandoned call that never unwinds is left behind: the step answers its fault.
    abandoned = gates["abandoned"] and worker.is_alive()
    with LOCK:
        GATES = None
    if abandoned:
        return None
    if "error" in outcome:
        raise outcome["error"]
    return outcome.get("value")


# ---- clocks ----

DURATION = re.compile(r"(\d+(?:\.\d+)?)([HMS])")
UNIT = {"H": 3_600_000, "M": 60_000, "S": 1000}


def milliseconds(duration):
    if isinstance(duration, (int, float)) and not isinstance(duration, bool):
        return duration
    return sum(float(amount) * UNIT[unit] for amount, unit in DURATION.findall(str(duration)))


def instant_milliseconds(instant):
    if isinstance(instant, (int, float)) and not isinstance(instant, bool):
        return instant
    parsed = datetime.fromisoformat(str(instant).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return ((parsed - EPOCH) // timedelta(microseconds=1)) / 1000


def wall(now):
    return EPOCH + timedelta(milliseconds=now)


def text_of(now):
    instant = wall(now)
    return instant.strftime("%Y-%m-%dT%H:%M:%S.") + f"{instant.microsecond // 1000:03d}Z"


def clock_of(declared, request, collaborators):
    """A declared clock: each reading answers the next instant (the last repeats), or
    at plus step per earlier reading, plus what stubs advanced it by, in its form."""
    instants = declared.get("instants")
    if isinstance(instants, dict):
        instants = selected(instants, request)
    if "instants" in declared and (not isinstance(instants, list) or not instants):
        raise Fault("CLOCK_NOT_DECLARED", "its instants select no list")
    first = instants[0] if instants is not None else declared.get("at")
    numeric = isinstance(first, (int, float)) and not isinstance(first, bool)
    form = declared.get("reads") or ("milliseconds" if numeric else "text")
    clock = {"kind": "clock", "id": declared.get("id", "clock"), "readings": 0, "advanced": 0}
    collaborators.append(clock)

    def read(*_, **__):
        with LOCK:
            reading = clock["readings"]
            clock["readings"] += 1
            advanced = clock["advanced"]
        if instants is not None:
            base = instant_milliseconds(instants[min(reading, len(instants) - 1)])
        else:
            base = instant_milliseconds(declared["at"]) + reading * milliseconds(declared.get("step", 0))
        now = base + advanced
        if form == "seconds":
            return now / 1000
        if form in ("nanoseconds", "timestamp"):
            return now * 1_000_000
        if form == "instant":
            return wall(now)
        if form == "text":
            return text_of(now)
        return now
    return read


def advance_clocks(advance):
    request = CURRENT["request"] or {}
    every = INSTANCE_COLLABORATORS.get(request.get("instance"), []) + CURRENT["collaborators"]
    for clock_id, by in advance.items():
        clock = next((c for c in every if c["kind"] == "clock" and c["id"] == clock_id), None)
        if clock is None:
            raise fault_inside("CLOCK_NOT_DECLARED", f"a stub advances the undeclared clock '{clock_id}'")
        with LOCK:
            clock["advanced"] += milliseconds(by)


# ---- cancellation ----

class CancellationToken:
    """A cancellation token: called, it answers whether it is cancelled; it answers
    is_set() and wait() like an event."""

    def __init__(self, cancelled=False):
        self._event = threading.Event()
        if cancelled:
            self._event.set()

    def __call__(self, *_, **__):
        return self._event.is_set()

    def is_set(self):
        return self._event.is_set()

    def set(self):
        self._event.set()

    def wait(self, timeout=None):
        return self._event.wait(timeout)

    @property
    def cancelled(self):
        return self._event.is_set()


def cancellation_of(declared):
    token = CancellationToken(declared == "cancelled")
    if isinstance(declared, dict):
        with LOCK:
            ON_GATE_OPEN.setdefault(declared["gate"], []).append(token.set)
    return token


# ---- stubs, observers, streams ----

def stub_callable(stub_id, declared, request, collaborators):
    """A declared stub collaborator: answers from its table and records every call."""
    answers = declared["answers"]
    if isinstance(answers, dict):
        answers = select(request.get(answers["from"]), answers.get("path")) or []
    stub = {"kind": "stub", "id": stub_id, "received": [], "count": 0}
    collaborators.append(stub)

    def entry_for(args):
        arguments = recorded(list(args))
        with LOCK:
            index = stub["count"]
            stub["count"] += 1
            stub["received"].append(arguments)
            SEQUENCE.append(stub_id)
            if GATES is not None:
                GATES["last"] = time.monotonic()

        def matches(candidate):
            return "match" in candidate and same_json(candidate["match"], arguments)

        entry = (next((c for c in answers if c.get("call") == index and matches(c)), None)
                 or next((c for c in answers if c.get("call") == index and "match" not in c), None)
                 or next((c for c in answers if "call" not in c and matches(c)), None)
                 or next((c for c in reversed(answers) if "call" not in c and "match" not in c), None))
        if entry is None:
            raise StubRefusal(f"STUB_UNANSWERED: {stub_id} {json.dumps(arguments)}")
        return entry

    def settle_entry(entry, args):
        """After its hold: the entry advances its clocks, opens its gates, then answers
        its value, its refusal, or what the native callable it names answers."""
        if "advance" in entry:
            advance_clocks(entry["advance"])
        for gate in entry.get("release", []):
            open_gate(gate)
        if "invoke" in entry:
            return invoke_argument(stub_id, entry, args)
        if "refusal" in entry:
            raise StubRefusal(entry["refusal"])
        return copy.deepcopy(entry.get("value"))

    if declared.get("async") is True:
        async def answer_async(*args, **_):
            entry = entry_for(args)
            if "hold" in entry:
                await hold_async(entry["hold"])
            result = settle_entry(entry, args)
            return await result if inspect.isawaitable(result) else result
        return answer_async

    def answer_now(*args, **_):
        entry = entry_for(args)
        if "hold" in entry:
            hold(entry["hold"])
        return settle_entry(entry, args)
    return answer_now


def invoke_argument(stub_id, entry, args):
    """An answer that calls back into a native callable the stub received (or a member of it)."""
    index = entry["invoke"]
    owner = args[index] if index < len(args) else None
    member = entry.get("member")
    found = owner
    if member is not None:
        found = getattr(owner, member, MISSING)
        if not callable(found):
            found = getattr(owner, snake_case(member), MISSING)
    if not callable(found):
        raise fault_inside("ARGUMENT_NOT_CALLABLE",
                           f"{stub_id} invokes argument {index}{'.' + member if member else ''}, which is not callable")
    return found(*arguments_of(entry.get("arguments", []), CURRENT["request"], None, CURRENT["operation"],
                               CURRENT["collaborators"]))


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
        emission = recorded(args[0] if len(args) == 1 else list(args))
        with LOCK:
            observer["received"].append(emission)
            SEQUENCE.append(observer_id)
            if GATES is not None:
                GATES["last"] = time.monotonic()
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


# ---- resolution ----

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
        if "typed" in argument:
            values.append(TypedValue(copy.deepcopy(selected(argument["typed"], request))))
            continue
        if "declared" in argument:
            # A collaborator the suite declares as data: the selected member is itself an argument.
            values.extend(arguments_of([selected(argument["declared"], request)], request, None, operation, collaborators))
            continue
        if "object" in argument:
            # An options bag: a dict of its member arguments, its members also reachable as attributes.
            members = list(argument["object"].items())
            built = arguments_of([member for _, member in members], request, None, operation, collaborators)
            values.append(CollaboratorObject({name: value for (name, _), value in zip(members, built)}))
            continue
        if "stubs" in argument:
            # A map of stubs by key: a dict of their callables.
            values.append({key: stub_of(stub, request, collaborators) for key, stub in argument["stubs"].items()})
            continue
        if "observer" in argument:
            values.append(observer_of(argument["observer"], collaborators))
            continue
        if "stream" in argument:
            values.append(stream_of(argument["stream"], request, collaborators))
            continue
        if "clock" in argument:
            values.append(clock_of(argument["clock"], request, collaborators))
            continue
        if "cancellation" in argument:
            values.append(cancellation_of(argument["cancellation"]))
            continue
        if "call" in argument:
            call = argument["call"]
            # A call that names a target and member calls that member of the target's value.
            if "target" in call:
                target = arguments_of([call["target"]], request, None, operation, collaborators)[0]
                values.append(settle(getattr(target, call["member"])(*arguments_of(call.get("arguments", []), request, None, operation, collaborators))))
                continue
            exported = export_of(operation["providerProfileId"], call.get("providerModule", operation["providerModule"]),
                                 call["providerExport"])
            # An export that is not callable is read, as the operation's own export is, when it takes no arguments.
            if not callable(exported) and not call.get("arguments"):
                values.append(exported)
                continue
            if not callable(exported):
                raise Fault("MEMBER_NOT_CALLABLE", f"{operation['providerProfileId']}: {call['providerExport']}")
            values.append(settle(exported(*arguments_of(call.get("arguments", []), request, None, operation, collaborators))))
            continue
        if argument.get("from") == "directory":
            values.append(directory_path(request, argument["path"]))
            continue
        if argument.get("from") == "kept":
            name, *inside = argument["path"].split(".")
            kept = KEPT.get(request.get("instance"), {})
            if name not in kept:
                raise Fault("KEPT_NOT_DECLARED", name)
            value = kept[name]
            for member in inside:
                value = value[int(member)] if isinstance(value, list) else value.get(member) if isinstance(value, dict) else getattr(value, member, None)
            values.append(value)
            continue
        if argument.get("from") == "instance":
            if request.get("instance") not in INSTANCES:
                raise Fault("INSTANCE_NOT_CREATED", str(request.get("instance")))
            values.append(INSTANCES[request["instance"]])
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
    arguments, built = typed_arguments(callable_, arguments, operation["providerProfileId"])
    if built is not MISSING:
        return built
    before = json.dumps(arguments, default=repr) if operation.get("effectClassification") == "pure" else None
    result = settle(callable_(*arguments))
    if before is not None and json.dumps(arguments, default=repr) != before:
        raise Fault("ARGUMENT_MUTATED", f"{operation['providerProfileId']} is declared pure but changed its arguments")
    return result


def read_or_call(operation, found, arguments, label):
    """A member that is not callable (an attribute, a constant) is read; it takes no arguments."""
    if callable(found):
        return call_unchanged(operation, found, arguments)
    if arguments or found is MISSING:
        raise Fault("MEMBER_NOT_CALLABLE", label)
    return found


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


def instance_of(request, operation, exported):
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
    return INSTANCES[instance]


def invoke(request, collaborators):
    """The step's native result: the operation's own call, or the member the step invokes."""
    operation, exported = provider_of(request["operation"])
    CURRENT["operation"] = operation
    if request.get("invoke") is not None:
        declared = (operation.get("members") or {}).get(request["invoke"])
        if operation.get("factory") is True:
            instance_of(request, operation, exported)
        # A member naming another export calls it with the member's arguments: the vector's
        # own action, not the provider's, so the purity rule does not hold it.
        if declared is not None and "providerExport" in declared:
            other = export_of(operation["providerProfileId"], declared.get("providerModule", operation["providerModule"]),
                              declared["providerExport"])
            arguments = arguments_of(declared.get("arguments", []), request, None, operation, collaborators)
            if not callable(other):
                if arguments:
                    raise Fault("MEMBER_NOT_CALLABLE", f"{request['operation']}: {declared['providerExport']}")
                return other
            return settle(other(*arguments))
        if declared is not None and "target" in declared:
            target = arguments_of([declared["target"]], request, None, operation, collaborators)[0]
        elif operation.get("factory") is True:
            target = instance_of(request, operation, exported)
        else:
            raise Fault("MEMBER_NO_TARGET",
                        f"{request['operation']}: {request['invoke']} names no target and the operation creates no instance")
        member = declared.get("member", request["invoke"]) if declared is not None else request["invoke"]
        arguments = arguments_of(declared.get("arguments", []) if declared is not None else operation.get("arguments"),
                                 request, {"from": "input"}, operation, collaborators)
        return read_or_call(operation, getattr(target, member, MISSING), arguments, f"{request['operation']}: {member}")
    # A python class is its own constructor, so construct needs nothing more, with or without factory.
    callable_ = exported
    if operation.get("factory") is True:
        callable_ = instance_of(request, operation, exported)
        if operation.get("invoke"):
            callable_ = member_of(callable_, operation["invoke"], request["operation"])
        if not callable(callable_):
            raise Fault("FACTORY_RESULT_NOT_CALLABLE", request["operation"])
    arguments = arguments_of(operation.get("arguments"), request, {"from": "input"}, operation, collaborators)
    # A constant export is read as its value.
    return read_or_call(operation, callable_, arguments, f"{request['operation']}: {operation['providerExport']}")


def code_of(error):
    code = getattr(error, "code", None)
    if isinstance(code, str) and code:
        return code
    leading = LEADING_CODE.match(str(error))
    return leading.group(1) if leading else type(error).__name__


def refusal_of(error):
    """A refusal: its code and message, and the details and exit code it carries."""
    refusal = {"code": code_of(error), "message": str(error)}
    details = getattr(error, "details", None)
    if details is not None and not callable(details):
        refusal["details"] = recorded(details)
    exit_code = getattr(error, "exit_code", None)
    if exit_code is None:
        exit_code = getattr(error, "exitCode", None)
    if isinstance(exit_code, int) and not isinstance(exit_code, bool):
        refusal["exitCode"] = exit_code
    return refusal


def drained(collaborators):
    """What the step's collaborators received while it was answered: calls of its stubs,
    emissions of its observers, the order of both, and the text of its out streams;
    nothing for a kind the step does not have."""
    with LOCK:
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
    global CURRENT
    request_id = request.get("requestId", 1)
    if "release" in request:
        INSTANCES.pop(request["release"], None)
        INSTANCE_COLLABORATORS.pop(request["release"], None)
        KEPT.pop(request["release"], None)
        return {"requestId": request_id, "released": True}
    collaborators: list = []
    CURRENT = {"request": request, "operation": None, "collaborators": collaborators}
    STEP_FAULT[0] = None

    def every_collaborator():
        return INSTANCE_COLLABORATORS.get(request.get("instance"), []) + collaborators

    def faulted(fault):
        with LOCK:
            SEQUENCE.clear()
        return {"requestId": request_id, "fault": {"code": fault.fault_code, "message": str(fault)}}

    def run():
        result = invoke(request, collaborators)
        if request.get("keep") is not None:
            KEPT.setdefault(request["instance"], {})[request["keep"]] = result
        return result

    try:
        result = gated(request, run) if isinstance(request.get("gates"), list) else run()
        if STEP_FAULT[0] is not None:
            return faulted(STEP_FAULT[0])
        operation, _ = provider_of(request["operation"])
        result = decoded(operation, result)
    except Fault as fault:
        return faulted(STEP_FAULT[0] or fault)
    except Exception as error:  # every exception the provider raises is its refusal
        if STEP_FAULT[0] is not None:
            return faulted(STEP_FAULT[0])
        return {"requestId": request_id, "refusal": refusal_of(error), **drained(every_collaborator())}
    if request.get("keep") is not None:
        return {"requestId": request_id, "value": kept_value(result), **drained(every_collaborator())}
    try:
        value = answered_value(result)
        json.dumps(value, allow_nan=False)
    except Fault as fault:
        return faulted(fault)
    except (TypeError, ValueError) as error:
        with LOCK:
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
