using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The C# bootstrap entry: one end-to-end invocation of a declared capability.
/// It owns the boot's irreducible mechanics -- runtime configuration read,
/// database connection, one pinned read session, the declared authority reads,
/// and the carrier that resolves the declared operations to platform mechanics.
/// The declared meaning lives in rows; this function chooses none of it.
/// </summary>
public static class InvocationBoot
{
    private static readonly string[] InputTypes = ["json", "text", "number", "boolean"];

    public static async Task<JsonObject> InvokeDeclaredCapabilityInSessionAsync(
        JsonObject request,
        ReadQuerySession readQuery,
        ReadSessionEvidence sessionEvidence,
        DataAccess dataAccess,
        string sdaRoot,
        JsonObject timings,
        CancellationToken cancellationToken = default)
    {
        var deliveryStarted = Stopwatch.GetTimestamp();
        var delivery = await DeliveryRead.ReadExecutionDeliveryAsync(dataAccess, cancellationToken);
        timings["readExecutionDelivery"] = Elapsed(deliveryStarted);
        var selection = new JsonObject
        {
            ["capabilityId"] = request["subject"]?.DeepClone(),
            ["target"] = delivery["defaultTarget"]?.DeepClone()
        };
        if (request["namespace"] is not null) selection["namespaceId"] = request["namespace"]!.DeepClone();
        var queries = timings["queries"] as JsonObject ?? new JsonObject();
        timings["queries"] = queries;
        var authorityStarted = Stopwatch.GetTimestamp();
        var bundle = await AuthorityRead.ReadAuthorityAsync(
            dataAccess, selection, retainObjects: false, documents: false, timings: queries,
            cancellationToken: cancellationToken);
        timings["readAuthority"] = Elapsed(authorityStarted);
        var cli = ReadCliConfiguration(bundle);
        var rootRows = (bundle.Authority["recordsets"] as JsonArray)?[0] as JsonArray;
        if (rootRows is null || rootRows.Count == 0 || rootRows[0] is not JsonObject selected)
            throw new InvalidOperationException("CAPABILITY_NOT_FOUND");
        var caseInput = CanonicalInput(request, cli);
        var graphSource = (JsonObject)bundle.GraphSource.DeepClone();
        graphSource["input"] = caseInput?.DeepClone();
        JsonObject? display = null;
        if (graphSource["interfaceAuthority"]?["interfaces"] is JsonArray interfaces)
        {
            foreach (var declared in interfaces.OfType<JsonObject>())
            {
                if (declared["kind"]?.GetValue<string>() != "cli") continue;
                if (declared["configuration"]?["display"] is JsonObject declaredDisplay)
                    display = (JsonObject)declaredDisplay.DeepClone();
            }
        }
        display ??= cli["display"] as JsonObject;
        var captured = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
        void Capture(JsonNode? state, JsonObject operation, JsonObject? binding)
        {
            if (!captured.ContainsKey("plan") && state is JsonObject stateObject && stateObject["canonicalGraph"] is JsonObject)
                captured["plan"] = stateObject.DeepClone();
            if (!captured.ContainsKey("executionConfiguration") && binding?["configuration"] is JsonObject configuration
                && configuration["overlayBindings"] is JsonArray)
                captured["executionConfiguration"] = configuration.DeepClone();
        }

        var host = new JsonObject();
        var context = new CarrierContext
        {
            SdaRoot = sdaRoot,
            DataAccess = dataAccess,
            DeliveryTarget = delivery["defaultTarget"]?.GetValue<string>(),
            OnState = Capture,
            Host = host,
            Mechanics = bundle.Mechanics
        };
        var executionStarted = Stopwatch.GetTimestamp();
        var outcome = await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
            "run-declared-graph", graphSource, context, cancellationToken: cancellationToken);
        timings["executeDeclaredGraph"] = Elapsed(executionStarted);
        JsonObject? displayProjection = null;
        if (display?["transformationId"]?.GetValue<string>() is { Length: > 0 } transformationId
            && request["display"]?.GetValue<bool>() == true
            && graphSource["semanticTransformations"] is JsonArray transformations)
        {
            foreach (var transformation in transformations.OfType<JsonObject>())
            {
                if (transformation["id"]?.GetValue<string>() != transformationId) continue;
                var reading = DeriveReading(cli["readings"], request["observationAltitudes"]);
                var scope = new Dictionary<string, JsonNode?>(StringComparer.Ordinal)
                {
                    ["selection"] = selection.DeepClone(),
                    ["selected"] = selected.DeepClone(),
                    ["scenarioInput"] = caseInput?.DeepClone(),
                    ["authority"] = graphSource.DeepClone(),
                    ["plan"] = captured.GetValueOrDefault("plan")?.DeepClone(),
                    ["execution"] = outcome?.DeepClone(),
                    ["reading"] = reading,
                    ["input"] = caseInput?.DeepClone(),
                    ["root"] = caseInput?.DeepClone()
                };
                var document = new SemanticTransformationEngine()
                    .TransformInScope(transformation["expression"] as JsonObject ?? new JsonObject(), scope);
                displayProjection = new JsonObject
                {
                    ["document"] = document?.DeepClone(),
                    ["as"] = display["as"]?.DeepClone() ?? "json"
                };
                break;
            }
        }
        var evidence = new JsonObject
        {
            ["timings"] = timings,
            ["authoritySource"] = "DATABASE",
            ["bodyStorage"] = "NOT_REQUESTED",
            ["managedAdmission"] = "NOT_REQUESTED",
            ["snapshotId"] = bundle.Authority["snapshotId"]?.DeepClone(),
            ["projectionDigest"] = bundle.Authority["projectionDigest"]?.DeepClone(),
            ["viewDefinitionDigest"] = bundle.Authority["viewDefinitionDigest"]?.DeepClone(),
            ["readSession"] = sessionEvidence.ToJson()
        };
        var identity = GraphIdentity(
            captured.GetValueOrDefault("plan"),
            captured.GetValueOrDefault("executionConfiguration"));
        if (identity is not null) evidence["graph"] = identity;
        var outcomeEnvelope = new JsonObject
        {
            ["capabilityId"] = selection["capabilityId"]?.DeepClone(),
            ["scenarioId"] = selected["scenario_id"]?.DeepClone(),
            ["result"] = outcome?.DeepClone(),
            ["executions"] = new JsonArray(),
            ["observations"] = new JsonArray(),
            ["evidence"] = evidence
        };
        if (displayProjection is not null) outcomeEnvelope["display"] = displayProjection;
        else if (display is not null) outcomeEnvelope["display"] = display.DeepClone();
        return new JsonObject
        {
            ["disposition"] = "terminated",
            ["outcome"] = outcomeEnvelope
        };
    }

    public static async Task<JsonObject> InvokeDeclaredCapabilityAsync(
        JsonObject request,
        KernelBootConfiguration bootConfiguration,
        Func<CancellationToken, Task<Microsoft.Data.SqlClient.SqlConnection>>? connect = null,
        CancellationToken cancellationToken = default)
    {
        connect ??= DatabaseConnectBoundary.Create(
            DatabaseConnectBoundary.ConnectionString(bootConfiguration.ConnectionEnvironmentVariable),
            bootConfiguration.ConnectionEnvironmentVariable,
            bootConfiguration.RequestTimeoutMs);
        var setupTime = Elapsed(Stopwatch.GetTimestamp());
        ReadSessionEvidence? captured = null;
        var result = await DatabaseReadSessionRunner.WithDatabaseReadSessionAsync(
            connect,
            bootConfiguration.QueryRowLimit,
            bootConfiguration.RequestTimeoutMs,
            async (session, evidence) =>
            {
                captured = evidence;
                var timings = new JsonObject { ["unit"] = "milliseconds", ["queries"] = new JsonObject() };
                var dataAccess = await DataAccess.CreateAsync(
                    (statement, input, options) => CountedQueryAsync(session, evidence, statement, input, options, cancellationToken));
                return await InvokeDeclaredCapabilityInSessionAsync(
                    request, session, evidence, dataAccess, bootConfiguration.SdaRoot, timings, cancellationToken);
            },
            cancellationToken);
        if (result["outcome"] is JsonObject outcome && outcome["evidence"] is JsonObject outcomeEvidence)
        {
            if (captured is not null) outcomeEvidence["readSession"] = captured.ToJson();
            if (outcomeEvidence["timings"] is JsonObject outcomeTimings)
            {
                outcomeTimings["processSetup"] = setupTime;
                outcomeTimings["processTotal"] = Elapsed(Stopwatch.GetTimestamp());
            }
            outcomeEvidence["process"] = new JsonObject { ["childCalls"] = new JsonArray() };
        }
        return result;
    }

    private static async Task<JsonNode?> CountedQueryAsync(
        ReadQuerySession session,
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

    public static JsonObject ReadCliConfiguration(AuthorityBundle bundle)
    {
        if (bundle.GraphSource["interfaceAuthority"]?["interfaces"] is JsonArray interfaces)
        {
            foreach (var declared in interfaces.OfType<JsonObject>())
            {
                if (declared["kind"]?.GetValue<string>() == "cli"
                    && declared["configuration"] is JsonObject configuration)
                    return (JsonObject)configuration.DeepClone();
            }
        }
        foreach (var record in InterfaceRecords(bundle))
        {
            var sourcePath = record["source_path"]?.GetValue<string>();
            if (sourcePath is null || !sourcePath.EndsWith("interfaces.authority.json", StringComparison.Ordinal)) continue;
            var bytes = record["content_bytes"]?["base64"]?.GetValue<string>();
            if (bytes is null) continue;
            try
            {
                if (JsonNode.Parse(Convert.FromBase64String(bytes)) is not JsonObject document) continue;
                if (document["interfaces"] is not JsonArray declaredInterfaces) continue;
                foreach (var declared in declaredInterfaces.OfType<JsonObject>())
                {
                    if (declared["kind"]?.GetValue<string>() == "cli"
                        && declared["configuration"] is JsonObject configuration)
                        return (JsonObject)configuration.DeepClone();
                }
            }
            catch (Exception) { /* a malformed interface document is not CLI authority */ }
        }
        return new JsonObject();
    }

    private static IEnumerable<JsonObject> InterfaceRecords(AuthorityBundle bundle)
    {
        if (bundle.Authority["recordsets"] is not JsonArray recordsets) yield break;
        foreach (var index in new[] { 1, 2 })
        {
            if (recordsets.Count <= index || recordsets[index] is not JsonArray rows) continue;
            foreach (var record in rows.OfType<JsonObject>()) yield return record;
        }
    }

    public static string DeriveReading(JsonNode? readings, JsonNode? observationAltitudes)
    {
        var selected = observationAltitudes as JsonArray ?? new JsonArray();
        if (readings is JsonArray declared)
        {
            foreach (var entry in declared.OfType<JsonObject>())
            {
                if (entry["reading"]?.GetValue<string>() is not { } reading) continue;
                if (entry["altitudes"] is not JsonArray altitudes) continue;
                if (selected.All(altitude => altitudes.Any(candidate => candidate?.GetValue<string>() == altitude?.GetValue<string>())))
                    return reading;
            }
        }
        return "default";
    }

    private static JsonNode? CanonicalInput(JsonObject request, JsonObject cli)
    {
        if (request["input"] is null) return null;
        if (request["input"] is not JsonValue value || !value.TryGetValue<string>(out var raw))
            return request["input"]!.DeepClone();
        var declaredInput = cli["input"] as JsonObject;
        var inputType = request["inputType"]?.GetValue<string>()
            ?? declaredInput?["type"]?.GetValue<string>()
            ?? "json";
        if (inputType == "json")
        {
            try { return JsonNode.Parse(raw); }
            catch (Exception error) { throw new InvalidOperationException("CAPABILITY_INPUT_JSON_REJECTED", error); }
        }
        if (inputType is "number" or "boolean")
        {
            var path = declaredInput?["path"]?.GetValue<string>()
                ?? throw new InvalidOperationException("CAPABILITY_INPUT_NOT_DECLARED");
            var contract = declaredInput?["contract"]?.GetValue<string>()
                ?? throw new InvalidOperationException("CAPABILITY_INPUT_NOT_DECLARED");
            JsonNode? scalar = inputType == "number"
                ? JsonValue.Create(double.Parse(raw, System.Globalization.CultureInfo.InvariantCulture))
                : JsonValue.Create(raw == "true");
            var canonical = new JsonObject { ["contractId"] = contract };
            SetInputPath(canonical, path, scalar);
            if (declaredInput?["fields"] is JsonObject fields)
                foreach (var field in fields)
                    SetInputPath(canonical, field.Key, field.Value?.DeepClone());
            return canonical;
        }
        if (inputType != "text") throw new InvalidOperationException("CAPABILITY_INPUT_TYPE_NOT_OFFERED");
        return JsonValue.Create(raw);
    }

    private static void SetInputPath(JsonObject target, string path, JsonNode? value)
    {
        var segments = path.Split('.');
        var current = target;
        foreach (var segment in segments.Take(segments.Length - 1))
        {
            if (current[segment] is not JsonObject next)
            {
                next = new JsonObject();
                current[segment] = next;
            }
            current = next;
        }
        current[segments[^1]] = value;
    }

    private static JsonObject? GraphIdentity(JsonNode? plan, JsonNode? executionConfiguration)
    {
        if (plan is not JsonObject planObject || planObject["canonicalGraph"] is not JsonObject graph) return null;
        var canonical = planObject["canonicalGraphDigest"]?.GetValue<string>();
        if (canonical is null) return null;
        var identity = new JsonObject
        {
            ["graphId"] = graph["graphId"]?.DeepClone(),
            ["canonicalGraphDigest"] = canonical
        };
        var overlay = planObject["realizationOverlay"] as JsonObject;
        if (overlay is null && executionConfiguration is JsonObject configuration
            && configuration["overlayBindings"] is JsonArray bindings)
        {
            overlay = SemanticExecutionGraphOverlayProvider.BuildSemanticExecutionGraphOverlay(
                new JsonObject
                {
                    ["targetId"] = configuration["targetId"]?.DeepClone(),
                    ["overlayId"] = configuration["overlayId"]?.DeepClone(),
                    ["bindings"] = bindings.DeepClone()
                },
                new JsonObject { ["canonicalGraph"] = graph.DeepClone(), ["canonicalGraphDigest"] = canonical });
        }
        if (overlay is not null)
            identity["realizedGraphDigest"] = SemanticExecutionGraphScheduler.RealizedGraphDigest(canonical, overlay);
        return identity;
    }

    private static double Elapsed(long started) =>
        (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency;
}
