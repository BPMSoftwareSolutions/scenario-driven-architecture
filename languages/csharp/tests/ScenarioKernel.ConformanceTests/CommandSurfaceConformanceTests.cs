using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The declared command surface: every operation the kernel's declared
/// vocabulary offers admits its declared command form, and every refusal is the
/// operation's specific declared code. A declared command never collapses to
/// DATABASE_COMMAND_REJECTED because a carrier did not honor a declared option
/// form (the observation's `formats: true`) or did not serve the declared
/// reader's request contract (the live circuit's testimony and plan).
/// </summary>
public sealed class CommandSurfaceConformanceTests
{
    private static bool ConnectionAvailable
    {
        get
        {
            try
            {
                var boot = RuntimeConfiguration.ReadKernelBootConfiguration();
                BootCredential.Release(boot.ConnectionCredentialReference, boot.CredentialVault);
                return true;
            }
            catch
            {
                return false;
            }
        }
    }

    private static async Task<JsonObject> RunAsync(params string[] argv)
    {
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(argv, stdout, stderr, TextReader.Null);
        Assert.True(code == 0, stderr.ToString());
        return JsonNode.Parse(stdout.ToString())!.AsObject();
    }

    private static JsonObject DeclaredVocabulary(params (string Operation, JsonObject Spec)[] operations)
    {
        var vocabulary = new JsonObject
        {
            ["operations"] = new JsonObject(),
            ["defaultView"] = "meaning",
            ["defaultFormat"] = "text"
        };
        foreach (var (operation, spec) in operations) ((JsonObject)vocabulary["operations"]!)[operation] = spec;
        return vocabulary;
    }

    private static JsonObject Envelope(string operation, JsonObject request) => new()
    {
        ["deliveryType"] = "sfx-command-delivery.v1",
        ["operation"] = operation,
        ["request"] = request
    };

    private static JsonObject Request(string operation, JsonObject spec)
    {
        var request = new JsonObject
        {
            ["object"] = spec["object"]!.GetValue<string>(),
            ["verb"] = spec["verb"]?.GetValue<string>() ?? operation
        };
        if (spec["subject"]?.GetValue<bool>() == true)
            request["subject"] = spec["object"]!.GetValue<string>() == "media" ? new string('a', 64) : "say-hello-world";
        if (spec["query"]?.GetValue<bool>() == true) request["query"] = "hello";
        if (spec["input"]?.GetValue<string>() == "required") request["input"] = new JsonObject();
        if (spec["inputType"]?.GetValue<bool>() == true) request["inputType"] = "json";
        if (spec["display"]?.GetValue<bool>() == true) request["display"] = true;
        if (spec["scenario"]?.GetValue<bool>() == true) request["scenario"] = "read-capability-circuit";
        if (spec["views"] is JsonArray views && views.Count > 0)
        {
            var preferred = views.Select(item => item!.GetValue<string>())
                .FirstOrDefault(view => view == "meaning") ?? views[0]!.GetValue<string>();
            request["as"] = preferred;
        }
        if (spec["formats"] is JsonArray formats && formats.Count > 0)
            request["format"] = formats[0]!.GetValue<string>();
        else if (spec["formats"]?.GetValue<bool>() == true)
            request["format"] = "circuit";
        if (spec["observationAltitudes"]?.GetValue<bool>() == true)
            request["observationAltitudes"] = new JsonArray("scenario");
        return request;
    }

    private static async Task<JsonObject> LiveVocabularyAsync()
    {
        var boot = RuntimeConfiguration.ReadKernelBootConfiguration();
        return await KernelEntry.LoadCommandOperationsForEntryAsync(boot);
    }

    private static string RefusalCode(string operation, JsonObject request, JsonObject vocabulary)
    {
        var error = Assert.Throws<DatabaseCommandRejectedException>(
            () => CommandCarrier.Validate(Envelope(operation, request), vocabulary));
        return error.Message;
    }

    private static JsonObject ObservationVocabulary() => DeclaredVocabulary(
        ("observe", new JsonObject
        {
            ["object"] = "capability",
            ["subject"] = true,
            ["input"] = "required",
            ["inputType"] = true,
            ["display"] = true,
            ["observationAltitudes"] = true,
            ["formats"] = true
        }),
        ("circuit", new JsonObject
        {
            ["object"] = "capability",
            ["subject"] = true,
            ["input"] = "optional",
            ["reader"] = "read-capability-circuit"
        }));

