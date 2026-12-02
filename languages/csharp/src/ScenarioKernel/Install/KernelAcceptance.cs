using System.Diagnostics;
using ScenarioKernel.Adapters.Consumer;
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
    private static readonly Lazy<SemanticTransformationProgram> AcceptanceProgram = new(() =>
        SemanticTransformationProgram.Load(ReadSejResource("Authority"), ReadSejResource("Profile"), SejBundle));
    private static JsonObject SejBundle => JsonNode.Parse(ReadSejResource("Bundle"))!.AsObject();

    /// <summary>The scrubbed child environment and the declared names it held, sorted ordinally.</summary>
    public sealed record ScrubbedEnvironment(Dictionary<string, string> Environment, List<string> PresentBeforeScrub);

    /// <summary>
    /// The child environment with every declared credential name removed: the
    /// scrub every kernel's acceptance applies (node and java
    /// <c>acceptanceEnvironment</c>, python <c>acceptance_environment</c>). It is
    /// case-insensitive, so the same names are absent on every host.
    /// </summary>
    public static ScrubbedEnvironment AcceptanceEnvironment(IReadOnlyDictionary<string, string> environment, IEnumerable<string> credentialNames)
    {
        var forbidden = new HashSet<string>(credentialNames.Select(name => name.ToUpperInvariant()), StringComparer.Ordinal);
        var scrubbed = new Dictionary<string, string>(StringComparer.Ordinal);
        var present = new List<string>();
        foreach (var (name, value) in environment)
        {
            if (forbidden.Contains(name.ToUpperInvariant())) present.Add(name);
            else scrubbed[name] = value;
        }
        present.Sort(StringComparer.Ordinal);
        return new ScrubbedEnvironment(scrubbed, present);
    }

    public static string SemanticAuthorityDigest => SejBundle["authorityDigest"]!.GetValue<string>();

    private static byte[] ReadSejResource(string name, string family = "Acceptance")
    {
        using var stream = typeof(KernelAcceptance).Assembly.GetManifestResourceStream("Sej." + family + "." + name)
            ?? throw new KernelInstallException("SEJ_AUTHORITY_MISSING", "Missing admitted acceptance authority.", 4);
        using var bytes = new MemoryStream(); stream.CopyTo(bytes); return bytes.ToArray();
    }

    private static JsonNode? AcceptanceDecision(string entry, JsonNode? input)
    {
        try { return AcceptanceProgram.Value.Execute(entry, input); }
        catch (SemanticTransformationRefusalException error)
        { throw new KernelInstallException(error.Code, error.Message, 4); }
    }

    private static readonly Lazy<SemanticTransformationProgram> EnvelopeProgram = new(() =>
        SemanticTransformationProgram.Load(ReadSejResource("Authority", "Envelope"), ReadSejResource("Profile"),
            JsonNode.Parse(ReadSejResource("Bundle", "Envelope"))!.AsObject()));

    private static JsonObject EnvelopeDecision(string entry, JsonNode input)
    {
        try { return EnvelopeProgram.Value.Execute(entry, input)!.AsObject(); }
        catch (SemanticTransformationRefusalException error)
        { throw new KernelInstallException(error.Code, error.Message, 4); }
    }

    public static JsonObject ConstructInvocationEnvelope(JsonObject invocation) => EnvelopeDecision("construct-invocation-envelope", invocation);
    public static JsonObject ConstructSuiteReadEnvelope() => EnvelopeDecision("construct-suite-read-envelope", new JsonObject());

    public const string ReceiptType = "sfx-kernel-acceptance.v1";
    public const string ReceiptFileName = "kernel-acceptance-receipt.json";
    public const string SuiteType = "sfx-kernel-acceptance-suite.v1";
    public const string SuiteFileName = "kernel-acceptance-suite.json";
    public const int DefaultTimeoutMs = 600_000;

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

        var processEnvironment = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables())
            processEnvironment[(string)entry.Key] = (string?)entry.Value ?? string.Empty;
        var (childEnvironment, presentBeforeScrub) = AcceptanceEnvironment(processEnvironment, credentialNames);

        var suite = ResolveSuite(options, installRoot, command, arguments, childEnvironment, timeoutMs);
        var suiteId = suite["suiteId"]!.GetValue<string>();
        var suiteDigest = $"sha256:{Sha256Hex(Encoding.UTF8.GetBytes(StableJson(suite)))}";

        var invocations = new JsonArray();
        var failures = new List<string>();
        foreach (var node in suite["invocations"]!.AsArray())
        {
            var invocation = node!.AsObject();
            var id = invocation["id"]!.GetValue<string>();
            var envelope = ConstructInvocationEnvelope(invocation);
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
        var envelope = ConstructSuiteReadEnvelope();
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

    public static JsonObject ValidateSuite(JsonObject suite) => AcceptanceDecision("validate-suite", suite)!.AsObject();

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
        var result = AcceptanceDecision("evaluate-delivery", new JsonObject
        {
            ["invocation"] = invocation.DeepClone(), ["exitCode"] = exitCode, ["standardOutput"] = standardOutput
        })!.AsObject();
        return new InvocationEvaluation(result["disposition"]?.GetValue<string>(), result["errorCode"]?.GetValue<string>(),
            result["observed"]!.DeepClone().AsObject(), result["expected"]!.DeepClone().AsArray(), result["matched"]!.GetValue<bool>(),
            result["matchedExpectation"]?.GetValue<string>(), result["failure"]?.GetValue<string>());
    }

    private static JsonObject? ParseDelivery(string standardOutput) =>
        AcceptanceDecision("parse-delivery", JsonValue.Create(standardOutput)) as JsonObject;

    public static JsonObject ProjectObserved(JsonObject? outcome, JsonArray? observed) =>
        AcceptanceDecision("project-observed", new JsonObject
        { ["outcome"] = outcome?.DeepClone(), ["observed"] = observed?.DeepClone() })!.AsObject();

    public static JsonNode? Walk(JsonNode? root, string? path) =>
        AcceptanceDecision("walk", new JsonObject { ["root"] = root?.DeepClone(), ["path"] = path });

    public static string? EvaluateExpectations(JsonObject observed, JsonArray expect, out string? matchedLabel)
    {
        var result = AcceptanceDecision("evaluate-expectations", new JsonObject
        { ["observed"] = observed.DeepClone(), ["expect"] = expect.DeepClone() })!.AsObject();
        matchedLabel = result["matchedExpectation"]?.GetValue<string>();
        return result["failure"]?.GetValue<string>();
    }

    public static string? EvaluateCondition(JsonObject observed, JsonObject condition) =>
        AcceptanceDecision("evaluate-condition", new JsonObject
        { ["observed"] = observed.DeepClone(), ["condition"] = condition.DeepClone() })?.GetValue<string>();

    private static double Elapsed(long started) =>
        (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency;
}
