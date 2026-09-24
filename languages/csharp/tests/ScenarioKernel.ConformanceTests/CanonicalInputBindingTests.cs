using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// U13: host-style JSON input binding. The declared CLI input mapping composes
/// the canonical document from a parsed JSON value, and the declared input
/// contract admits it through the same schema-contract admission the graph path
/// enforces; a wrong-shaped document is a refusal, never a null greeting.
/// U13b: binding and admission gate execution only; a compile-only invocation
/// keeps the parsed value verbatim, so the compiled graph and its digest do not
/// depend on the invocation input.
/// </summary>
public sealed class CanonicalInputBindingTests
{
    private const string HelloContract = "hello-world-request.v1";
    private const string EquityContract = "live-equity-price-request.v1";

    private static readonly JsonSerializerOptions DigestOptions = new()
    {
        WriteIndented = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    [Fact]
    public void Host_style_json_object_binds_through_the_declared_mapping()
    {
        var bound = InvocationBoot.CanonicalInput(
            Request(new JsonObject { ["name"] = "Sidney" }), HelloCli(), HelloGraphSource());

        Assert.True(JsonNode.DeepEquals(bound, ExpectedHello("Sidney")));
        var greeting = new SemanticTransformationEngine().TransformInScope(
            GreetingExpression(),
            new Dictionary<string, JsonNode?>(StringComparer.Ordinal) { ["scenarioInput"] = bound });
        Assert.Equal("Hello Sidney!", greeting!.GetValue<string>());
    }

    [Fact]
    public void Json_string_binds_the_scalar_at_the_declared_leaf()
    {
        Assert.True(JsonNode.DeepEquals(
            InvocationBoot.CanonicalInput(Request(JsonValue.Create("Sidney")), HelloCli(), HelloGraphSource()),
            ExpectedHello("Sidney")));
        Assert.True(JsonNode.DeepEquals(
            InvocationBoot.CanonicalInput(Request(JsonValue.Create("\"Sidney\"")), HelloCli(), HelloGraphSource()),
            ExpectedHello("Sidney")));
    }

    [Fact]
    public void Wrong_shaped_json_object_is_refused()
    {
        var error = Assert.Throws<InvalidOperationException>(() => InvocationBoot.CanonicalInput(
            Request(new JsonObject { ["nome"] = "Sidney" }), HelloCli(), HelloGraphSource()));
        Assert.Contains("CAPABILITY_INPUT_JSON_REJECTED", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Execution_binding_refuses_an_empty_object_against_the_declared_contract()
    {
        var error = Assert.Throws<InvalidOperationException>(() => InvocationBoot.CanonicalInput(
            Request(new JsonObject()), HelloCli(), HelloGraphSource()));
        Assert.Contains("CAPABILITY_INPUT_JSON_REJECTED", error.Message, StringComparison.Ordinal);
    }

    // U13b: the binding and admission gate execution, never compilation. A
    // compile-only invocation (the declared stop) keeps the parsed value
    // verbatim, so an empty or wrong-shaped document neither refuses nor binds.
    [Fact]
    public void Compile_only_keeps_the_parsed_value_without_binding_or_admission()
    {
        Assert.True(JsonNode.DeepEquals(
            InvocationBoot.CanonicalInput(
                Request(new JsonObject { ["nome"] = "Sidney" }), HelloCli(), HelloGraphSource(),
                bindDeclaredInput: false),
            new JsonObject { ["nome"] = "Sidney" }));
        Assert.True(JsonNode.DeepEquals(
            InvocationBoot.CanonicalInput(
                Request(new JsonObject()), HelloCli(), HelloGraphSource(), bindDeclaredInput: false),
            new JsonObject()));
        Assert.True(JsonNode.DeepEquals(
            InvocationBoot.CanonicalInput(
                Request(new JsonObject { ["name"] = "Sidney" }), HelloCli(), HelloGraphSource(),
                bindDeclaredInput: false),
            new JsonObject { ["name"] = "Sidney" }));
    }

    [Fact]
    public void Compile_only_still_refuses_unparseable_json_text()
    {
        var error = Assert.Throws<InvalidOperationException>(() => InvocationBoot.CanonicalInput(
            Request(JsonValue.Create("Sidney")), HelloCli(), HelloGraphSource(), bindDeclaredInput: false));
        Assert.Equal("CAPABILITY_INPUT_JSON_REJECTED", error.Message);
    }

    [Fact]
    public void Already_canonical_document_passes_through_unchanged()
    {
        var canonical = ExpectedHello("Sidney");
        var bound = InvocationBoot.CanonicalInput(Request(canonical), HelloCli(), HelloGraphSource());
        Assert.True(JsonNode.DeepEquals(canonical, bound));
    }

    [Fact]
    public void Declared_fields_merge_at_their_declared_paths()
    {
        var cli = new JsonObject
        {
            ["input"] = new JsonObject
            {
                ["type"] = "text", ["contract"] = EquityContract, ["path"] = "payload.symbol",
                ["fields"] = new JsonObject { ["payload.region"] = "US" }
            }
        };
        var bound = InvocationBoot.CanonicalInput(
            Request(new JsonObject { ["symbol"] = "QQQ" }), cli,
            GraphSource(EquityContract, EquitySchema(), cli["input"]));

        Assert.True(JsonNode.DeepEquals(bound, new JsonObject
        {
            ["contractId"] = EquityContract,
            ["payload"] = new JsonObject { ["symbol"] = "QQQ", ["region"] = "US" }
        }));
    }

    [Fact]
    public void Without_a_declared_mapping_the_parsed_value_passes_verbatim()
    {
        var bound = InvocationBoot.CanonicalInput(
            Request(new JsonObject { ["name"] = "Sidney" }), new JsonObject(), null);
        Assert.True(JsonNode.DeepEquals(bound, new JsonObject { ["name"] = "Sidney" }));
    }

    private static JsonObject Request(JsonNode? input) => new()
    {
        ["inputType"] = "json",
        ["input"] = input?.DeepClone()
    };

    private static JsonObject HelloCli() => new()
    {
        ["input"] = new JsonObject { ["type"] = "text", ["contract"] = HelloContract, ["path"] = "payload.name" }
    };

    private static JsonObject ExpectedHello(string name) => new()
    {
        ["contractId"] = HelloContract,
        ["payload"] = new JsonObject { ["name"] = name }
    };

    private static JsonObject HelloGraphSource() => GraphSource(HelloContract, HelloSchema(), HelloCli()["input"]);

    private static JsonObject GraphSource(string contractId, JsonObject schema, JsonNode? declared)
    {
        var entry = new JsonObject
        {
            ["schemaRef"] = schema["$id"]!.GetValue<string>(),
            ["schemaId"] = schema["$id"]!.GetValue<string>(),
            ["schemaDigest"] = Convert.ToHexString(SHA256.HashData(
                Encoding.UTF8.GetBytes(schema.ToJsonString(DigestOptions)))).ToLowerInvariant(),
            ["schema"] = schema.DeepClone()
        };
        return new JsonObject
        {
            ["interfaceAuthority"] = new JsonObject
            {
                ["interfaces"] = declared is null
                    ? new JsonArray()
                    : new JsonArray(new JsonObject
                    {
                        ["kind"] = "cli",
                        ["configuration"] = new JsonObject { ["input"] = declared.DeepClone() }
                    })
            },
            ["contractAuthorities"] = new JsonObject
            {
                ["contracts"] = new JsonObject { [contractId] = entry }
            }
        };
    }

    private static JsonObject HelloSchema() => new()
    {
        ["$id"] = $"https://schemas.example/{HelloContract}.schema.json",
        ["type"] = "object",
        ["required"] = new JsonArray("contractId", "payload"),
        ["additionalProperties"] = false,
        ["properties"] = new JsonObject
        {
            ["contractId"] = new JsonObject { ["const"] = HelloContract },
            ["payload"] = new JsonObject
            {
                ["type"] = "object",
                ["required"] = new JsonArray("name"),
                ["additionalProperties"] = false,
                ["properties"] = new JsonObject
                {
                    ["name"] = new JsonObject { ["type"] = "string", ["minLength"] = 1 }
                }
            }
        }
    };

    private static JsonObject EquitySchema() => new()
    {
        ["$id"] = $"https://schemas.example/{EquityContract}.schema.json",
        ["type"] = "object",
        ["required"] = new JsonArray("contractId", "payload"),
        ["properties"] = new JsonObject
        {
            ["contractId"] = new JsonObject { ["const"] = EquityContract },
            ["payload"] = new JsonObject
            {
                ["type"] = "object",
                ["required"] = new JsonArray("symbol", "region"),
                ["properties"] = new JsonObject
                {
                    ["symbol"] = new JsonObject { ["type"] = "string", ["minLength"] = 1 },
                    ["region"] = new JsonObject { ["type"] = "string", ["minLength"] = 1 }
                }
            }
        }
    };

    private static JsonObject GreetingExpression() => new()
    {
        ["op"] = "format",
        ["template"] = "Hello {name}!",
        ["values"] = new JsonObject
        {
            ["name"] = new JsonObject { ["op"] = "path", ["from"] = "scenarioInput", ["path"] = "payload.name" }
        }
    };
}
