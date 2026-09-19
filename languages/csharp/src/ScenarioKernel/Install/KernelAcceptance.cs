using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// The turnkey cross-host acceptance path (resolver 0), beside
/// <c>install</c>/<c>verify</c>/<c>switch</c>/<c>provision</c>. The suite it
/// evaluates is declared data (<c>sfx-kernel-acceptance-suite.v1</c>): each
/// invocation declares its request envelope, the observed paths projected from
/// the outcome, and the conditions evaluated with the declared vocabulary
/// (equals, present, number-greater-than, empty, one-of). The suite is read from
/// the installed kernel's declared acceptance-suite read, so adding an
/// invocation is a document change in the estate, never an evaluator change.
/// The child processes run with every credential name declared by the install
/// manifest's <c>vaultRealization</c> absent; the receipt is manifest-stamped
/// <c>sfx-kernel-acceptance.v1</c> and any mismatch fails closed with exit 4.
/// The identical contract is carried natively by the Node and Python resolver
/// homes.
/// </summary>
public static class KernelAcceptance
{
    public const string ReceiptType = "sfx-kernel-acceptance.v1";
    public const string ReceiptFileName = "kernel-acceptance-receipt.json";
    public const string SuiteType = "sfx-kernel-acceptance-suite.v1";
    public const string SuiteFileName = "kernel-acceptance-suite.json";
    public const int DefaultTimeoutMs = 600_000;

    // The declared command operation the estate installs to serve the suite.
    // The names are the protocol seam, not a capability identity: the operation
    // row resolves the declared read.
    private const string SuiteReadOperation = "kernelAcceptanceSuite";
    private const string SuiteReadObject = "kernel";
    private const string SuiteReadVerb = "acceptance-suite";

    public sealed record AcceptanceResult(string Status, string InstallRoot, string ManifestPath, string ReceiptPath, JsonObject Manifest, JsonObject Receipt);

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

        // The credential names the child processes must not see are declared by
        // the install manifest's vault realization; the boot credential and
        // every provider credential resolve through the declared vault.
        var credentialNames = new List<string>();
        foreach (var reference in manifest["vaultRealization"]?["credentialReferences"] as JsonArray ?? new JsonArray())
        {
            var name = reference?.GetValue<string>();
            if (!string.IsNullOrEmpty(name)) credentialNames.Add(name);
        }
        if (credentialNames.Count == 0)
            throw new KernelInstallException("KERNEL_ACCEPTANCE_CREDENTIALS_NOT_DECLARED",
                "The install manifest's vaultRealization declares no credentialReferences; acceptance cannot prove credential non-disclosure.", 4);

