using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.InMemory;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Json;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Adapters.Telemetry;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.ConformanceTests;

public sealed class AdapterConformanceTests
{
    [Fact]
    public void Json_adapter_round_trips_canonical_scenario_data()
    {
        var scenario = new Scenario(
            "scenario-a",
            new ScenarioInput("input-a", new ContractReference("input-contract.v1")),
            new ScenarioEvent("event-a", "authority-a"),
            new ScenarioOutcome("outcome-a", new ContractReference("outcome-contract.v1"), Terminal: true));

        var json = new JsonScenarioDocumentWriter().Write(scenario);
        var restored = new JsonScenarioDocumentReader().Read(json);

        Assert.Equal(scenario, restored);
    }

    [Fact]
    public void Canonicalizer_orders_properties_without_changing_array_or_scalar_authority()
    {
        var canonical = new JsonCanonicalizer().Canonicalize("""{"z":1,"a":{"y":2,"b":3},"items":[2,1]}""");
        Assert.Equal("""{"a":{"b":3,"y":2},"items":[2,1],"z":1}""", canonical);
    }

    [Fact]
    public async Task Schema_adapter_admits_matching_data_and_rejects_contract_mismatch()
    {
        using var schema = JsonDocument.Parse("""
            {
              "type": "object",
              "required": ["value"],
              "additionalProperties": false,
              "properties": {
                "value": { "type": "string", "minLength": 1 }
              }
            }
            """);
        using var registry = new KernelSchemaRegistry(new[]
        {
            KeyValuePair.Create("generic-contract.v1", schema)
        });
        var adapter = new JsonSchemaContractValidator(registry);
        var contract = new ContractReference("generic-contract.v1");
        var admitted = new Dictionary<string, object?> { ["value"] = "accepted" };

        Assert.Same(admitted, await adapter.AdmitAsync(contract, admitted));
        await Assert.ThrowsAsync<ContractAdmissionException>(async () =>
            await adapter.AdmitAsync(contract, new Dictionary<string, object?> { ["extra"] = true }));
    }

    [Fact]
    public async Task Schema_adapter_fails_closed_for_an_unadmitted_schema_mechanic()
    {
        using var schema = JsonDocument.Parse("""{ "$ref": "other-contract.v1" }""");
        using var registry = new KernelSchemaRegistry(new[]
        {
            KeyValuePair.Create("generic-contract.v1", schema)
        });
        var adapter = new JsonSchemaContractValidator(registry);

        var error = await Assert.ThrowsAsync<ContractAdmissionException>(async () =>
            await adapter.AdmitAsync(new ContractReference("generic-contract.v1"), new { }));

        Assert.IsType<NotSupportedException>(error.InnerException);
        Assert.Contains("Add generic platform support", error.InnerException.Message);
    }

    [Fact]
    public async Task In_memory_resolution_and_execution_are_authority_backed()
    {
        var handler = new PassthroughExecutionHandler();
        var authority = new ExecutionAuthority("authority-a", handler);
        var resolver = new InMemoryExecutionAuthorityResolver(new[] { authority });
        var resolved = await resolver.ResolveAsync(new ScenarioEvent("event-a", "authority-a"));
        var input = new object();

        var outcome = await new InMemorySemanticExecutor().ExecuteAsync(resolved, input);

        Assert.Same(authority, resolved);
        Assert.Same(input, outcome);
    }

    [Fact]
    public void Telemetry_adapters_preserve_kernel_created_observations()
    {
        var observation = new ExecutionStepObservation(
            "execution-a",
            "execution-a",
            null,
            "scenario-a",
            "admit-input",
            0,
            "observed",
            "2026-01-01T00:00:00Z");
        var memory = new InMemoryExecutionObserver();
        using var text = new StringWriter();
        using var jsonLines = new JsonLinesExecutionObserver(text);

        memory.Observe(observation);
        jsonLines.Observe(observation);

        Assert.Equal(new[] { observation }, memory.Observations);
        using var serialized = JsonDocument.Parse(text.ToString());
        Assert.Equal("execution-a", serialized.RootElement.GetProperty("executionId").GetString());
        Assert.Equal("admit-input", serialized.RootElement.GetProperty("stepId").GetString());
    }

