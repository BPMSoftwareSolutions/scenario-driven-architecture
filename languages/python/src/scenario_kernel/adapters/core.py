"""Admitted, domain-neutral physical mechanics for the Python kernel.

Consumers supply authority data and callables. They do not subclass these
adapters or add local routing, validation, execution, or telemetry mechanics.
"""

from __future__ import annotations

import inspect
import base64
import json
import hashlib
import html
import os
import re
import tempfile
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import TextIO

from ..contracts import ContractReference, ScenarioEvent
from ..execution import ContractAdmissionError, ExecutionAuthority, ExecutionStepObservation

ContractPredicate = Callable[[object], bool]
ExecutionHandler = Callable[[object], object]


class JsonDocumentMechanics:
    """Reads, writes, and canonicalizes canonical JSON documents."""

    @staticmethod
    def read(source: str | Path) -> object:
        return json.loads(Path(source).read_text(encoding="utf-8"))

    @staticmethod
    def write(value: object) -> str:
        return json.dumps(value, separators=(",", ":"), ensure_ascii=False)

    @staticmethod
    def canonicalize(value: object) -> str:
        return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


_SUPPORTED_SCHEMA_KEYWORDS = {
    # Identity and annotation keywords are admitted but not validated, matching
    # the permissive JSON Schema 2020-12 behavior Node gets from ajv.
    "$schema", "$id", "title", "description", "default", "examples",
    "$comment", "$defs", "$anchor", "$dynamicAnchor", "$vocabulary",
    "format", "contentEncoding", "contentMediaType", "contentSchema",
    "deprecated", "readOnly", "writeOnly",
    # Validation keywords.
    "type", "const", "enum", "minLength", "maxLength", "pattern",
    "minimum", "maximum", "minItems", "maxItems", "uniqueItems", "items",
    "contains", "required", "properties", "additionalProperties", "minProperties", "maxProperties",
    "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "$ref",
}


def _resolve_schema_reference(
    reference: object,
    root: Mapping[str, object],
    documents: Mapping[str, Mapping[str, object]] | None = None,
) -> tuple[Mapping[str, object], Mapping[str, object]]:
    if not isinstance(reference, str):
        raise NotImplementedError(
            f"MISSING_SDA_PLATFORM_CAPABILITY: external schema reference '{reference}' is unresolved"
        )
    document_reference, _, fragment = reference.partition("#")
    if document_reference == "":
        document = root
    elif documents is not None and document_reference in documents:
        document = documents[document_reference]
    else:
        raise NotImplementedError(
            f"MISSING_SDA_PLATFORM_CAPABILITY: external schema reference '{reference}' is unresolved"
        )
    target: object = document
    for raw_segment in fragment.split("/"):
        if raw_segment == "":
            continue
        segment = raw_segment.replace("~1", "/").replace("~0", "~")
        if isinstance(target, list):
            index = int(segment)
            target = target[index] if 0 <= index < len(target) else None
        elif isinstance(target, Mapping):
            target = target.get(segment)
        else:
            target = None
        if target is None:
            raise NotImplementedError(
                f"MISSING_SDA_PLATFORM_CAPABILITY: schema reference '{reference}' is unresolved"
            )
    if not isinstance(target, Mapping):
        raise NotImplementedError(
            f"MISSING_SDA_PLATFORM_CAPABILITY: schema reference '{reference}' is unresolved"
        )
    return target, document


