using System.Text;
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// SideFX kernel physical entry for the C# target. Invoke a declared capability
/// with no terminal required: the kernel owns the carrier (arguments, input,
/// streams, exit disposition) and interprets the declared graph natively.
/// </summary>
public static class KernelEntry
{
    public static readonly string[] ObservationAltitudes = ["scenario", "mechanic", "provider", "physical"];

    private static readonly string[] InputTypes = ["json", "text", "number", "boolean"];
    private static readonly System.Text.RegularExpressions.Regex CapabilityIdentity =
        new("^[a-z][a-z0-9.-]*$", System.Text.RegularExpressions.RegexOptions.Compiled);
    private static readonly System.Text.RegularExpressions.Regex MediaIdentity =
        new("^[a-f0-9]{64}$", System.Text.RegularExpressions.RegexOptions.Compiled);
    // A declared provider identity (for example rapidapi/yahoo-finance166): the
    // entity name is the provider's own declared id, never a kernel table.
    private static readonly System.Text.RegularExpressions.Regex ProviderIdentity =
        new("^[A-Za-z0-9][A-Za-z0-9._/-]*$", System.Text.RegularExpressions.RegexOptions.Compiled);
    private static readonly System.Text.RegularExpressions.Regex ErrorCodePattern =
        new(@"\b[A-Z][A-Z0-9_]{2,}\b", System.Text.RegularExpressions.RegexOptions.Compiled);
    // The default delivery bound is the boot's request bound
    // (RuntimeConfiguration.DefaultRequestTimeoutMs): the recorded acceptance's
    // agent-lane invocation is a live governed model exchange and must not be
    // bounded more tightly than the boot's own request timeout.
    private const int DefaultTimeoutMs = 600_000;
    private const int MaximumStandardInputBytes = 8 * 1024 * 1024;

    private static readonly Dictionary<string, string> ValueOptions = new(StringComparer.Ordinal)
    {
        ["--config"] = "config",
        ["--input"] = "input",
        ["--input-type"] = "input-type",
        ["--namespace"] = "namespace",
        ["--as"] = "as",
        ["--format"] = "format",
        ["--query"] = "query",
        ["--scenario"] = "scenario",
        ["--workspace"] = "workspace",
        ["--targets"] = "targets",
        ["--codegen-pattern"] = "codegen-pattern",
        ["--observation-altitude"] = "observation-altitude",
        ["--timeout"] = "timeout"
    };

    private static readonly string[] Repeatable = ["--codegen-pattern", "--observation-altitude"];

    private static readonly Dictionary<string, string> FlagOptions = new(StringComparer.Ordinal)
    {
        ["--stdin-envelope"] = "stdin-envelope",
        ["--resident-envelopes"] = "resident-envelopes",
        ["--display"] = "display",
        ["--full-mechanics"] = "full-mechanics",
        ["--trace"] = "trace",
        ["--json"] = "json",
        ["--help"] = "help",
        ["-h"] = "help"
    };

    // The entry's operation lines are rendered from the declared operation
    // vocabulary read at runtime; this class spells out no operation of its own.
    private const string HelpHeader = """
        SideFX kernel entry
        Invoke a declared capability with no terminal required: the kernel owns the
        carrier (arguments, input, streams, exit disposition) and interprets the
        declared graph.

        """;

    private const string HelpOptions = """
        Options:
          --config FILE      Kernel boot configuration file (default: the kernel's own boot config)
          --stdin-envelope   Read the closed sfx-command-delivery.v1 envelope from standard input
          --resident-envelopes  Serve one sfx-command-delivery.v1 envelope per line from standard input
          --input VALUE      Canonical JSON, @file.json, or - for standard input
          --input-type NAME  Type of a raw input scalar: json (default), text, number, boolean
          --display          Apply the capability's declared display projection
          --namespace NAME   Namespace the declared capability is selected in
          --as VIEW          Selectable view: meaning (default) or circuit
          --format NAME      Declared presentation: text (default) or markdown
          --query VALUE      Search query for find
          --scenario NAME    Select a declared scenario
          --observation-altitude NAME  Stream only the named semantic altitude (repeatable)
          --trace            Select every observation altitude; observe only
          --json             Canonical scenario output on standard output (compact)
          --timeout MS       Delivery timeout in milliseconds (default 600000)
          --help, -h         Show this help

        The operator surface carries the capability's declared scenario output and
        nothing else: --json prints the declared outcome contract document and human
        mode prints its declared display. Evidence and testimony travel only on the
        observation channel (the SFX_OBSERVATION stream forwarded to the declared
        sink). The estate's "developer" section declares compact JSON: an absent
        section is compact; "compactOutput": false indents the same document.

        Exit 0 means delivery completed; inspect the returned domain disposition.
        Exit 2: usage/input. Exit 3: not offered by the estate. Exit 4: delivery/integrity.
        """;

    /// <summary>
    /// Renders the carrier surface from the declared operation vocabulary. Every
    /// operation line is a declared row; the entry contributes only the framing.
    /// A caller whose estate is unreachable renders the option surface alone
    /// rather than a second, hand-kept operation table.
    /// </summary>
    public static string RenderHelp(JsonObject? commandOperations)
    {
        var builder = new StringBuilder();
        builder.Append(HelpHeader);
        if (commandOperations?["operations"] is JsonObject operations && operations.Count > 0)
        {
            foreach (var member in operations)
            {
                if (member.Value is not JsonObject spec) continue;
                var objectName = spec["object"]?.GetValue<string>() ?? member.Key;
                var verb = spec["verb"]?.GetValue<string>() ?? member.Key;
                builder.Append("  <entry> ").Append(objectName).Append(' ').Append(verb);
                if (spec["subject"]?.GetValue<bool>() == true) builder.Append(" <identity>");
                if (spec["query"]?.GetValue<bool>() == true) builder.Append(" <query>");
                builder.Append(" [options]\n");
            }
        }
        else
        {
            builder.Append("  (the declared operation vocabulary is not reachable; options below)\n");
        }
        builder.Append("  <entry> --stdin-envelope [--config FILE] [--timeout MS]\n\n");
        builder.Append(HelpOptions);
        return builder.ToString();
    }

