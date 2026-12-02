"""Generic declared-provider resolution and operation-program execution."""

from __future__ import annotations

import copy
import importlib
import inspect
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from scenario_kernel.adapters.provider_modules import load_module_file


def _select(value: Any, path_text: str) -> Any:
    if value is None or not path_text:
        return value
    current = value
    for segment in path_text.split("."):
        if current is None:
            return None
        if isinstance(current, Mapping):
            current = current.get(segment)
        elif isinstance(current, (list, tuple)) and segment.isdigit():
            index = int(segment)
            current = current[index] if 0 <= index < len(current) else None
        else:
            current = getattr(current, segment, None)
    return current


def _evaluate(expression: Any, scope: Mapping[str, Any], input_value: Any) -> Any:
    if not isinstance(expression, Mapping):
        return copy.deepcopy(expression)
    op = expression.get("op")
    if op == "path":
        source = input_value if expression.get("from") == "input" else scope
        return _select(source, str(expression.get("path") or ""))
    if op == "literal":
        return copy.deepcopy(expression.get("value"))
    if op == "array":
        return [_evaluate(item, scope, input_value) for item in expression.get("items") or []]
    if op == "join":
        values = _evaluate(expression.get("value"), scope, input_value)
        separator = expression.get("separator") or ""
        return str(separator).join(str(item) for item in (values if isinstance(values, list) else []))
    raise RuntimeError("DECLARED_PROVIDER_EXPRESSION_UNSUPPORTED:" + str(op))


def _evaluate_arguments(arguments: Any, scope: Mapping[str, Any], input_value: Any) -> list[Any]:
    return [_evaluate(item, scope, input_value) for item in (arguments if isinstance(arguments, list) else [])]


def _load_export(entry: Mapping[str, Any], sda_root: str | None) -> Callable[..., Any]:
    module_ref = entry.get("module") or entry.get("providerModule")
    export_name = entry.get("export") or entry.get("providerExport")
    if not isinstance(module_ref, str) or not module_ref or not isinstance(export_name, str) or not export_name:
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID")
    candidate = Path(sda_root) / module_ref if sda_root else Path(module_ref)
    module: Any
    if candidate.is_file():
        # Loaded once per process: the module's state is the process's (R1).
        module = load_module_file(candidate)
        if module is None:
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_MODULE_MISSING:" + module_ref)
    else:
        dotted = module_ref[:-3].replace("/", ".") if module_ref.endswith(".py") else module_ref
        module = importlib.import_module(dotted)
    exported = getattr(module, export_name, None)
    if not callable(exported):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + export_name)
    return exported


def _credential(parameter: Mapping[str, Any], input_value: Any, context: Mapping[str, Any] | None) -> str:
    data_source_spec = parameter.get("dataSource")
    id_path = data_source_spec.get("idPath") if isinstance(data_source_spec, Mapping) else None
    data_source = _select(input_value, id_path) if isinstance(id_path, str) else input_value
    connection_path = parameter.get("connectionPath")
    if isinstance(data_source, Mapping) and isinstance(connection_path, str):
        connection = data_source.get(connection_path)
        if isinstance(connection, str) and connection:
            return connection
    resolver = (context.get("resolveProviderCredential") or context.get("resolve_credential")) if isinstance(context, Mapping) else None
    if not callable(resolver):
        raise RuntimeError("DECLARED_PROVIDER_CREDENTIAL_RESOLVER_MISSING:" + str(parameter.get("name")))
    value = resolver(parameter, input_value)
    if not isinstance(value, str) or not value:
        raise RuntimeError("DECLARED_PROVIDER_CREDENTIAL_NOT_RESOLVED:" + str(parameter.get("name")))
    return value