def _matches_schema(
    schema: Mapping[str, object],
    value: object,
    root: Mapping[str, object] | None = None,
    seen: frozenset[str] = frozenset(),
    documents: Mapping[str, Mapping[str, object]] | None = None,
) -> bool:
    resolved_root = schema if root is None else root
    unsupported = set(schema) - _SUPPORTED_SCHEMA_KEYWORDS
    if unsupported:
        raise NotImplementedError(
            f"MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics {sorted(unsupported)}"
        )
    reference = schema.get("$ref")
    if isinstance(reference, str) and reference not in seen:
        target, target_root = _resolve_schema_reference(reference, resolved_root, documents)
        if not _matches_schema(target, value, target_root, seen | {reference}, documents):
            return False
    if "const" in schema and value != schema["const"]:
        return False
    if "enum" in schema and isinstance(schema["enum"], list) and value not in schema["enum"]:
        return False
    if "allOf" in schema:
        conjuncts = schema["allOf"]
        if not isinstance(conjuncts, list) or not all(
            isinstance(conjunct, dict) and _matches_schema(conjunct, value, resolved_root, seen, documents)
            for conjunct in conjuncts
        ):
            return False
    if "anyOf" in schema:
        branches = schema["anyOf"]
        if not isinstance(branches, list) or not any(
            isinstance(branch, dict) and _matches_schema(branch, value, resolved_root, seen, documents)
            for branch in branches
        ):
            return False
    if "oneOf" in schema:
        branches = schema["oneOf"]
        if not isinstance(branches, list):
            return False
        matched = sum(
            1
            for branch in branches
            if isinstance(branch, dict) and _matches_schema(branch, value, resolved_root, seen, documents)
        )
        if matched != 1:
            return False
    if "not" in schema:
        negated = schema["not"]
        if isinstance(negated, dict) and _matches_schema(negated, value, resolved_root, seen, documents):
            return False
    if "if" in schema:
        condition = schema["if"]
        satisfied = isinstance(condition, dict) and _matches_schema(condition, value, resolved_root, seen, documents)
        branch = schema.get("then") if satisfied else schema.get("else")
        if isinstance(branch, dict) and not _matches_schema(branch, value, resolved_root, seen, documents):
            return False
    expected_type = schema.get("type")
    type_matches = {
        "object": isinstance(value, dict),
        "array": isinstance(value, list),
        "string": isinstance(value, str),
        "integer": isinstance(value, int) and not isinstance(value, bool),
        "number": isinstance(value, (int, float)) and not isinstance(value, bool),
        "boolean": isinstance(value, bool),
        "null": value is None,
    }
    if expected_type is not None:
        admitted_types = expected_type if isinstance(expected_type, list) else [expected_type]
        if not any(type_matches.get(str(admitted_type), False) for admitted_type in admitted_types):
            return False
    if isinstance(value, str) and "minLength" in schema:
        minimum_length = schema["minLength"]
        if not isinstance(minimum_length, int) or len(value) < minimum_length:
            return False
    if isinstance(value, str) and "maxLength" in schema:
        maximum_length = schema["maxLength"]
        if not isinstance(maximum_length, int) or len(value) > maximum_length:
            return False
    if isinstance(value, str) and "pattern" in schema:
        pattern = schema["pattern"]
        if not isinstance(pattern, str) or re.search(pattern, value) is None:
            return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema:
            minimum = schema["minimum"]
            if not isinstance(minimum, (int, float)) or isinstance(minimum, bool) or value < minimum:
                return False
        if "maximum" in schema:
            maximum = schema["maximum"]
            if not isinstance(maximum, (int, float)) or isinstance(maximum, bool) or value > maximum:
                return False
    if isinstance(value, list):
        if "minItems" in schema:
            minimum_items = schema["minItems"]
            if not isinstance(minimum_items, int) or isinstance(minimum_items, bool) or len(value) < minimum_items:
                return False
        if "maxItems" in schema:
            maximum_items = schema["maxItems"]
            if not isinstance(maximum_items, int) or isinstance(maximum_items, bool) or len(value) > maximum_items:
                return False
        if schema.get("uniqueItems") is True and any(
            value[index] == value[other]
            for index in range(len(value))
            for other in range(index + 1, len(value))
        ):
            return False
        item_schema = schema.get("items")
        if isinstance(item_schema, dict) and not all(
            _matches_schema(item_schema, item, resolved_root, seen, documents) for item in value
        ):
            return False
        contains_schema = schema.get("contains")
        if isinstance(contains_schema, dict) and not any(
            _matches_schema(contains_schema, item, resolved_root, seen, documents) for item in value
        ):
            return False
    if isinstance(value, dict):
        required = schema.get("required", [])
        if not isinstance(required, list) or not all(str(name) in value for name in required):
            return False
        properties = schema.get("properties", {})
        if not isinstance(properties, dict):
            return False
        if "minProperties" in schema and len(value) < schema["minProperties"]:
            return False
        if "maxProperties" in schema and len(value) > schema["maxProperties"]:
            return False
        additional = schema.get("additionalProperties")
        if additional is False and any(key not in properties for key in value):
            return False
        for key, child_schema in properties.items():
            if key in value and isinstance(child_schema, dict) and not _matches_schema(
                child_schema, value[key], resolved_root, seen, documents
            ):
                return False
        # An undeclared member is admitted only against the declared schema for
        # additional members.
        if isinstance(additional, dict) and any(
            key not in properties and not _matches_schema(additional, item, resolved_root, seen, documents)
            for key, item in value.items()
        ):
            return False
    return True


