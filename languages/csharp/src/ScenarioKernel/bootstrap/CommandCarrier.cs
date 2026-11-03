using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

public sealed class DatabaseCommandRejectedException : InvalidOperationException
{
    public DatabaseCommandRejectedException(string code) : base(code) { }
}

/// <summary>
/// The kernel carrier's declared operation vocabulary and command execution.
/// The verbs, the entity each addresses, the input contract, the reader
/// capability and the presentation options are one admitted authority document;
/// this class holds no operation table of its own. A new operation is a row
/// there, not a dispatch rule here.
/// </summary>
public static class CommandCarrier
{
    // The kernel carrier's declared operation vocabulary is one admitted
    // authority row in the database; this class holds no operation table of its
    // own. A new operation is a row there, not a dispatch rule here. The
    // authority is resolved at runtime through the kernel's declared
    // `provider-authority` read, which serves the exact retained row content.
    public const string CommandOperationsAuthorityId = "sda-kernel-command-operations.v1";
    public const string CommandOperationsReadId = "provider-authority";

    private static readonly string[] RequestFields =
    [
        "object", "verb", "subject", "namespace", "input", "inputType", "query",
        "as", "scenario", "format", "display", "observationAltitudes", "trustedContext"
    ];

    // The vocabulary is a declaration like any other: a resident kernel reads
    // it once per generation and pin, through the envelope's declaration cache.
    public static Task<JsonObject> ReadOperationsAsync(DataAccess dataAccess, CancellationToken cancellationToken = default) =>
        dataAccess.Declarations.ResolveAsync(
            new JsonObject { ["read"] = "command-operations", ["authorityId"] = CommandOperationsAuthorityId },
            () => ReadDeclaredOperationsAsync(dataAccess),
            operations => (JsonObject)operations.DeepClone());

    private static async Task<JsonObject> ReadDeclaredOperationsAsync(DataAccess dataAccess)
    {
        var result = await dataAccess.ReadAsync(
            CommandOperationsReadId,
            new JsonObject { ["authorityId"] = CommandOperationsAuthorityId },
            new JsonObject { ["retainObjects"] = false, ["rowLimit"] = 10 });
        var record = (result["recordsets"] as JsonArray)?[0]?[0] as JsonObject
            ?? throw new InvalidOperationException("COMMAND_OPERATIONS_AUTHORITY_NOT_DECLARED:" + CommandOperationsAuthorityId);
        JsonObject document;
        try
        {
            document = JsonNode.Parse(Encoding.UTF8.GetString(
                DataAccessAuthority.ContentBytes(record["content_bytes"]))) as JsonObject
                ?? throw new InvalidOperationException("COMMAND_OPERATIONS_AUTHORITY_MALFORMED:" + CommandOperationsAuthorityId);
        }
        catch (System.Text.Json.JsonException)
        {
            throw new InvalidOperationException("COMMAND_OPERATIONS_AUTHORITY_MALFORMED:" + CommandOperationsAuthorityId);
        }
        if (document["operations"] is not JsonObject operations || operations.Count == 0)
            throw new InvalidOperationException("COMMAND_OPERATIONS_AUTHORITY_MALFORMED:" + CommandOperationsAuthorityId);
        return new JsonObject
        {
            ["operations"] = operations.DeepClone(),
            ["defaultView"] = document["defaultView"]?.GetValue<string>() ?? "meaning",
            ["defaultFormat"] = document["defaultFormat"]?.GetValue<string>() ?? "text"
        };
    }

    private static bool Present(JsonNode? value) => value is JsonValue text
        && text.TryGetValue<string>(out var content) && content.Length > 0;

    private static bool IsTrue(JsonNode? value) => value is JsonValue flag
        && flag.TryGetValue<bool>(out var content) && content;

    // A declared format may be a list (the reading restricts the presentation) or
    // `true` (any named format the carrier offers is admitted). The declared
    // authority uses the boolean form for the observation's circuit view; a
    // carrier that only honors the list form collapses a declared command.
    private static bool OffersAnyFormat(JsonObject spec) => spec["formats"] is JsonArray || IsTrue(spec["formats"]);

