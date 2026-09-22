using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// One command adds a provider end to end: author the declared change through
/// the installed declared read (<c>provider set</c>'s
/// <c>author-provider-configuration-change</c>), prepare a declared change request,
/// run the lifecycle (dry run, from-transaction preflight, install) and verify
/// the installed route with a live invocation. Every stage is reported; a HELD
/// authoring result stops before anything is written or installed.
///
/// The command is resolver (0) like install/verify/switch/provision/accept: it
/// drives declared authority and the declared lifecycle and holds no provider
/// meaning of its own. The change itself is data - a provider-binding-change.v1
/// document - and no provider-specific code path exists here.
/// </summary>
public static class ProviderAddCommand
{
    public const string ChangeContract = "provider-binding-change.v1";

    public const string AddVerb = "add";
    public const string UpdateVerb = "update";

    public const string Help = """
        SideFX provider add (resolver 0)
        Add a provider binding end to end through the declared lifecycle.

          ScenarioKernel.exe provider add --input <spec.json|@file|-> [options]

        Stages (each reported):
          author      the declared provider set read validates the change document
                      against the outcome contract and the observed sample and
                      mints the endpoint authority content address; a HELD result
                      installs nothing.
          prepare     resolve the declared installer and contracts, pin its authority
                      digest, and bind the change document as a JSON parameter.
          dry-run     the declared change runs uncommitted (ROLLBACK); the result sets
                      prove the appended route, the contract and the slots.
          preflight   invoke-from-transaction.mjs invokes the target capability
                      from the uncommitted change.
          install     the same declared change commits after restoring its guards.
          verify      the installed capability is invoked live and its provider
                      testimony reported.

        Options:
          --input FILE        the change document; @file, - for stdin, or inline JSON
          --estate DIR        estate root (default: current directory)
          --sda-root DIR      SDA checkout holding the lifecycle runners
                              (default: SDA_ROOT, else <estate>/../scenario-driven-architecture)
          --workspace DIR     change/request output (default: %TEMP%\sfx\provider-add)
          --config FILE       runtime configuration shared by every lifecycle stage
          --dry-run           stop after the lifecycle preflight; install nothing
          --timeout MS        per lifecycle command bound (default 600000)
          --json              machine-readable stage report
          --help, -h          Show this help
        """;

    public static Task<int> RunAsync(string[] argv, TextWriter stdout, TextWriter stderr) =>
        RunVerbAsync(argv, stdout, stderr, AddVerb, Help);

