from __future__ import annotations

import asyncio
from io import StringIO
from pathlib import Path

import pytest

from scenario_kernel.adapters import (
    DeclarativeConsumerMechanics,
    AtomicFilesystemArtifactStore,
    InMemoryExecutionAuthorityResolver,
    InMemoryExecutionObserver,
    InMemorySemanticExecutor,
    JsonDocumentMechanics,
    JsonSchemaContractValidator,
    SemanticTransformationEngine,
    PredicateContractValidator,
)
from scenario_kernel.contracts import ContractReference, ScenarioEvent
from scenario_kernel.execution import ContractAdmissionError, ExecutionStepObservation


def test_admitted_python_adapters_supply_the_canonical_execution_mechanics() -> None:
    validator = PredicateContractValidator({"contract.v1": lambda value: isinstance(value, int)})
    admitted = asyncio.run(validator.admit(ContractReference("contract.v1"), 4))
    assert admitted == 4

    def increment(value: object) -> object:
        assert isinstance(value, int)
        return value + 1

    resolver = InMemoryExecutionAuthorityResolver({"authority.v1": increment})
    authority = asyncio.run(resolver.resolve(ScenarioEvent("event", "authority.v1", "1", None)))
    outcome = asyncio.run(InMemorySemanticExecutor().execute(authority, admitted))
    assert outcome == 5

    observer = InMemoryExecutionObserver()
    observation = ExecutionStepObservation("e", "e", None, "s", "admit-input", 0, "observed", "now")
    observer.observe(observation)
    assert observer.observations == [observation]


def test_python_adapters_fail_closed_for_unregistered_contracts_and_authorities() -> None:
    validator = PredicateContractValidator({})
    with pytest.raises(ContractAdmissionError, match="MISSING_SDA_PLATFORM_CAPABILITY"):
        asyncio.run(validator.admit(ContractReference("missing"), object()))

    resolver = InMemoryExecutionAuthorityResolver({})
    with pytest.raises(KeyError, match="MISSING_SDA_PLATFORM_CAPABILITY"):
        asyncio.run(resolver.resolve(ScenarioEvent("event", "missing", "1", None)))


def test_python_document_schema_projection_and_delivery_mechanics_are_generic() -> None:
    assert JsonDocumentMechanics.canonicalize({"z": 1, "a": {"y": 2}}) == '{"a":{"y":2},"z":1}'
    validator = JsonSchemaContractValidator({
        "value.v1": {
            "type": "object",
            "required": ["value"],
            "additionalProperties": False,
            "properties": {"value": {"type": "string", "minLength": 1}},
        }
    })
    value = {"value": "accepted"}
    assert asyncio.run(validator.admit(ContractReference("value.v1"), value)) is value

    assert DeclarativeConsumerMechanics.project_transition({"output": {"next": 1}}, value) == {"next": 1}
    assert DeclarativeConsumerMechanics.project_runtime({"scenario": "authority"}) == {"scenario": "authority"}
    def deliver(item: object) -> object:
        assert isinstance(item, dict)
        input_value = item["value"]
        assert isinstance(input_value, int)
        return {"result": input_value + 1}

    delivered = asyncio.run(DeclarativeConsumerMechanics.deliver_interface('{"value":1}', deliver))
    assert delivered == '{"result":2}'
    destination = StringIO()
    DeclarativeConsumerMechanics.deliver_artifact({"result": 2}, destination)
    assert destination.getvalue() == '{"result":2}\n'


def test_python_schema_admission_fails_closed_for_unsupported_mechanics() -> None:
    validator = JsonSchemaContractValidator({"value.v1": {"$ref": "other.v1"}})
    with pytest.raises(ContractAdmissionError, match="MISSING_SDA_PLATFORM_CAPABILITY"):
        asyncio.run(validator.admit(ContractReference("value.v1"), {}))