    [Fact]
    public void Adapter_assembly_depends_on_ports_and_contracts_but_not_the_kernel()
    {
        var references = typeof(JsonSchemaContractValidator).Assembly
            .GetReferencedAssemblies()
            .Select(reference => reference.Name)
            .ToHashSet(StringComparer.Ordinal);

        Assert.Contains("ScenarioKernel.Contracts", references);
        Assert.Contains("ScenarioKernel.Execution", references);
        Assert.DoesNotContain("ScenarioKernel", references);
    }

    [Fact]
    public void Adapter_source_contains_no_consumer_domain_vocabulary()
    {
        var adaptersRoot = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "languages",
            "csharp",
            "src",
            "ScenarioKernel.Adapters");
        var source = string.Join(
            "\n",
            Directory.EnumerateFiles(adaptersRoot, "*.cs", SearchOption.AllDirectories)
                .Select(File.ReadAllText));
        var forbidden = new[]
        {
            "resume", "candidate", "applicant", "job", "hiring", "patient", "invoice", "mortgage"
        };

        foreach (var term in forbidden)
            Assert.DoesNotContain(term, source, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Declarative_consumer_mechanics_project_and_deliver_only_authority_data()
    {
        var adapter = new DeclarativeConsumerMechanics();
        using var binding = JsonDocument.Parse("""{"output":{"next":1}}""");
        var projected = adapter.ProjectTransition(binding.RootElement, new object());
        Assert.Equal(1, projected.GetProperty("next").GetInt32());

        using var runtime = JsonDocument.Parse("""{"scenario":"authority"}""");
        Assert.Equal("authority", adapter.ProjectRuntime(runtime.RootElement).GetProperty("scenario").GetString());

        var delivered = await adapter.DeliverInterfaceAsync(
            """{"value":1}""",
            (input, _) => ValueTask.FromResult<object?>(new { result = input.GetProperty("value").GetInt32() + 1 }));
        Assert.Equal("""{"result":2}""", delivered);

        using var destination = new StringWriter();
        adapter.DeliverArtifact(new { result = 2 }, destination);
        Assert.Equal("""{"result":2}""" + Environment.NewLine, destination.ToString());
    }

    [Fact]
    public void Declarative_transition_projection_fails_closed_without_output_authority()
    {
        var adapter = new DeclarativeConsumerMechanics();
        using var binding = JsonDocument.Parse("{}");

        var error = Assert.Throws<InvalidOperationException>(() =>
            adapter.ProjectTransition(binding.RootElement, new object()));

        Assert.Contains("MISSING_SDA_PLATFORM_CAPABILITY", error.Message);
    }

    [Fact]
    public void Semantic_transformation_is_input_dependent_and_fail_closed()
    {
        var engine = new SemanticTransformationEngine();
        var expression = JsonNode.Parse("""
            {"op":"map","from":{"op":"path","from":"input","path":"items"},"as":"item","value":{"op":"path","from":"item","path":"value"}}
            """)!.AsObject();

        var first = engine.Transform(expression, JsonNode.Parse("""{"items":[{"value":"a"},{"value":"b"}]}"""));
        var second = engine.Transform(expression, JsonNode.Parse("""{"items":[{"value":"different"}]}"""));

        Assert.Equal("""["a","b"]""", first!.ToJsonString());
        Assert.Equal("""["different"]""", second!.ToJsonString());
        var error = Assert.Throws<InvalidOperationException>(() =>
            engine.Transform(JsonNode.Parse("""{"op":"unknown"}""")!.AsObject(), new JsonObject()));
        Assert.Contains("MISSING_SDA_PLATFORM_CAPABILITY", error.Message);
    }

    [Fact]
    public void Semantic_transformation_flat_map_flattens_one_level()
    {
        var engine = new SemanticTransformationEngine();
        var expression = JsonNode.Parse("""
            {"op":"flat-map","from":{"op":"path","from":"input","path":"groups"},"as":"group","value":{"op":"path","from":"group","path":"members"}}
            """)!.AsObject();

        var result = engine.Transform(expression, JsonNode.Parse("""{"groups":[{"members":["a","b"]},{"members":["c"]}]}"""));

        Assert.Equal("""["a","b","c"]""", result!.ToJsonString());
    }

    [Fact]
    public void Semantic_transformation_enumerates_object_values_in_lexical_key_order()
    {
        var engine = new SemanticTransformationEngine();
        var expression = JsonNode.Parse("""
            {"op":"object-values","value":{"op":"path","from":"input","path":"catalog"}}
            """)!.AsObject();

        var result = engine.Transform(expression, JsonNode.Parse("""{"catalog":{"zebra":"z.schema.json","alpha":"a.schema.json"}}"""));

        Assert.Equal("""["a.schema.json","z.schema.json"]""", result!.ToJsonString());
    }

    [Fact]
    public void Semantic_transformation_classifies_malformed_json_without_throwing()
    {
        var engine = new SemanticTransformationEngine();
        var expression = JsonNode.Parse("""
            {"op":"try-parse-json","value":{"op":"path","from":"input","path":"text"}}
            """)!.AsObject();

        var parsed = engine.Transform(expression, JsonNode.Parse("""{"text":"{\"valid\":true}"}"""));
        var notParsed = engine.Transform(expression, JsonNode.Parse("""{"text":"{\"invalid\":]"}"""));

        Assert.Equal("""{"disposition":"PARSED","value":{"valid":true}}""", parsed!.ToJsonString());
        Assert.Equal("""{"disposition":"NOT_PARSED","value":null}""", notParsed!.ToJsonString());
    }

    [Fact]
    public void Semantic_transformation_greater_than_accepts_a_length_derived_operand()
    {
        // Regression: length() produces a natively-constructed JsonValue<int>, which does not
        // convert the same way a JSON-parsed numeric literal does. greater-than must accept both.
        var engine = new SemanticTransformationEngine();
        var expression = JsonNode.Parse("""
            {"op":"greater-than","left":{"op":"length","value":{"op":"path","from":"input","path":"items"}},"right":{"op":"literal","value":0}}
            """)!.AsObject();

        Assert.True(engine.Transform(expression, JsonNode.Parse("""{"items":["a"]}"""))!.GetValue<bool>());
        Assert.False(engine.Transform(expression, JsonNode.Parse("""{"items":[]}"""))!.GetValue<bool>());
    }

    [Fact]
    public void Semantic_transformation_parse_json_decodes_an_embedded_document()
    {
        var engine = new SemanticTransformationEngine();
        var expression = JsonNode.Parse("""
            {"op":"parse-json","value":{"op":"path","from":"input","path":"raw"}}
            """)!.AsObject();

        var result = engine.Transform(expression, JsonNode.Parse("""{"raw":"{\"jobs\":[{\"id\":1}]}"}"""));

        Assert.Equal("""{"jobs":[{"id":1}]}""", result!.ToJsonString());
    }

    [Fact]
    public void Semantic_transformation_decodes_observed_bytes_and_serializes_compact_json()
    {
        var engine = new SemanticTransformationEngine();
        var decoded = engine.Transform(JsonNode.Parse("""
            {"op":"base64-decode-utf8","value":{"op":"path","from":"input","path":"raw"}}
            """)!.AsObject(), JsonNode.Parse("""{"raw":"eyJjYW5kaWRhdGUiOiJhbHBoYSJ9"}"""));
        var serialized = engine.Transform(JsonNode.Parse("""
            {"op":"json-stringify","value":{"op":"path","from":"input","path":"value"}}
            """)!.AsObject(), JsonNode.Parse("""{"value":{"candidate":"alpha"}}"""));

        Assert.Equal("""{"candidate":"alpha"}""", decoded!.GetValue<string>());
        Assert.Equal("""{"candidate":"alpha"}""", serialized!.GetValue<string>());
    }

    [Fact]
    public void Filesystem_artifact_store_materializes_content_atomically()
    {
        var root = Path.Combine(Path.GetTempPath(), $"sda-artifact-{Guid.NewGuid():N}");
        try
        {
            var reference = new AtomicFilesystemArtifactStore().Store("artifact-content", root, "artifacts", "result.txt");
            Assert.Equal("artifact-content", File.ReadAllText(reference.Path));
            Assert.Equal("e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed", reference.Sha256);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

        [Fact]
        public async Task Admitted_consumer_platform_exposes_in_process_sdk_execution_and_query_surfaces()
        {
                var root = Path.Combine(Path.GetTempPath(), $"sda-consumer-sdk-{Guid.NewGuid():N}");
                Directory.CreateDirectory(root);
                try
                {
                        var authorityDir = Path.Combine(root, "authority", "query");
                        var fixturesDir = Path.Combine(root, "authority", "fixtures");
                        Directory.CreateDirectory(authorityDir);
                        Directory.CreateDirectory(fixturesDir);

                        File.WriteAllText(Path.Combine(root, "authority", "application-binding.csharp.json"), """
                        {
                            "bindingType": "projected-consumer-application-binding.v1",
                            "capability": "capability.json",
                            "query": "query/conformance-query.csharp.json",
                            "fixtures": "fixtures/fixtures.json",
                            "mechanicalSterility": "projection-conformance.json"
                        }
                        """);
                        File.WriteAllText(Path.Combine(root, "authority", "capability.json"), """
                        {
                            "capabilityId": "sdk-test-capability",
                            "rootScenarioId": "scenario-a"
                        }
                        """);
                        File.WriteAllText(Path.Combine(root, "authority", "query", "conformance-query.csharp.json"), """
                        {
                            "authorityGraph": {
                                "rootScenarioId": "scenario-a",
                                "scenarios": [
                                    {
                                        "scenarioId": "scenario-a",
                                        "input": { "inputId": "input-a", "contract": { "contractId": "input-a-contract.v1" } },
                                        "event": { "eventId": "event-a", "executionAuthorityId": "event-a-authority.v1" },
                                        "outcome": { "outcomeId": "outcome-a", "contract": { "contractId": "outcome-a-contract.v1" }, "terminal": true }
                                    }
                                ],
                                "transitions": [],
                                "executionAuthorities": [
                                    {
                                        "id": "event-a-authority.v1",
                                        "operations": [
                                            { "kind": "invoke-port", "portId": "generic-port-a" }
                                        ]
                                    }
                                ],
                                "interfaceAuthority": {
                                    "interfaceAuthorityType": "consumer-interface-authority.v1",
                                    "contractValidatorCapabilityId": "sda-fixture-contract-validator.v1",
                                    "interfaces": [
                                        { "interfaceId": "sdk-interface", "kind": "sdk", "rootScenarioId": "scenario-a", "platformCapabilityId": "sda-csharp-sdk.v1" }
                                    ],
                                    "portBindings": [
                                        {
                                            "portId": "generic-port-a",
                                            "platformCapabilityId": "sda-declarative-value-port.v1",
                                            "configuration": { "outcome": { "value": "sdk-outcome" } }
                                        }
                                    ],
                                    "projectionBindings": []
                                },
                                "contractAuthorities": null
                            },
                            "mechanicResolution": { "disposition": "RESOLVED" },
                            "executableOrigin": { "disposition": "PROJECTED_ONLY" },
                            "inspectableQueryCatalog": {
                                "queries": [
                                    {
                                        "queryId": "outcome-value",
                                        "status": "IMPLEMENTED",
                                        "expression": { "op": "path", "from": "input", "path": "profile.value" }
                                    }
                                ]
                            }
                        }
                        """);
                        File.WriteAllText(Path.Combine(root, "authority", "fixtures", "fixtures.json"), """
                        {
                            "fixtures": []
                        }
                        """);

                        var bindingPath = Path.Combine(root, "authority", "application-binding.csharp.json");
                        var execution = await AdmittedConsumerPlatform.ExecuteAsync(bindingPath, JsonNode.Parse("""{"seed":"value"}""")!);
                        Assert.Equal("terminated", execution.Disposition);
                        Assert.Equal("\"sdk-outcome\"", execution.Outcome?["value"]?.ToJsonString());

                        var query = await AdmittedConsumerPlatform.QueryAsync(
                                bindingPath,
                                execution.Outcome?.DeepClone() ?? new JsonObject(),
                                "outcome-value");
                        Assert.Equal("\"sdk-outcome\"", query?.ToJsonString());
                }
                finally
                {
                        if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
                }
        }
}