    /// <summary>
    /// The positionals <c>provider add</c> / <c>provider update</c> after any
    /// delivery options. Options that take a value are known here only to keep
    /// their values out of the scan; the command itself parses them again.
    /// </summary>
    private static readonly HashSet<string> ValueOptionsWithoutPositionals = new(StringComparer.Ordinal)
    {
        "--config", "--input", "--estate", "--sda-root", "--workspace", "--timeout"
    };

    internal static (int Index, string Verb)? FindProviderCommand(string[] args)
    {
        for (var index = 0; index < args.Length; index++)
        {
            if (args[index].StartsWith("--", StringComparison.Ordinal))
            {
                if (ValueOptionsWithoutPositionals.Contains(args[index]) && index + 1 < args.Length) index++;
                continue;
            }
            if (args[index] == "provider" && index + 1 < args.Length && args[index + 1] is "add" or "update")
                return (index, args[index + 1]);
        }
        return null;
    }

    public static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        // The bootstrap installer is resolver (0), not a declared operation: it
        // is dispatched before the capability carrier, and it spawns the
        // installer's own commands, so the kernel process profile does not
        // confine it. `provider add` / `provider update` are the same class:
        // they drive the declared provider change and the declared lifecycle and
        // must spawn the lifecycle runner.
        if (args.Length > 0 && args[0] is "install" or "verify" or "switch" or "provision" or "accept")
            return await Install.KernelInstallCommand.RunAsync(args, Console.Out, Console.Error);
        // `sfx provider add` / `sfx provider update` arrive as positionals behind
        // the delivery's options (`--config kernel-host.json provider add ...`);
        // the two positionals are removed and the command parses its own options.
        if (FindProviderCommand(args) is { } providerCommand)
        {
            var rest = new List<string>(args.Length - 2);
            for (var index = 0; index < args.Length; index++)
                if (index != providerCommand.Index && index != providerCommand.Index + 1) rest.Add(args[index]);
            return providerCommand.Verb == Install.ProviderAddCommand.UpdateVerb
                ? await Install.ProviderUpdateCommand.RunAsync(rest.ToArray(), Console.Out, Console.Error)
                : await Install.ProviderAddCommand.RunAsync(rest.ToArray(), Console.Out, Console.Error);
        }
        // The selected launch profile is applied before the carrier runs: on
        // Windows the entry re-execs itself under the low-integrity token or
        // the AppContainer, and a selected profile that cannot be applied
        // fails closed.
        var launch = ProcessIsolation.PrepareLaunch(args);
        if (launch.Failure is not null)
        {
            Console.Error.Write(new JsonObject
            {
                ["code"] = "PROCESS_ISOLATION_UNAVAILABLE",
                ["message"] = launch.Failure
            }.ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
            return 4;
        }
        if (launch.ChildExitCode is { } childExitCode) return childExitCode;
        ProcessIsolation.Install();
        return await RunKernelEntryAsync(args, Console.Out, Console.Error, Console.In, physicalEntry: true);
    }

    public sealed class CarrierError : Exception
    {
        public CarrierError(string code, string message, int exitCode = 4, JsonNode? details = null)
            : base(message)
        {
            Code = code;
            ExitCode = exitCode;
            Details = details;
        }

        public string Code { get; }
        public int ExitCode { get; }
        public JsonNode? Details { get; }
    }

    private sealed class Parsed
    {
        public Dictionary<string, JsonNode?> Values { get; } = new(StringComparer.Ordinal);
        public List<string> Positionals { get; } = [];
        public bool HelpRequested { get; set; }
        public bool Envelope { get; set; }
        public bool Resident { get; set; }
        public string? Verb { get; set; }
        public JsonObject? Request { get; set; }
    }

    private static Parsed ParseArgv(string[] argv)
    {
        var parsed = new Parsed();
        var repeatable = new HashSet<string>(Repeatable, StringComparer.Ordinal);
        for (var index = 0; index < argv.Length; index++)
        {
            var token = argv[index];
            if (token == "--")
            {
                parsed.Positionals.AddRange(argv[(index + 1)..]);
                break;
            }
            if (FlagOptions.TryGetValue(token, out var flag))
            {
                parsed.Values[flag] = true;
                continue;
            }
            var separator = token.IndexOf('=');
            var option = separator >= 0 ? token[..separator] : token;
            if (ValueOptions.TryGetValue(option, out var key))
            {
                string value;
                if (separator >= 0) value = token[(separator + 1)..];
                else
                {
                    if (index + 1 >= argv.Length)
                        throw new CarrierError("USAGE_ERROR", $"Option {option} requires a value.", 2);
                    value = argv[++index];
                }
                if (repeatable.Contains(option))
                {
                    var values = parsed.Values.TryGetValue(key, out var existing) && existing is JsonArray array
                        ? array
                        : new JsonArray();
                    values.Add(value);
                    parsed.Values[key] = values;
                }
                else parsed.Values[key] = value;
                continue;
            }
            if (token.StartsWith('-') && token != "-")
                throw new CarrierError("USAGE_ERROR", $"Unknown option {token}.", 2);
            parsed.Positionals.Add(token);
        }
        return parsed;
    }