    [Fact]
    public void DeclaredBooleanFormatsAdmitsTheNamedObservationFormat()
    {
        // The live authority declares observe `"formats": true`: any named format
        // the carrier offers (the observation's circuit view). A carrier that only
        // honors a format list collapses this declared command; the boolean form
        // must validate exactly as the list form does, and the offered name is the
        // declared presentation (an operation that declares a reader), never an
        // arbitrary string.
        var vocabulary = ObservationVocabulary();
        var validated = CommandCarrier.Validate(Envelope("observe", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "observe",
            ["subject"] = "say-hello-world",
            ["input"] = new JsonObject(),
            ["format"] = "circuit",
            ["observationAltitudes"] = new JsonArray("scenario")
        }), vocabulary);
        Assert.Equal("circuit", validated["format"]!.GetValue<string>());
        var declaredStyle = CommandCarrier.Validate(Envelope("observe", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "observe",
            ["subject"] = "say-hello-world",
            ["input"] = new JsonObject(),
            ["format"] = "markdown",
            ["observationAltitudes"] = new JsonArray("scenario")
        }), vocabulary);
        Assert.Equal("markdown", declaredStyle["format"]!.GetValue<string>());
    }

    [Fact]
    public void UndeclaredObservationFormatIsRefusedSpecifically()
    {
        // `formats: true` admits the declared document's rendering styles and the
        // declarations the operation vocabulary offers; an undeclared name is not
        // silently rendered as another document.
        var vocabulary = ObservationVocabulary();
        Assert.Equal("CAPABILITY_FORMAT_NOT_OFFERED", RefusalCode("observe", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "observe",
            ["subject"] = "say-hello-world",
            ["input"] = new JsonObject(),
            ["format"] = "nonsense",
            ["observationAltitudes"] = new JsonArray("scenario")
        }, vocabulary));
    }

    [Fact]
    public void DeclaredOptionNotOfferedIsNotApplicableNotACollapsedRejection()
    {
        var vocabulary = DeclaredVocabulary(("list", new JsonObject
        {
            ["object"] = "capability",
            ["subject"] = false,
            ["input"] = "rejected",
            ["reader"] = "list-capabilities"
        }));
        Assert.Equal("OPTION_NOT_APPLICABLE", RefusalCode("list", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "list",
            ["format"] = "markdown"
        }, vocabulary));
    }

    [Fact]
    public async Task DeclaredOperationVocabularyAdmitsEveryDeclaredCommandForm()
    {
        if (!ConnectionAvailable) return;
        var vocabulary = await LiveVocabularyAsync();
        var operations = (JsonObject)vocabulary["operations"]!;
        var offered = new[]
        {
            "invoke", "observe", "circuit", "reveal", "catalogue", "list", "find", "artifact",
            "providerList", "providerReveal", "providerSet", "kernelAcceptanceSuite"
        };
        Assert.Equal(offered.OrderBy(name => name, StringComparer.Ordinal),
            operations.Select(member => member.Key).OrderBy(name => name, StringComparer.Ordinal));
        foreach (var member in operations)
        {
            var spec = (JsonObject)member.Value!;
            var validated = CommandCarrier.Validate(Envelope(member.Key, Request(member.Key, spec)), vocabulary);
            Assert.Equal(spec["verb"]?.GetValue<string>() ?? member.Key, validated["verb"]!.GetValue<string>());
        }
    }

    [Fact]
    public async Task DeclaredOperationRefusalsCarryTheirSpecificCodes()
    {
        if (!ConnectionAvailable) return;
        var vocabulary = await LiveVocabularyAsync();
        Assert.Equal("CAPABILITY_FORMAT_NOT_OFFERED", RefusalCode("reveal", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "reveal",
            ["subject"] = "say-hello-world",
            ["as"] = "meaning",
            ["format"] = "pdf"
        }, vocabulary));
        Assert.Equal("CAPABILITY_VIEW_NOT_OFFERED", RefusalCode("reveal", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "reveal",
            ["subject"] = "say-hello-world",
            ["as"] = "nonsense"
        }, vocabulary));
        Assert.Equal("OPTION_NOT_APPLICABLE", RefusalCode("list", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "list",
            ["format"] = "markdown"
        }, vocabulary));
        Assert.Equal("DATABASE_OPERATION_NOT_OFFERED", RefusalCode("prepare", new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "prepare",
            ["subject"] = "say-hello-world"
        }, vocabulary));
    }

    [Fact]
    public async Task CircuitOperationServesTheDeclaredAncestorWalk()
    {
        if (!ConnectionAvailable) return;
        var outcome = await RunAsync("capability", "circuit", "say-hello-world", "--input", "{}", "--json");
        var result = outcome["result"]!.AsObject();
        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        var view = result["outcome"]!.AsObject();
        Assert.Equal("circuit-view.v1", view["contractId"]!.GetValue<string>());
        Assert.True(view["nodes"]!.AsArray().Count > 0);
        Assert.True(view["edges"]!.AsArray().Count > 0);
        var attestation = view["attestation"]!.AsObject();
        Assert.True(attestation["plannedCells"]!.GetValue<int>() > 0);
        Assert.True(attestation["observedCells"]!.GetValue<int>() > 0);
        Assert.NotNull(attestation["structured"]);
    }

    [Fact]
    public async Task ObserveDeclaredCircuitFormatDeliversTheObservation()
    {
        if (!ConnectionAvailable) return;
        var outcome = await RunAsync("capability", "observe", "say-hello-world", "--input", "{}", "--format", "circuit", "--json");
        var result = outcome["result"]!.AsObject();
        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.NotNull(result["outcome"]);
    }
}
