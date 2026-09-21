using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The declared output surface: the kernel carrier emits the declared
/// sfx-display-document.v1 document in human mode and the canonical result under
/// --json. The emitter contributes characters and the markdown heading style
/// only; a human command never dumps the raw envelope, and a capability that
/// declares no display document fails with its declared code rather than
/// printing one.
/// </summary>
[Collection("live-agent-lane")]
public sealed class DisplayOutputConformanceTests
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

    private static async Task<(int Code, string Stdout, string Stderr)> RunTextAsync(params string[] argv)
    {
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(argv, stdout, stderr, TextReader.Null);
        return (code, stdout.ToString(), stderr.ToString());
    }

    private static JsonObject DeclaredDocument() => new()
    {
        ["documentType"] = "sfx-display-document.v1",
        ["blocks"] = new JsonArray
        {
            new JsonObject { ["type"] = "heading", ["text"] = "Scenario demo" },
            new JsonObject { ["type"] = "field", ["label"] = "GIVEN", ["value"] = "request", ["note"] = "request.v1" },
            new JsonObject
            {
                ["type"] = "lane",
                ["label"] = "WHEN",
                ["entries"] = new JsonArray
                {
                    new JsonObject { ["status"] = "completed", ["text"] = "port", ["timing"] = "0.05 ms" }
                }
            },
            new JsonObject
            {
                ["type"] = "tree",
                ["label"] = "TRACE",
                ["entries"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["status"] = "completed",
                        ["text"] = "scenario demo",
                        ["children"] = new JsonArray
                        {
                            new JsonObject { ["status"] = "failed", ["text"] = "operation.1" }
                        }
                    }
                }
            },
            new JsonObject
            {
                ["type"] = "list",
                ["items"] = new JsonArray
                {
                    new JsonObject { ["status"] = "completed", ["text"] = "one" }
                }
            },
            new JsonObject { ["type"] = "display", ["as"] = "json", ["value"] = new JsonObject { ["message"] = "Hello" } },
            new JsonObject { ["type"] = "line", ["text"] = "tail" },
            new JsonObject { ["type"] = "blank" }
        }
    };

    [Fact]
    public void DeclaredDocumentEmitsItsBlocksInText()
    {
        var emitted = DisplayOutput.EmitDocument(DeclaredDocument(), "text");
        var lines = emitted.Split('\n');
        Assert.Equal("Scenario demo", lines[0]);
        Assert.Equal("-------------", lines[1]);
        Assert.Equal("GIVEN request  (request.v1)", lines[2]);
        Assert.Equal("WHEN", lines[3]);
        Assert.Equal("  \u2713 port  0.05 ms", lines[4]);
        Assert.Equal("TRACE", lines[5]);
        Assert.Equal("\u2713 scenario demo", lines[6]);
        Assert.Equal("  \u00d7 operation.1", lines[7]);
        Assert.Equal("\u2713 one", lines[8]);
        Assert.Contains("\"message\": \"Hello\"", emitted);
        Assert.EndsWith("tail\n", emitted);
    }

    [Fact]
    public void DeclaredDocumentEmitsMarkdownHeadings()
    {
        var emitted = DisplayOutput.EmitDocument(DeclaredDocument(), "markdown");
        Assert.StartsWith("## Scenario demo\n", emitted);
        Assert.DoesNotContain("-------------", emitted);
    }

    // The presentation profile owns every character the emitter contributes.
    // A declared profile changes marks, indent, rule character and entry
    // affixes without touching the document or the emitter.
    private static JsonObject DeclaredProfile() => new()
    {
        ["marks"] = new JsonObject { ["completed"] = "+", ["failed"] = "!", ["unobserved"] = "?" },
        ["markDefault"] = "",
        ["markSuffix"] = " ",
        ["indentUnit"] = "....",
        ["entry"] = new JsonObject
        {
            ["order"] = new JsonArray("text", "timing", "note"),
            ["affix"] = new JsonObject
            {
                ["note"] = new JsonObject { ["prefix"] = " [", ["suffix"] = "]" },
                ["timing"] = new JsonObject { ["prefix"] = " @", ["suffix"] = "" }
            }
        },
        ["blocks"] = new JsonObject
        {
            ["heading"] = new JsonObject { ["text"] = new JsonObject { ["ruleChar"] = "=", ["ruleWidth"] = "text" } },
            // A field block carries its own affix namespace: a field note and an
            // entry note are different declared things and are styled apart.
            ["field"] = new JsonObject
            {
                ["separator"] = " = ",
                ["affix"] = new JsonObject { ["note"] = new JsonObject { ["prefix"] = " <", ["suffix"] = ">" } }
            }
        }
    };

    [Fact]
    public void DeclaredPresentationProfileDrivesEveryEmittedCharacter()
    {
        var emitted = DisplayOutput.EmitDocument(DeclaredDocument(), "text", DeclaredProfile());
        var lines = emitted.Split('\n');

        // the rule character is declared, not '-'
        Assert.Equal("Scenario demo", lines[0]);
        Assert.Equal("=============", lines[1]);

        // the mark is declared, not the seed glyph, and the indent unit is declared
        Assert.Equal("....+ port @0.05 ms", lines[4]);
        Assert.DoesNotContain("✓", emitted);
        Assert.DoesNotContain("×", emitted);

        // the field block uses its own declared separator and note affix
        Assert.Equal("GIVEN = request <request.v1>", lines[2]);
    }

    [Fact]
    public void AbsentProfileKeepsTheSeedPresentationExactly()
    {
        var withoutProfile = DisplayOutput.EmitDocument(DeclaredDocument(), "text");
        var explicitNull = DisplayOutput.EmitDocument(DeclaredDocument(), "text", null);
        Assert.Equal(withoutProfile, explicitNull);
        Assert.Contains("  ✓ port  0.05 ms", withoutProfile);
        Assert.Contains("-------------", withoutProfile);
    }

    [Fact]
    public void LegacyDeclaredSelectionAppliesOverTheResult()
    {
        var outcome = new JsonObject
        {
            ["result"] = new JsonObject { ["payload"] = new JsonObject { ["message"] = "Hello, World!" } },
            ["display"] = new JsonObject { ["select"] = "payload.message", ["as"] = "text" }
        };
        Assert.Equal("Hello, World!", DisplayOutput.Emit(outcome, null));
    }

    [Fact]
    public void HumanModeRefusesAnUndeclaredReading()
    {
        var error = Assert.Throws<KernelEntry.CarrierError>(() => DisplayOutput.Emit(new JsonObject(), null));
        Assert.Equal("DISPLAY_DOCUMENT_NOT_DECLARED", error.Code);
    }

    [Fact]
    public void StreamedObservationUsesTheDeclaredEntry()
    {
        var event_ = new JsonObject
        {
            ["observedAt"] = "2026-09-19T12:00:00.000Z",
            ["display"] = new JsonObject
            {
                ["entry"] = new JsonObject { ["status"] = "completed", ["text"] = "say-hello-world-port", ["timing"] = "0.05 ms" }
            }
        };
        Assert.Equal("  \u2713 12:00:00.000 say-hello-world-port  0.05 ms",
            DisplayOutput.ObservationLine(event_));
    }

    [Fact]
    public async Task HumanListPrintsTheDeclaredDocumentNotTheEnvelope()
    {
        if (!ConnectionAvailable) return;
        var (code, stdout, stderr) = await RunTextAsync("capability", "list", "--namespace", "sidefx:capabilities");
        Assert.True(code == 0, stderr);
        Assert.StartsWith("Capabilities (", stdout);
        Assert.DoesNotContain("observedPathDigest", stdout);
        Assert.DoesNotContain("\"result\"", stdout);
    }

    [Fact]
    public async Task HumanRevealPrintsTheDeclaredDocumentAndMarkdownHeadings()
    {
        if (!ConnectionAvailable) return;
        var text = await RunTextAsync("capability", "reveal", "say-hello-world", "--as", "meaning");
        Assert.True(text.Code == 0, text.Stderr);
        Assert.Contains("Capability  say-hello-world", text.Stdout);
        Assert.Contains("Canonical feature", text.Stdout);
        Assert.DoesNotContain("\"observedPathDigest\"", text.Stdout);

        var markdown = await RunTextAsync("capability", "reveal", "say-hello-world",
            "--as", "meaning", "--format", "markdown");
        Assert.True(markdown.Code == 0, markdown.Stderr);
        Assert.Contains("## Canonical feature", markdown.Stdout);
        Assert.DoesNotContain("\n-----------------", markdown.Stdout);
    }

    [Fact]
    public async Task HumanInvokeAndObservePrintTheirDeclaredDocuments()
    {
        if (!ConnectionAvailable) return;
        var invoke = await RunTextAsync("capability", "invoke", "say-hello-world", "--input", "{}");
        Assert.True(invoke.Code == 0, invoke.Stderr);
        Assert.StartsWith("Scenario say-hello-world", invoke.Stdout);
        Assert.Contains("GIVEN hello-world-request", invoke.Stdout);
        Assert.DoesNotContain("cellTestimony", invoke.Stdout);

        var observe = await RunTextAsync("capability", "observe", "say-hello-world", "--input", "{}", "--trace");
        Assert.True(observe.Code == 0, observe.Stderr);
        Assert.StartsWith("Scenario say-hello-world", observe.Stdout);
        Assert.Contains("TRACE", observe.Stdout);
    }

    [Fact]
    public async Task HumanCircuitPrintsTheDeclaredFrames()
    {
        if (!ConnectionAvailable) return;
        var (code, stdout, stderr) = await RunTextAsync("capability", "circuit", "say-hello-world", "--input", "{}");
        Assert.True(code == 0, stderr);
        Assert.StartsWith("Circuit say-hello-world", stdout);
        Assert.Contains("ATTESTATION", stdout);
        Assert.DoesNotContain("\"contractId\"", stdout);
    }

    [Fact]
    public async Task HumanObserveCircuitFormatServesTheDeclaredFrames()
    {
        if (!ConnectionAvailable) return;
        var (code, stdout, stderr) = await RunTextAsync("capability", "observe", "say-hello-world",
            "--input", "{}", "--format", "circuit");
        Assert.True(code == 0, stderr);
        Assert.StartsWith("Circuit say-hello-world", stdout);
        Assert.Contains("ATTESTATION", stdout);
        Assert.DoesNotContain("\"contractId\"", stdout);
    }

    [Fact]
    public async Task HumanObserveCircuitFormatServesTheObservationItJustExecuted()
    {
        // The known defect: --format circuit printed the domain payload instead of
        // the declared circuit view over the invocation's own testimony.
        if (!ConnectionAvailable) return;
        // The agent lane performs a live governed model exchange; the delivery
        // bound is raised so a slow provider cannot read as a routing failure.
        var (code, stdout, stderr) = await RunTextAsync("capability", "observe",
            "request-capability-from-objective", "--input", "What is Broadcom's current market price?",
            "--format", "circuit", "--timeout", "600000");
        Assert.True(code == 0, stderr);
        Assert.StartsWith("Circuit request-capability-from-objective", stdout);
        Assert.Contains("ATTESTATION", stdout);
        Assert.DoesNotContain("\"observedPrice\"", stdout);
    }

    [Fact]
    public async Task JsonObserveCircuitFormatCarriesTheDeclaredViewAndFrames()
    {
        if (!ConnectionAvailable) return;
        var (code, stdout, stderr) = await RunTextAsync("capability", "observe", "say-hello-world",
            "--input", "{}", "--format", "circuit", "--json");
        Assert.True(code == 0, stderr);
        var outcome = JsonNode.Parse(stdout)!.AsObject();
        Assert.Equal("sfx-display-document.v1", outcome["display"]!["document"]!["documentType"]!.GetValue<string>());
        Assert.StartsWith("Circuit ", outcome["display"]!["document"]!["blocks"]![0]!["text"]!.GetValue<string>());
        Assert.Equal("circuit-view.v1", outcome["circuitView"]!["contractId"]!.GetValue<string>());
        Assert.True(outcome["circuitView"]!["attestation"]!["structured"]!.GetValue<bool>());
        Assert.Equal("Hello, World!", outcome["result"]!["outcome"]!["payload"]!["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task UnofferedObservationFormatFailsWithItsDeclaredCode()
    {
        if (!ConnectionAvailable) return;
        var (code, stdout, stderr) = await RunTextAsync("capability", "observe", "say-hello-world",
            "--input", "{}", "--format", "nonsense");
        Assert.Equal(4, code);
        Assert.True(string.IsNullOrWhiteSpace(stdout));
        Assert.Contains("CAPABILITY_FORMAT_NOT_OFFERED", stderr);
    }

    [Fact]
    public async Task JsonModeCarriesTheCanonicalResultUnchanged()
    {
        if (!ConnectionAvailable) return;
        var (code, stdout, stderr) = await RunTextAsync("capability", "invoke", "say-hello-world", "--input", "{}", "--json");
        Assert.True(code == 0, stderr);
        var outcome = JsonNode.Parse(stdout)!.AsObject();
        Assert.Equal("completed", outcome["result"]!["disposition"]!.GetValue<string>());
        Assert.Equal("Hello, World!", outcome["result"]!["outcome"]!["payload"]!["message"]!.GetValue<string>());
    }
}