    private static Parsed PreflightCarrier(string[] argv)
    {
        var parsed = ParseArgv(argv);
        if (parsed.Values.TryGetValue("help", out var help) && help?.GetValue<bool>() == true)
        {
            parsed.HelpRequested = true;
            return parsed;
        }
        var stdinEnvelope = parsed.Values.TryGetValue("stdin-envelope", out var envelope)
            && envelope?.GetValue<bool>() == true;
        var resident = parsed.Values.TryGetValue("resident-envelopes", out var residentFlag)
            && residentFlag?.GetValue<bool>() == true;
        if (stdinEnvelope && resident)
            throw new CarrierError("USAGE_ERROR",
                "--stdin-envelope and --resident-envelopes are mutually exclusive.", 2);
        if (resident)
        {
            if (parsed.Positionals.Count > 0)
                throw new CarrierError("USAGE_ERROR",
                    "--resident-envelopes carries the commands; no positional operands are accepted.", 2);
            if (parsed.Values.TryGetValue("timeout", out var residentTimeout))
                ValidateTimeout(residentTimeout!.GetValue<string>());
            parsed.Resident = true;
            return parsed;
        }
        if (stdinEnvelope)
        {
            if (parsed.Positionals.Count > 0)
                throw new CarrierError("USAGE_ERROR",
                    "--stdin-envelope carries the command; no positional operands are accepted.", 2);
            if (parsed.Values.TryGetValue("timeout", out var timeout)) ValidateTimeout(timeout!.GetValue<string>());
            parsed.Envelope = true;
            return parsed;
        }
        if (parsed.Envelope) return parsed;
        if (parsed.Positionals.Count == 0) parsed.HelpRequested = true;
        return parsed;
    }

    private static Parsed ParseCarrier(string[] argv, JsonObject commandOperations)
    {
        var parsed = PreflightCarrier(argv);
        if (parsed.HelpRequested || parsed.Envelope) return parsed;
        if (commandOperations["operations"] is not JsonObject)
            throw new CarrierError("COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED",
                "The declared operation vocabulary is absent.", 2);
        if (parsed.Values.TryGetValue("timeout", out var timeoutValue)) ValidateTimeout(timeoutValue!.GetValue<string>());
        var inputType = parsed.Values.TryGetValue("input-type", out var typeNode) ? typeNode!.GetValue<string>() : null;
        if (inputType is not null && !InputTypes.Contains(inputType))
            throw new CarrierError("USAGE_ERROR", "--input-type must be json, text, number or boolean.", 2);
        var objectName = parsed.Positionals[0];
        var verb = parsed.Positionals.Count > 1 ? parsed.Positionals[1] : null;
        var operands = parsed.Positionals.Skip(2).ToList();
        // The entity and operation are resolved against the declared vocabulary:
        // an operation row names its object and its verb (the key when no verb
        // member is declared), so a new entity is a row, not a grammar branch.
        var operations = (JsonObject)commandOperations["operations"]!;
        JsonObject? spec = null;
        string? operation = null;
        if (verb is not null)
        {
            foreach (var member in operations)
            {
                if (member.Value is not JsonObject candidate) continue;
                if (candidate["object"]?.GetValue<string>() != objectName) continue;
                var declaredVerb = candidate["verb"]?.GetValue<string>() ?? member.Key;
                if (declaredVerb != verb) continue;
                spec = (JsonObject)candidate.DeepClone();
                operation = member.Key;
                break;
            }
        }
        if (spec is null || operation is null)
            throw new CarrierError("COMMAND_REJECTED", $"Unknown operation {objectName} {verb}. Run --help.", 2);
        var request = new JsonObject { ["object"] = objectName, ["verb"] = spec["verb"]?.GetValue<string>() ?? operation };
        if (spec["subject"]?.GetValue<bool>() == true)
        {
            var identity = spec["object"]?.GetValue<string>() switch
            {
                "provider" => ProviderIdentity,
                "media" => MediaIdentity,
                _ => CapabilityIdentity
            };
            if (operands.Count != 1 || !identity.IsMatch(operands[0]))
                throw new CarrierError("USAGE_ERROR",
                    $"Supply one {spec["object"]?.GetValue<string>()} identity for {objectName} {verb}.", 2);
            request["subject"] = operands[0];
        }
        else if (spec["query"]?.GetValue<bool>() == true)
        {
            if (operands.Count == 0)
                throw new CarrierError("USAGE_ERROR", $"Supply a query for {objectName} {verb}.", 2);
            request["query"] = string.Join(" ", operands);
        }
        else if (operands.Count > 0)
            throw new CarrierError("USAGE_ERROR", $"{objectName} {verb} takes no identity.", 2);
        foreach (var (field, option) in new[]
                 {
                     ("namespace", "namespace"), ("as", "as"), ("format", "format"),
                     ("scenario", "scenario"), ("inputType", "input-type")
                 })
        {
            if (parsed.Values.TryGetValue(option, out var value) && value is not null)
                request[field] = value.DeepClone();
        }
        if (spec["query"]?.GetValue<bool>() == true && parsed.Values.TryGetValue("query", out var queryValue))
            request["query"] = queryValue?.DeepClone();
        if (parsed.Values.Keys.Any(key => key is "workspace" or "targets" or "full-mechanics" or "codegen-pattern"))
            throw new CarrierError("OPTION_NOT_APPLICABLE", "Projection options apply only to capability project.", 2);
        if (parsed.Values.TryGetValue("display", out var display))
            request["display"] = display!.DeepClone();
        var trace = parsed.Values.TryGetValue("trace", out var traceValue) && traceValue?.GetValue<bool>() == true;
        var isObservation = spec["observationAltitudes"]?.GetValue<bool>() == true;
        if (trace && !isObservation)
            throw new CarrierError("OPTION_NOT_APPLICABLE", "--trace applies only to observation operations.", 2);
        var altitudes = parsed.Values.TryGetValue("observation-altitude", out var altitudeNode) ? altitudeNode as JsonArray : null;
        if (altitudes is not null && !isObservation)
            throw new CarrierError("OPTION_NOT_APPLICABLE",
                "--observation-altitude applies only to observation operations.", 2);
        if (altitudes is not null && !altitudes.All(altitude => ObservationAltitudes.Contains(altitude!.GetValue<string>())))
            throw new CarrierError("OPTION_NOT_APPLICABLE",
                "--observation-altitude names a semantic altitude: scenario, mechanic, provider, physical.", 2);
        if (isObservation)
        {
            if (altitudes is null)
            {
                var selected = new JsonArray();
                foreach (var altitude in trace ? ObservationAltitudes : ["scenario"]) selected.Add(altitude);
                request["observationAltitudes"] = selected;
            }
            else request["observationAltitudes"] = altitudes.DeepClone();
        }
        parsed.Verb = operation;
        parsed.Request = request;
        return parsed;
    }