    internal static async Task<int> RunVerbAsync(string[] argv, TextWriter stdout, TextWriter stderr, string verb, string help)
    {
        var failedDisposition = $"PROVIDER_{verb.ToUpperInvariant()}_FAILED";
        try
        {
            var options = Parse(argv);
            if (options["help"]?.GetValue<bool>() == true)
            {
                stdout.Write(help);
                return 0;
            }
            var report = await ExecuteForVerbAsync(options, stderr,
                new Dependencies(AuthorAsync, VerifyAsync, RunNode), verb);
            stdout.Write(report.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
            return report["disposition"]?.GetValue<string>() == failedDisposition ? 4 : 0;
        }
        catch (KernelInstallException error)
        {
            var record = new JsonObject { ["code"] = error.Code, ["message"] = error.Message };
            if (error.Details is not null) record["details"] = error.Details.DeepClone();
            stderr.Write(record.ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
            return error.ExitCode;
        }
        catch (Exception error)
        {
            stderr.Write(new JsonObject { ["code"] = "SIDEFX_FAILURE", ["message"] = error.Message }
                .ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
            return 4;
        }
    }

    public static JsonObject Parse(string[] argv)
    {
        var values = new JsonObject();
        for (var index = 0; index < argv.Length; index++)
        {
            var token = argv[index];
            if (token is "--help" or "-h") { values["help"] = true; continue; }
            if (token == "--dry-run") { values["dryRun"] = true; continue; }
            if (token == "--json") { values["json"] = true; continue; }
            if (!token.StartsWith("--", StringComparison.Ordinal))
                throw new KernelInstallException("USAGE_ERROR", $"Unknown operand {token}. Run --help.", 2);
            var separator = token.IndexOf('=');
            var option = separator >= 0 ? token[..separator] : token;
            var value = separator >= 0 ? token[(separator + 1)..] : index + 1 < argv.Length ? argv[++index] : null;
            if (value is null) throw new KernelInstallException("USAGE_ERROR", $"Option {option} requires a value.", 2);
            switch (option)
            {
                case "--input": values["input"] = value; break;
                case "--estate": values["estate"] = value; break;
                case "--sda-root": values["sdaRoot"] = value; break;
                case "--workspace": values["workspace"] = value; break;
                case "--config": values["config"] = value; break;
                case "--timeout":
                    if (!int.TryParse(value, out var timeout) || timeout < 1)
                        throw new KernelInstallException("USAGE_ERROR", "--timeout needs a positive integer.", 2);
                    values["timeout"] = timeout;
                    break;
                default: throw new KernelInstallException("USAGE_ERROR", $"Unknown option {option}. Run --help.", 2);
            }
        }
        return values;
    }

    private static string ReadInput(JsonObject options)
    {
        var input = OptionalText(options, "input")
            ?? throw new KernelInstallException("PROVIDER_SPEC_REQUIRED", "--input is required (a provider-binding-change.v1 document).", 2);
        try
        {
            var text = input.StartsWith('@') ? File.ReadAllText(input[1..])
                : input == "-" ? Console.In.ReadToEnd()
                : input;
            return text.TrimStart('\uFEFF');
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            throw new KernelInstallException("PROVIDER_SPEC_UNREADABLE", error.Message, 2);
        }
    }

    internal sealed record Dependencies(
        Func<JsonObject, string, KernelBootConfiguration, Task<JsonObject>> Author,
        Func<string, JsonObject, KernelBootConfiguration, Task<JsonObject>> Verify,
        Func<string, int, string[], NodeRun> Run);

    public static Task<JsonObject> ExecuteAsync(JsonObject options, TextWriter stderr) =>
        ExecuteForVerbAsync(options, stderr, new Dependencies(AuthorAsync, VerifyAsync, RunNode), AddVerb);

    internal static Task<JsonObject> ExecuteAsync(JsonObject options, TextWriter stderr, Dependencies dependencies) =>
        ExecuteForVerbAsync(options, stderr, dependencies, AddVerb);

    internal static async Task<JsonObject> ExecuteForVerbAsync(
        JsonObject options, TextWriter stderr, Dependencies dependencies, string verb)
    {
        var update = verb == UpdateVerb;
        var failedDisposition = $"PROVIDER_{verb.ToUpperInvariant()}_FAILED";
        var specText = ReadInput(options);
        if (JsonNode.Parse(specText) is not JsonObject spec)
            throw new KernelInstallException("PROVIDER_SPEC_INVALID", "The change document must be a JSON object.", 2);
        spec = ProviderPayload(spec);
        var providerId = OptionalText(spec, "providerId")
            ?? throw new KernelInstallException("PROVIDER_SPEC_INVALID", "The change document declares no providerId.", 2);
        var capabilityId = OptionalText(spec, "capabilityId")
            ?? throw new KernelInstallException("PROVIDER_SPEC_INVALID", "The change document declares no capabilityId.", 2);
        if (update) ValidateSupersession(spec);

        var bootConfiguration = RuntimeConfiguration.ReadKernelBootConfiguration();
        if (OptionalText(options, "config") is { } configFile)
            bootConfiguration = RuntimeConfiguration.ReadRuntimeConfiguration(configFile);
        var timeoutMs = options["timeout"]?.GetValue<int>() ?? 600_000;

        var stages = new JsonArray();
        var report = new JsonObject
        {
            ["command"] = $"provider {verb}",
            ["providerId"] = providerId,
            ["capabilityId"] = capabilityId,
            ["disposition"] = $"PROVIDER_{verb.ToUpperInvariant()}_STARTED",
            ["installed"] = false,
            ["stages"] = stages
        };
        if (update) report["update"] = UpdateSummary(spec);

        // ------------------------------------------------ stage 1: author
        var authoring = await dependencies.Author(spec, providerId, bootConfiguration);
        var authorResult = authoring["outcome"]?["result"] as JsonObject;
        // The declared read's own outcome document is the result's outcome; the
        // result's disposition is the read's delivery disposition.
        var authorOutcome = authorResult?["outcome"] as JsonObject ?? authorResult;
        var disposition = authorOutcome?["disposition"]?.GetValue<string>();
        var authorStage = new JsonObject
        {
            ["stage"] = "author",
            ["disposition"] = disposition ?? "PROVIDER_CHANGE_HELD",
            ["endpointAuthorityDigest"] = authorOutcome?["endpointAuthorityDigest"]?.DeepClone(),
            ["findings"] = authorOutcome?["findings"]?.DeepClone() ?? new JsonArray()
        };
        stages.Add(authorStage);
        if (disposition != "PROVIDER_CHANGE_AUTHORED")
        {
            report["disposition"] = "PROVIDER_CHANGE_HELD";
            report["installed"] = false;
            return report;
        }
        var change = authorOutcome?["change"] as JsonObject ?? spec;
        var preflightInput = spec["preflight"]?["input"] as JsonObject
            ?? throw new KernelInstallException("PROVIDER_PREFLIGHT_INPUT_REQUIRED", "preflight.input is required before installation.", 2);
        var expected = spec["preflight"]?["expected"] as JsonObject
            ?? (OptionalText(change["route"] as JsonObject ?? new JsonObject(), "resolvedDisposition") is { } expectedDisposition
                ? new JsonObject { ["disposition"] = expectedDisposition }
                : throw new KernelInstallException("PROVIDER_EXPECTED_OUTCOME_REQUIRED", "Declare preflight.expected or route.resolvedDisposition.", 2));
        change["preflight"] = spec["preflight"]!.DeepClone();

        // ------------------------------------------------ stage 2: prepare the declared change
        var slug = Slug(providerId);
        var workspace = Path.GetFullPath(OptionalText(options, "workspace")
            ?? Path.Combine(Path.GetTempPath(), "sfx", $"provider-{verb}"));
        // Each invocation owns its request; concurrent changes cannot overwrite it
        // between dry-run and install.
        workspace = Path.Combine(workspace, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(workspace);
        var changeFile = Path.Combine(workspace, $"provider-{verb}-{slug}.change.json");
        var changeRequest = CreateChangeRequest(change);
        File.WriteAllText(changeFile, changeRequest.ToJsonString());
        var sdaRoot = ResolveSdaRoot(options, bootConfiguration);
        var runner = Path.Combine(sdaRoot, "languages", "typescript", "src", "kernel", "bootstrap", "run-declared-change.mjs");
        if (!File.Exists(runner))
            throw new KernelInstallException("LIFECYCLE_RUNNER_NOT_FOUND",
                $"No lifecycle runner at {runner}; supply --sda-root.", 4);
        // The child resolves the boot credential itself, but it must resolve it
        // against the same invocation ground the command's own pinned session
        // used. Forwarding the resolved boot file with `sdaRoot` pinned to this
        // checkout keeps the child's host realization (the vault key custody)
        // identical to the CLI path; a boot file whose `sdaRoot` names the
        // install directory resolves no runtime tree there and fails
        // VAULT_SEALED from the child context.
        var bootFile = ForwardBootConfiguration(options, sdaRoot, workspace);

        NodeRun Run(string mode, params string[] extra)
        {
            var arguments = new List<string> { mode, changeFile };
            arguments.AddRange(extra);
            arguments.AddRange(["--config", bootFile]);
            return dependencies.Run(runner, timeoutMs, arguments.ToArray());
        }
        var prepared = Run("prepare");
        var preparation = ExtractDeclaredChangeResult(prepared.StandardOutput);
        var prepareStage = new JsonObject { ["stage"] = "prepare", ["disposition"] = "FAILED", ["changeFile"] = changeFile };
        stages.Add(prepareStage);
        if (prepared.ExitCode != 0 || preparation?["disposition"]?.GetValue<string>() != "PREPARED"
            || preparation["authorityDigest"] is null || preparation["parametersDigest"] is null || preparation["modelId"] is null)
        {
            prepareStage["error"] = Trim(prepared.StandardError);
            report["disposition"] = failedDisposition;
            return report;
        }
        changeRequest["authorityDigest"] = preparation["authorityDigest"]!.DeepClone();
        changeRequest["parametersDigest"] = preparation["parametersDigest"]!.DeepClone();
        changeRequest["modelId"] = preparation["modelId"]!.DeepClone();
        File.WriteAllText(changeFile, changeRequest.ToJsonString());
        prepareStage["disposition"] = "PREPARED";
        prepareStage["authorityDigest"] = preparation["authorityDigest"]!.DeepClone();
        prepareStage["requestDigest"] = "sha256:" + Sha256Hex(Encoding.UTF8.GetBytes(File.ReadAllText(changeFile)));

        // ------------------------------------------------ stage 3: dry run
        var dryRun = Run("dry-run");
        stages.Add(LifecycleStage("dry-run", dryRun, expectCommit: false));
        if (!LifecycleSucceeded(dryRun, "ROLLED_BACK"))
        {
            report["disposition"] = failedDisposition;
            return report;
        }

        // ------------------------------------------------ stage 4: from-transaction preflight
        var preflightRun = Run("preflight");
        var preflightStage = LifecycleStage("preflight", preflightRun, expectCommit: false);
        var preflightResult = ExtractDeclaredChangeResult(preflightRun.StandardOutput)?["outcome"] as JsonObject;
        var preflightOutcome = preflightResult?["outcome"] as JsonObject ?? preflightResult;
        preflightStage["outcome"] = preflightOutcome?.DeepClone();
        stages.Add(preflightStage);
        if (!LifecycleSucceeded(preflightRun, "ROLLED_BACK") || !OutcomeMatches(preflightOutcome, expected))
        {
            preflightStage["disposition"] = "FAILED";
            report["disposition"] = failedDisposition;
            return report;
        }

        if (options["dryRun"]?.GetValue<bool>() == true)
        {
            report["disposition"] = "PROVIDER_CHANGE_AUTHORED";
            report["installed"] = false;
            report["dryRun"] = true;
            return report;
        }

        // ------------------------------------------------ stage 5: install
        var installRun = Run("install");
        stages.Add(LifecycleStage("install", installRun, expectCommit: true));
        if (!LifecycleSucceeded(installRun, "COMMITTED"))
        {
            report["disposition"] = failedDisposition;
            return report;
        }
        report["installed"] = true;

        // ------------------------------------------------ stage 6: verify live
        var verify = spec["verify"] as JsonObject;
        var verifyCapability = verify?["capabilityId"]?.GetValue<string>() ?? capabilityId;
        var verifyInput = verify?["input"] as JsonObject ?? preflightInput;
        var verified = await dependencies.Verify(verifyCapability, verifyInput, bootConfiguration);
        stages.Add(verified);
        if (!OutcomeMatches(verified["outcome"] as JsonObject, verify?["expected"] as JsonObject ?? expected))
        {
            verified["disposition"] = "FAILED";
            report["disposition"] = failedDisposition;
            return report;
        }
        report["disposition"] = $"PROVIDER_{verb.ToUpperInvariant()}_INSTALLED";
        return report;
    }

    /// <summary>
    /// Update semantics are intentional revision: the document must name the
    /// binding version it supersedes, and the revision must mint a new binding
    /// identity. Add accepts a document without a supersession record; update
    /// refuses one, so an in-place overwrite can never be called an update.
    /// </summary>
    private static void ValidateSupersession(JsonObject spec)
    {
        var supersedes = spec["supersedes"] as JsonObject;
        var previousBindingId = supersedes is null ? null : OptionalText(supersedes, "bindingId");
        if (previousBindingId is null)
            throw new KernelInstallException("PROVIDER_UPDATE_SUPERSESSION_REQUIRED",
                "provider update requires supersedes.bindingId: the binding version this change supersedes.", 2);
        if (OptionalText(spec, "bindingId") == previousBindingId)
            throw new KernelInstallException("PROVIDER_UPDATE_IN_PLACE_REJECTED",
                $"provider update must mint a new bindingId; in-place revision of {previousBindingId} is refused.", 2);
    }

    /// <summary>
    /// The update's declared lineage and preserved credential authority, carried
    /// in the report. The change document itself remains the only source of the
    /// new version; the summary names what it supersedes and the credential it
    /// keeps, so a reviewer sees the retention without reading the workspace.
    /// </summary>
    private static JsonObject UpdateSummary(JsonObject spec)
    {
        var supersedes = spec["supersedes"] as JsonObject ?? new JsonObject();
        var credential = spec["credential"] as JsonObject ?? new JsonObject();
        var route = spec["route"] as JsonObject ?? new JsonObject();
        return new JsonObject
        {
            ["previousBindingId"] = supersedes["bindingId"]?.DeepClone(),
            ["previousRouteId"] = supersedes["routeId"]?.DeepClone(),
            ["bindingId"] = spec["bindingId"]?.DeepClone(),
            ["routeId"] = route["routeId"]?.DeepClone(),
            ["credentialReference"] = credential["referenceName"]?.DeepClone(),
            ["credentialInjectionRuleId"] = credential["injectionRuleId"]?.DeepClone()
        };
    }

    /// <summary>
    /// Writes the child's boot file: the declared runtime configuration with
    /// <c>sdaRoot</c> pinned to the resolved checkout. The child then resolves
    /// the host credential-store realization (and the declared change runtime)
    /// from the same ground the caller's invocation used, instead of a relative
    /// installed root that carries no runtime tree. Nothing secret is copied:
    /// the boot file holds the same non-secret locator, realization selection
    /// and bounds the caller declared.
    /// </summary>
    internal static string ForwardBootConfiguration(JsonObject options, string sdaRoot, string workspace)
    {
        JsonObject config;
        if (OptionalText(options, "config") is { } configurationFile)
        {
            var declared = Path.GetFullPath(configurationFile);
            config = JsonNode.Parse(File.ReadAllText(declared).TrimStart('\uFEFF')) as JsonObject
                ?? throw new KernelInstallException("RUNTIME_CONFIGURATION_REJECTED",
                    $"No runtime configuration object at {declared}.", 4);
        }
        else
        {
            config = new JsonObject { ["configurationType"] = "sfx-database-memory-runtime.v1" };
        }
        if (config["configurationType"] is null) config["configurationType"] = "sfx-database-memory-runtime.v1";
        config["sdaRoot"] = sdaRoot;
        var bootFile = Path.Combine(workspace, "provider-boot.json");
        File.WriteAllText(bootFile, config.ToJsonString());
        return bootFile;
    }

    private static async Task<JsonObject> AuthorAsync(JsonObject spec, string providerId, KernelBootConfiguration bootConfiguration)
    {
        var envelope = new JsonObject
        {
            ["deliveryType"] = CarrierContract,
            ["operation"] = "providerSet",
            ["request"] = new JsonObject
            {
                ["object"] = "provider",
                ["verb"] = "set",
                ["subject"] = providerId,
                ["input"] = spec.DeepClone()
            }
        };
        return await KernelEntry.ExecuteKernelCommandAsync(envelope, bootConfiguration);
    }

    private static async Task<JsonObject> VerifyAsync(string capabilityId, JsonObject input, KernelBootConfiguration bootConfiguration)
    {
        var envelope = new JsonObject
        {
            ["deliveryType"] = CarrierContract,
            ["operation"] = "invoke",
            ["request"] = new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "invoke",
                ["subject"] = capabilityId,
                ["input"] = input.DeepClone()
            }
        };
        var result = await KernelEntry.ExecuteKernelCommandAsync(envelope, bootConfiguration);
        var container = result["outcome"]?["result"] as JsonObject;
        var canonical = container?["outcome"] as JsonObject ?? container;
        return new JsonObject
        {
            ["stage"] = "verify",
            ["disposition"] = canonical?["disposition"]?.DeepClone() ?? container?["disposition"]?.DeepClone() ?? "UNRESOLVED",
            ["outcomeVariant"] = container?["outcomeVariant"]?.DeepClone(),
            ["outcome"] = canonical?.DeepClone()
        };
    }

    internal static JsonObject ProviderPayload(JsonObject change)
    {
        if (OptionalText(change, "contractId") == "declared-change.v1")
        {
            if (change.Any(member => member.Key is not ("contractId" or "changeKind" or "payload"))
                || OptionalText(change, "changeKind") != "provider-binding"
                || change["payload"] is not JsonObject payload)
                throw new KernelInstallException("PROVIDER_CHANGE_KIND_REJECTED", "provider add requires the provider-binding change kind.", 2);
            change = payload;
        }
        if (OptionalText(change, "contractId") != ChangeContract)
            throw new KernelInstallException("PROVIDER_CHANGE_KIND_REJECTED", "The provider payload contract is invalid.", 2);
        return (JsonObject)change.DeepClone();
    }

    public static JsonObject CreateChangeRequest(JsonObject change) => new()
    {
        ["requestType"] = "declared-change-request.v2",
        ["change"] = new JsonObject { ["contractId"] = "declared-change.v1",
            ["changeKind"] = "provider-binding", ["payload"] = ProviderPayload(change) }
    };

    private static bool OutcomeMatches(JsonObject? outcome, JsonObject expected) =>
        outcome is not null && expected.Count > 0 && expected.All(pair =>
            JsonNode.DeepEquals(pair.Key.Split('.').Aggregate((JsonNode?)outcome, (value, key) =>
                value is JsonObject member ? member[key] : null), pair.Value));

    private static bool LifecycleSucceeded(NodeRun run, string disposition) =>
        run.ExitCode == 0 && ExtractDeclaredChangeResult(run.StandardOutput)?["disposition"]?.GetValue<string>() == disposition;

    private static JsonObject? ExtractDeclaredChangeResult(string output)
    {
        var line = output.Split('\n').LastOrDefault(line => line.StartsWith("DECLARED_CHANGE ", StringComparison.Ordinal));
        try { return line is null ? null : JsonNode.Parse(line["DECLARED_CHANGE ".Length..]) as JsonObject; }
        catch (JsonException) { return null; }
    }

    private static string ResolveSdaRoot(JsonObject options, KernelBootConfiguration bootConfiguration)
    {
        if (OptionalText(options, "sdaRoot") is { } declared) return Path.GetFullPath(declared);
        if (Environment.GetEnvironmentVariable("SDA_ROOT") is { Length: > 0 } environment) return Path.GetFullPath(environment);
        var estate = Path.GetFullPath(OptionalText(options, "estate") ?? Directory.GetCurrentDirectory());
        var sibling = Path.GetFullPath(Path.Combine(estate, "..", "scenario-driven-architecture"));
        if (Directory.Exists(sibling)) return sibling;
        return Path.GetFullPath(bootConfiguration.SdaRoot);
    }

    private static string Slug(string providerId)
    {
        var builder = new StringBuilder(providerId.Length);
        foreach (var character in providerId)
            builder.Append(char.IsLetterOrDigit(character) ? char.ToLowerInvariant(character) : '-');
        return builder.ToString().Trim('-');
    }

    internal sealed record NodeRun(int ExitCode, string StandardOutput, string StandardError);

    private static NodeRun RunNode(string script, int timeoutMs, params string[] arguments)
    {
        var start = new ProcessStartInfo("node")
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        start.ArgumentList.Add(script);
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        using var process = Process.Start(start)
            ?? throw new KernelInstallException("LIFECYCLE_PROCESS_FAILED", "node could not start.", 4);
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(timeoutMs))
        {
            try { process.Kill(entireProcessTree: true); } catch { /* the timeout stands */ }
            throw new KernelInstallException("LIFECYCLE_TIMEOUT", $"The lifecycle command exceeded {timeoutMs}ms.", 4);
        }
        Task.WaitAll(stdout, stderr);
        return new NodeRun(process.ExitCode, stdout.Result, stderr.Result);
    }

    private static JsonObject LifecycleStage(string stage, NodeRun run, bool expectCommit)
    {
        var value = new JsonObject
        {
            ["stage"] = stage,
            ["disposition"] = LifecycleSucceeded(run, expectCommit ? "COMMITTED" : "ROLLED_BACK")
                ? (expectCommit ? "COMMITTED" : "ROLLED_BACK") : "FAILED",
            ["exitCode"] = run.ExitCode
        };
        if (run.ExitCode != 0)
            value["error"] = Trim(run.StandardError.Length > 0 ? run.StandardError : run.StandardOutput);
        return value;
    }

    private static string Trim(string value)
    {
        var single = value.Replace("\r", " ").Replace("\n", " ").Trim();
        return single.Length > 400 ? single[..400] : single;
    }
}
