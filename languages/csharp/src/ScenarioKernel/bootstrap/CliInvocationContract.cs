using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The CLI invocation contract is declared authority, resolved from its retained
/// row through the same declared <c>provider-authority</c> read the operation
/// vocabulary uses. The contract carries the delivery's type and members, the
/// request, delivery observation and operation shapes as admitted JSON Schemas,
/// the operation resolution as a declared expression, and the vocabularies the
/// carrier applies; this class holds no vocabulary of its own. A new value or
/// shape is a contract edit, never a language change. The schema engine and the
/// transformation engine are the native mechanics.
/// </summary>
public static class CliInvocationContract
{
    public const string AuthorityId = "sda-kernel-cli-invocation-contract.v1";
    public const string ReadId = "provider-authority";

    private static readonly string[] RequiredMembers =
    [
        "deliveryType", "deliveryMembers", "requestSchemaId", "requestSchema",
        "operationSchemaId", "operationSchema", "resolution",
        "operationsAuthorityId", "requestFields", "inputTypes", "observationAltitudes",
        "defaultObservationAltitudes", "traceObservationAltitudes", "formatStyles", "identityPatterns"
    ];

    private static readonly string[] RequiredArrays =
    [
        "deliveryMembers", "requestFields", "inputTypes", "observationAltitudes",
        "defaultObservationAltitudes", "traceObservationAltitudes", "formatStyles"
    ];

    // One validator per distinct declared schema, for the life of the process.
    private static readonly ConcurrentDictionary<string, JsonSchemaContractValidator> Validators = new(StringComparer.Ordinal);

    /// <summary>The declared contract, once per generation and pin through the envelope's declarations.</summary>
    public static Task<JsonObject> ReadAsync(DataAccess dataAccess) =>
        dataAccess.Declarations.ResolveAsync(
            new JsonObject { ["read"] = "cli-invocation-contract", ["authorityId"] = AuthorityId },
            () => ReadDeclaredAsync(dataAccess),
            contract => Document((JsonObject)contract.DeepClone()));

