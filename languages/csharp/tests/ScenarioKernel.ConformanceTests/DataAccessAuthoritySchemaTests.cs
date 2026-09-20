using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

public sealed class DataAccessAuthoritySchemaTests
{
    private const string ValidAuthority = """
        {
          "$schema": "https://schemas.scenario-driven.dev/kernel/sda-kernel-boot-data-access-authority.v1.schema.json",
          "dataAccessType": "kernel-boot-data-access-authority.v1",
          "authorityId": "sda-kernel-boot-data-access.v1",
          "authorityVersion": "1.0.0",
          "lifecycle": "ADMITTED",
          "family": "fixture",
          "runtimeResolution": {
            "authorityRef": "kernel/semantic-authority/consumer/sda-kernel-boot-data-access.authority.v1.json",
            "resolutionKind": "declared-constant",
            "resolverConstant": "DATA_ACCESS_AUTHORITY_REF",
            "resolvedBy": "fixture",
            "base": "fixture"
          },
          "sourceKinds": [
            { "sourceKind": "tsql", "meaning": "fixture", "realization": "fixture", "executorParameter": "query" }
          ],
          "reads": [
            {
              "readId": "fixture-read",
              "purpose": "fixture",
              "sourceKind": "tsql",
              "classification": "observation",
              "statement": "SELECT 1 AS value",
              "parameters": [{ "parameter": "estate_model_pk", "kind": "pinned-session" }],
              "resultMapping": { "recordsets": [{ "index": 0, "role": "fixture", "columns": ["value"] }] }
            }
          ],
          "digestAlgorithm": "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
          "sessionPolicy": {
            "modelDefinitions": { "statement": "SELECT 1", "purpose": "fixture" },
            "impersonation": { "statement": "EXECUTE AS USER='sidefx_reader' WITH NO REVERT;", "purpose": "fixture" }
          },
          "guardSuspensions": [],
          "changeContracts": {},
          "changeOperations": [],
          "changeKinds": [],
          "changeAdmissions": [],
          "authorityDigest": "sha256:0000000000000000000000000000000000000000000000000000000000000000"
        }
        """;

    [Fact]
    public void A_well_formed_authority_is_admitted()
    {
        DataAccessAuthoritySchema.Validate(JsonNode.Parse(ValidAuthority));
    }

    [Fact]
    public void A_malformed_authority_is_refused_with_the_schema_disposition()
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            DataAccessAuthoritySchema.Validate(JsonNode.Parse(
                """{"authorityId":"sda-kernel-boot-data-access.v1","reads":[]}""")));

        Assert.StartsWith("DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:sda-kernel-boot-data-access.v1:", error.Message);
    }

    [Fact]
    public void A_retired_schema_pointer_is_refused()
    {
        var retired = JsonNode.Parse(ValidAuthority)!.AsObject();
        retired["$schema"] = "https://schemas.scenario-driven.dev/kernel/retired.v1.schema.json";

        var error = Assert.Throws<InvalidOperationException>(() => DataAccessAuthoritySchema.Validate(retired));

        Assert.StartsWith("DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:sda-kernel-boot-data-access.v1:", error.Message);
    }
}