    private static void ValidateTimeout(string value)
    {
        if (!int.TryParse(value, out var parsed) || parsed <= 0)
            throw new CarrierError("INVALID_TIMEOUT", "--timeout must be a positive integer below 2147483648.", 2);
    }

    private static string ReadStandardInput(TextReader stdin)
    {
        var builder = new StringBuilder();
        var buffer = new char[65536];
        var size = 0;
        while (true)
        {
            var read = stdin.Read(buffer, 0, buffer.Length);
            if (read <= 0) break;
            size += Encoding.UTF8.GetByteCount(buffer, 0, read);
            if (size > MaximumStandardInputBytes)
                throw new CarrierError("INPUT_TOO_LARGE", "Standard input exceeds 8 MiB.", 2);
            builder.Append(buffer, 0, read);
        }
        return builder.ToString();
    }

    private static (string Text, bool Carried) ReadInput(string value, TextReader stdin)
    {
        if (value.StartsWith('@')) return (File.ReadAllText(value[1..]), true);
        if (value == "-") return (ReadStandardInput(stdin), true);
        return (value, false);
    }

    private static JsonNode? ParseJsonInput(string text)
    {
        try { return JsonNode.Parse(text.TrimStart('\uFEFF')); }
        catch (JsonException error)
        {
            throw new CarrierError("INPUT_JSON_REJECTED", $"Input must be valid JSON: {error.Message}", 2);
        }
    }

    private static JsonNode? CanonicalInput(Parsed parsed, TextReader stdin)
    {
        if (!parsed.Values.TryGetValue("input", out var input) || input is null) return null;
        var (text, carried) = ReadInput(input.GetValue<string>(), stdin);
        var inputType = parsed.Values.TryGetValue("input-type", out var typeNode) ? typeNode!.GetValue<string>() : null;
        if (inputType is not null && inputType != "json") return JsonValue.Create(text);
        if (inputType == "json" || carried) return ParseJsonInput(text);
        return JsonValue.Create(text);
    }

    private static JsonObject ReadEnvelope(TextReader stdin) => ParseEnvelope(ReadStandardInput(stdin));

    /// <summary>
    /// The closed sfx-command-delivery.v1 envelope, parsed identically by the
    /// one-shot and resident deliveries.
    /// </summary>
    internal static JsonObject ParseEnvelope(string text)
    {
        JsonNode? envelope;
        try { envelope = JsonNode.Parse(text.TrimStart('\uFEFF')); }
        catch (JsonException error)
        {
            throw new CarrierError("DELIVERY_PROTOCOL_REJECTED", $"Envelope must be valid JSON: {error.Message}", 2);
        }
        if (envelope is not JsonObject closed
            || closed["deliveryType"]?.GetValue<string>() != "sfx-command-delivery.v1")
            throw new CarrierError("DELIVERY_PROTOCOL_REJECTED",
                "Expected a closed sfx-command-delivery.v1 envelope.", 2);
        return closed;
    }

    public sealed record Failure(string Code, JsonObject Record, int ExitCode);

    /// <summary>The one-shot failure shape, shared by the resident failure line.</summary>
    internal static Failure FailureOf(Exception error)
    {
        var code = ErrorCode(error);
        var record = new JsonObject { ["code"] = code, ["message"] = error.Message };
        if (error is CarrierError { Details: not null } carrier) record["details"] = carrier.Details.DeepClone();
        return new Failure(code, record, error is CarrierError carrierError ? carrierError.ExitCode : 4);
    }

    public static async Task<JsonObject> LoadCommandOperationsForEntryAsync(
        KernelBootConfiguration bootConfiguration,
        CancellationToken cancellationToken = default)
    {
        using var timing = CommandTimeline.Begin("command-vocabulary");
        return await WithReadSessionAsync(
            bootConfiguration,
            async (session, evidence) =>
            {
                DataAccessQuery query = (statement, input, options) =>
                    CountedQueryAsync(session, evidence, statement, input, options, cancellationToken);
                var dataAccess = await DataAccess.CreateAsync(
                    query, session.Authority, PersistenceProviderBindings.Create(bootConfiguration, query));
                return await CommandCarrier.ReadOperationsAsync(dataAccess, cancellationToken);
            },
            cancellationToken);
    }