    private static async Task<JsonObject> ReadDeclaredAsync(DataAccess dataAccess)
    {
        var result = await dataAccess.ReadAsync(ReadId, new JsonObject { ["authorityId"] = AuthorityId },
            new JsonObject { ["retainObjects"] = false, ["rowLimit"] = 10 });
        var record = (result["recordsets"] as JsonArray)?[0]?[0] as JsonObject
            ?? throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_NOT_DECLARED:" + AuthorityId);
        JsonNode? document;
        try { document = JsonNode.Parse(Encoding.UTF8.GetString(DataAccessAuthority.ContentBytes(record["content_bytes"]))); }
        catch (JsonException) { throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:" + AuthorityId); }
        return Document(document);
    }

    /// <summary>The admitted contract document: every member the carrier applies is declared.</summary>
    public static JsonObject Document(JsonNode? authority)
    {
        if (authority is not JsonObject contract)
            throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_NOT_DECLARED:" + AuthorityId);
        foreach (var member in RequiredMembers)
            if (contract[member] is null) throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:" + member);
        foreach (var member in RequiredArrays)
            if (contract[member] is not JsonArray { Count: > 0 })
                throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:" + member);
        foreach (var member in new[] { "requestSchema", "operationSchema", "identityPatterns" })
            if (contract[member] is not JsonObject { Count: > 0 })
                throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:" + member);
        if (contract["transport"] is not JsonObject transport || transport["envelopeIdSchema"] is not JsonObject
            || new[] { "deliveryType", "observationMember", "envelopeIdMember" }.Any(member =>
                transport[member] is not JsonValue value || !value.TryGetValue<string>(out _)))
            throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:transport");
        if (contract["resolution"]?["resolveOperation"] is not JsonObject || contract["resolution"]?["admitRequest"] is not JsonObject)
            throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:resolution");
        if (contract["observationTelemetry"] is not JsonObject telemetry
            || telemetry["operation"] is not JsonValue operation || !operation.TryGetValue<string>(out _)
            || telemetry["request"] is not JsonObject)
            throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:observationTelemetry");
        return contract;
    }

    /// <summary>The delivery's type and members are the contract's.</summary>
    public static bool IsDeclaredDelivery(JsonNode? envelope, JsonObject contract) =>
        envelope is JsonObject closed
        && closed["deliveryType"] is JsonValue type && type.TryGetValue<string>(out var declared)
        && declared == contract["deliveryType"]!.GetValue<string>()
        && closed.All(member => Contains(contract["deliveryMembers"], member.Key));

    /// <summary>A request outside the contract's admitted request schema is rejected.</summary>
    public static void AdmitRequest(JsonNode? request, JsonObject contract)
    {
        if (!Admits(contract["requestSchema"]!.AsObject(), request))
            throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
    }

    /// <summary>The delivery's observation member is admitted against the contract's delivery observation schema.</summary>
    public static void AdmitDeliveryObservation(JsonNode? member, JsonObject contract)
    {
        if (contract["deliveryObservationSchema"] is not JsonObject schema)
            throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:deliveryObservationSchema");
        if (!Admits(schema, member)) throw new DatabaseCommandRejectedException("DELIVERY_PROTOCOL_REJECTED");
    }

    /// <summary>The operation vocabulary is shape-checked against the contract's operation schema before any row is consulted.</summary>
    public static void AdmitCommandOperations(JsonObject commandOperations, JsonObject contract)
    {
        if (!Admits(contract["operationSchema"]!.AsObject(), commandOperations))
            throw new InvalidOperationException("COMMAND_OPERATIONS_AUTHORITY_MALFORMED");
    }

    /// <summary>
    /// The declared operation resolution: the contract's expression selects the
    /// operation entry for the requested (object, verb) from the declared
    /// vocabulary. The selection is data; the transformation engine is the only
    /// interpreter. Returns the entry's key and row, or null.
    /// </summary>
    public static JsonObject? ResolveOperation(JsonObject commandOperations, JsonNode? request, JsonObject contract)
    {
        if (contract["resolution"]?["resolveOperation"] is not JsonObject expression)
            throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_NOT_DECLARED:resolution");
        var found = new SemanticTransformationEngine().TransformInScope(expression, new Dictionary<string, JsonNode?>
        {
            ["operations"] = commandOperations["operations"]?.DeepClone() ?? new JsonObject(),
            ["request"] = request is JsonObject ? request.DeepClone() : null
        });
        return found as JsonObject;
    }

    /// <summary>The declared input types the entry admits.</summary>
    public static bool InputTypeOffered(string value, JsonObject contract) => Contains(contract["inputTypes"], value);

    /// <summary>Declared altitudes only, each named once.</summary>
    public static bool ObservationAltitudesOffered(JsonArray altitudes, JsonObject contract) =>
        altitudes.All(altitude => altitude is JsonValue text && text.TryGetValue<string>(out var name)
            && Contains(contract["observationAltitudes"], name));

    /// <summary>
    /// The declared identity expression for an addressed object. An object the
    /// contract does not name is admitted by the declared capability expression.
    /// </summary>
    public static System.Text.RegularExpressions.Regex Identity(JsonObject contract, string? objectName)
    {
        var patterns = contract["identityPatterns"]!.AsObject();
        var pattern = (objectName is null ? null : patterns[objectName]) ?? patterns["capability"];
        return new System.Text.RegularExpressions.Regex(pattern?.GetValue<string>()
            ?? throw new InvalidOperationException("CLI_INVOCATION_CONTRACT_MALFORMED:identityPatterns"));
    }

    /// <summary>
    /// Whether the declared identity expression for an addressed object admits a
    /// value: the entry's subject admission, as a JSON answer. Only a string is an
    /// identity, and the expression must match all of it.
    /// </summary>
    public static bool IdentityAdmitted(JsonObject contract, string? objectName, JsonNode? value) =>
        value is JsonValue text && text.TryGetValue<string>(out var identity)
        && Identity(contract, objectName).Match(identity) is { Success: true, Index: 0 } match
        && match.Length == identity.Length;

    /// <summary>
    /// The declared request admission: the contract's expression yields the
    /// refusal code of the first rule the request breaks, or null. The rules are
    /// data; the transformation engine is the only interpreter.
    /// </summary>
    public static string? RequestRefusal(JsonObject envelope, JsonObject request, JsonObject spec, JsonObject commandOperations, JsonObject contract)
    {
        var refusal = new SemanticTransformationEngine().TransformInScope(contract["resolution"]!["admitRequest"]!.AsObject(),
            new Dictionary<string, JsonNode?>
            {
                ["request"] = request.DeepClone(),
                ["spec"] = spec.DeepClone(),
                ["vocabulary"] = commandOperations.DeepClone(),
                ["contract"] = contract.DeepClone(),
                ["operation"] = envelope["operation"] is JsonValue operation && operation.TryGetValue<string>(out var name)
                    ? JsonValue.Create(name) : null
            });
        return refusal is JsonValue code && code.TryGetValue<string>(out var text) ? text : null;
    }

    /// <summary>The delivery the carrier sends to resolve the declared observation telemetry.</summary>
    public static JsonObject TelemetryEnvelope(JsonObject contract) => new()
    {
        ["deliveryType"] = contract["deliveryType"]!.DeepClone(),
        ["operation"] = contract["observationTelemetry"]!["operation"]!.DeepClone(),
        ["request"] = contract["observationTelemetry"]!["request"]!.DeepClone()
    };

    /// <summary>The contract's document rendering styles.</summary>
    public static bool IsFormatStyle(string format, JsonObject contract) => Contains(contract["formatStyles"], format);

    private static bool Contains(JsonNode? values, string value) =>
        values is JsonArray array && array.Any(item => item is JsonValue text && text.TryGetValue<string>(out var declared) && declared == value);

    private static bool Admits(JsonObject schema, JsonNode? value)
    {
        var text = schema.ToJsonString();
        var validator = Validators.GetOrAdd(text, static declared =>
        {
            using var document = JsonDocument.Parse(declared);
            return new JsonSchemaContractValidator(new KernelSchemaRegistry([KeyValuePair.Create("declared", document)]));
        });
        try
        {
            validator.AdmitAsync(new ContractReference("declared"), JsonSerializer.SerializeToElement(value))
                .AsTask().GetAwaiter().GetResult();
            return true;
        }
        catch (global::ScenarioKernel.Execution.ContractAdmissionException) { return false; }
    }
}
