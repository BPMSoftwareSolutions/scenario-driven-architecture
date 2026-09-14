using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Schema;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticContractCatalogAdmissionTests
{
    [Fact]
    public async Task Local_ref_and_defs_contract_admits_the_same_value_node_admits()
    {
        var plan = JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "capabilities/sda-platform/semantic-corpus-artifact-repository/projected/execution-plans/consumer-execution-plan.node.v3.json")))!.AsObject();
        using var admission = new SemanticContractCatalogAdmission(plan["contractCatalog"]!.AsObject());

        var valid = new JsonObject
        {
            ["contractId"] = "semantic-corpus-artifact-publication-request.v1",
            ["repositoryAuthorityRef"] = "x",
            ["repositoryAuthorityDigest"] = "sha256:" + new string('a', 64),
            ["artifactKind"] = "SOURCE_MANIFEST",
            ["artifactBytesBase64"] = "YQ==",
            ["byteLength"] = 1,
            ["expectedDigest"] = "sha256:" + new string('b', 64),
            ["canonicalizationAuthorityId"] = "jcs.v1",
            ["canonicalizationAuthorityDigest"] = "sha256:" + new string('c', 64)
        };
        Assert.True(await admission.AdmitsAsync("semantic-corpus-artifact-publication-request.v1", valid));

        var missingRequired = valid.DeepClone().AsObject();
        missingRequired.Remove("expectedDigest");
        Assert.False(await admission.AdmitsAsync("semantic-corpus-artifact-publication-request.v1", missingRequired));

        var badEnum = valid.DeepClone().AsObject();
        badEnum["artifactKind"] = "NOT_A_KIND";
        Assert.False(await admission.AdmitsAsync("semantic-corpus-artifact-publication-request.v1", badEnum));
    }

    [Fact]
    public async Task Cross_document_ref_resolves_against_the_contract_catalog()
    {
        var catalog = new JsonObject
        {
            ["contracts"] = new JsonObject
            {
                ["common"] = new JsonObject
                {
                    ["schemaRef"] = "sidefx-semantic-common.schema.json",
                    ["schemaId"] = "https://schemas.example/sidefx-semantic-common.schema.json",
                    ["schema"] = new JsonObject
                    {
                        ["$id"] = "https://schemas.example/sidefx-semantic-common.schema.json",
                        ["$defs"] = new JsonObject
                        {
                            ["digest"] = new JsonObject
                            {
                                ["type"] = "string",
                                ["pattern"] = "^sha256:[a-f0-9]{64}$"
                            }
                        }
                    }
                },
                ["request.v1"] = new JsonObject
                {
                    ["schemaRef"] = "sidefx-semantic-provider-resolution.schema.json",
                    ["schemaId"] = "https://schemas.example/sidefx-semantic-provider-resolution.schema.json",
                    ["schema"] = new JsonObject
                    {
                        ["$id"] = "https://schemas.example/sidefx-semantic-provider-resolution.schema.json",
                        ["type"] = "object",
                        ["additionalProperties"] = false,
                        ["required"] = new JsonArray("resolutionDigest"),
                        ["properties"] = new JsonObject
                        {
                            ["resolutionDigest"] = new JsonObject
                            {
                                ["$ref"] = "sidefx-semantic-common.schema.json#/$defs/digest"
                            }
                        }
                    }
                }
            }
        };
        using var admission = new SemanticContractCatalogAdmission(catalog);

        Assert.True(await admission.AdmitsAsync(
            "request.v1", new JsonObject { ["resolutionDigest"] = "sha256:" + new string('a', 64) }));
        Assert.False(await admission.AdmitsAsync(
            "request.v1", new JsonObject { ["resolutionDigest"] = "not-a-digest" }));
        Assert.False(await admission.AdmitsAsync("request.v1", new JsonObject()));
    }

    [Fact]
    public async Task Ref_defs_unique_contains_not_and_annotations_are_admitted()
    {
        var catalog = new JsonObject
        {
            ["contracts"] = new JsonObject
            {
                ["probe.v1"] = new JsonObject
                {
                    ["schemaId"] = "probe.v1",
                    ["schema"] = new JsonObject
                    {
                        ["type"] = "object",
                        ["additionalProperties"] = false,
                        ["required"] = new JsonArray("tags", "reference", "formatField"),
                        ["properties"] = new JsonObject
                        {
                            ["tags"] = new JsonObject
                            {
                                ["type"] = "array",
                                ["uniqueItems"] = true,
                                ["contains"] = new JsonObject { ["const"] = "required" }
                            },
                            ["reference"] = new JsonObject { ["$ref"] = "#/$defs/digest" },
                            ["formatField"] = new JsonObject
                            {
                                ["type"] = "string",
                                ["format"] = "date-time",
                                ["contentEncoding"] = "base64"
                            },
                            ["forbidden"] = new JsonObject { ["not"] = new JsonObject { ["const"] = "blocked" } }
                        },
                        ["$defs"] = new JsonObject
                        {
                            ["digest"] = new JsonObject
                            {
                                ["type"] = "string",
                                ["pattern"] = "^sha256:[a-f0-9]{64}$"
                            }
                        }
                    }
                }
            }
        };
        using var admission = new SemanticContractCatalogAdmission(catalog);

        var valid = new JsonObject
        {
            ["tags"] = new JsonArray("required", "extra"),
            ["reference"] = "sha256:" + new string('a', 64),
            ["formatField"] = "anything",
            ["forbidden"] = "allowed"
        };
        Assert.True(await admission.AdmitsAsync("probe.v1", valid));

        var duplicate = valid.DeepClone().AsObject();
        duplicate["tags"] = new JsonArray("required", "required");
        Assert.False(await admission.AdmitsAsync("probe.v1", duplicate));

        var noContains = valid.DeepClone().AsObject();
        noContains["tags"] = new JsonArray("extra");
        Assert.False(await admission.AdmitsAsync("probe.v1", noContains));

        var badRef = valid.DeepClone().AsObject();
        badRef["reference"] = "not-a-digest";
        Assert.False(await admission.AdmitsAsync("probe.v1", badRef));

        var excluded = valid.DeepClone().AsObject();
        excluded["forbidden"] = "blocked";
        Assert.False(await admission.AdmitsAsync("probe.v1", excluded));
    }
}