    private static Task<T> WithReadSessionAsync<T>(
        KernelBootConfiguration bootConfiguration,
        Func<IReadSession, ReadSessionEvidence, Task<T>> invoke,
        CancellationToken cancellationToken,
        Action<JsonObject>? onObservation = null)
    {
        if (bootConfiguration.DataAccessAuthorityPath is { Length: > 0 } authorityPath)
            return ProviderReadSessionRunner.WithProviderReadSessionAsync(
                bootConfiguration, authorityPath, invoke, cancellationToken);
        var connect = DatabaseConnectBoundary.Create(
            DatabaseConnectBoundary.ConnectionString(bootConfiguration),
            bootConfiguration.ConnectionCredentialReference,
            bootConfiguration.RequestTimeoutMs);
        return DatabaseReadSessionRunner.WithDatabaseReadSessionAsync(
            connect,
            bootConfiguration.QueryRowLimit,
            bootConfiguration.RequestTimeoutMs,
            invoke,
            cancellationToken,
            onObservation);
    }

    public static async Task<JsonObject> ExecuteKernelCommandAsync(
        JsonObject envelope,
        KernelBootConfiguration bootConfiguration,
        JsonObject? commandOperations = null,
        Action<JsonObject>? onObservation = null,
        CancellationToken cancellationToken = default,
        Func<JsonObject, JsonObject>? prepareEnvelope = null,
        JsonObject? outputContext = null,
        Action<JsonObject>? onPresentation = null,
        bool? declaredTelemetry = null,
        HostAuthorityBundle? hostAuthority = null,
        HostAuthorityRecorder? hostRecorder = null)
    {
        var started = Stopwatch.GetTimestamp();
        // The admitted consumer projector is the frozen TypeScript artifact
        // (M2 policy); projection is authoring/publish tooling, not per-language
        // kernel execution. This carrier serves every declared operation; an
        // operation absent from the declared vocabulary (the projection
        // lifecycle among them) is refused by that absence, never by a rule here.
        var setupTime = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        ReadSessionEvidence? captured = null;
        DataAccess? capturedAccess = null;
        // Teardown spans are emitted after the invocation callback returns, so
        // the resolved (filtered) observation seam is captured here and always
        // preferred over the raw carrier sink.
        Action<JsonObject>? resolvedObservation = null;
        var result = await WithReadSessionAsync(
            bootConfiguration,
            async (session, evidence) =>
            {
                captured = evidence;
                DataAccessQuery query = (statement, input, options) =>
                    CountedQueryAsync(session, evidence, statement, input, options, cancellationToken);
                var dataAccess = await DataAccess.CreateAsync(
                    query, session.Authority, PersistenceProviderBindings.Create(bootConfiguration, query));
                // A one-shot delivery the host bundle serves resolves its
                // declarations from the bundle; its session opens eagerly.
                if (hostAuthority?.ServesEnvelope(envelope) == true) dataAccess = dataAccess.WithHostAuthority(hostAuthority);
                else if (hostRecorder?.RecordsEnvelope(envelope) == true) dataAccess = dataAccess.WithRecording(hostRecorder);
                capturedAccess = dataAccess;
                var executed = await ExecuteKernelCommandInSessionAsync(
                    envelope, bootConfiguration, session, dataAccess, evidence, commandOperations,
                    onObservation, cancellationToken, prepareEnvelope, outputContext, onPresentation,
                    declaredTelemetry);
                resolvedObservation = executed.ResolvedObservation;
                return executed.Result;
            },
            cancellationToken,
            onObservation: value => (resolvedObservation ?? onObservation)?.Invoke(value));
        ApplyProcessEvidence(result, captured, setupTime, Stopwatch.GetElapsedTime(started).TotalMilliseconds,
            capturedAccess?.Declarations);
        return result;
    }

    internal sealed record SessionCommandExecution(JsonObject Result, Action<JsonObject>? ResolvedObservation);