def test_python_schema_admission_matches_node_for_refs_defs_and_keywords() -> None:
    validator = JsonSchemaContractValidator({
        "probe.v1": {
            "type": "object",
            "additionalProperties": False,
            "required": ["tags", "reference", "formatField"],
            "properties": {
                "tags": {"type": "array", "uniqueItems": True, "contains": {"const": "required"}},
                "reference": {"$ref": "#/$defs/digest"},
                "formatField": {"type": "string", "format": "date-time", "contentEncoding": "base64"},
                "forbidden": {"not": {"const": "blocked"}},
            },
            "$defs": {"digest": {"type": "string", "pattern": "^sha256:[a-f0-9]{64}$"}},
        }
    })
    valid = {
        "tags": ["required", "extra"],
        "reference": "sha256:" + "a" * 64,
        "formatField": "anything",
        "forbidden": "allowed",
    }
    assert asyncio.run(validator.admit(ContractReference("probe.v1"), valid)) is valid

    for invalid in (
        {**valid, "tags": ["required", "required"]},
        {**valid, "tags": ["extra"]},
        {**valid, "reference": "not-a-digest"},
        {**valid, "forbidden": "blocked"},
    ):
        with pytest.raises(ContractAdmissionError):
            asyncio.run(validator.admit(ContractReference("probe.v1"), invalid))


def test_python_plan_contract_admission_handles_a_ref_bearing_catalog() -> None:
    import json

    from scenario_kernel.platform.consumer import _plan_contract_admission

    repository_root = Path(__file__).resolve().parents[4]
    plan = json.loads((
        repository_root
        / "capabilities/sda-platform/semantic-corpus-artifact-repository/projected/execution-plans/consumer-execution-plan.node.v3.json"
    ).read_text())
    admits = _plan_contract_admission(plan)
    contract_id = "semantic-corpus-artifact-publication-request.v1"
    valid = {
        "contractId": contract_id,
        "repositoryAuthorityRef": "x",
        "repositoryAuthorityDigest": "sha256:" + "a" * 64,
        "artifactKind": "SOURCE_MANIFEST",
        "artifactBytesBase64": "YQ==",
        "byteLength": 1,
        "expectedDigest": "sha256:" + "b" * 64,
        "canonicalizationAuthorityId": "jcs.v1",
        "canonicalizationAuthorityDigest": "sha256:" + "c" * 64,
    }
    assert admits(contract_id, valid) is True
    assert admits(contract_id, {**valid, "expectedDigest": "not-a-digest"}) is False
    assert admits(contract_id, {key: value for key, value in valid.items() if key != "expectedDigest"}) is False


def test_python_plan_contract_admission_resolves_cross_document_refs() -> None:
    from scenario_kernel.platform.consumer import _plan_contract_admission

    plan = {
        "contractCatalog": {
            "contracts": {
                "common": {
                    "schemaRef": "sidefx-semantic-common.schema.json",
                    "schemaId": "https://schemas.example/sidefx-semantic-common.schema.json",
                    "schema": {
                        "$id": "https://schemas.example/sidefx-semantic-common.schema.json",
                        "$defs": {
                            "nonEmptyString": {"type": "string", "minLength": 1},
                            "digest": {"type": "string", "pattern": "^sha256:[a-f0-9]{64}$"},
                            "finding": {
                                "type": "object",
                                "required": ["code"],
                                "properties": {"code": {"$ref": "#/$defs/nonEmptyString"}},
                            },
                        },
                    },
                },
                "request.v1": {
                    "schemaRef": "request.v1.schema.json",
                    "schemaId": "https://schemas.example/request.v1.schema.json",
                    "schema": {
                        "$id": "https://schemas.example/request.v1.schema.json",
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["resolutionDigest"],
                        "properties": {
                            "resolutionDigest": {"$ref": "sidefx-semantic-common.schema.json#/$defs/digest"},
                            "finding": {"$ref": "sidefx-semantic-common.schema.json#/$defs/finding"},
                        },
                    },
                },
            }
        }
    }
    admits = _plan_contract_admission(plan)
    digest = "sha256:" + "a" * 64

    assert admits("request.v1", {"resolutionDigest": digest}) is True
    assert admits("request.v1", {"resolutionDigest": "not-a-digest"}) is False
    assert admits("request.v1", {}) is False
    assert admits("request.v1", {"resolutionDigest": digest, "finding": {"code": "X"}}) is True
    assert admits("request.v1", {"resolutionDigest": digest, "finding": {"code": ""}}) is False


