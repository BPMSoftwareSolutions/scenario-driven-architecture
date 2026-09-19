using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// The turnkey cross-host acceptance path (resolver 0), beside
/// <c>install</c>/<c>verify</c>/<c>switch</c>/<c>provision</c>. It runs the three
/// recorded acceptance invocations against the admitted entry's declared
/// delivery command with every credential environment name absent, compares the
/// outcome digests against the recorded parity facts, writes a manifest-stamped
/// <c>sfx-kernel-acceptance.v1</c> receipt next to the install manifest, and
/// fails closed on any mismatch. The identical contract is carried natively by
/// the Node and Python resolver homes.
/// </summary>
public static class KernelAcceptance
{
    public const string ReceiptType = "sfx-kernel-acceptance.v1";
    public const string ReceiptFileName = "kernel-acceptance-receipt.json";
    public const int DefaultTimeoutMs = 600_000;

    /// <summary>
    /// The credential names the acceptance child processes must not see. The
    /// boot credential and every downstream provider credential resolve through
    /// the declared vault realization, never through the process environment.
    /// </summary>
    public static readonly IReadOnlyList<string> CredentialEnvironmentNames = new[]
    {
        "DB_CONNECTION_STRING", "RAPID_API_KEY", "LOC_OPENAI_API_KEY", "LOC_GEMINI_API_KEY", "sidefx-connection-string"
    };

    public const string SayHelloWorldObservedPathDigest =
        "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba";
    public const string SayHelloWorldCanonicalGraphDigest =
        "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931";
    public const string SayHelloWorldRealizedGraphDigest =
        "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de";
    public const string EquityObservedPathDigest =
        "sha256:edffdf7fb3c3aafe3025f34e7cb208ab3262dae9b74d4db9974a190c8beff4e1";
    public const string ObjectiveObservedPathDigest =
        "sha256:5f8e6fdad28b4847a516cac59e11423aa3f5ed238c9005a6ddc2cec7c01d1a4a";

    public const string ObjectiveText = "What is Broadcom's current market price?";

    public sealed record AcceptanceResult(string Status, string InstallRoot, string ManifestPath, string ReceiptPath, JsonObject Manifest, JsonObject Receipt);

    private sealed record InvocationSpec(string Id, string Command, string Operation, JsonObject Request);