    /// <summary>
    /// The declared spec for a request, resolved by the pair (object, verb): a
    /// row may be keyed object-qualified while carrying the entity verb the
    /// request uses; a row without a verb member is its own verb.
    /// </summary>
    private static JsonObject? DeclaredOperation(JsonObject commandOperations, JsonObject? request)
    {
        if (request is null) return null;
        if (commandOperations["operations"] is not JsonObject operations) return null;
        var objectName = request["object"]?.GetValue<string>();
        var verb = request["verb"]?.GetValue<string>();
        foreach (var member in operations)
        {
            if (member.Value is not JsonObject candidate) continue;
            if (candidate["object"]?.GetValue<string>() != objectName) continue;
            if ((candidate["verb"]?.GetValue<string>() ?? member.Key) != verb) continue;
            return candidate;
        }
        return null;
    }

    /// <summary>
    /// The declared operation a closed envelope names: the (object, verb) pair
    /// when the request carries it, otherwise the retained capability operation
    /// keyed by its own operation name.
    /// </summary>
    private static JsonObject? ResolveOperation(JsonObject commandOperations, string? operation, JsonObject? request) =>
        DeclaredOperation(commandOperations, request)
        ?? (operation is not null && commandOperations["operations"] is JsonObject operations
            && operations[operation] is JsonObject direct ? direct : null);

    /// <summary>
    /// The declared reader for the selected view. A view entry may name its
    /// reader directly or declare it with the input projection that view fixes.
    /// </summary>
    private static string? DeclaredReader(JsonObject spec, string? view)
    {
        if (view is not null && spec["readers"] is JsonObject readers)
        {
            var entry = readers[view];
            if (entry is JsonValue scalar && scalar.TryGetValue<string>(out var reader)) return reader;
            if (entry is JsonObject declared) return declared["reader"]?.GetValue<string>();
        }
        return spec["reader"]?.GetValue<string>();
    }

    private static void ApplyInputProjection(JsonObject target, JsonNode? projection)
    {
        if (projection is not JsonObject members) return;
        foreach (var (member, value) in members) target[member] = value?.DeepClone();
    }

    private static JsonObject BuildExecutedTestimonyRequest(
        string contractId, JsonNode subject, string? scenarioId, JsonObject? testimony, JsonObject? plan)
    {
        var plannedCells = new JsonArray();
        if (plan?["cells"] is JsonArray cells)
        {
            foreach (var cell in cells.OfType<JsonObject>())
            {
                plannedCells.Add(new JsonObject
                {
                    ["cellId"] = cell["cellId"]?.DeepClone(),
                    ["parentCellId"] = cell["parentCellId"]?.DeepClone(),
                    ["altitude"] = cell["altitude"]?.DeepClone()
                });
            }
        }
        var payload = new JsonObject
        {
            ["capabilityId"] = subject.DeepClone(),
            ["cellTestimony"] = testimony?["cellTestimony"]?.DeepClone() ?? new JsonArray(),
            ["edgeTestimony"] = testimony?["edgeTestimony"]?.DeepClone() ?? new JsonArray(),
            ["plannedCells"] = plannedCells
        };
        if (scenarioId is not null) payload["scenarioId"] = scenarioId;
        return new JsonObject { ["contractId"] = contractId, ["payload"] = payload };
    }