def _select_binding_configuration(graph_context: Any, path_text: str, name: str) -> Any:
    # The configuration source reads only the invoking cell's port binding configuration.
    cell_configuration = getattr(graph_context, "configuration", None)
    binding = cell_configuration.get("binding") if isinstance(cell_configuration, Mapping) else None
    configuration = binding.get("configuration") if isinstance(binding, Mapping) else None
    if not isinstance(configuration, Mapping):
        raise RuntimeError("DECLARED_PROVIDER_CONFIGURATION_ABSENT:" + name)
    value = _select(configuration, path_text)
    if value is None:
        raise RuntimeError("DECLARED_PROVIDER_CONFIGURATION_VALUE_MISSING:" + name)
    return value


def _read_computed(target: Any, selector: Any) -> Any:
    if target is None:
        return None
    if isinstance(selector, int):
        try:
            return target[selector]
        except (IndexError, KeyError, TypeError):
            return None
    if isinstance(selector, str):
        if isinstance(target, Mapping):
            return target.get(selector)
        return getattr(target, selector, None)
    return None


def _await_if_needed(value: Any, should_await: bool) -> Any:
    if not should_await or not inspect.isawaitable(value):
        return value
    import asyncio

    return asyncio.run(value)


def _create_operation_provider(entry: Mapping[str, Any], operation: Mapping[str, Any], context: Mapping[str, Any] | None) -> Callable[..., Any]:
    exported = _load_export(entry, str(context.get("sdaRoot")) if isinstance(context, Mapping) and context.get("sdaRoot") else None)
    export_name = str(entry.get("export") or entry.get("providerExport") or "")

    def provider(input_value: Any, graph_context: Any = None) -> Mapping[str, Any]:
        scope: dict[str, Any] = {}
        for parameter in operation.get("parameters") or []:
            if not isinstance(parameter, Mapping) or not isinstance(parameter.get("name"), str):
                raise RuntimeError("DECLARED_PROVIDER_PARAMETER_NAME_MISSING")
            name = str(parameter["name"])
            source = parameter.get("source")
            if source in ("input", "configuration"):
                declared_path = parameter.get("path")
                path_text = declared_path if isinstance(declared_path, str) else name
                value = (_select(input_value, path_text) if source == "input"
                         else _select_binding_configuration(graph_context, path_text, name))
                if parameter.get("encoding") == "json-text" and not isinstance(value, str):
                    value = json.dumps(value, separators=(",", ":"))
                scope[name] = value
            elif source == "credential":
                scope[name] = _credential(parameter, input_value, context)
            else:
                raise RuntimeError("DECLARED_PROVIDER_PARAMETER_SOURCE_UNSUPPORTED:" + str(source))

        # Every bound resource is released, in reverse order, whether the
        # program completes or refuses part way through.
        releases: list[tuple[str, Mapping[str, Any]]] = []
        try:
            for instruction in operation.get("program") or []:
                if not isinstance(instruction, Mapping) or not isinstance(instruction.get("invocation"), str):
                    raise RuntimeError("DECLARED_PROVIDER_INVOCATION_MISSING")
                invocation = str(instruction["invocation"])
                arguments = _evaluate_arguments(instruction.get("arguments"), scope, input_value)
                if invocation.startswith("new "):
                    name = invocation[4:].strip()
                    if name not in (export_name, getattr(exported, "__name__", "")):
                        raise RuntimeError("DECLARED_PROVIDER_CONSTRUCTOR_MISSING:" + name)
                    value = exported(*arguments)
                elif "." not in invocation:
                    value = _await_if_needed(exported(*arguments), instruction.get("await") is True)
                else:
                    segments = invocation.split(".")
                    if len(segments) < 2:
                        raise RuntimeError("DECLARED_PROVIDER_INVOCATION_INVALID:" + invocation)
                    current = scope.get(segments[0])
                    if current is None:
                        raise RuntimeError("DECLARED_PROVIDER_TARGET_MISSING:" + segments[0])
                    value = None
                    for index in range(1, len(segments)):
                        segment = segments[index]
                        if index + 1 < len(segments) and segments[index + 1] == "$write":
                            setattr(current, segment, arguments[0] if arguments else None)
                            value = arguments[0] if arguments else None
                            break
                        if segment == "$computed":
                            if index + 1 >= len(segments) or segments[index + 1] != "$read":
                                raise RuntimeError("DECLARED_PROVIDER_COMPUTED_INVOCATION_INVALID:" + invocation)
                            value = _read_computed(current, _evaluate(instruction.get("selector"), scope, input_value))
                            break
                        if index == len(segments) - 1:
                            member = getattr(current, segment, None)
                            if not callable(member):
                                raise RuntimeError("DECLARED_PROVIDER_METHOD_MISSING:" + segment)
                            value = _await_if_needed(member(*arguments), instruction.get("await") is True)
                            break
                        current = getattr(current, segment, None)
                        if current is None:
                            raise RuntimeError("DECLARED_PROVIDER_MEMBER_MISSING:" + segment)
                bind = instruction.get("bind")
                if isinstance(bind, str) and bind:
                    scope[bind] = value
                    release = instruction.get("release")
                    if isinstance(release, Mapping):
                        releases.append((bind, release))
        finally:
            for name, release in reversed(releases):
                invocation = str(release.get("invocation") or "")
                segments = invocation.split(".")
                current = scope.get(segments[0]) if len(segments) >= 2 else scope.get(name)
                for index in range(1, len(segments)):
                    segment = segments[index]
                    if index == len(segments) - 1:
                        member = getattr(current, segment, None)
                        if callable(member):
                            _await_if_needed(member(), release.get("await") is True)
                    else:
                        current = getattr(current, segment, None)
                        if current is None:
                            break

        result = operation.get("result") if isinstance(operation.get("result"), Mapping) else {}
        value = scope.get(str(result.get("from") or "value"))
        if result.get("encoding") == "json-text" and isinstance(value, str):
            value = json.loads(value)
        return {"outcomeValue": value}

    return provider