    /// <summary>
    /// One envelope through the command carrier on an already resolved session.
    /// The one-shot runner and the resident lease both call this body, so the
    /// reads, authority, mechanics and identity of an envelope are the same on
    /// either delivery.
    /// </summary>
    internal static async Task<SessionCommandExecution> ExecuteKernelCommandInSessionAsync(
        JsonObject envelope,
        KernelBootConfiguration bootConfiguration,
        IReadSession session,
        DataAccess dataAccess,
        ReadSessionEvidence evidence,
        JsonObject? commandOperations,
        Action<JsonObject>? onObservation,
        CancellationToken cancellationToken,
        Func<JsonObject, JsonObject>? prepareEnvelope,
        JsonObject? outputContext,
        Action<JsonObject>? onPresentation,
        bool? declaredTelemetry = null)
    {
        if (prepareEnvelope is not null)
        {
            // Grammar and execution share this connection, transaction,
            // model pin, reader identity, and admitted data-access authority.
            using var vocabularyTiming = CommandTimeline.Begin("command-vocabulary");
            commandOperations = await CommandCarrier.ReadOperationsAsync(dataAccess, cancellationToken);
            envelope = prepareEnvelope(commandOperations);
        }
        // A released credential never reaches the observation channel: every
        // record is redacted before anything else reads it, the declared
        // telemetry filter included, so no payload digest covers a credential (C3).
        Action<JsonObject>? observationSink = onObservation is null
            ? null
            : value => onObservation(ReleasedCredentials.Process.Redact(value));
        if (onObservation is not null
            && (declaredTelemetry ?? Environment.GetEnvironmentVariable("SIDEFX_OBSERVE") == "1"))
        {
            // Only declared telemetry leaves the observation channel. The
            // allowlist is declared authority
            // (read-observation-telemetry-authority), read once through the
            // same declared-invocation path; the seam applies it. A delivery
            // that is not sampled has no sink and resolves nothing.
            var telemetry = await CommandCarrier.ExecuteDatabaseCommandAsync(
                new JsonObject
                {
                    ["deliveryType"] = "sfx-command-delivery.v1",
                    ["operation"] = "invoke",
                    ["request"] = new JsonObject
                    {
                        ["object"] = "capability",
                        ["verb"] = "invoke",
                        ["subject"] = "read-observation-telemetry-authority",
                        ["input"] = new JsonObject { ["contractId"] = "observation-telemetry-request.v1" }
                    }
                },
                bootConfiguration.SdaRoot, dataAccess, evidence, session, commandOperations,
                cancellationToken: cancellationToken,
                credentialStoreRealizationId: bootConfiguration.CredentialVault.RealizationId,
                vaultLocatorBindings: bootConfiguration.CredentialVault.LocatorBindings,
                executeDeclaredChange: DeclaredChangeRunner.Create(bootConfiguration),
                providerAuthorityPath: bootConfiguration.ProviderAuthorityPath);
            var telemetryDocument = telemetry["outcome"]?["result"]?["outcome"] ?? telemetry["outcome"]?["result"];
            var filterObservation = KernelObservation.CreateObservationFilter(telemetryDocument);
            observationSink = value => onObservation(filterObservation(ReleasedCredentials.Process.Redact(value)));
        }
        var result = await CommandCarrier.ExecuteDatabaseCommandAsync(
            envelope, bootConfiguration.SdaRoot, dataAccess, evidence, session,
            commandOperations, observationSink, cancellationToken,
            bootConfiguration.CredentialVault.RealizationId, outputContext,
            onPresentation: onPresentation, vaultLocatorBindings: bootConfiguration.CredentialVault.LocatorBindings,
            executeDeclaredChange: DeclaredChangeRunner.Create(bootConfiguration),
            providerAuthorityPath: bootConfiguration.ProviderAuthorityPath);
        // A delivery the host bundle served names the bundle and every document
        // it used (H8).
        if (dataAccess.HostAuthorityEvidence() is { } hosted && result["outcome"]?["evidence"] is JsonObject outcomeEvidence)
            outcomeEvidence["hostAuthority"] = hosted;
        return new SessionCommandExecution(result, observationSink);
    }

    /// <summary>
    /// The one-shot process evidence (readSession, process timings and process
    /// isolation). The resident delivery applies the same record per envelope
    /// from its lease; the evidence values differ by design, the shape does not.
    /// </summary>
    internal static void ApplyProcessEvidence(
        JsonObject result,
        ReadSessionEvidence? captured,
        double setupMilliseconds,
        double totalMilliseconds,
        DeclarationEnvelope? declarations = null)
    {
        if (result["outcome"] is JsonObject outcome && outcome["evidence"] is JsonObject outcomeEvidence)
        {
            if (captured is not null) outcomeEvidence["readSession"] = captured.ToJson();
            if (declarations is not null) outcomeEvidence["declarations"] = declarations.ToJson();
            if (outcomeEvidence["timings"] is not JsonObject timings)
            {
                timings = new JsonObject { ["unit"] = "milliseconds", ["queries"] = new JsonObject() };
                outcomeEvidence["timings"] = timings;
            }
            timings["processSetup"] = setupMilliseconds;
            timings["processTotal"] = totalMilliseconds;
            outcomeEvidence["process"] = ProcessIsolation.Evidence();
        }
    }

    private static async Task<JsonNode?> CountedQueryAsync(
        IReadSession session,
        ReadSessionEvidence evidence,
        string statement,
        JsonNode? input,
        JsonObject? options,
        CancellationToken cancellationToken)
    {
        evidence.Queries++;
        var effective = options?.DeepClone() as JsonObject ?? new JsonObject();
        effective["input"] = input?.DeepClone();
        return await session.QueryAsync(statement, effective, cancellationToken);
    }