    private static readonly InvocationSpec[] Specs =
    [
        new("invoke-say-hello-world", "capability invoke say-hello-world --input {}",
            "invoke", new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "invoke",
                ["subject"] = "say-hello-world",
                ["input"] = new JsonObject()
            }),
        new("invoke-resolve-equity-market-price-evidence",
            "capability invoke resolve-equity-market-price-evidence --display --input AVGO",
            "invoke", new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "invoke",
                ["subject"] = "resolve-equity-market-price-evidence",
                ["display"] = true,
                ["input"] = "AVGO"
            }),
        new("observe-request-capability-from-objective",
            $"capability observe request-capability-from-objective --input \"{ObjectiveText}\" --json",
            "observe", new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "observe",
                ["subject"] = "request-capability-from-objective",
                ["display"] = true,
                ["input"] = ObjectiveText,
                ["observationAltitudes"] = new JsonArray("scenario")
            })
    ];

    public static AcceptanceResult Accept(JsonObject options)
    {
        var timeoutMs = options["timeout"]?.GetValue<int>() ?? DefaultTimeoutMs;
        if (timeoutMs < 1)
            throw new KernelInstallException("USAGE_ERROR", "--timeout needs a positive integer.", 2);
        var (installRoot, requestedManifest) = ResolveInstallRoot(options);
        var verified = KernelInstaller.Verify(installRoot, requestedManifest);
        var manifest = verified.Manifest;
        var (command, arguments, entryPath) = DeliveryCommand(manifest, installRoot);
        if (!File.Exists(entryPath))
            throw new KernelInstallException("KERNEL_ENTRY_NOT_FOUND", $"No {entryPath}.");

        var childEnvironment = new Dictionary<string, string>(StringComparer.Ordinal);
        var presentBeforeScrub = new List<string>();
        var credentialNames = new HashSet<string>(CredentialEnvironmentNames, StringComparer.OrdinalIgnoreCase);
        foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables())
        {
            var name = (string)entry.Key;
            if (credentialNames.Contains(name))
            {
                presentBeforeScrub.Add(name);
                continue;
            }
            childEnvironment[name] = (string?)entry.Value ?? string.Empty;
        }

        var invocations = new JsonArray();
        var failures = new List<string>();
        foreach (var spec in Specs)
        {
            var started = Stopwatch.GetTimestamp();
            var envelope = new JsonObject
            {
                ["deliveryType"] = CarrierContract,
                ["operation"] = spec.Operation,
                ["request"] = spec.Request.DeepClone()
            };
            var run = RunDelivery(command, arguments, installRoot, envelope, childEnvironment, timeoutMs);
            var evaluation = EvaluateDelivery(spec.Id, run.ExitCode, run.StandardOutput);
            var record = new JsonObject
            {
                ["id"] = spec.Id,
                ["command"] = spec.Command,
                ["exitCode"] = run.ExitCode,
                ["durationMilliseconds"] = Elapsed(started),
                ["disposition"] = evaluation.Disposition,
                ["errorCode"] = evaluation.ErrorCode,
                ["observed"] = evaluation.Observed,
                ["expected"] = evaluation.Expected,
                ["matched"] = evaluation.Matched
            };
            if (evaluation.Failure is not null)
            {
                record["failure"] = evaluation.Failure;
                failures.Add($"{spec.Id}: {evaluation.Failure}");
            }
            invocations.Add(record);
        }

        var receipt = new JsonObject
        {
            ["receiptType"] = ReceiptType,
            ["status"] = failures.Count == 0 ? "ACCEPTED" : "REJECTED",
            ["kernelLanguage"] = manifest["kernelLanguage"]?.DeepClone(),
            ["rid"] = manifest["rid"]?.DeepClone(),
            ["installRoot"] = installRoot,
            ["manifestPath"] = verified.ManifestPath,
            ["manifestDigest"] = verified.ManifestDigest,
            ["artifactDigest"] = verified.ArtifactDigest,
            ["sdaRevision"] = manifest["sdaRevision"]?.DeepClone(),
            ["sourceState"] = manifest["sourceState"]?.DeepClone() ?? "clean",
            ["vaultRealization"] = manifest["vaultRealization"]?.DeepClone(),
            ["parity"] = manifest["parity"]?.DeepClone(),
            ["credentialEnvironment"] = new JsonObject
            {
                ["scrubbed"] = new JsonArray(CredentialEnvironmentNames.Select(name => (JsonNode?)name).ToArray()),
                ["presentBeforeScrub"] = new JsonArray(presentBeforeScrub.Select(name => (JsonNode?)name).ToArray()),
                ["vaultOnly"] = true,
                ["meaning"] = "the acceptance child processes ran with every credential environment name absent; the boot credential and provider credentials resolve only through the declared vault"
            },
            ["invocations"] = invocations,
            ["acceptedAt"] = DateTimeOffset.UtcNow.ToString("o")
        };
        var receiptPath = Path.Combine(installRoot, ReceiptFileName);
        WriteJson(receiptPath, receipt);
        if (failures.Count > 0)
            throw new KernelInstallException("ACCEPTANCE_REJECTED",
                $"The installed {manifest["kernelLanguage"]?.GetValue<string>()} kernel failed acceptance: {string.Join("; ", failures)}", 4,
                new JsonObject { ["receipt"] = receiptPath, ["failures"] = new JsonArray(failures.Select(item => (JsonNode?)item).ToArray()) });
        return new AcceptanceResult("ACCEPTED", installRoot, verified.ManifestPath, receiptPath, manifest, receipt);
    }

    public static (string InstallRoot, string? ManifestPath) ResolveInstallRoot(JsonObject options)
    {
        var requestedManifest = OptionalText(options, "manifest");
        if (requestedManifest is not null)
        {
            var manifestPath = Path.GetFullPath(requestedManifest);
            return (Path.GetDirectoryName(manifestPath)!, manifestPath);
        }
        var root = Path.GetFullPath(OptionalText(options, "installRoot") ?? KernelInstaller.DefaultInstallRoot());
        if (File.Exists(Path.Combine(root, "kernel-install-manifest.json")))
            return (root, Path.Combine(root, "kernel-install-manifest.json"));
        if (!Directory.Exists(root))
            throw new KernelInstallException("KERNEL_INSTALL_NOT_FOUND", $"No {root}.");
        var candidates = Directory.EnumerateDirectories(root)
            .Select(directory => Path.Combine(directory, "kernel-install-manifest.json"))
            .Where(File.Exists)
            .Select(file => (File: file, Modified: File.GetLastWriteTimeUtc(file)))
            .OrderByDescending(candidate => candidate.Modified)
            .ToList();
        if (candidates.Count == 0)
            throw new KernelInstallException("KERNEL_INSTALL_NOT_FOUND", $"No admitted install under {root}.");
        return (Path.GetDirectoryName(candidates[0].File)!, candidates[0].File);
    }

    public static (string Command, string[] Arguments, string EntryPath) DeliveryCommand(JsonObject manifest, string installRoot)
    {
        var entryPoint = OptionalText(manifest, "entryPoint")
            ?? throw new KernelInstallException("KERNEL_MANIFEST_REJECTED", "The manifest carries no entry point.");
        var entryPath = Path.GetFullPath(Path.Combine(installRoot, entryPoint.Replace('/', Path.DirectorySeparatorChar)));
        var arguments = (manifest["entryArgs"] as JsonArray)?
            .Select(node => (node?.GetValue<string>() ?? string.Empty).Replace(InstallRootToken, installRoot))
            .ToArray() ?? [];
        if (arguments.Length == 0)
            throw new KernelInstallException("KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED",
                "The manifest records no entry arguments; the declared delivery command cannot be run for acceptance.", 4);
        var interpreter = OptionalText(manifest, "entryInterpreter");
        return (string.IsNullOrEmpty(interpreter) ? entryPath : interpreter, arguments, entryPath);
    }

    private sealed record RunResult(int ExitCode, string StandardOutput, string StandardError);

    private static RunResult RunDelivery(string command, string[] arguments, string workingDirectory, JsonObject envelope,
        IReadOnlyDictionary<string, string> environment, int timeoutMs)
    {
        var start = new ProcessStartInfo(command)
        {
            WorkingDirectory = workingDirectory,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        start.Environment.Clear();
        foreach (var (name, value) in environment) start.Environment[name] = value;
        using var process = Process.Start(start)
            ?? throw new KernelInstallException("ACCEPTANCE_DELIVERY_FAILED", $"{command} could not start.");
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        process.StandardInput.Write(envelope.ToJsonString(new JsonSerializerOptions { WriteIndented = false }));
        process.StandardInput.Close();
        if (!process.WaitForExit(timeoutMs))
        {
            try { process.Kill(entireProcessTree: true); } catch { /* the timeout stands */ }
            throw new KernelInstallException("ACCEPTANCE_TIMEOUT",
                $"The acceptance delivery exceeded {timeoutMs}ms.", 4,
                new JsonObject { ["command"] = command, ["timeoutMs"] = timeoutMs });
        }
        Task.WaitAll(stdout, stderr);
        return new RunResult(process.ExitCode, stdout.Result, stderr.Result);
    }

    public sealed record InvocationEvaluation(string? Disposition, string? ErrorCode, JsonObject Observed, JsonObject Expected, bool Matched, string? Failure);

    public static InvocationEvaluation EvaluateDelivery(string id, int exitCode, string standardOutput)
    {
        JsonObject? delivery = null;
        try
        {
            delivery = JsonNode.Parse(standardOutput.TrimStart('\uFEFF')) as JsonObject;
        }
        catch (JsonException)
        {
            // A non-JSON standard output is a failed delivery, not a match.
        }
        var disposition = delivery?["disposition"]?.GetValue<string>();
        var errorCode = delivery?["errorCode"]?.GetValue<string>()
            ?? (exitCode == 0 ? null : $"EXIT_{exitCode}");
        var outcome = delivery?["outcome"] as JsonObject;
        if (exitCode != 0 || disposition != "terminated" || outcome is null)
            return new InvocationEvaluation(disposition, errorCode, new JsonObject(), new JsonObject(), false,
                $"delivery did not terminate (exit {exitCode}, disposition {disposition ?? "none"}, {errorCode ?? "no error code"})");
        return id switch
        {
            "invoke-say-hello-world" => EvaluateSayHello(outcome, disposition),
            "invoke-resolve-equity-market-price-evidence" => EvaluateEquity(outcome, disposition),
            _ => EvaluateObjective(outcome, disposition)
        };
    }

    private static InvocationEvaluation EvaluateSayHello(JsonObject outcome, string? disposition)
    {
        var observed = new JsonObject
        {
            ["observedPathDigest"] = outcome["result"]?["observedPathDigest"]?.DeepClone(),
            ["canonicalGraphDigest"] = outcome["evidence"]?["graph"]?["canonicalGraphDigest"]?.DeepClone(),
            ["realizedGraphDigest"] = outcome["evidence"]?["graph"]?["realizedGraphDigest"]?.DeepClone()
        };
        var expected = new JsonObject
        {
            ["observedPathDigest"] = SayHelloWorldObservedPathDigest,
            ["canonicalGraphDigest"] = SayHelloWorldCanonicalGraphDigest,
            ["realizedGraphDigest"] = SayHelloWorldRealizedGraphDigest
        };
        var failure = DigestFailure(observed, expected);
        return new InvocationEvaluation(disposition, null, observed, expected, failure is null, failure);
    }

    private static InvocationEvaluation EvaluateEquity(JsonObject outcome, string? disposition)
    {
        var result = outcome["result"] as JsonObject;
        var canonicalOutcome = result?["outcome"] as JsonObject;
        var payload = canonicalOutcome?["payload"] as JsonObject;
        var variant = canonicalOutcome?["disposition"]?.GetValue<string>()
            ?? result?["outcomeVariant"]?.GetValue<string>();
        var observed = new JsonObject
        {
            ["observedPathDigest"] = result?["observedPathDigest"]?.DeepClone(),
            ["outcomeVariant"] = result?["outcomeVariant"]?.DeepClone(),
            ["payload"] = payload?.DeepClone() ?? new JsonObject()
        };
        var expected = new JsonObject { ["observedPathDigest"] = EquityObservedPathDigest };
        var failure = DigestFailure(observed, expected);
        // The ground declares one of two honest terminal shapes: a resolved live
        // quote, or the provider-unavailable hold while no route answers. Both
        // are accepted against the recorded digest; a resolved variant without a
        // live payload, or an unavailable variant that carries one, is not.
        var priceLive = variant == "EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED"
            && payload?["symbol"]?.GetValue<string>() == "AVGO"
            && payload["observedPrice"] is JsonValue price
            && price.TryGetValue<double>(out var amount) && amount > 0
            && payload["marketState"]?.GetValue<string>() is { Length: > 0 };
        var unavailable = variant == "EQUITY_MARKET_PRICE_PROVIDER_UNAVAILABLE"
            && (payload is null || payload.Count == 0)
            && canonicalOutcome?["reasonCode"]?.GetValue<string>() is { Length: > 0 };
        if (failure is null && !priceLive && !unavailable)
            failure = "the equity outcome is neither a live AVGO quote nor the declared provider-unavailable hold";
        return new InvocationEvaluation(disposition, null, observed, expected, failure is null, failure);
    }

    private static InvocationEvaluation EvaluateObjective(JsonObject outcome, string? disposition)
    {
        var overlay = outcome["overlay"] is JsonObject;
        var story = outcome["story"] is JsonObject;
        var observed = new JsonObject
        {
            ["observedPathDigest"] = outcome["observedPathDigest"]?.DeepClone(),
            ["overlay"] = overlay,
            ["story"] = story
        };
        var expected = new JsonObject
        {
            ["observedPathDigest"] = ObjectiveObservedPathDigest,
            ["overlay"] = true,
            ["story"] = true
        };
        var failure = DigestFailure(observed, expected);
        if (failure is null && (!overlay || !story))
            failure = !overlay && !story ? "the observation carries no overlay and no story" : !overlay ? "the observation carries no overlay" : "the observation carries no story";
        return new InvocationEvaluation(disposition, null, observed, expected, failure is null, failure);
    }

    private static string? DigestFailure(JsonObject observed, JsonObject expected)
    {
        var mismatched = new List<string>();
        foreach (var (key, value) in expected)
        {
            if (value is not JsonValue expectedValue || !expectedValue.TryGetValue<string>(out var expectedText)) continue;
            var observedText = observed[key] is JsonValue observedValue && observedValue.TryGetValue<string>(out var text) ? text : null;
            if (!string.Equals(observedText, expectedText, StringComparison.Ordinal)) mismatched.Add(key);
        }
        return mismatched.Count == 0 ? null : $"digest mismatch on {string.Join(", ", mismatched)}";
    }

    private static double Elapsed(long started) =>
        (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency;
}