def resolve_declared_provider(entry: Mapping[str, Any], configuration: Mapping[str, Any] | None, context: Mapping[str, Any] | None) -> Callable[..., Any]:
    operations = entry.get("operations")
    if isinstance(operations, list) and operations and isinstance(operations[0], Mapping):
        return _create_operation_provider(entry, operations[0], context)
    exported = _load_export(entry, str(context.get("sdaRoot")) if isinstance(context, Mapping) and context.get("sdaRoot") else None)
    if entry.get("factory") is True:
        return exported(context)
    return exported


def resolve_declared_providers(
    configuration: Mapping[str, Any] | None,
    context: Mapping[str, Any] | None,
    base_providers: Mapping[str, Callable[..., Any]] | None = None,
    required_profiles: set[str] | None = None,
) -> dict[str, Callable[..., Any]]:
    providers = dict(base_providers or {})
    declared = configuration.get("providers") if isinstance(configuration, Mapping) else None
    declared_ids: set[str] = set()
    unavailable: dict[str, str] = {}
    for entry in declared if isinstance(declared, list) else []:
        if not isinstance(entry, Mapping):
            continue
        language = entry.get("language")
        if isinstance(language, str) and language != "python":
            profile_id = entry.get("providerProfileId")
            if isinstance(profile_id, str) and profile_id:
                unavailable[profile_id] = language
            continue
        if "type" in entry and "method" in entry and "module" not in entry and "providerModule" not in entry:
            continue
        declared_module = entry.get("module") or entry.get("providerModule")
        if isinstance(declared_module, str) and declared_module.endswith((".mjs", ".js")):
            continue
        profile_id = entry.get("providerProfileId")
        if not isinstance(profile_id, str) or not profile_id:
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID")
        if profile_id in declared_ids or profile_id in providers:
            raise RuntimeError("PROVIDER_AUTHORITY_DUPLICATE:" + profile_id)
        declared_ids.add(profile_id)
        providers[profile_id] = resolve_declared_provider(entry, configuration, context)
    for profile_id, declared_language in unavailable.items():
        if profile_id in providers:
            continue
        if required_profiles is not None and profile_id not in required_profiles:
            continue
        raise RuntimeError(
            f"PROVIDER_LANGUAGE_UNAVAILABLE: '{profile_id}' is declared for "
            f"'{declared_language}', not 'python'."
        )
    return providers
