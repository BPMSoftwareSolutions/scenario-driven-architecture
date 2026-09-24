using System.Diagnostics;
using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

var jsonOptions = new JsonSerializerOptions { WriteIndented = true };
if (args.Length < 2 || !new[] { "capture", "replay", "stats" }.Contains(args[0])
    || (args[0] == "capture" ? args.Length != 4 : args.Length > 3))
    throw new ArgumentException("Usage: capture <delivery.json> <fixture.json> <input> | replay|stats <fixture.json[.gz]> [count=10]");
if (args[0] == "capture")
{
    // Capture a live request and its plan under one model pin. Only capture
    // invokes the capability/provider effects. Replay still uses a pinned SQL
    // reader session, executing the retained declared projection read only.
    var delivery = JsonNode.Parse(File.ReadAllText(args[1]))!.AsObject();
    if (delivery["capabilityId"] is not JsonValue)
        throw new ArgumentException("CAPTURE_CAPABILITY_ID_MISSING: compose the retained --json delivery with a top-level capabilityId.");
    var boot = RuntimeConfiguration.ReadKernelBootConfiguration();
    var fixture = await DatabaseReadSessionRunner.WithDatabaseReadSessionAsync(
        DatabaseConnectBoundary.Create(DatabaseConnectBoundary.ConnectionString(boot), boot.ConnectionCredentialReference, boot.RequestTimeoutMs),
        boot.QueryRowLimit, boot.RequestTimeoutMs, async (session, evidence) =>
        {
            var data = await DataAccess.CreateAsync(async (statement, input, options) =>
            {
                var effective = options?.DeepClone().AsObject() ?? new JsonObject();
                effective["input"] = input?.DeepClone();
                return await session.QueryAsync(statement, effective);
            }, session.Authority);
            var main = await AuthorityRead.ReadAuthorityAsync(data, new JsonObject { ["capabilityId"] = delivery["capabilityId"]!.DeepClone() }, retainObjects: false, documents: false);
            var projection = await AuthorityRead.ReadAuthorityAsync(data, new JsonObject { ["capabilityId"] = "read-observation-projection" }, retainObjects: false, documents: false, mechanics: main.Mechanics);
            JsonObject? canonical = null;
            var invocation = await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
                new JsonObject { ["subject"] = delivery["capabilityId"]!.DeepClone(), ["verb"] = "observe", ["input"] = args[3] },
                session, evidence, data, boot.SdaRoot, new JsonObject(), onPlan: plan => canonical = plan);
            delivery = invocation["outcome"]!.AsObject();
            var compiled = new JsonObject { ["canonicalGraph"] = canonical!,
                ["canonicalGraphDigest"] = SemanticExecutionGraphCompiler.CanonicalGraphDigest(canonical!) };
            var digest = compiled["canonicalGraphDigest"]!.GetValue<string>();
            if (digest != delivery["evidence"]?["graph"]?["canonicalGraphDigest"]?.GetValue<string>())
                throw new InvalidOperationException("FIXTURE_GRAPH_IDENTITY_CHANGED:" + digest);
            if (main.Authority["snapshotId"]?.ToJsonString() != delivery["evidence"]?["snapshotId"]?.ToJsonString()
                || main.Authority["projectionDigest"]?.ToJsonString() != delivery["evidence"]?["projectionDigest"]?.ToJsonString()
                || main.Authority["viewDefinitionDigest"]?.ToJsonString() != delivery["evidence"]?["viewDefinitionDigest"]?.ToJsonString())
                throw new InvalidOperationException("FIXTURE_AUTHORITY_IDENTITY_CHANGED");
            var input = new JsonObject
            {
                ["contractId"] = "observation-projection-request.v1",
                ["payload"] = new JsonObject
                {
                    ["capabilityId"] = delivery["capabilityId"]!.DeepClone(), ["scenarioId"] = delivery["scenarioId"]!.DeepClone(),
                    ["graphId"] = compiled["canonicalGraph"]!["graphId"]!.DeepClone(), ["canonicalGraphDigest"] = compiled["canonicalGraphDigest"]!.DeepClone(),
                    ["observedPathDigest"] = delivery["result"]!["observedPathDigest"]!.DeepClone(),
                    ["plan"] = new JsonObject { ["canonicalGraph"] = compiled["canonicalGraph"]!.DeepClone() },
                    ["scenarios"] = main.GraphSource["scenarios"]!.DeepClone(), ["executionAuthorities"] = main.GraphSource["executionAuthorities"]!.DeepClone(),
                    ["cellTestimony"] = delivery["result"]!["cellTestimony"]!.DeepClone(), ["edgeTestimony"] = delivery["result"]!["edgeTestimony"]!.DeepClone()
                }
            };
            return new JsonObject
            {
                ["fixtureType"] = "observation-projection-benchmark.v1", ["input"] = input,
                ["binding"] = Binding(projection.GraphSource).DeepClone(),
                ["expected"] = new JsonObject { ["overlay"] = delivery["overlay"]!.DeepClone(), ["story"] = delivery["story"]!.DeepClone() }
            };
        });
    File.WriteAllText(args[2], fixture.ToJsonString(jsonOptions));
    Console.WriteLine("CAPTURED");
    return;
}