def test_python_authority_transformation_is_input_dependent_and_fail_closed() -> None:
    engine = SemanticTransformationEngine()
    expression: dict[str, object] = {
        "op": "map",
        "from": {"op": "path", "from": "input", "path": "items"},
        "as": "item",
        "value": {"op": "path", "from": "item", "path": "value"},
    }
    assert engine.transform(expression, {"items": [{"value": "a"}, {"value": "b"}]}) == ["a", "b"]
    assert engine.transform(expression, {"items": [{"value": "different"}]}) == ["different"]
    with pytest.raises(RuntimeError, match="MISSING_SDA_PLATFORM_CAPABILITY"):
        engine.transform({"op": "unknown"}, {})


def test_python_authority_transformation_flat_map_flattens_one_level() -> None:
    engine = SemanticTransformationEngine()
    expression: dict[str, object] = {
        "op": "flat-map",
        "from": {"op": "path", "from": "input", "path": "groups"},
        "as": "group",
        "value": {"op": "path", "from": "group", "path": "members"},
    }
    assert engine.transform(expression, {"groups": [{"members": ["a", "b"]}, {"members": ["c"]}]}) == ["a", "b", "c"]


def test_python_authority_transformation_enumerates_object_values_in_lexical_key_order() -> None:
    engine = SemanticTransformationEngine()
    expression: dict[str, object] = {
        "op": "object-values",
        "value": {"op": "path", "from": "input", "path": "catalog"},
    }
    assert engine.transform(expression, {"catalog": {"zebra": "z.schema.json", "alpha": "a.schema.json"}}) == [
        "a.schema.json",
        "z.schema.json",
    ]


def test_python_authority_transformation_classifies_malformed_json_without_throwing() -> None:
    engine = SemanticTransformationEngine()
    expression: dict[str, object] = {
        "op": "try-parse-json",
        "value": {"op": "path", "from": "input", "path": "text"},
    }
    assert engine.transform(expression, {"text": '{"valid":true}'}) == {
        "disposition": "PARSED",
        "value": {"valid": True},
    }
    assert engine.transform(expression, {"text": '{"invalid":]'}) == {
        "disposition": "NOT_PARSED",
        "value": None,
    }


def test_python_authority_transformation_parse_json_decodes_an_embedded_document() -> None:
    engine = SemanticTransformationEngine()
    expression: dict[str, object] = {"op": "parse-json", "value": {"op": "path", "from": "input", "path": "raw"}}
    assert engine.transform(expression, {"raw": '{"jobs": [{"id": 1}]}'}) == {"jobs": [{"id": 1}]}


def test_python_authority_transformation_resolves_numeric_array_path_segments() -> None:
    engine = SemanticTransformationEngine()
    expression: dict[str, object] = {
        "op": "path",
        "from": "input",
        "path": "findings.findings.0.code",
    }
    assert engine.transform(expression, {
        "findings": {"findings": [{"code": "identity-drift"}]},
    }) == "identity-drift"
    assert engine.transform(expression, {
        "findings": {"findings": []},
    }) is None


def test_python_authority_transformation_decodes_observed_bytes_and_serializes_compact_json() -> None:
    engine = SemanticTransformationEngine()
    decoded = engine.transform(
        {"op": "base64-decode-utf8", "value": {"op": "path", "from": "input", "path": "raw"}},
        {"raw": "eyJjYW5kaWRhdGUiOiJhbHBoYSJ9"},
    )
    assert decoded == '{"candidate":"alpha"}'
    assert engine.transform({"op": "json-stringify", "value": {"op": "path", "from": "input", "path": "value"}}, {"value": {"candidate": "alpha"}}) == '{"candidate":"alpha"}'


def test_python_filesystem_artifact_store_materializes_content_atomically(tmp_path: Path) -> None:
    reference = AtomicFilesystemArtifactStore().store("artifact-content", tmp_path, "artifacts", "result.txt")
    destination = Path(str(reference["path"]))
    assert destination.read_text(encoding="utf-8") == "artifact-content"
    assert reference["sha256"] == "e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed"
    JsonDocumentMechanics,
    JsonSchemaContractValidator,