class JsonSchemaContractValidator:
    """Fail-closed admission against the generic supported JSON Schema subset."""

    def __init__(self, schemas: Mapping[str, Mapping[str, object]]) -> None:
        self._schemas = dict(schemas)

    async def admit(self, contract: ContractReference, value: object) -> object:
        schema = self._schemas.get(contract.contract_id)
        if schema is None:
            raise ContractAdmissionError(
                f"MISSING_SDA_PLATFORM_CAPABILITY: no schema for '{contract.contract_id}'"
            )
        try:
            admitted = _matches_schema(schema, value)
        except NotImplementedError as error:
            raise ContractAdmissionError(str(error)) from error
        if not admitted:
            raise ContractAdmissionError(f"Value rejected by '{contract.contract_id}'")
        return value


class PredicateContractValidator:
    """Admits values through predicates registered by canonical contract id."""

    def __init__(self, predicates: Mapping[str, ContractPredicate]) -> None:
        self._predicates = dict(predicates)

    async def admit(self, contract: ContractReference, value: object) -> object:
        predicate = self._predicates.get(contract.contract_id)
        if predicate is None:
            raise ContractAdmissionError(
                f"MISSING_SDA_PLATFORM_CAPABILITY: no validator for '{contract.contract_id}'"
            )
        if not predicate(value):
            raise ContractAdmissionError(f"Value rejected by '{contract.contract_id}'")
        return value


class InMemoryExecutionAuthorityResolver:
    """Resolves canonical authority ids from an immutable registration map."""

    def __init__(self, handlers: Mapping[str, ExecutionHandler]) -> None:
        self._handlers = dict(handlers)

    async def resolve(self, scenario_event: ScenarioEvent) -> ExecutionAuthority:
        handler = self._handlers.get(scenario_event.execution_authority_id)
        if handler is None:
            raise KeyError(
                f"MISSING_SDA_PLATFORM_CAPABILITY: no authority '{scenario_event.execution_authority_id}'"
            )
        return ExecutionAuthority(scenario_event.execution_authority_id, handler)


class InMemorySemanticExecutor:
    """Executes only handlers supplied by the admitted authority resolver."""

    async def execute(self, authority: ExecutionAuthority, admitted_input: object) -> object:
        if not callable(authority.handler):
            raise TypeError(f"Authority '{authority.execution_authority_id}' has no callable handler")
        result = authority.handler(admitted_input)
        return await result if inspect.isawaitable(result) else result


class InMemoryExecutionObserver:
    """Records canonical execution testimony in observation order."""

    def __init__(self) -> None:
        self.observations: list[ExecutionStepObservation] = []

    def observe(self, observation: ExecutionStepObservation) -> None:
        self.observations.append(observation)


