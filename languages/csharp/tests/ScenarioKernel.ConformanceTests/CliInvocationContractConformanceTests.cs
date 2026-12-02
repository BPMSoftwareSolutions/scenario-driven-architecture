using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The CLI invocation contract: what no suite holds yet. Carrier admission,
/// offered input types and altitudes, and the edited-contract vectors are
/// conformance suites (conformance/suites/cli-*.v1.json); the contract is a
/// manifest source held to its own schema. What remains: cross-member
/// agreement, the transport ground, and the identity patterns.
/// </summary>
public sealed class CliInvocationContractConformanceTests
{
    private static readonly Lazy<JsonObject> Corpus = new(() => Read("conformance/corpus/kernel/cli-invocation-contract.v1.json"));

    private static JsonObject Read(string path) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot, path)))!.AsObject();

    private static JsonObject Contract() => Read(Corpus.Value["authorities"]!["contractRef"]!.GetValue<string>());

    [Fact]
    public void The_corpus_and_the_admitted_contract_agree()
    {
        var contract = Contract();
        Assert.Equal(Read("kernel/schemas/cli-invocation-request.v1.schema.json")["$id"]!.GetValue<string>(),
            contract["requestSchemaId"]!.GetValue<string>());
        Assert.Equal(contract["requestSchema"]!["properties"]!.AsObject().Select(member => member.Key),
            contract["requestFields"]!.AsArray().Select(field => field!.GetValue<string>()));
    }

    [Fact]
    public void The_transport_ground_is_the_declared_contract_s()
    {
        // What the transport reads before any declared read is the contract's
        // transport member, value for value.
        var contract = Contract();
        var transport = contract["transport"]!.AsObject();
        Assert.Equal(DeliveryTransport.DeliveryType, contract["deliveryType"]!.GetValue<string>());
        Assert.Equal(DeliveryTransport.DeliveryType, transport["deliveryType"]!.GetValue<string>());
        Assert.Equal(DeliveryTransport.ObservationMember, transport["observationMember"]!.GetValue<string>());
        Assert.Equal(DeliveryTransport.EnvelopeIdMember, transport["envelopeIdMember"]!.GetValue<string>());
        Assert.Equal(DeliveryTransport.EnvelopeIdPattern, transport["envelopeIdSchema"]!["pattern"]!.GetValue<string>());
        var members = contract["deliveryMembers"]!.AsArray().Select(member => member!.GetValue<string>()).ToList();
        Assert.Contains(DeliveryTransport.ObservationMember, members);
        Assert.Contains(DeliveryTransport.EnvelopeIdMember, members);
    }

    [Fact]
    public void Declared_identity_vectors()
    {
        var contract = Contract();
        foreach (var vector in Corpus.Value["vocabularyVectors"]!.AsArray().OfType<JsonObject>())
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var expect = vector["expect"]!.GetValue<string>();
            if (vector["identity"] is JsonObject identity)
                Assert.True(CliInvocationContract.Identity(contract, identity["object"]!.GetValue<string>())
                    .IsMatch(identity["value"]!.GetValue<string>()) == (expect == "ADMITTED"), id);
        }
    }
}
