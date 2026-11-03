using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Bootstrap;
using ScenarioKernel.Contracts;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The shared CLI invocation contract corpus
/// (conformance/corpus/kernel/cli-invocation-contract.v1.json), as every target
/// replays it. The contract document is read from its admitted home; the
/// operation rows are the corpus fixture. The carrier's admission and the
/// entry's vocabularies are the contract's, never a table in this kernel.
/// </summary>
public sealed class CliInvocationContractConformanceTests
{
    private static readonly Lazy<JsonObject> Corpus = new(() => Read("conformance/corpus/kernel/cli-invocation-contract.v1.json"));

    private static JsonObject Read(string path) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot, path)))!.AsObject();

    private static JsonObject Contract() => Read(Corpus.Value["authorities"]!["contractRef"]!.GetValue<string>());

    private static JsonObject Operations() => (JsonObject)Corpus.Value["authorities"]!["operations"]!.DeepClone();

    [Fact]
    public void The_corpus_and_the_admitted_contract_agree()
    {
        var contract = Contract();
        Assert.Equal("kernel-cli-invocation-contract-conformance.v1", Corpus.Value["conformanceType"]!.GetValue<string>());
        Assert.Equal("cli-invocation-contract.v1", contract["contractType"]!.GetValue<string>());
        Assert.Equal(Read("kernel/schemas/cli-invocation-request.v1.schema.json")["$id"]!.GetValue<string>(),
            contract["requestSchemaId"]!.GetValue<string>());
        Assert.Equal(contract["requestSchema"]!["properties"]!.AsObject().Select(member => member.Key),
            contract["requestFields"]!.AsArray().Select(field => field!.GetValue<string>()));
        // The contract is admitted by its own schema.
        using var schema = JsonDocument.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, "kernel", "schemas", "cli-invocation-contract.v1.schema.json")));
        new JsonSchemaContractValidator(new KernelSchemaRegistry([KeyValuePair.Create("contract", schema)]))
            .AdmitAsync(new ContractReference("contract"), JsonSerializer.SerializeToElement(contract)).AsTask().GetAwaiter().GetResult();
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
    public void Carrier_admission_vectors()
    {
        var contract = Contract();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray().OfType<JsonObject>())
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var envelope = vector["envelope"]?.DeepClone() ?? new JsonObject
            {
                ["deliveryType"] = contract["deliveryType"]!.DeepClone(),
                ["operation"] = vector["operation"]?.DeepClone(),
                ["request"] = vector["request"]?.DeepClone()
            };
            if (vector["expect"]!["admission"]?.GetValue<string>() == "ADMITTED")
            {
                var admitted = CommandCarrier.Validate(envelope, Operations(), contract);
                Assert.True(admitted["object"]!.GetValue<string>() == vector["request"]!["object"]!.GetValue<string>(), id);
                Assert.True(admitted["verb"]!.GetValue<string>() == vector["request"]!["verb"]!.GetValue<string>(), id);
            }
            else
            {
                var refused = Record.Exception(() => CommandCarrier.Validate(envelope, Operations(), contract));
                Assert.True(refused?.Message == vector["expect"]!["refusal"]!.GetValue<string>(), $"{id}: {refused?.Message}");
            }
        }
    }

    [Fact]
    public void Declared_vocabulary_vectors()
    {
        var contract = Contract();
        foreach (var vector in Corpus.Value["vocabularyVectors"]!.AsArray().OfType<JsonObject>())
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var expect = vector["expect"]!.GetValue<string>();
            if (vector["inputType"] is JsonValue inputType)
                Assert.True(CliInvocationContract.InputTypeOffered(inputType.GetValue<string>(), contract) == (expect == "OFFERED"), id);
            if (vector["observationAltitudes"] is JsonArray altitudes)
                Assert.True(CliInvocationContract.ObservationAltitudesOffered(altitudes, contract) == (expect == "OFFERED"), id);
            if (vector["identity"] is JsonObject identity)
                Assert.True(CliInvocationContract.Identity(contract, identity["object"]!.GetValue<string>())
                    .IsMatch(identity["value"]!.GetValue<string>()) == (expect == "ADMITTED"), id);
        }
    }

    [Fact]
    public void A_vocabulary_change_is_a_contract_edit_never_a_language_change()
    {
        // The delivery's members, the request's fields and the entry's input
        // types follow the declared contract: an edit there is admitted here.
        var contract = Contract();
        contract["deliveryMembers"]!.AsArray().Add("conformanceFrame");
        contract["requestSchema"]!["properties"]!.AsObject()["conformanceField"] = new JsonObject { ["type"] = "string" };
        contract["inputTypes"]!.AsArray().Add("conformance-type");
        var envelope = new JsonObject
        {
            ["deliveryType"] = contract["deliveryType"]!.DeepClone(),
            ["operation"] = "find",
            ["conformanceFrame"] = "declared",
            ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "find", ["query"] = "hello", ["conformanceField"] = "declared" }
        };

        Assert.Equal("find", CommandCarrier.Validate(envelope, Operations(), contract)["verb"]!.GetValue<string>());
        Assert.True(CliInvocationContract.InputTypeOffered("conformance-type", contract));
        Assert.Equal("DELIVERY_PROTOCOL_REJECTED",
            Record.Exception(() => CommandCarrier.Validate(envelope, Operations(), Contract()))?.Message);
    }
}