    public static JsonObject Validate(JsonNode? envelope, JsonObject commandOperations)
    {
        if (commandOperations["operations"] is not JsonObject operations)
            throw new DatabaseCommandRejectedException("COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED");
        if (envelope is not JsonObject closed
            || closed["deliveryType"]?.GetValue<string>() != "sfx-command-delivery.v1"
            || closed.Any(member => member.Key is not ("deliveryType" or "operation" or "request" or DeliveryObservation.Member))
            || closed.TryGetPropertyValue(DeliveryObservation.Member, out var observation)
                && !DeliveryObservation.IsWellFormed(observation))
            throw new DatabaseCommandRejectedException("DELIVERY_PROTOCOL_REJECTED");
        var request = closed["request"] as JsonObject;
        var operation = closed["operation"]?.GetValue<string>();
        var spec = ResolveOperation(commandOperations, operation, request);
        // An operation row declares its verb; a row without a verb member is its
        // own verb (the retained capability operations). The operation key may
        // therefore be object-qualified while the request carries the verb.
        var declaredVerb = spec?["verb"]?.GetValue<string>() ?? operation;
        if (spec is null || request is null
            || request["object"]?.GetValue<string>() != spec["object"]?.GetValue<string>()
            || request["verb"]?.GetValue<string>() != declaredVerb)
            throw new DatabaseCommandRejectedException("DATABASE_OPERATION_NOT_OFFERED");
        if (request.Any(member => !RequestFields.Contains(member.Key)))
            throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        var subject = spec["subject"]?.GetValue<bool>() == true;
        if (subject != request.ContainsKey("subject") || (subject && !Present(request["subject"])))
            throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        if (!subject && request["subject"] is not null)
            throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        var needsQuery = spec["query"]?.GetValue<bool>() == true;
        if (needsQuery != request.ContainsKey("query") || (needsQuery && !Present(request["query"])))
            throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        if (request.ContainsKey("namespace") && !Present(request["namespace"]))
            throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        // An option the declared operation does not offer is exactly that: not
        // applicable. Only a malformed value for an offered option is an
        // envelope rejection.
        if (request.ContainsKey("scenario"))
        {
            if (spec["scenario"]?.GetValue<bool>() != true)
                throw new DatabaseCommandRejectedException("OPTION_NOT_APPLICABLE");
            if (!Present(request["scenario"]))
                throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        }
        if (request.ContainsKey("as"))
        {
            if (spec["views"] is not JsonArray)
                throw new DatabaseCommandRejectedException("OPTION_NOT_APPLICABLE");
            if (!Present(request["as"]))
                throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        }
        if (request.ContainsKey("display") && spec["display"]?.GetValue<bool>() != true)
            throw new DatabaseCommandRejectedException("OPTION_NOT_APPLICABLE");
        if (request.ContainsKey("inputType") && spec["inputType"]?.GetValue<bool>() != true)
            throw new DatabaseCommandRejectedException("OPTION_NOT_APPLICABLE");
        if (request.ContainsKey("observationAltitudes") && spec["observationAltitudes"]?.GetValue<bool>() != true)
            throw new DatabaseCommandRejectedException("OPTION_NOT_APPLICABLE");
        if (request.ContainsKey("format"))
        {
            if (!OffersAnyFormat(spec))
                throw new DatabaseCommandRejectedException("OPTION_NOT_APPLICABLE");
            if (!Present(request["format"]))
                throw new DatabaseCommandRejectedException("DATABASE_COMMAND_REJECTED");
        }
        if (spec["views"] is JsonArray views && request["as"] is not null
            && !views.Any(view => view?.GetValue<string>() == request["as"]!.GetValue<string>()))
            throw new DatabaseCommandRejectedException("CAPABILITY_VIEW_NOT_OFFERED");
        if (spec["formats"] is JsonArray formats && request["format"] is not null
            && !formats.Any(format => format?.GetValue<string>() == request["format"]!.GetValue<string>()))
            throw new DatabaseCommandRejectedException("CAPABILITY_FORMAT_NOT_OFFERED");
        // A declared `formats: true` admits the declared document's rendering
        // styles and any presentation the declared operation vocabulary offers
        // (an operation that declares a reader). Any other name is refused with
        // the declared format code rather than rendering another document.
        if (IsTrue(spec["formats"]) && request["format"] is not null)
        {
            var named = request["format"]!.GetValue<string>();
            if (!DisplayOutput.IsDeclaredFormat(named) && ResolveNamedPresentationOperation(commandOperations, named) is null)
                throw new DatabaseCommandRejectedException("CAPABILITY_FORMAT_NOT_OFFERED");
        }
        // Only the narrated view is formatted. A retained circuit is delivered as
        // the publication retains it, so a format there is refused rather than ignored.
        if (spec["formats"] is JsonArray && request["format"] is not null
            && (request["as"]?.GetValue<string>() ?? commandOperations["defaultView"]?.GetValue<string>()) != "meaning")
            throw new DatabaseCommandRejectedException("CAPABILITY_FORMAT_NOT_OFFERED");
        if (spec["input"]?.GetValue<string>() == "required" && !request.ContainsKey("input"))
            throw new DatabaseCommandRejectedException("CAPABILITY_INPUT_REQUIRED");
        if (spec["input"]?.GetValue<string>() == "rejected" && request.ContainsKey("input"))
            throw new DatabaseCommandRejectedException(
                operation == "prepare" ? "PREPARATION_INPUT_NOT_OFFERED" : "OPERATION_INPUT_NOT_OFFERED");
        return (JsonObject)request.DeepClone();
    }