    public static async Task<int> RunKernelEntryAsync(
        string[] argv,
        TextWriter? stdout = null,
        TextWriter? stderr = null,
        TextReader? stdin = null,
        bool physicalEntry = false)
    {
        var entered = Stopwatch.GetTimestamp();
        var outWriter = stdout ?? Console.Out;
        var errorWriter = stderr ?? Console.Error;
        var inputReader = stdin ?? Console.In;
        var jsonOutput = argv.Contains("--json");
        JsonObject? commandOperations = null;
        CommandTimeline? timeline = null;
        CommandTimeline.Span? commandSpan = null;
        ObservationChannel? channel = null;
        DeliveryObservation? delivery = null;
        try
        {
            var preflight = PreflightCarrier(argv);
            if (CommandTimeline.Enabled(preflight.Positionals, preflight.Values.ContainsKey("trace"),
                Environment.GetEnvironmentVariable("SIDEFX_OBSERVE") == "1", preflight.HelpRequested))
            {
                var startup = physicalEntry
                    ? Math.Max(0, (DateTime.UtcNow - Process.GetCurrentProcess().StartTime.ToUniversalTime()).TotalMilliseconds)
                    : Stopwatch.GetElapsedTime(entered).TotalMilliseconds;
                timeline = new CommandTimeline(errorWriter, jsonOutput, startup,
                    trace: preflight.Values.ContainsKey("trace"), environment: Environment.GetEnvironmentVariable("SIDEFX_OBSERVE") == "1",
                    setting: Environment.GetEnvironmentVariable("SFX_TIMING"), capture: Environment.GetEnvironmentVariable("SFX_TIMING_CAPTURE") == "1");
                commandSpan = timeline.Open("kernel-command", includeStartup: true);
                timeline.RecordStartup();
            }
            var boot = RuntimeConfiguration.ReadKernelBootConfiguration();
            if (preflight.HelpRequested)
            {
                var helpConfiguration = boot;
                if (preflight.Values.TryGetValue("config", out var helpConfig) && helpConfig is not null)
                    helpConfiguration = RuntimeConfiguration.ReadRuntimeConfiguration(helpConfig.GetValue<string>());
                JsonObject? helpOperations = null;
                try { helpOperations = await LoadCommandOperationsForEntryAsync(helpConfiguration); }
                catch { /* an unreachable estate renders the option surface alone */ }
                outWriter.Write(RenderHelp(helpOperations));
                return 0;
            }
            var bootConfiguration = boot;
            if (preflight.Values.TryGetValue("config", out var configFile) && configFile is not null)
                bootConfiguration = RuntimeConfiguration.ReadRuntimeConfiguration(configFile.GetValue<string>());
            // Evidence and testimony travel only on the observation channel: the
            // SFX_OBSERVATION stream. The launcher forwards it to the declared
            // sink and no observation event reaches the operator surface. An
            // envelope delivery decides per envelope whether it writes there
            // (delivery-observation.v1); the process default decides for an
            // envelope that does not say and for a direct command. The channel
            // is one bounded queue drained by its own writer, so recording
            // never waits on the reader (S11).
            var processObservation = Environment.GetEnvironmentVariable("SIDEFX_OBSERVE") == "1";
            if (processObservation || preflight.Envelope || preflight.Resident)
                channel = new ObservationChannel(errorWriter, bootConfiguration.Observation);
            // A host's own authority is admitted before anything is served; a
            // bundle that does not admit refuses the process (H1).
            HostAuthorityBundle? hostAuthority = null;
            HostAuthorityRecorder? hostRecorder = null;
            if (bootConfiguration.HostAuthority is { } declaredHost)
            {
                if (declaredHost.Serves is { } serves)
                    hostRecorder = new HostAuthorityRecorder(declaredHost.BundleId!, serves.ToHashSet(StringComparer.Ordinal));
                else
                    hostAuthority = HostAuthorityBundle.Admit(declaredHost.ManifestPath!, declaredHost.ManifestDigest!);
            }
            Action<JsonObject>? observe = processObservation ? value => channel!.Record(value) : null;
            var timeoutMs = preflight.Values.TryGetValue("timeout", out var timeout)
                ? int.Parse(timeout!.GetValue<string>())
                : DefaultTimeoutMs;
            // Developer mode is compact JSON only. The host/estate config binds
            // SFX_DEVELOPER_COMPACT; absent binding is compact. Evidence never
            // travels the operator surface: full materialization exists only for
            // the closed delivery envelope, which is the acceptance protocol.
            var developerEvidence = preflight.Envelope;
            var compactOutput = DeveloperOutput.CompactOutput(
                Environment.GetEnvironmentVariable(DeveloperOutput.CompactVariable));
            var displayExplicit = preflight.Values.ContainsKey("display");
            if (preflight.Resident)
            {
                // One long-lived process, one private connection: each envelope
                // runs through the same carrier path the one-shot delivery uses,
                // under one fresh transaction, applock, pin and impersonation.
                var residentExit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
                {
                    BootConfiguration = bootConfiguration,
                    Input = inputReader,
                    Output = outWriter,
                    Error = errorWriter,
                    TimeoutMs = timeoutMs,
                    Observation = channel,
                    ProcessObservation = processObservation,
                    HostAuthority = hostAuthority,
                    HostRecorder = hostRecorder,
                    OutputContext = new JsonObject
                    {
                        ["json"] = jsonOutput, ["envelope"] = true,
                        ["trace"] = preflight.Values.ContainsKey("trace"),
                        ["profile"] = Environment.GetEnvironmentVariable("SFX_OUTPUT_PROFILE"),
                        ["setting"] = Environment.GetEnvironmentVariable("SFX_TIMING"),
                        ["environment"] = Environment.GetEnvironmentVariable("SIDEFX_OBSERVE") == "1",
                        ["developerEvidence"] = true,
                        ["displayExplicit"] = false,
                        ["compactOutput"] = compactOutput
                    }
                });
                if (commandSpan is not null) commandSpan.Status = residentExit == 0 ? "completed" : "failed";
                return residentExit;
            }
            var parsed = preflight;
            JsonObject PrepareEnvelope(JsonObject operations)
            {
                commandOperations = operations;
                parsed = ParseCarrier(argv, commandOperations);
                var request = parsed.Request ?? throw new CarrierError("USAGE_ERROR", "A command operand is required.", 2);
                var effective = (JsonObject)request.DeepClone();
                // Human mode is the declared display reading; a machine reading
                // is the declared scenario output and never materializes the
                // display unless one was explicitly requested.
                if (!jsonOutput && !effective.ContainsKey("display"))
                    effective["display"] = true;
                var input = CanonicalInput(parsed, inputReader);
                if (input is not null) effective["input"] = input;
                return new JsonObject
                {
                    ["deliveryType"] = "sfx-command-delivery.v1",
                    ["operation"] = parsed.Verb,
                    ["request"] = effective
                };
            }
            JsonObject result;
            JsonObject envelope;
            using (CommandTimeline.Begin("command-delivery"))
            {
                envelope = preflight.Envelope ? ReadEnvelope(inputReader) : new JsonObject();
                if (preflight.Envelope)
                {
                    delivery = DeliveryObservation.Admit(envelope, processObservation, channel);
                    delivery.Open();
                }
                var work = ExecuteKernelCommandAsync(envelope, bootConfiguration, commandOperations,
                    delivery is null ? observe : delivery.Observe,
                    declaredTelemetry: delivery?.Sampled ?? processObservation,
                    prepareEnvelope: preflight.Envelope ? null : PrepareEnvelope,
                    outputContext: new JsonObject
                    {
                        ["json"] = jsonOutput, ["envelope"] = preflight.Envelope,
                        ["trace"] = preflight.Values.ContainsKey("trace"),
                        ["profile"] = Environment.GetEnvironmentVariable("SFX_OUTPUT_PROFILE"),
                        ["setting"] = Environment.GetEnvironmentVariable("SFX_TIMING"),
                        ["environment"] = Environment.GetEnvironmentVariable("SIDEFX_OBSERVE") == "1",
                        ["developerEvidence"] = developerEvidence,
                        ["displayExplicit"] = displayExplicit,
                        ["compactOutput"] = compactOutput
                    },
                    hostAuthority: hostAuthority,
                    hostRecorder: hostRecorder);
                var completed = await Task.WhenAny(work, Task.Delay(timeoutMs));
                if (completed != work)
                    throw new CarrierError("DELIVERY_TIMEOUT",
                        $"Delivery exceeded {timeoutMs}ms; external effects may be incomplete.", 4);
                result = await work;
                delivery?.Close();
            }
            // A recorded delivery carries the bundle recorded so far in its
            // evidence; the host persists it and pins its manifest digest (H9).
            if (hostRecorder is not null && hostRecorder.RecordsEnvelope(envelope)) hostRecorder.AttachTo(result);
            if (timeline is not null && result["outcome"]?["evidence"] is JsonObject timingEvidence)
                timingEvidence["commandSpansBeforeOutput"] = timeline.Snapshot();
            using (CommandTimeline.Begin("render-and-write-output"))
            {
                if (parsed.Envelope)
                    outWriter.Write(result.ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
                else
                {
                    // The operator surface is the capability's declared scenario
                    // output and nothing else: --json prints the declared outcome
                    // contract document compactly, human mode prints its declared
                    // display. No evidence, testimony, timing or digest reaches a
                    // CLI stream.
                    var outcome = result["outcome"] as JsonObject ?? result;
                    if (jsonOutput)
                    {
                        var scenarioOutput = ScenarioOutput(outcome);
                        outWriter.Write((scenarioOutput?.ToJsonString(new JsonSerializerOptions
                        {
                            WriteIndented = !compactOutput
                        }) ?? "null") + "\n");
                    }
                    else
                    {
                        var format = parsed.Values.TryGetValue("format", out var formatNode)
                            ? formatNode?.GetValue<string>() : null;
                        outWriter.Write(DisplayOutput.Emit(outcome, format) + "\n");
                        if (observe is not null && stderr is not null)
                        { /* the streamed span is the caller's; entries already printed */ }
                    }
                }
                outWriter.Flush();
            }
            if (commandSpan is not null) commandSpan.Status = "completed";
            return 0;
        }
        catch (Exception error)
        {
            if (commandSpan is not null) commandSpan.Status = error is OperationCanceledException ? "cancelled" : "failed";
            var code = ErrorCode(error);
            var record = new JsonObject { ["code"] = code, ["message"] = error.Message };
            if (error is CarrierError { Details: not null } carrier) record["details"] = carrier.Details.DeepClone();
            // A one-shot delivery queues its closing frame with its own failure
            // line and the line does not wait for it; a timeout abandons the
            // delivery and leaves the stream open (S5, S7).
            if (code != "DELIVERY_TIMEOUT") delivery?.Close();
            var envelopeDelivery = argv.Contains("--stdin-envelope") || argv.Contains("--resident-envelopes");
            // A direct command's diagnostics follow its observations on the same
            // stream, so the process-end drain comes first there.
            if (!envelopeDelivery && channel is not null) await channel.DrainAsync();
            if (envelopeDelivery)
                outWriter.Write(new JsonObject
                {
                    ["disposition"] = "failed",
                    ["errorCode"] = code,
                    ["error"] = record
                }.ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
            else if (jsonOutput)
                errorWriter.Write(new JsonObject { ["error"] = record }
                    .ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
            else
            {
                var text = $"{code}: {error.Message}";
                if (record["details"] is not null)
                    text += "\n" + record["details"]!.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
                errorWriter.Write(text + "\n");
            }
            return error is CarrierError carrierError ? carrierError.ExitCode : 4;
        }
        finally
        {
            // Process end: the writer drains for at most the drain deadline; a
            // stream left without its closing frame reads as incomplete (S7, S11).
            if (channel is not null) await channel.DrainAsync();
            commandSpan?.Dispose();
        }
    }

    private static string ErrorCode(Exception error)
    {
        if (error is CarrierError carrier) return carrier.Code;
        var match = ErrorCodePattern.Match(error.Message);
        return match.Success ? match.Value : "SIDEFX_FAILURE";
    }

    /// <summary>
    /// The capability's declared scenario output. The delivery envelope carries
    /// it as <c>outcome.result</c>; when that result is the graph scheduler's
    /// record the declared output is its terminal <c>outcome</c> member, and
    /// otherwise the carrier result itself is the declared output. The operator
    /// surface prints this node alone: no envelope member travels the CLI.
    /// </summary>
    public static JsonNode? ScenarioOutput(JsonObject outcome)
    {
        if (outcome["result"] is not JsonObject result) return outcome["result"];
        return result.ContainsKey("cellTestimony") || result.ContainsKey("edgeTestimony")
            ? result["outcome"]
            : result;
    }
}
