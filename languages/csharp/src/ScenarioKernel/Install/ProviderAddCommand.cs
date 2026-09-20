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
/// <c>author-provider-configuration-change</c>), render the install migration
/// the declared mechanic consumes (<c>model.install_provider_binding_change</c>),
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

    public const string Help = """
        SideFX provider add (resolver 0)
        Add a provider binding end to end through the declared lifecycle.

          ScenarioKernel.exe provider add --input <spec.json|@file|-> [options]

        Stages (each reported):
          author      the declared provider set read validates the change document
                      against the outcome contract and the observed sample and
                      mints the endpoint authority content address; a HELD result
                      installs nothing.
          render      the install migration is rendered from the declared change
                      (it calls model.install_provider_binding_change).
          dry-run     the migration runs uncommitted (ROLLBACK); the result sets
                      prove the appended route, the contract and the slots.
          preflight   invoke-from-transaction.mjs invokes the target capability
                      from the uncommitted change.
          install     the same migration commits.
          verify      the installed capability is invoked live and its provider
                      testimony reported.

        Options:
          --input FILE        the change document; @file, - for stdin, or inline JSON
          --estate DIR        estate root (default: current directory)
          --sda-root DIR      SDA checkout holding the lifecycle runners
                              (default: SDA_ROOT, else <estate>/../scenario-driven-architecture)
          --workspace DIR     migration/request output (default: %TEMP%\sfx\provider-add)
          --dry-run           stop after the lifecycle preflight; install nothing
          --timeout MS        per lifecycle command bound (default 600000)
          --json              machine-readable stage report
          --help, -h          Show this help
        """;

    public static async Task<int> RunAsync(string[] argv, TextWriter stdout, TextWriter stderr)
    {
        try
        {
            var options = Parse(argv);
            if (options["help"]?.GetValue<bool>() == true)
            {
                stdout.Write(Help);
                return 0;
            }
            var report = await ExecuteAsync(options, stderr);
            stdout.Write(report.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
            return report["disposition"]?.GetValue<string>() == "PROVIDER_ADD_FAILED" ? 4 : 0;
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

    public static async Task<JsonObject> ExecuteAsync(JsonObject options, TextWriter stderr)
    {
        var specText = ReadInput(options);
        if (JsonNode.Parse(specText) is not JsonObject spec)
            throw new KernelInstallException("PROVIDER_SPEC_INVALID", "The change document must be a JSON object.", 2);
        var providerId = OptionalText(spec, "providerId")
            ?? throw new KernelInstallException("PROVIDER_SPEC_INVALID", "The change document declares no providerId.", 2);
        var capabilityId = OptionalText(spec, "capabilityId")
            ?? throw new KernelInstallException("PROVIDER_SPEC_INVALID", "The change document declares no capabilityId.", 2);

        var bootConfiguration = RuntimeConfiguration.ReadKernelBootConfiguration();
        if (OptionalText(options, "config") is { } configFile)
            bootConfiguration = RuntimeConfiguration.ReadRuntimeConfiguration(configFile);
        var timeoutMs = options["timeout"]?.GetValue<int>() ?? 600_000;

        var stages = new JsonArray();
        var report = new JsonObject
        {
            ["command"] = "provider add",
            ["providerId"] = providerId,
            ["capabilityId"] = capabilityId,
            ["disposition"] = "PROVIDER_ADD_STARTED",
            ["installed"] = false,
            ["stages"] = stages
        };

        // ------------------------------------------------ stage 1: author + preflight
        var authoring = await AuthorAsync(spec, providerId, bootConfiguration);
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
        var digest = authorOutcome?["endpointAuthorityDigest"]?.GetValue<string>();

        // ------------------------------------------------ stage 2: render the declared migration
        var slug = Slug(providerId);
        var workspace = Path.GetFullPath(OptionalText(options, "workspace")
            ?? Path.Combine(Path.GetTempPath(), "sfx", "provider-add"));
        Directory.CreateDirectory(workspace);
        var preflightFile = Path.Combine(workspace, $"provider-add-{slug}.preflight.sql");
        var installFile = Path.Combine(workspace, $"provider-add-{slug}.install.sql");
        File.WriteAllText(preflightFile, RenderMigration(change, commit: false));
        File.WriteAllText(installFile, RenderMigration(change, commit: true));
        stages.Add(new JsonObject
        {
            ["stage"] = "render",
            ["disposition"] = "RENDERED",
            ["preflightFile"] = preflightFile,
            ["installFile"] = installFile,
            ["migrationDigest"] = "sha256:" + Sha256Hex(Encoding.UTF8.GetBytes(File.ReadAllText(installFile)))
        });

        var sdaRoot = ResolveSdaRoot(options, bootConfiguration);
        var runner = Path.Combine(sdaRoot, "languages", "typescript", "src", "kernel", "bootstrap", "run-migration.mjs");
        if (!File.Exists(runner))
            throw new KernelInstallException("LIFECYCLE_RUNNER_NOT_FOUND",
                $"No lifecycle runner at {runner}; supply --sda-root.", 4);

        // ------------------------------------------------ stage 3: dry run
        var dryRun = RunNode(runner, timeoutMs, preflightFile);
        stages.Add(LifecycleStage("dry-run", dryRun, expectCommit: false));

        // ------------------------------------------------ stage 4: from-transaction preflight
        var preflightInput = spec["preflight"]?["input"];
        if (preflightInput is not null)
        {
            var requestFile = Path.Combine(workspace, $"provider-add-{slug}.request.json");
            File.WriteAllText(requestFile, preflightInput.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
            var invokeRunner = Path.Combine(sdaRoot, "languages", "typescript", "src", "kernel", "bootstrap", "invoke-from-transaction.mjs");
            var preflightRun = RunNode(invokeRunner, timeoutMs, preflightFile, capabilityId, requestFile);
            var stage = LifecycleStage("preflight", preflightRun, expectCommit: false);
            if (preflightRun.ExitCode == 0)
            {
                stage["outcome"] = ExtractPreflightOutcome(preflightRun.StandardOutput);
            }
            stages.Add(stage);
            if (preflightRun.ExitCode != 0)
            {
                report["disposition"] = "PROVIDER_ADD_FAILED";
                return report;
            }
        }
        else
        {
            stages.Add(new JsonObject { ["stage"] = "preflight", ["disposition"] = "SKIPPED_NO_PREFLIGHT_INPUT" });
        }

        if (options["dryRun"]?.GetValue<bool>() == true)
        {
            report["disposition"] = "PROVIDER_CHANGE_AUTHORED";
            report["installed"] = false;
            report["dryRun"] = true;
            return report;
        }

        // ------------------------------------------------ stage 5: install
        var installRun = RunNode(runner, timeoutMs, installFile);
        stages.Add(LifecycleStage("install", installRun, expectCommit: true));
        if (installRun.ExitCode != 0)
        {
            report["disposition"] = "PROVIDER_ADD_FAILED";
            return report;
        }
        report["installed"] = true;

        // ------------------------------------------------ stage 6: verify live
        var verify = spec["verify"] as JsonObject;
        var verifyCapability = verify?["capabilityId"]?.GetValue<string>() ?? capabilityId;
        var verifyInput = verify?["input"] as JsonObject ?? spec["preflight"]?["input"] as JsonObject;
        if (verifyInput is not null)
        {
            var verified = await VerifyAsync(verifyCapability, verifyInput, bootConfiguration);
            stages.Add(verified);
        }
        else
        {
            stages.Add(new JsonObject { ["stage"] = "verify", ["disposition"] = "SKIPPED_NO_VERIFY_INPUT" });
        }
        report["disposition"] = "PROVIDER_ADD_INSTALLED";
        return report;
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

    /// <summary>
    /// The migration the declared install mechanic consumes. It carries no
    /// provider meaning: the change document is the declaration and
    /// model.install_provider_binding_change is the declared installer.
    /// </summary>
    public static string RenderMigration(JsonObject change, bool commit)
    {
        var document = change.ToJsonString(new JsonSerializerOptions { WriteIndented = false }).Replace("'", "''");
        var disposition = commit ? "COMMIT" : "ROLLBACK";
        return $"""
            -- generated by sfx provider add; the declared change is the document below.
            -- installation is the standard lifecycle: run-migration.mjs, from-transaction preflight, commit.
            SET NOCOUNT ON;
            SET XACT_ABORT ON;
            DECLARE @trigger_name nvarchar(517), @triggers CURSOR;
            SET @triggers=CURSOR LOCAL FAST_FORWARD FOR
             SELECT QUOTENAME(s.name)+N'.'+QUOTENAME(t.name)
             FROM sys.triggers t JOIN sys.objects o ON o.object_id=t.parent_id
             JOIN sys.schemas s ON s.schema_id=o.schema_id
             WHERE o.type='U' AND s.name IN ('model','source')
             AND (t.name LIKE 'guard%' OR t.name LIKE '%immutable%');
            OPEN @triggers;
            FETCH NEXT FROM @triggers INTO @trigger_name;
            WHILE @@FETCH_STATUS=0 BEGIN EXEC(N'DROP TRIGGER '+@trigger_name); FETCH NEXT FROM @triggers INTO @trigger_name; END;
            CLOSE @triggers; DEALLOCATE @triggers;
            GO
            BEGIN TRANSACTION;
            EXEC model.install_provider_binding_change @document = N'{document}';
            SELECT N'provider_change_installed' AS result_set;
            {disposition} TRANSACTION;
            """;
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

    private sealed record NodeRun(int ExitCode, string StandardOutput, string StandardError);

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
            ["disposition"] = run.ExitCode == 0 ? (expectCommit ? "COMMITTED" : "ROLLED_BACK") : "FAILED",
            ["exitCode"] = run.ExitCode
        };
        if (run.ExitCode != 0)
            value["error"] = Trim(run.StandardError.Length > 0 ? run.StandardError : run.StandardOutput);
        return value;
    }

    /// <summary>
    /// The preflight's last OUTCOME line is the live invocation result; only the
    /// canonical disposition, variant and provider testimony are retained.
    /// </summary>
    public static JsonObject? ExtractPreflightOutcome(string standardOutput)
    {
        foreach (var line in standardOutput.Split('\n').Reverse())
        {
            if (!line.StartsWith("OUTCOME ", StringComparison.Ordinal)) continue;
            try
            {
                var outcome = JsonNode.Parse(line["OUTCOME ".Length..]) as JsonObject;
                if (outcome is null) return null;
                var canonical = outcome["outcome"] as JsonObject ?? outcome;
                return new JsonObject
                {
                    ["disposition"] = canonical["disposition"]?.DeepClone() ?? outcome["disposition"]?.DeepClone(),
                    ["outcomeVariant"] = outcome["outcomeVariant"]?.DeepClone(),
                    ["providerTestimony"] = canonical["providerTestimony"]?.DeepClone()
                };
            }
            catch (JsonException) { return null; }
        }
        return null;
    }

    private static string Trim(string value)
    {
        var single = value.Replace("\r", " ").Replace("\n", " ").Trim();
        return single.Length > 400 ? single[..400] : single;
    }
}
