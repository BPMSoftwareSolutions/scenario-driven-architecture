"""On-load admission of the kernel boot's data-access authority."""

from __future__ import annotations

import pytest

from scenario_kernel.kernel.bootstrap.data_access_authority_schema import assert_data_access_authority

AUTHORITY_ID = "sda-kernel-boot-data-access.v1"


def valid_authority() -> dict[str, object]:
    return {
        "$schema": (
            "https://schemas.scenario-driven.dev/kernel/"
            "sda-kernel-boot-data-access-authority.v1.schema.json"
        ),
        "dataAccessType": "kernel-boot-data-access-authority.v1",
        "authorityId": AUTHORITY_ID,
        "authorityVersion": "1.0.0",
        "lifecycle": "ADMITTED",
        "family": "fixture",
        "runtimeResolution": {
            "authorityRef": (
                "kernel/semantic-authority/consumer/"
                "sda-kernel-boot-data-access.authority.v1.json"
            ),
            "resolutionKind": "declared-constant",
            "resolverConstant": "DATA_ACCESS_AUTHORITY_REF",
            "resolvedBy": "fixture",
            "base": "fixture",
        },
        "sourceKinds": [
            {
                "sourceKind": "tsql",
                "meaning": "fixture",
                "realization": "fixture",
                "executorParameter": "query",
            }
        ],
        "reads": [
            {
                "readId": "fixture-read",
                "purpose": "fixture",
                "sourceKind": "tsql",
                "classification": "observation",
                "statement": "SELECT 1 AS value",
                "parameters": [{"parameter": "estate_model_pk", "kind": "pinned-session"}],
                "resultMapping": {
                    "recordsets": [{"index": 0, "role": "fixture", "columns": ["value"]}]
                },
            }
        ],
        "digestAlgorithm": "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
        "sessionPolicy": {
            "modelDefinitions": {"statement": "SELECT 1", "purpose": "fixture"},
            "impersonation": {
                "statement": "EXECUTE AS USER='sidefx_reader' WITH NO REVERT;",
                "purpose": "fixture",
            },
        },
        "guardSuspensions": [],
        "changeContracts": {},
        "changeOperations": [],
        "changeKinds": [],
        "changeAdmissions": [],
        "authorityDigest": "sha256:" + "0" * 64,
    }


def test_well_formed_authority_is_admitted() -> None:
    authority = valid_authority()
    assert assert_data_access_authority(authority) is authority


def test_malformed_authority_is_refused_with_the_schema_disposition() -> None:
    with pytest.raises(
        RuntimeError, match="DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:sda-kernel-boot-data-access.v1:"
    ):
        assert_data_access_authority({"authorityId": AUTHORITY_ID, "reads": []})


def test_retired_schema_pointer_is_refused() -> None:
    authority = valid_authority()
    authority["$schema"] = "https://schemas.scenario-driven.dev/kernel/retired.v1.schema.json"
    with pytest.raises(
        RuntimeError, match="DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:sda-kernel-boot-data-access.v1:"
    ):
        assert_data_access_authority(authority)