class DeclarativeConsumerMechanics:
    """Language-native delivery and projection mechanics driven only by authority data."""

    @staticmethod
    async def invoke(invoker: Callable[[object], object], value: object) -> object:
        result = invoker(value)
        return await result if inspect.isawaitable(result) else result

    @staticmethod
    def project_transition(binding: Mapping[str, object], _outcome: object) -> object:
        if "output" not in binding:
            raise KeyError("MISSING_SDA_PLATFORM_CAPABILITY: transition binding has no output authority")
        return binding["output"]

    @staticmethod
    def project_runtime(authority: Mapping[str, object]) -> Mapping[str, object]:
        return dict(authority)

    @staticmethod
    async def deliver_interface(encoded_input: str, invoker: Callable[[object], object]) -> str:
        outcome = await DeclarativeConsumerMechanics.invoke(invoker, json.loads(encoded_input))
        return JsonDocumentMechanics.write(outcome)

    @staticmethod
    def deliver_artifact(outcome: object, destination: TextIO) -> None:
        destination.write(JsonDocumentMechanics.write(outcome))
        destination.write("\n")


def _path_value(source: object, dotted_path: str = "") -> object:
    value = source
    for segment in filter(None, dotted_path.split(".")):
        if isinstance(value, dict):
            value = value.get(segment)
            continue
        if isinstance(value, list) and segment.isdigit():
            index = int(segment)
            value = value[index] if 0 <= index < len(value) else None
            continue
        else:
            return None
    return value


