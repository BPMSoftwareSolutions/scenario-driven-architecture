using System.Text.Json.Nodes;
using System.Text.Json;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Install;
using System.Diagnostics;
using Xunit.Abstractions;

namespace ScenarioKernel.ConformanceTests;

public sealed class SejAcceptanceTests(ITestOutputHelper output)
{
    private static byte[] Bytes(string path) => File.ReadAllBytes(Path.Combine(RepositoryPaths.RepositoryRoot, path));
    private static JsonNode Read(string path) => JsonNode.Parse(Bytes(path), documentOptions: new JsonDocumentOptions { MaxDepth = 256 })!;

    [Fact]
    public void Shared_command_envelopes_resolve_through_production_hosts()
    {
        const string root = "kernel/semantic-authority/consumer/";
        var bundle = Read(root + "command-envelope.sej.bundle.v1.json").AsObject();
        var program = SemanticTransformationProgram.Load(Bytes(root + bundle["authorityRef"]!.GetValue<string>()),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle);
        var error = Assert.Throws<SemanticTransformationRefusalException>(() => SemanticTransformationProgram.Load("{}"u8.ToArray(),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle));
        Assert.Equal("SEJ_AUTHORITY_DIGEST_MISMATCH", error.Code);
        foreach (var vector in Read("conformance/corpus/sej/command-envelope.v1.json")["vectors"]!.AsArray())
        {
            var entry = vector!["entry"]!.GetValue<string>();
            var expected = SemanticTransformationEngine.CanonicalJson(vector["expected"]);
            Assert.Equal(expected, SemanticTransformationEngine.CanonicalJson(program.Execute(entry, vector["input"])));
            var actual = entry == "construct-suite-read-envelope" ? KernelAcceptance.ConstructSuiteReadEnvelope()
                : KernelAcceptance.ConstructInvocationEnvelope(vector["input"]!.AsObject());
            Assert.Equal(expected, SemanticTransformationEngine.CanonicalJson(actual));
        }
    }

    [Fact]
    public void Shared_graph_dispatch_policy_resolves_and_denies()
    {
        const string root = "kernel/semantic-authority/consumer/";
        var bundle = Read(root + "graph-dispatch-policy.sej.bundle.v1.json").AsObject();
        var program = SemanticTransformationProgram.Load(Bytes(root + bundle["authorityRef"]!.GetValue<string>()),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle);
        Assert.Throws<SemanticTransformationRefusalException>(() => SemanticTransformationProgram.Load("{}"u8.ToArray(),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle));
        foreach (var vector in Read("conformance/corpus/sej/graph-dispatch.v1.json")["vectors"]!.AsArray())
        {
            var id = vector!["id"]!.GetValue<string>();
            var entry = vector["entry"]!.GetValue<string>();
            if (vector["refused"] is not null)
            {
                var error = Assert.Throws<SemanticTransformationRefusalException>(() => program.Execute(entry, vector["input"]));
                Assert.True(error.Code == vector["refused"]!.GetValue<string>(), id + ": " + error.Code);
            }
            else
            {
                JsonNode? actual;
                try { actual = program.Execute(entry, vector["input"]); }
                catch (SemanticTransformationRefusalException error)
                {
                    Assert.Fail(id + ": unexpected refusal " + error.Code);
                    return;
                }
                Assert.True(SemanticTransformationEngine.CanonicalJson(actual) == SemanticTransformationEngine.CanonicalJson(vector["expected"]),
                    id + ": " + actual?.ToJsonString());
            }
        }
    }