    public static async Task<JsonObject> ExecuteDatabaseCommandAsync(
        JsonObject envelope,
        string sdaRoot,
        DataAccess dataAccess,
        ReadSessionEvidence sessionEvidence,
        IReadSession readQuery,
        JsonObject? commandOperations = null,
        Action<JsonObject>? onObservation = null,
        CancellationToken cancellationToken = default,
        string? credentialStoreRealizationId = null,
        JsonObject? outputContext = null,
        Action<JsonObject>? onPresentation = null,
        IReadOnlyDictionary<string, string>? vaultLocatorBindings = null,
        DeclaredChangeExecution? executeDeclaredChange = null,
        string? providerAuthorityPath = null)
    {
        var authority = commandOperations ?? await ReadOperationsAsync(dataAccess, cancellationToken);
        var request = Validate(envelope, authority);
        var spec = ResolveOperation(authority, envelope["operation"]?.GetValue<string>(), request)
            ?? throw new DatabaseCommandRejectedException("DATABASE_OPERATION_NOT_OFFERED");
        // The operation's declared execution class selects the carrier mechanism:
        // an invocation executes the selected capability, a declared read serves
        // the operation's declared reader. No verb names a mechanism here.
        var execution = spec["execution"]?.GetValue<string>() ?? "declared-read";
        if (execution == "invocation")
        {
            var timings = new JsonObject { ["unit"] = "milliseconds", ["queries"] = new JsonObject() };
            JsonObject? observedPlan = null;
            // A declared format presentation reads the invocation's own captured
            // plan and testimony; an operation that declares no formats offers no
            // presentation and its invocation needs no captured plan.
            var capturesPlan = spec["formats"] is not null;
            // The operation row may declare a stop: the carrier returns the
            // running state once it carries the declared member, and the
            // invocation stops there (the declared compile-only verb stops at
            // the compiled plan before any dispatch). The stop is declared
            // data, never a request member or a flag.
            var stopWhenStateMember = spec["stopWhen"] is JsonObject stopWhen
                ? stopWhen["stateMember"]?.GetValue<string>()
                : null;
            var result = await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
                request, readQuery, sessionEvidence, dataAccess, sdaRoot, timings, onObservation, cancellationToken,
                credentialStoreRealizationId,
                onPlan: capturesPlan ? graph => observedPlan ??= (JsonObject)graph.DeepClone() : null,
                stopWhenStateMember: stopWhenStateMember,
                outputContext: outputContext,
                onPresentation: onPresentation, vaultLocatorBindings: vaultLocatorBindings,
                executeDeclaredChange: executeDeclaredChange, providerAuthorityPath: providerAuthorityPath);
            if (capturesPlan && request["format"] is not null)
                return await ApplyObservationPresentationAsync(
                    request, authority, result, observedPlan, sdaRoot, dataAccess, sessionEvidence, readQuery,
                    cancellationToken, credentialStoreRealizationId, vaultLocatorBindings, executeDeclaredChange,
                    providerAuthorityPath);
            return result;
        }
        return await ServeReaderOperationAsync(request, authority, sdaRoot, dataAccess, sessionEvidence, readQuery,
            cancellationToken, credentialStoreRealizationId, circuitTestimony: null, circuitPlan: null,
            vaultLocatorBindings: vaultLocatorBindings, executeDeclaredChange: executeDeclaredChange,
            providerAuthorityPath: providerAuthorityPath);
    }

    /// <summary>
    /// A named observation format selects a declared presentation of the executed
    /// invocation, resolved against the declared operation vocabulary: an
    /// operation that declares a reader is a presentation, and its declared
    /// reader is served over the observation's own captured plan and testimony,
    /// without re-executing the subject. The declared document rendering styles
    /// remain the declared document's rendering. A name the declared vocabulary
    /// does not offer fails with the declared format code; another document is
    /// never substituted for the declared one.
    /// </summary>
    private static async Task<JsonObject> ApplyObservationPresentationAsync(
        JsonObject request,
        JsonObject authority,
        JsonObject result,
        JsonObject? observedPlan,
        string sdaRoot,
        DataAccess dataAccess,
        ReadSessionEvidence sessionEvidence,
        IReadSession readQuery,
        CancellationToken cancellationToken,
        string? credentialStoreRealizationId,
        IReadOnlyDictionary<string, string>? vaultLocatorBindings,
        DeclaredChangeExecution? executeDeclaredChange,
        string? providerAuthorityPath = null)
    {
        var named = request["format"]!.GetValue<string>();
        if (ResolveNamedPresentationOperation(authority, named) is null)
        {
            if (DisplayOutput.IsDeclaredFormat(named)) return result;
            throw new DatabaseCommandRejectedException("CAPABILITY_FORMAT_NOT_OFFERED");
        }
        if (result["outcome"] is not JsonObject observation)
            throw new InvalidOperationException("OBSERVATION_OUTCOME_NOT_RESOLVED");
        var observationResult = observation["result"] as JsonObject;
        var presentationRequest = new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = named,
            ["subject"] = request["subject"]?.DeepClone()
        };
        if (request["namespace"] is not null)
            presentationRequest["namespace"] = request["namespace"]!.DeepClone();
        var served = await ServeReaderOperationAsync(presentationRequest, authority, sdaRoot, dataAccess,
            sessionEvidence, readQuery, cancellationToken, credentialStoreRealizationId,
            circuitTestimony: observationResult, circuitPlan: observedPlan, vaultLocatorBindings: vaultLocatorBindings,
            executeDeclaredChange: executeDeclaredChange, providerAuthorityPath: providerAuthorityPath);
        if (served["outcome"] is not JsonObject servedOutcome)
            throw new InvalidOperationException("DECLARED_PRESENTATION_NOT_SERVED:" + named);
        if (servedOutcome["display"] is not null)
            observation["display"] = servedOutcome["display"]!.DeepClone();
        // The declared presentation's own reading: the served reader's outcome
        // (the circuit view for the declared circuit presentation), alongside the
        // observation's own result rather than in place of it.
        if (servedOutcome["result"] is JsonObject servedResult)
            observation["circuitView"] = (servedResult["outcome"] ?? servedResult).DeepClone();
        return result;
    }

    private static string? ResolveNamedPresentationOperation(JsonObject commandOperations, string format)
    {
        if (commandOperations["operations"] is not JsonObject operations) return null;
        if (operations[format] is not JsonObject spec) return null;
        return spec["reader"]?.GetValue<string>() is { Length: > 0 } ? format : null;
    }

    private static async Task<JsonObject> ServeReaderOperationAsync(
        JsonObject request,
        JsonObject authority,
        string sdaRoot,
        DataAccess dataAccess,
        ReadSessionEvidence sessionEvidence,
        IReadSession readQuery,
        CancellationToken cancellationToken,
        string? credentialStoreRealizationId = null,
        JsonObject? circuitTestimony = null,
        JsonObject? circuitPlan = null,
        IReadOnlyDictionary<string, string>? vaultLocatorBindings = null,
        DeclaredChangeExecution? executeDeclaredChange = null,
        string? providerAuthorityPath = null)
    {
        var authoritiesFrom = dataAccess.AssembledAuthorities.Count;
        var verb = request["verb"]!.GetValue<string>();
        var spec = DeclaredOperation(authority, request)
            ?? throw new InvalidOperationException("DATABASE_OPERATION_NOT_OFFERED");
        var selectedScenarioId = request["scenario"]?.GetValue<string>();
        if (selectedScenarioId is null && request["input"] is JsonObject input)
            selectedScenarioId = input["scenarioId"]?.GetValue<string>();
        var selection = new JsonObject { ["capabilityId"] = request["subject"]?.DeepClone() };
        if (request["namespace"] is not null) selection["namespaceId"] = request["namespace"]!.DeepClone();
        if (selectedScenarioId is not null) selection["scenarioId"] = selectedScenarioId;
        var view = request["as"]?.GetValue<string>() ?? authority["defaultView"]?.GetValue<string>();
        var readerCapability = DeclaredReader(spec, view);
        if (readerCapability is null) throw new InvalidOperationException("CAPABILITY_READER_NOT_DECLARED:" + verb);
        var bundle = await AuthorityRead.ReadAuthorityAsync(
            dataAccess, new JsonObject { ["capabilityId"] = readerCapability },
            retainObjects: false, documents: false, cancellationToken: cancellationToken);
        var rootRows = (bundle.Authority["recordsets"] as JsonArray)?[0] as JsonArray;
        if (rootRows is null || rootRows.Count == 0 || rootRows[0] is not JsonObject selected)
            throw new InvalidOperationException("CAPABILITY_NOT_FOUND");
        // The declared request contract: a reader operation whose row declares a
        // request materializes that contract from its subject's execution (the
        // captured plan and testimony). An observation already executed its
        // subject, so the testimony it captured is served directly instead of
        // executing again. The carrier knows the declared builder, never the
        // operation's verb.
        JsonObject? readerRequest = null;
        if (spec["request"] is JsonObject declaredRequest)
        {
            var build = declaredRequest["build"]?.GetValue<string>();
            if (build != "executed-testimony")
                throw new InvalidOperationException("CAPABILITY_READER_REQUEST_NOT_RESOLVED:" + readerCapability);
            var contractId = declaredRequest["contractId"]?.GetValue<string>()
                ?? throw new InvalidOperationException("CAPABILITY_READER_REQUEST_CONTRACT_NOT_DECLARED:" + readerCapability);
            JsonObject? subjectPlan = circuitPlan;
            JsonObject? subjectOutcome = circuitTestimony;
            if (subjectOutcome is null)
            {
                var execution = declaredRequest["execution"] as JsonObject
                    ?? throw new InvalidOperationException("CAPABILITY_READER_REQUEST_EXECUTION_NOT_DECLARED:" + readerCapability);
                var subjectRequest = new JsonObject
                {
                    ["object"] = execution["object"]?.GetValue<string>(),
                    ["verb"] = execution["verb"]?.GetValue<string>(),
                    ["subject"] = request["subject"]!.DeepClone()
                };
                if (request["input"] is not null) subjectRequest["input"] = request["input"]!.DeepClone();
                if (request["inputType"] is not null) subjectRequest["inputType"] = request["inputType"]!.DeepClone();
                if (request["namespace"] is not null) subjectRequest["namespace"] = request["namespace"]!.DeepClone();
                if (selectedScenarioId is not null) subjectRequest["scenario"] = selectedScenarioId;
                // The trusted context stays its own member: a reader operation
                // that executes its subject under a context-bearing request
                // carries the context into that invocation, where the boot's
                // gate verifies it; it is never merged into the reader input.
                if (request["trustedContext"] is not null)
                    subjectRequest["trustedContext"] = request["trustedContext"]!.DeepClone();
                var subjectTimings = new JsonObject { ["unit"] = "milliseconds", ["queries"] = new JsonObject() };
                var subjectResult = await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
                    subjectRequest, readQuery, sessionEvidence, dataAccess, sdaRoot, subjectTimings,
                    onPlan: graph => subjectPlan = (JsonObject)graph.DeepClone(),
                    cancellationToken: cancellationToken, credentialStoreRealizationId: credentialStoreRealizationId,
                    vaultLocatorBindings: vaultLocatorBindings, providerAuthorityPath: providerAuthorityPath);
                subjectOutcome = subjectResult["outcome"]?["result"] as JsonObject;
            }
            readerRequest = BuildExecutedTestimonyRequest(
                contractId, request["subject"]!, selectedScenarioId, subjectOutcome, subjectPlan);
        }
        JsonObject readerInput;
        if (readerRequest is not null) readerInput = readerRequest;
        else
        {
            readerInput = new JsonObject();
            if (request["subject"] is not null)
            {
                // The reader's declared request names the subject by its own
                // entity, declared on the operation row.
                var subjectField = spec["subjectField"]?.GetValue<string>();
                if (string.IsNullOrEmpty(subjectField))
                    throw new InvalidOperationException("CAPABILITY_READER_SUBJECT_FIELD_NOT_DECLARED:" + verb);
                readerInput[subjectField!] = request["subject"]!.DeepClone();
            }
            if (request["query"] is not null) readerInput["query"] = request["query"]!.DeepClone();
            if (selection["namespaceId"] is not null) readerInput["namespaceId"] = selection["namespaceId"]!.DeepClone();
            if (selectedScenarioId is not null) readerInput["scenarioId"] = selectedScenarioId;
            // A declared reader operation may carry the canonical command input
            // (for example the authored change document of provider set); it is
            // passed through under the read's own input member.
            if (request["input"] is not null) readerInput["input"] = request["input"]!.DeepClone();
            if (request["input"] is JsonObject declaredInput && declaredInput["viewId"] is JsonValue viewId)
                readerInput["viewId"] = viewId.DeepClone();
            // The operation's declared reader-input projection fixes the members
            // the declared read expects (for example the retained publication's
            // `operation`); a view entry may declare its own projection.
            ApplyInputProjection(readerInput, spec["readerInputProjection"]);
            if (view is not null && spec["viewInputProjection"] is JsonObject viewProjections
                && viewProjections[view] is JsonObject viewProjection)
                ApplyInputProjection(readerInput, viewProjection);
        }
        var graphSource = (JsonObject)bundle.GraphSource.DeepClone();
        graphSource["input"] = readerInput;
        // A reader operation executes its declared read under the same host
        // bindings the invocation path adopts: the pinned read session's query
        // seam and the boot's non-secret roots. Without it the declared read's
        // SQL port has no executor and the read cannot dispatch.
        var hostBindings = new KernelHostBindings
        {
            Metadata = new JsonObject { ["sdaRoot"] = sdaRoot },
            ReadQuery = InvocationBoot.CreateReadQueryBinding(readQuery, sessionEvidence, cancellationToken),
            ResolveDeclaredApplication = InvocationBoot.CreateDeclaredApplicationResolver(dataAccess),
            ExecuteDeclaredChange = executeDeclaredChange
        };
        var context = new CarrierContext
        {
            SdaRoot = sdaRoot,
            DataAccess = dataAccess,
            Host = hostBindings,
            Mechanics = bundle.Mechanics,
            VaultLocatorBindings = vaultLocatorBindings
        };
        var outcome = await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
            DeclaredOperationCarrier.DeclaredGraphRunner, graphSource, context, cancellationToken: cancellationToken);
        if (outcome is JsonObject outcomeObject
            && (outcomeObject["disposition"]?.GetValue<string>() == "failed"
                || outcomeObject["code"]?.GetValue<string>() == "CELL_EXECUTION_FAILED"))
        {
            throw new InvalidOperationException(OutcomeFailureMessage(outcomeObject));
        }
        // The declared display projection: the reader capability's own CLI
        // interface names a declared transformation, and the declared expression
        // builds the sfx-display-document.v1 document from the declared authority
        // and the read's outcome. A reader operation's declared display is its
        // reading; the carrier composes no document of its own.
        var cli = InvocationBoot.ReadCliConfiguration(bundle);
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
        JsonObject? displayProjection = null;
        if (display?["transformationId"]?.GetValue<string>() is { Length: > 0 } transformationId
            && graphSource["semanticTransformations"] is JsonArray transformations)
        {
            foreach (var transformation in transformations.OfType<JsonObject>())
            {
                if (transformation["id"]?.GetValue<string>() != transformationId) continue;
                var reading = InvocationBoot.DeriveReading(cli["readings"], request["observationAltitudes"]);
                var scope = new Dictionary<string, JsonNode?>(StringComparer.Ordinal)
                {
                    ["selection"] = selection.DeepClone(),
                    ["selected"] = selected.DeepClone(),
                    ["scenarioInput"] = readerInput.DeepClone(),
                    ["authority"] = graphSource.DeepClone(),
                    ["plan"] = null,
                    ["execution"] = outcome?.DeepClone(),
                    ["reading"] = reading,
                    ["view"] = view,
                    ["input"] = readerInput.DeepClone(),
                    ["root"] = readerInput.DeepClone()
                };
                var document = new SemanticTransformationEngine()
                    .TransformInScope(transformation["expression"] as JsonObject ?? new JsonObject(), scope);
                // The declared presentation profile travels with the document:
                // the emitter contributes no character the estate did not
                // declare. Absent a declared profile the emitter's seed
                // constants stand in, so installing one is a provable no-op.
                displayProjection = new JsonObject
                {
                    ["document"] = document?.DeepClone(),
                    ["as"] = display["as"]?.DeepClone() ?? "json"
                };
                if (display["presentation"] is JsonObject declaredPresentation)
                    displayProjection["presentation"] = declaredPresentation.DeepClone();
                break;
            }
        }
        var evidence = new JsonObject
        {
            ["authoritySource"] = "DATABASE",
            ["bodyStorage"] = "NOT_REQUESTED",
            ["managedAdmission"] = "NOT_REQUESTED",
            ["snapshotId"] = bundle.Authority["snapshotId"]?.DeepClone(),
            ["projectionDigest"] = bundle.Authority["projectionDigest"]?.DeepClone(),
            ["viewDefinitionDigest"] = bundle.Authority["viewDefinitionDigest"]?.DeepClone(),
            ["authorities"] = AuthorityRead.AuthoritiesSince(dataAccess, authoritiesFrom),
            ["readSession"] = sessionEvidence.ToJson()
        };
        var providerObject = spec["object"]?.GetValue<string>() == "provider";
        var outcomeEnvelope = new JsonObject
        {
            // A provider operation names the provider it addressed; the reader is
            // the capability that served it. A capability operation keeps its
            // subject as the capabilityId.
            ["capabilityId"] = providerObject ? readerCapability : selection["capabilityId"]?.DeepClone() ?? readerCapability,
            ["scenarioId"] = selected["scenario_id"]?.DeepClone(),
            ["result"] = outcome?.DeepClone(),
            ["executions"] = new JsonArray(),
            ["observations"] = new JsonArray(),
            ["evidence"] = evidence
        };
        if (providerObject && request["subject"] is not null)
            outcomeEnvelope["providerId"] = request["subject"]!.DeepClone();
        // A view-selecting operation names the view it served.
        if (spec["views"] is JsonArray) outcomeEnvelope["view"] = view;
        if (displayProjection is not null) outcomeEnvelope["display"] = displayProjection;
        else if (display is not null) outcomeEnvelope["display"] = display.DeepClone();
        return new JsonObject { ["disposition"] = "terminated", ["outcome"] = outcomeEnvelope };
    }

    /// <summary>
    /// A failed declared read is attributable: the read's own message, code or
    /// error code is raised, with a serialized fallback before the generic
    /// collapse. The fallback is diagnostic last resort, never a substitute for
    /// a declared failure's cause.
    /// </summary>
    private static string OutcomeFailureMessage(JsonObject outcome)
    {
        var candidates = new List<JsonObject>();
        if (outcome["error"] is JsonObject nested) candidates.Add(nested);
        candidates.Add(outcome);
        foreach (var candidate in candidates)
        {
            foreach (var key in new[] { "message", "errorCode", "code" })
            {
                if (candidate[key]?.GetValue<string>() is { Length: > 0 } value) return value;
            }
        }
        var match = System.Text.RegularExpressions.Regex.Match(
            outcome.ToJsonString(), "\"message\":\"([^\"]+)\"");
        return match.Success ? match.Groups[1].Value : "DECLARED_READ_FAILED";
    }
}