        var childEnvironment = new Dictionary<string, string>(StringComparer.Ordinal);
        var presentBeforeScrub = new List<string>();
        var forbidden = new HashSet<string>(credentialNames, StringComparer.OrdinalIgnoreCase);
        foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables())
        {
            var name = (string)entry.Key;
            if (forbidden.Contains(name))
            {
                presentBeforeScrub.Add(name);
                continue;
            }
            childEnvironment[name] = (string?)entry.Value ?? string.Empty;
        }

        var suite = ResolveSuite(options, installRoot, command, arguments, childEnvironment, timeoutMs);
        var suiteId = suite["suiteId"]!.GetValue<string>();
        var suiteDigest = $"sha256:{Sha256Hex(Encoding.UTF8.GetBytes(StableJson(suite)))}";

        var invocations = new JsonArray();
        var failures = new List<string>();
        foreach (var node in suite["invocations"]!.AsArray())
        {
            var invocation = node!.AsObject();
            var id = invocation["id"]!.GetValue<string>();
            var operation = invocation["operation"]!.GetValue<string>();
            var envelope = new JsonObject
            {
                ["deliveryType"] = CarrierContract,
                ["operation"] = operation,
                ["request"] = invocation["request"]!.DeepClone()
            };
            var started = Stopwatch.GetTimestamp();
            var run = RunDelivery(command, arguments, installRoot, envelope, childEnvironment, timeoutMs);
            var evaluation = EvaluateDelivery(invocation, run.ExitCode, run.StandardOutput);
            var record = new JsonObject
            {
                ["id"] = id,
                ["command"] = invocation["command"]?.GetValue<string>() ?? id,
                ["exitCode"] = run.ExitCode,
                ["durationMilliseconds"] = Elapsed(started),
                ["disposition"] = evaluation.Disposition,
                ["errorCode"] = evaluation.ErrorCode,
                ["observed"] = evaluation.Observed,
                ["expected"] = evaluation.Expected,
                ["matched"] = evaluation.Matched
            };
            if (evaluation.MatchedExpectation is not null) record["matchedExpectation"] = evaluation.MatchedExpectation;
            if (evaluation.Failure is not null)
            {
                record["failure"] = evaluation.Failure;
                failures.Add($"{id}: {evaluation.Failure}");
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
            ["suite"] = new JsonObject
            {
                ["suiteId"] = suiteId,
                ["suiteDigest"] = suiteDigest
            },
            ["credentialEnvironment"] = new JsonObject
            {
                ["scrubbed"] = new JsonArray(credentialNames.Select(name => (JsonNode?)name).ToArray()),
                ["presentBeforeScrub"] = new JsonArray(presentBeforeScrub.Select(name => (JsonNode?)name).ToArray()),
                ["vaultOnly"] = true,
                ["meaning"] = "the acceptance child processes ran with every credential environment name declared by the install manifest's vaultRealization absent; the boot credential and provider credentials resolve only through the declared vault"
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

    /// <summary>
    /// The declared suite for this acceptance run: an explicit document (tests
    /// and re-recording), the install root's suite file, or the installed
    /// kernel's declared acceptance-suite read. The latter keeps the document
    /// estate-owned: the operation row and the read are installed authority.
    /// </summary>
    public static JsonObject ResolveSuite(JsonObject options, string installRoot, string command, string[] arguments,
        IReadOnlyDictionary<string, string> childEnvironment, int timeoutMs)
    {
        if (options["suiteDocument"] is JsonObject document) return ValidateSuite(document);
        var requested = OptionalText(options, "suite");
        if (requested is not null) return ValidateSuite(ReadJson(Path.GetFullPath(requested)));
        var local = Path.Combine(installRoot, SuiteFileName);
        if (File.Exists(local)) return ValidateSuite(ReadJson(local));
        var envelope = new JsonObject
        {
            ["deliveryType"] = CarrierContract,
            ["operation"] = SuiteReadOperation,
            ["request"] = new JsonObject { ["object"] = SuiteReadObject, ["verb"] = SuiteReadVerb }
        };
        var run = RunDelivery(command, arguments, installRoot, envelope, childEnvironment, timeoutMs);
        var delivery = ParseDelivery(run.StandardOutput);
        var outcome = delivery?["outcome"] as JsonObject;
        var suite = outcome?["result"]?["outcome"] as JsonObject ?? outcome?["result"] as JsonObject ?? outcome;
        if (run.ExitCode != 0 || delivery?["disposition"]?.GetValue<string>() != "terminated" || suite is null)
            throw new KernelInstallException("KERNEL_ACCEPTANCE_SUITE_NOT_RESOLVED",
                "The installed kernel did not serve the declared acceptance suite; install the estate suite and retry.", 4,
                new JsonObject
                {
                    ["exitCode"] = run.ExitCode,
                    ["errorCode"] = delivery?["errorCode"]?.DeepClone()
                });
        return ValidateSuite(suite);
    }

    public static JsonObject ValidateSuite(JsonObject suite)
    {
        if (suite["suiteType"]?.GetValue<string>() != SuiteType || suite["suiteId"] is not JsonValue
            || suite["invocations"] is not JsonArray invocations || invocations.Count == 0)
            throw new KernelInstallException("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                $"The acceptance suite must be a declared {SuiteType} with at least one invocation.", 4);
        foreach (var node in invocations)
        {
            if (node is not JsonObject invocation)
                throw new KernelInstallException("KERNEL_ACCEPTANCE_SUITE_REJECTED", "Every invocation must be an object.", 4);
            foreach (var field in new[] { "id", "command", "operation", "request", "observed", "expect" })
            {
                if (invocation[field] is null)
                    throw new KernelInstallException("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                        $"Invocation {invocation["id"]?.GetValue<string>() ?? "(unnamed)"} declares no {field}.", 4);
            }
            if (invocation["observed"] is not JsonArray observed || observed.Count == 0
                || invocation["expect"] is not JsonArray expect || expect.Count == 0)
                throw new KernelInstallException("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                    $"Invocation {invocation["id"]!.GetValue<string>()} must declare observed paths and expectations.", 4);
        }
        return suite;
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

    public sealed record InvocationEvaluation(string? Disposition, string? ErrorCode, JsonObject Observed, JsonArray Expected,
        bool Matched, string? MatchedExpectation, string? Failure);

    /// <summary>
    /// One declared invocation against one delivery: project every declared
    /// observed path from the outcome, then evaluate the declared alternatives.
    /// No invocation identity is interpreted; the invocation is data.
    /// </summary>
    public static InvocationEvaluation EvaluateDelivery(JsonObject invocation, int exitCode, string standardOutput)
    {
        var delivery = ParseDelivery(standardOutput);
        var disposition = delivery?["disposition"]?.GetValue<string>();
        var errorCode = delivery?["errorCode"]?.GetValue<string>()
            ?? (exitCode == 0 ? null : $"EXIT_{exitCode}");
        var outcome = delivery?["outcome"] as JsonObject;
        var observed = ProjectObserved(outcome, invocation["observed"] as JsonArray);
        var expected = (invocation["expect"] as JsonArray)?.DeepClone() as JsonArray ?? new JsonArray();
        if (exitCode != 0 || disposition != "terminated" || outcome is null)
            return new InvocationEvaluation(disposition, errorCode, observed, expected, false, null,
                $"delivery did not terminate (exit {exitCode}, disposition {disposition ?? "none"}, {errorCode ?? "no error code"})");
        var failure = EvaluateExpectations(observed, expected, out var matched);
        return new InvocationEvaluation(disposition, errorCode, observed, expected, failure is null, matched, failure);
    }

    private static JsonObject? ParseDelivery(string standardOutput)
    {
        try
        {
            return JsonNode.Parse(standardOutput.TrimStart('\uFEFF')) as JsonObject;
        }
        catch (JsonException)
        {
            // A non-JSON standard output is a failed delivery, not a match.
            return null;
        }
    }

    /// <summary>
    /// Project the declared paths from the delivery outcome. A missing segment
    /// projects JSON null; the declared condition decides whether that is a
    /// failure.
    /// </summary>
    public static JsonObject ProjectObserved(JsonObject? outcome, JsonArray? observed)
    {
        var projected = new JsonObject();
        foreach (var node in observed ?? new JsonArray())
        {
            if (node is not JsonObject projection) continue;
            var name = projection["name"]?.GetValue<string>();
            if (string.IsNullOrEmpty(name)) continue;
            projected[name] = Walk(outcome, projection["path"]?.GetValue<string>())?.DeepClone();
        }
        return projected;
    }

    public static JsonNode? Walk(JsonNode? root, string? path)
    {
        if (root is null || string.IsNullOrEmpty(path)) return root;
        JsonNode? current = root;
        foreach (var segment in path.Split('.'))
        {
            if (current is not JsonObject obj || !obj.TryGetPropertyValue(segment, out current)) return null;
        }
        return current;
    }

    /// <summary>
    /// The declared alternatives are tried in order; the first whose conditions
    /// all hold is the match. Nothing here interprets an invocation.
    /// </summary>
    public static string? EvaluateExpectations(JsonObject observed, JsonArray expect, out string? matchedLabel)
    {
        matchedLabel = null;
        var rejections = new List<string>();
        foreach (var node in expect)
        {
            if (node is not JsonObject alternative) continue;
            var label = alternative["label"]?.GetValue<string>() ?? "declared";
            var unmet = new List<string>();
            foreach (var conditionNode in alternative["conditions"] as JsonArray ?? new JsonArray())
            {
                if (conditionNode is not JsonObject condition) continue;
                var reason = EvaluateCondition(observed, condition);
                if (reason is not null) unmet.Add(reason);
            }
            if (unmet.Count == 0)
            {
                matchedLabel = label;
                return null;
            }
            rejections.Add($"{label}: {string.Join("; ", unmet)}");
        }
        return "no declared expectation matched (" + string.Join(" | ", rejections) + ")";
    }

    /// <summary>
    /// The declared condition vocabulary: equals, present, number-greater-than,
    /// empty, one-of. Returns null when the condition holds, else the failure.
    /// </summary>
    public static string? EvaluateCondition(JsonObject observed, JsonObject condition)
    {
        var type = condition["condition"]?.GetValue<string>();
        var path = condition["path"]?.GetValue<string>();
        if (string.IsNullOrEmpty(type) || string.IsNullOrEmpty(path))
            return "malformed declared condition";
        observed.TryGetPropertyValue(path, out var value);
        switch (type)
        {
            case "equals":
                return JsonNode.DeepEquals(value, condition["value"]) ? null : $"{type} {path} observed {Describe(value)}";
            case "present":
                return Present(value) ? null : $"{type} {path} absent";
            case "number-greater-than":
                return value is JsonValue numeric && numeric.TryGetValue<double>(out var number)
                    && condition["value"] is JsonValue bound && bound.TryGetValue<double>(out var threshold)
                    && number > threshold
                    ? null
                    : $"{type} {path} observed {Describe(value)} is not greater than {Describe(condition["value"])}";
            case "empty":
                return IsEmpty(value) ? null : $"{type} {path} is not empty";
            case "one-of":
                foreach (var candidate in condition["values"] as JsonArray ?? new JsonArray())
                {
                    if (JsonNode.DeepEquals(value, candidate)) return null;
                }
                return $"{type} {path} observed {Describe(value)} is not one of the declared values";
            default:
                return $"unknown declared condition {type}";
        }
    }

    private static bool Present(JsonNode? value)
    {
        if (value is null) return false;
        if (value is JsonValue scalar && scalar.TryGetValue<string>(out var text)) return text.Length > 0;
        return true;
    }

    private static bool IsEmpty(JsonNode? value)
    {
        if (value is null) return true;
        if (value is JsonArray array) return array.Count == 0;
        if (value is JsonObject obj) return obj.Count == 0;
        if (value is JsonValue scalar && scalar.TryGetValue<string>(out var text)) return text.Length == 0;
        return false;
    }

    private static string Describe(JsonNode? value) => value is null ? "null" : value.ToJsonString(new JsonSerializerOptions { WriteIndented = false });

    private static double Elapsed(long started) =>
        (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency;
}