    [Fact]
    public void Shared_acceptance_corpus_resolves_locally()
    {
        const string root = "kernel/semantic-authority/consumer/";
        var bundle = Read(root + "kernel-acceptance.sej.bundle.v1.json").AsObject();
        var program = SemanticTransformationProgram.Load(Bytes(root + bundle["authorityRef"]!.GetValue<string>()),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle);
        Assert.Equal(bundle["authorityDigest"]!.GetValue<string>(), KernelAcceptance.SemanticAuthorityDigest);
        Assert.Throws<SemanticTransformationRefusalException>(() => SemanticTransformationProgram.Load("{}"u8.ToArray(),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle));
        foreach (var vector in Read("conformance/corpus/sej/kernel-acceptance.v1.json")["vectors"]!.AsArray())
        {
            var id = vector!["id"]!.GetValue<string>();
            JsonNode? Host() => vector["entry"]!.GetValue<string>() switch
            {
                "evaluate-delivery" => JsonSerializer.SerializeToNode(KernelAcceptance.EvaluateDelivery(vector["input"]!["invocation"]!.AsObject(),
                    vector["input"]!["exitCode"]!.GetValue<int>(), vector["input"]!["standardOutput"]!.GetValue<string>()), new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                "validate-suite" => KernelAcceptance.ValidateSuite(vector["input"]!.AsObject()),
                _ => program.Execute(vector["entry"]!.GetValue<string>(), vector["input"])
            };
            if (vector["refused"] is not null)
            {
                var error = Assert.Throws<SemanticTransformationRefusalException>(() => program.Execute(vector["entry"]!.GetValue<string>(), vector["input"]));
                Assert.True(error.Code == vector["refused"]!.GetValue<string>(), id + ": " + error.Code);
                Assert.Equal(vector["refused"]!.GetValue<string>(), Assert.Throws<KernelInstallException>(() => Host()).Code);
            }
            else
            {
                var actual = program.Execute(vector["entry"]!.GetValue<string>(), vector["input"]);
                Assert.True(SemanticTransformationEngine.CanonicalJson(actual) == SemanticTransformationEngine.CanonicalJson(vector["expected"]),
                    id + ": " + actual?.ToJsonString());
                Assert.True(SemanticTransformationEngine.CanonicalJson(Host()) == SemanticTransformationEngine.CanonicalJson(vector["expected"]), id + ": native host");
            }
        }
    }

    [Fact]
    public void Shared_pure_profile_and_denials()
    {
        foreach (var vector in Read("conformance/corpus/sej/pure-profile.v1.json")["vectors"]!.AsArray())
        {
            JsonNode? Run()
            {
                var profile = Read("kernel/semantic-authority/consumer/sej-pure-profile.v1.json");
                foreach (var limit in vector!["limits"] as JsonObject ?? []) profile["limits"]![limit.Key] = limit.Value!.DeepClone();
                return new SemanticTransformationProgram(vector["authority"]!, profile).Execute(vector["entry"]!.GetValue<string>(), vector["input"]);
            }
            if (vector!["refused"] is not null)
                Assert.Equal(vector["refused"]!.GetValue<string>(), Assert.Throws<SemanticTransformationRefusalException>(() => Run()).Code);
            else Assert.True(SemanticTransformationEngine.CanonicalJson(Run()) == SemanticTransformationEngine.CanonicalJson(vector["expected"]), vector["id"]!.ToString());
        }
    }

    [Trait("Cost", "High")]
    [Fact]
    public void Acceptance_meets_declared_budgets()
    {
        const string root = "kernel/semantic-authority/consumer/";
        var bundle = Read(root + "kernel-acceptance.sej.bundle.v1.json").AsObject();
        var budget = Read("governance/sej-migrations/verification.v1.json")["budgets"]!;
        var timer = Stopwatch.StartNew();
        var program = SemanticTransformationProgram.Load(Bytes(root + bundle["authorityRef"]!.GetValue<string>()),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle);
        var coldMs = timer.Elapsed.TotalMilliseconds;
        var cases = Read("conformance/corpus/sej/kernel-acceptance.v1.json")["vectors"]!.AsArray()
            .Where(v => v!["entry"]!.ToString() == "evaluate-delivery" && v["refused"] is null).ToArray();
        timer.Restart();
        for (var round = 0; round < 20; round++) foreach (var v in cases) program.Execute("evaluate-delivery", v!["input"]);
        var warmMs = timer.Elapsed.TotalMilliseconds / (20 * cases.Length);
        output.WriteLine(JsonSerializer.Serialize(new { target = "csharp", coldMs, warmMs, decisions = 20 * cases.Length }));
        Assert.True(coldMs < budget["coldLoadMilliseconds"]!.GetValue<double>() && warmMs < budget["warmDecisionMeanMilliseconds"]!.GetValue<double>());
    }

    [Fact]
    public void Shared_document_selection_and_delivery_bounds()
    {
        var corpus = Read("conformance/corpus/sej/document-selection.v1.json");
        foreach (var vector in corpus["vectors"]!.AsArray())
        {
            var input = vector!["input"]!.DeepClone();
            foreach (var fixture in vector["documentFixtures"] as JsonObject ?? [])
                input[fixture.Key] = string.Concat(corpus["documents"]![fixture.Value!.GetValue<string>()]!.AsArray().Select(part =>
                    part is JsonValue ? part.GetValue<string>() : string.Concat(Enumerable.Repeat(part!["repeat"]!.GetValue<string>(), part["count"]!.GetValue<int>()))));
            JsonNode? Run()
            {
                var profile = Read("kernel/semantic-authority/consumer/sej-pure-profile.v1.json");
                foreach (var limit in vector["limits"] as JsonObject ?? []) profile["limits"]![limit.Key] = limit.Value!.DeepClone();
                var authority = vector["authority"] ?? Read("kernel/semantic-authority/consumer/kernel-acceptance.sej.v1.json");
                return new SemanticTransformationProgram(authority, profile).Execute(vector["entry"]!.GetValue<string>(), input);
            }
            if (vector["refused"] is not null)
            {
                var error = Assert.Throws<SemanticTransformationRefusalException>(() => Run());
                Assert.True(error.Code == vector["refused"]!.GetValue<string>(), vector["id"] + ": " + error.Code);
            }
            else Assert.True(SemanticTransformationEngine.CanonicalJson(Run()) == SemanticTransformationEngine.CanonicalJson(vector["expected"]), vector["id"]!.ToString());
            if (vector["authority"] is null && vector["limits"] is null)
            {
                JsonNode? Host() => JsonSerializer.SerializeToNode(KernelAcceptance.EvaluateDelivery(input["invocation"]!.AsObject(),
                    input["exitCode"]!.GetValue<int>(), input["standardOutput"]!.GetValue<string>()), new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (vector["refused"] is not null) Assert.Equal(vector["refused"]!.GetValue<string>(), Assert.Throws<KernelInstallException>(() => Host()).Code);
                else Assert.True(SemanticTransformationEngine.CanonicalJson(Host()) == SemanticTransformationEngine.CanonicalJson(vector["expected"]), vector["id"]!.ToString());
            }
        }
    }
}