class SemanticTransformationEngine:
    """Executes the canonical transformation vocabulary from authority data."""

    def transform(self, expression: dict[str, object], input_value: object, root: object | None = None) -> object:
        return self._evaluate(expression, {"input": input_value, "root": input_value if root is None else root})

    def _evaluate(self, expression: object, scope: dict[str, object]) -> object:
        if not isinstance(expression, dict):
            return expression
        operation = expression.get("op")
        def evaluate(value: object, next_scope: dict[str, object] | None = None) -> object:
            return self._evaluate(value, scope if next_scope is None else next_scope)
        if operation == "literal":
            return expression.get("value")
        if operation == "path":
            return _path_value(scope.get(str(expression.get("from", "input"))), str(expression.get("path", "")))
        if operation == "object":
            fields = expression.get("fields")
            if not isinstance(fields, dict): raise ValueError("object requires fields")
            return {key: evaluate(value) for key, value in fields.items()}
        if operation == "array":
            items = expression.get("items")
            if not isinstance(items, list): raise ValueError("array requires items")
            return [evaluate(item) for item in items]
        if operation == "merge":
            values = expression.get("values")
            if not isinstance(values, list): raise ValueError("merge requires values")
            return {key: item for value in values for key, item in self._as_dict(evaluate(value)).items()}
        if operation in {"map", "flat-map", "filter", "find", "some", "every"}:
            source = self._as_list(evaluate(expression.get("from")))
            variable = str(expression.get("as"))
            evaluated: list[object] = []
            for index, item in enumerate(source):
                next_scope = {**scope, variable: item, f"{variable}Index": index}
                if operation == "map": evaluated.append(evaluate(expression.get("value"), next_scope))
                elif operation == "flat-map": evaluated.extend(self._as_list(evaluate(expression.get("value"), next_scope)))
                else:
                    matched = bool(evaluate(expression.get("where"), next_scope))
                    if operation == "filter" and matched: evaluated.append(item)
                    if operation == "find" and matched: return item
                    if operation == "some" and matched: return True
                    if operation == "every" and not matched: return False
            return True if operation == "every" else False if operation == "some" else None if operation == "find" else evaluated
        if operation == "includes":
            container = evaluate(expression.get("in"))
            value = evaluate(expression.get("value"))
            if isinstance(container, str): return str(value) in container
            return value in self._as_list(container)
        if operation == "intersects": return bool(set(self._as_list(evaluate(expression.get("left")))) & set(self._as_list(evaluate(expression.get("right")))))
        if operation == "equals": return evaluate(expression.get("left")) == evaluate(expression.get("right"))
        if operation == "length":
            value = evaluate(expression.get("value"))
            if not isinstance(value, (list, str)): raise TypeError("transformation value has no admitted length")
            return len(value)
        if operation == "greater-than": return self._as_number(evaluate(expression.get("left"))) > self._as_number(evaluate(expression.get("right")))
        if operation == "if": return evaluate(expression.get("then")) if evaluate(expression.get("when")) else evaluate(expression.get("else"))
        if operation == "unique": return list(dict.fromkeys(self._as_list(evaluate(expression.get("value")))))
        if operation == "object-values":
            value = self._as_dict(evaluate(expression.get("value")))
            return [value[key] for key in sorted(value)]
        if operation == "join": return str(expression.get("separator", "")).join(map(str, self._as_list(evaluate(expression.get("value")))))
        if operation == "format":
            result = str(expression.get("template", ""))
            values = expression.get("values")
            if not isinstance(values, dict): raise ValueError("format requires values")
            for key, value in values.items(): result = result.replace(f"{{{key}}}", str(evaluate(value)))
            return result
        if operation == "escape-html": return html.escape(str(evaluate(expression.get("value"))), quote=True)
        if operation == "sha256": return hashlib.sha256(str(evaluate(expression.get("value"))).encode()).hexdigest()
        if operation == "base64-decode-utf8": return base64.b64decode(str(evaluate(expression.get("value"))), validate=True).decode("utf-8")
        if operation == "json-stringify": return json.dumps(evaluate(expression.get("value")), ensure_ascii=False, separators=(",", ":"))
        if operation == "parse-json": return json.loads(str(evaluate(expression.get("value"))))
        if operation == "try-parse-json":
            try: return {"disposition": "PARSED", "value": json.loads(str(evaluate(expression.get("value"))))}
            except (json.JSONDecodeError, TypeError, ValueError): return {"disposition": "NOT_PARSED", "value": None}
        if operation == "let":
            bindings = expression.get("bindings")
            if not isinstance(bindings, dict): raise ValueError("let requires bindings")
            next_scope = dict(scope)
            for name, value in bindings.items(): next_scope[name] = evaluate(value, next_scope)
            return evaluate(expression.get("value"), next_scope)
        raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '{operation}'")

    @staticmethod
    def _as_list(value: object) -> list[object]:
        if not isinstance(value, list): raise TypeError("transformation value is not an array")
        return value

    @staticmethod
    def _as_dict(value: object) -> dict[str, object]:
        if not isinstance(value, dict): raise TypeError("transformation value is not an object")
        return value

    @staticmethod
    def _as_number(value: object) -> float:
        if not isinstance(value, (int, float)): raise TypeError("transformation value is not numeric")
        return float(value)


class AtomicFilesystemArtifactStore:
    """Durably materializes an artifact using same-volume atomic replacement."""

    def store(self, content: str, root_directory: str | Path, directory: str, logical_name: str) -> dict[str, object]:
        root = Path(root_directory).resolve()
        target_directory = (root / directory).resolve()
        if root != target_directory and root not in target_directory.parents:
            raise ValueError("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace")
        target_directory.mkdir(parents=True, exist_ok=True)
        destination = target_directory / logical_name
        descriptor, temporary = tempfile.mkstemp(dir=target_directory, prefix=f"{logical_name}.", suffix=".tmp")
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8", newline="") as stream: stream.write(content)
            os.replace(temporary, destination)
        except BaseException:
            if os.path.exists(temporary): os.unlink(temporary)
            raise
        return {"path": str(destination), "sha256": hashlib.sha256(content.encode()).hexdigest()}