using var fixtureFile = File.OpenRead(args[1]);
using Stream fixtureStream = args[1].EndsWith(".gz", StringComparison.OrdinalIgnoreCase)
    ? new GZipStream(fixtureFile, CompressionMode.Decompress) : fixtureFile;
var retained = JsonNode.Parse(fixtureStream)!.AsObject();
if (retained["fixtureType"]?.GetValue<string>() != "observation-projection-benchmark.v1")
    throw new ArgumentException("FIXTURE_TYPE_UNSUPPORTED");
var count = args.Length > 2 ? int.Parse(args[2]) : 10;
if (count is < 1 or > 100) throw new ArgumentOutOfRangeException(nameof(count), "Use 1 to 100 replay iterations.");
var settings = RuntimeConfiguration.ReadKernelBootConfiguration();
var samples = new JsonArray();
var connect = DatabaseConnectBoundary.Create(DatabaseConnectBoundary.ConnectionString(settings), settings.ConnectionCredentialReference, settings.RequestTimeoutMs);
await DatabaseReadSessionRunner.WithDatabaseReadSessionAsync(
    async cancellation =>
    {
        var connection = await connect(cancellation);
        if (args[0] == "stats") connection.InfoMessage += (_, message) => Console.Error.WriteLine(message.Message);
        return connection;
    },
    settings.QueryRowLimit, settings.RequestTimeoutMs, async (session, evidence) =>
    {
        var binding = retained["binding"]!["configuration"]!;
        var statementText = binding["statement"]!.GetValue<string>();
        if (args[0] == "stats") statementText = "SET STATISTICS TIME ON;\n" + statementText + "\nSET STATISTICS TIME OFF;";
        for (var i = 0; i < count; i++)
        {
            var timeline = new CommandTimeline(TextWriter.Null, true);
            using var root = timeline.Open("replay");
            var allocated = GC.GetTotalAllocatedBytes(true);
            var timer = Stopwatch.StartNew();
            var response = await session.QueryAsync(statementText, new JsonObject { ["input"] = retained["input"]!.DeepClone(), ["rowLimit"] = 1 });
            var actual = JsonNode.Parse(response["recordsets"]![0]![0]![binding["resultColumn"]!.GetValue<string>()]!.GetValue<string>())!;
            timer.Stop();
            allocated = GC.GetTotalAllocatedBytes(true) - allocated;
            var projected = new JsonObject { ["overlay"] = actual["overlay"]!.DeepClone(), ["story"] = actual["story"]!.DeepClone() };
            if (!JsonNode.DeepEquals(projected, retained["expected"])) throw new InvalidOperationException("FIXTURE_OUTPUT_CHANGED");
            samples.Add(new JsonObject { ["iteration"] = i, ["milliseconds"] = timer.Elapsed.TotalMilliseconds, ["allocatedBytes"] = allocated, ["phases"] = timeline.Snapshot() });
        }
        return 0;
    });
Console.WriteLine(samples.ToJsonString(jsonOptions));

static JsonObject Binding(JsonObject source) => source["interfaceAuthority"]!["portBindings"]!.AsArray()
    .OfType<JsonObject>().Single(x => x["configuration"]?["statement"] is JsonValue);
