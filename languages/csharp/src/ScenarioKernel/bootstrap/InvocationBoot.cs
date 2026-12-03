using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;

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
    public static async Task<JsonObject> InvokeDeclaredCapabilityInSessionAsync(
        JsonObject request,
        IReadSession readQuery,
        ReadSessionEvidence sessionEvidence,
        DataAccess dataAccess,
        string sdaRoot,
        JsonObject timings,
        Action<JsonObject>? onObservation = null,
        CancellationToken cancellationToken = default,
        string? credentialStoreRealizationId = null,
        Action<JsonObject>? onPlan = null,
        string? stopWhenStateMember = null,
        JsonObject? outputContext = null,
        Action<JsonObject>? onPresentation = null,
        IReadOnlyList<string>? invocationChain = null,
        IReadOnlyDictionary<string, string>? vaultLocatorBindings = null,
        DeclaredChangeExecution? executeDeclaredChange = null,
        Action<JsonObject>? onTestimony = null,
        string? rootExecutionId = null,
        string? providerAuthorityPath = null,
        Func<DateTimeOffset>? wallClock = null)
    {
        var authoritiesFrom = dataAccess.AssembledAuthorities.Count;

        void Observe(JsonObject value)
        {
            try { onObservation?.Invoke(value); } catch { /* Observation is not execution authority. */ }
        }

        void ObservePhase(string phase, string status, double? durationMilliseconds = null)
        {
            var record = new JsonObject
            {
                ["observationType"] = "delivery-phase",
                ["phase"] = phase,
                ["status"] = status,
                ["observedAt"] = KernelObservation.Timestamp(wallClock)
            };
            if (durationMilliseconds is not null) record["durationMilliseconds"] = durationMilliseconds;
            // A phase carries the envelope's occurredAt from its own observed-at
            // instant, as every kernel stamps it; it maps to no kind.
            Observe(ExecutionFactEnvelope.Stamp(record, wallClock));
        }

        async Task<T> MeasureAsync<T>(string name, Func<Task<T>> work)
        {
            using var span = CommandTimeline.Begin(name);
            var started = Stopwatch.GetTimestamp();
            ObservePhase(name, "started");
            try
            {
                var value = await work();
                var duration = Elapsed(started);
                timings[name] = duration;
                ObservePhase(name, "completed", duration);
                return value;
            }
            catch (Exception error)
            {
                ObservePhase(name, "failed", Elapsed(started));
                // The engine failure is attributable on the lane, not only on
                // stderr: the code, the bounded message and the phase travel as
                // their own declared observation event.
                var code = error is KernelEntry.CarrierError carrier ? carrier.Code
                    : GraphObservationFailures.CodeFrom(error.Message);
                Observe(ExecutionFactEnvelope.Stamp(GraphObservationFailures.Record(name, code, error.Message, wallClock: wallClock), wallClock));
                throw;
            }
        }

        var delivery = await MeasureAsync("readExecutionDelivery",
            () => DeliveryRead.ReadExecutionDeliveryAsync(dataAccess, cancellationToken));
        var selection = new JsonObject
        {
            ["capabilityId"] = request["subject"]?.DeepClone(),
            ["target"] = delivery["defaultTarget"]?.DeepClone()
        };
        if (request["namespace"] is not null) selection["namespaceId"] = request["namespace"]!.DeepClone();
        var queries = timings["queries"] as JsonObject ?? new JsonObject();
        timings["queries"] = queries;
        var bundle = await MeasureAsync("readAuthority",
            () => AuthorityRead.ReadAuthorityAsync(
                dataAccess, selection, retainObjects: false, documents: false, timings: queries,
                cancellationToken: cancellationToken));
        var cli = ReadCliConfiguration(bundle);
        var rootRows = (bundle.Authority["recordsets"] as JsonArray)?[0] as JsonArray;
        if (rootRows is null || rootRows.Count == 0 || rootRows[0] is not JsonObject selected)
            throw new InvalidOperationException("CAPABILITY_NOT_FOUND");
        // The invocation's trusted context, when the request carries one, is
        // verified against the resolved framing before any operation runs: an
        // invalid context is a non-execution outcome. The verified context and
        // its decision travel on the carrier so a request-named nested
        // invocation inherits a narrowed reference; a request that carries none
        // is unchanged.
        JsonObject? trustedContext = null;
        JsonObject? trustedDecision = null;
        if (request["trustedContext"] is not null)
        {
            var decision = TrustedInvocationAuthority.VerifyTrustedInvocation(
                request["trustedContext"],
                TrustedInvocationAuthority.InvocationFraming(
                    request["subject"]?.GetValue<string>() ?? string.Empty,
                    selected["namespace_id"]?.GetValue<string>(),
                    selected["scenario_id"]?.GetValue<string>(),
                    request["verb"]?.GetValue<string>()),
                new JsonObject
                {
                    ["generation"] = bundle.Authority["snapshotId"]?.GetValue<string>(),
                    ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(request)
                },
                TrustedInvocationAuthority.VerificationFromEnvironment());
            if (decision["disposition"]?.GetValue<string>() != TrustedInvocationAuthority.Allow)
                throw new InvalidOperationException(
                    decision["reason"]?.GetValue<string>() ?? TrustedInvocationAuthority.ContextInvalid);
            trustedContext = (JsonObject)request["trustedContext"]!;
            trustedDecision = decision;
        }
        // The declared compile-only stop (`stopWhen.stateMember` on the operation
        // row) returns the compiled plan before any cell runs, and the compiled
        // graph and its digest are a function of the declared sources, never the
        // invocation input (U12). Binding and admission gate execution, so a
        // compile-only invocation threads the parsed input through exactly as the
        // pre-binding compile path did.
        var caseInput = stopWhenStateMember is null
            ? CanonicalInput(request, cli, bundle.GraphSource)
            : CanonicalInput(request, cli, bindDeclaredInput: false);
        // The observed testimony is admitted by its declared altitude. The
        // altitude vocabulary is the interface's declared readings' altitude
        // union; the requested altitudes are admitted against it where the
        // interface declares one. The sink forwards the testimony whose altitude
        // is selected and adds the emission time.
        var observing = request["verb"]?.GetValue<string>() == "observe";
        HashSet<string>? selectedAltitudes = null;
        var planAltitudeByCellId = new Dictionary<string, string?>(StringComparer.Ordinal);
        var coversAllAltitudes = false;
        if (observing)
        {
            var vocabulary = new HashSet<string>(StringComparer.Ordinal);
            if (cli["readings"] is JsonArray declaredReadings)
            {
                foreach (var entry in declaredReadings.OfType<JsonObject>())
                {
                    if (entry["altitudes"] is not JsonArray altitudes) continue;
                    foreach (var altitude in altitudes)
                    {
                        var name = altitude?.GetValue<string>();
                        if (name is not null) vocabulary.Add(name);
                    }
                }
            }
            var requested = (request["observationAltitudes"] as JsonArray)?
                .Select(item => item?.GetValue<string>()).Where(item => item is not null)
                .Select(item => item!).ToHashSet(StringComparer.Ordinal);
            if (vocabulary.Count > 0 && requested is not null && !requested.IsSubsetOf(vocabulary))
                throw new InvalidOperationException("CAPABILITY_OBSERVATION_ALTITUDE_NOT_OFFERED");
            selectedAltitudes = requested ?? vocabulary;
        }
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
        // The observation stream renders with the capability's declared
        // presentation. It is resolved here, before execution, so streamed
        // lines use the same profile the display document will use; the seed
        // stands in where the estate declares none.
        try { onPresentation?.Invoke(display?["presentation"] as JsonObject ?? DisplayOutput.SeedProfile); }
        catch { /* Presentation observation is not execution authority. */ }
        var outputFacts = outputContext?.DeepClone().AsObject() ?? new JsonObject { ["envelope"] = true };
        outputFacts["displayRequested"] = request["display"]?.GetValue<bool>() == true;
        outputFacts["displayAvailable"] = display?["transformationId"] is JsonValue displayId
            && (graphSource["semanticTransformations"] as JsonArray)?.OfType<JsonObject>()
                .Any(item => item["id"]?.ToString() == displayId.ToString()) == true;
        outputFacts["formatRequested"] = request["format"] is not null;
        var outputExperience = CommandOutputExperience.Resolve(outputFacts);
        var captured = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
        // The instance's own root as the invocation stamps it on its facts: the
        // carried root of a request-named nested child, otherwise the captured
        // canonical graph's run default. It stays null while the runtime holds
        // no root; a root is never synthesized from declared sources.
        var instanceRootExecutionId = string.IsNullOrEmpty(rootExecutionId) ? null : rootExecutionId;
        void Capture(JsonNode? state, JsonObject operation, JsonObject? binding)
        {
            if (!captured.ContainsKey("plan") && state is JsonObject stateObject && stateObject["canonicalGraph"] is JsonObject plannedGraph)
            {
                captured["plan"] = stateObject.DeepClone();
                if (instanceRootExecutionId is null)
                    instanceRootExecutionId = "execution:" + plannedGraph["graphId"]?.GetValue<string>();
                try { TryEmitRootAdmissionFacts(stateObject, Observe, rootExecutionId, trustedDecision, wallClock); }
                catch { /* Admission observation is not execution authority. */ }
                try { TryEmitExecutionGraphCaptured(stateObject, Observe, rootExecutionId, wallClock); }
                catch { /* Plan observation is not execution authority. */ }
                if (onPlan is not null && stateObject["canonicalGraph"] is JsonObject canonicalGraph)
                {
                    try { onPlan((JsonObject)canonicalGraph.DeepClone()); }
                    catch { /* Plan observation is not execution authority. */ }
                }
                try
                {
                    planAltitudeByCellId.Clear();
                    if (stateObject["canonicalGraph"]?["cells"] is JsonArray cells)
                    {
                        foreach (var cell in cells.OfType<JsonObject>())
                        {
                            var cellId = cell["cellId"]?.GetValue<string>();
                            if (cellId is null) continue;
                            planAltitudeByCellId[cellId] = cell["altitude"]?.GetValue<string>();
                        }
                    }
                    coversAllAltitudes = planAltitudeByCellId.Count > 0
                        && planAltitudeByCellId.Values.All(altitude => altitude is not null && selectedAltitudes!.Contains(altitude));
                }
                catch { /* State observation is not execution authority. */ }
            }
            if (!captured.ContainsKey("executionConfiguration") && binding?["configuration"] is JsonObject configuration
                && configuration["overlayBindings"] is JsonArray)
                captured["executionConfiguration"] = configuration.DeepClone();
        }

        // The typed host bindings: the pinned read runner, the governed effect
        // dispatcher and the scheduler's observation sink. The metadata carries
        // the boot's non-secret roots to the declared providers.
        var effectContext = new GovernedEffectContext
        {
            VaultLocatorBindings = vaultLocatorBindings
        };
        void EnsureCredentialRealization()
        {
            if (effectContext.CredentialStoreRealization is not null) return;
            var realization = CredentialRealization.CreatePlatformRealization(realizationId: credentialStoreRealizationId);
            effectContext.CredentialStoreRealization = new KernelCredentialStoreRealization
            {
                RealizationId = realization.RealizationId,
                ReleaseKeyHandle = realization.ReleaseKeyHandle
            };
        }
        effectContext.ApplyVaultCredential = (vaultConfiguration, vaultInput) =>
        {
            EnsureCredentialRealization();
            return CredentialStore.InvokeSecretVault(
                CredentialRealization.ResolveCredentialVaultLocators(vaultConfiguration, vaultLocatorBindings), vaultInput, effectContext);
        };
        EnsureCredentialRealization();
        // The governed exchange shape events travel the observation channel
        // directly (bounded and redacted at the port); the admitted evidence
        // contract is not extended.
        effectContext.ObservationSink = Observe;
        var observationSink = onTestimony
            ?? (observing && selectedAltitudes is not null
                ? KernelObservation.CreateTestimonySink(
                    selectedAltitudes, planAltitudeByCellId, () => coversAllAltitudes, Observe, wallClock)
                : null);
        var hostBindings = new KernelHostBindings
        {
            Metadata = new JsonObject { ["sdaRoot"] = sdaRoot },
            ReadQuery = CreateReadQueryBinding(readQuery, sessionEvidence, cancellationToken),
            InvokePlatformEffect = MechanicRegistry.CreateEffectDispatcher(sdaRoot, effectContext, providerAuthorityPath),
            ObservationSink = observationSink,
            ResolveDeclaredApplication = CreateDeclaredApplicationResolver(dataAccess),
            ExecuteDeclaredChange = executeDeclaredChange
        };
        // The declared stop (`stopWhen.stateMember` on the operation row): the
        // carrier returns the running state once it carries the declared member,
        // so a compile-only verb stops at the compiled plan and no later
        // operation runs, so no provider executes and no effect happens. The
        // stop is declared data on the operation row, never a request member.
        var context = new CarrierContext
        {
            SdaRoot = sdaRoot,
            DataAccess = dataAccess,
            DeliveryTarget = delivery["defaultTarget"]?.GetValue<string>(),
            OnState = Capture,
            Host = hostBindings,
            Mechanics = bundle.Mechanics,
            ReadQuery = readQuery,
            SessionEvidence = sessionEvidence,
            CredentialStoreRealizationId = credentialStoreRealizationId,
            VaultLocatorBindings = vaultLocatorBindings,
            ProviderAuthorityPath = providerAuthorityPath,
            OnObservation = onObservation is null ? null : Observe,
            OnTestimony = observationSink,
            RootExecutionId = rootExecutionId,
            TrustedContext = trustedContext,
            TrustedDecision = trustedDecision,
            // The invocation's own capability heads the request-named chain, so a
            // direct self-invocation is refused as the composition cycle it is
            // even before its request is read. A nested request-named invocation
            // extends the chain its caller handed in.
            InvocationChain = invocationChain
                ?? [request["subject"]?.GetValue<string>() ?? string.Empty],
            StopWhen = stopWhenStateMember is null
                ? null
                : state => state is JsonObject stopState && stopState[stopWhenStateMember] is JsonObject
        };
        var outcome = await MeasureAsync("executeDeclaredGraph",
            () => DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
                DeclaredOperationCarrier.DeclaredGraphRunner, graphSource, context, cancellationToken: cancellationToken));
        if (stopWhenStateMember is not null)
        {
            // The output is the compiled circuit itself. A plan that did not compile is a failure,
            // never an empty or substitute circuit.
            if (outcome is not JsonObject compiled || compiled[stopWhenStateMember] is not JsonObject planGraph
                || compiled["canonicalGraphDigest"]?.GetValue<string>() is not { Length: > 0 } planDigest)
                throw new InvalidOperationException("CAPABILITY_PLAN_NOT_COMPILED");
            // The stop assembles no evidence, so no finalization phase runs: a
            // phase never started does not complete.
            return new JsonObject
            {
                ["disposition"] = "terminated",
                ["outcome"] = new JsonObject
                {
                    ["capabilityId"] = selection["capabilityId"]?.DeepClone(),
                    ["scenarioId"] = selected["scenario_id"]?.DeepClone(),
                    ["result"] = SemanticExecutionGraphScheduler.PublicProjection(planGraph, planDigest),
                    ["evidence"] = new JsonObject()
                }
            };
        }
        // The declared observation projection: the planned-versus-observed
        // overlay and the observed story are declared authority
        // (read-observation-projection). It consumes the compiled plan, the
        // declared execution authority rows and the kernel testimony, and joins
        // them on the declared semantic address; the boot parses no id, composes
        // no address and holds no ordering rule.
        JsonObject? observationProjection = null;
        if (observing && outputExperience["materialize"]!["observationProjection"]!.GetValue<bool>())
        {
            using var projectionSpan = CommandTimeline.Begin("observation-projection");
            var projectionStarted = Stopwatch.GetTimestamp();
            ObservePhase("observation-projection", "started");
            var projectionBundle = await AuthorityRead.ReadAuthorityAsync(
                dataAccess, new JsonObject { ["capabilityId"] = "read-observation-projection" },
                retainObjects: false, documents: false, mechanics: bundle.Mechanics, cancellationToken: cancellationToken);
            var projectionSource = (JsonObject)projectionBundle.GraphSource.DeepClone();
            var projectionPlan = captured.GetValueOrDefault("plan") as JsonObject;
            var projectionCanonical = projectionPlan?["canonicalGraph"] as JsonObject;
            var outcomeObject = outcome as JsonObject;
            projectionSource["input"] = new JsonObject
            {
                ["contractId"] = "observation-projection-request.v1",
                ["payload"] = new JsonObject
                {
                    ["capabilityId"] = selection["capabilityId"]?.DeepClone(),
                    ["scenarioId"] = selected["scenario_id"]?.DeepClone(),
                    ["graphId"] = projectionCanonical?["graphId"]?.DeepClone(),
                    ["canonicalGraphDigest"] = projectionPlan?["canonicalGraphDigest"]?.DeepClone()
                        ?? outcomeObject?["canonicalGraphDigest"]?.DeepClone(),
                    ["observedPathDigest"] = outcomeObject?["observedPathDigest"]?.DeepClone(),
                    ["plan"] = new JsonObject { ["canonicalGraph"] = projectionCanonical?.DeepClone() },
                    ["scenarios"] = graphSource["scenarios"]?.DeepClone() ?? new JsonArray(),
                    ["executionAuthorities"] = graphSource["executionAuthorities"]?.DeepClone() ?? new JsonArray(),
                    ["cellTestimony"] = outcomeObject?["cellTestimony"]?.DeepClone() ?? new JsonArray(),
                    ["edgeTestimony"] = outcomeObject?["edgeTestimony"]?.DeepClone() ?? new JsonArray()
                }
            };
            var projectionContext = new CarrierContext
            {
                SdaRoot = sdaRoot,
                DataAccess = dataAccess,
                Mechanics = bundle.Mechanics,
                Host = new KernelHostBindings
                {
                    Metadata = hostBindings.Metadata,
                    ReadQuery = hostBindings.ReadQuery,
                    InvokePlatformEffect = hostBindings.InvokePlatformEffect
                },
                ProviderAuthorityPath = providerAuthorityPath
            };
            // Both graphs execute within this same pinned read session. Reuse
            // its already resolved carrier declarations without reusing the
            // first graph's observation sink. Across envelopes only the
            // resolver's declaration cache, keyed by the declared generation,
            // serves an authority read.
            foreach (var declaration in context.Declarations)
                projectionContext.Declarations[declaration.Key] = declaration.Value;
            var projection = await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
                DeclaredOperationCarrier.DeclaredGraphRunner, projectionSource, projectionContext, cancellationToken: cancellationToken);
            if (projection is JsonObject projectionObject
                && (projectionObject["disposition"]?.GetValue<string>() == "failed"
                    || projectionObject["code"]?.GetValue<string>() == "CELL_EXECUTION_FAILED"))
                throw new InvalidOperationException(
                    projectionObject["error"]?["message"]?.GetValue<string>()
                    ?? projectionObject["message"]?.GetValue<string>()
                    ?? "OBSERVATION_PROJECTION_FAILED");
            observationProjection = projection?["outcome"] as JsonObject ?? projection as JsonObject;
            var projectionDuration = Elapsed(projectionStarted);
            timings["observationProjection"] = projectionDuration;
            ObservePhase("observation-projection", "completed", projectionDuration);
        }
        else if (observing)
        {
            using var deferred = CommandTimeline.Begin("observation-projection:deferred");
            ObservePhase("observation-projection", "deferred");
        }
        JsonObject? displayProjection = null;
        // The declared output experience owns display materialization: a machine
        // reading materializes the declared display only on an explicit request,
        // a selected evidence profile or a full-evidence opt-in.
        if (outputExperience["materialize"]?["displayProjection"]?.GetValue<bool>() == true
            && display?["transformationId"]?.GetValue<string>() is { Length: > 0 } transformationId
            && graphSource["semanticTransformations"] is JsonArray transformations)
        {
            using var displaySpan = CommandTimeline.Begin("display-projection");
            var displayStarted = Stopwatch.GetTimestamp();
            ObservePhase("display-projection", "started");
            try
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
                var displayDuration = Elapsed(displayStarted);
                timings["displayProjection"] = displayDuration;
                ObservePhase("display-projection", "completed", displayDuration);
            }
            catch
            {
                ObservePhase("display-projection", "failed", Elapsed(displayStarted));
                throw;
            }
        }
        ObservePhase("delivery-finalization", "started");
        var evidence = new JsonObject
        {
            ["outputExperience"] = outputExperience.DeepClone(),
            ["timings"] = timings,
            ["authoritySource"] = "DATABASE",
            ["bodyStorage"] = "NOT_REQUESTED",
            ["managedAdmission"] = "NOT_REQUESTED",
            ["snapshotId"] = bundle.Authority["snapshotId"]?.DeepClone(),
            ["projectionDigest"] = bundle.Authority["projectionDigest"]?.DeepClone(),
            ["viewDefinitionDigest"] = bundle.Authority["viewDefinitionDigest"]?.DeepClone(),
            ["authorities"] = AuthorityRead.AuthoritiesSince(dataAccess, authoritiesFrom),
            ["readSession"] = sessionEvidence.ToJson()
        };
        var observedPathDigest = observing ? outcome?["observedPathDigest"]?.GetValue<string>() : null;
        if (observedPathDigest is not null) evidence["observedPathDigest"] = observedPathDigest;
        var identity = GraphIdentity(
            captured.GetValueOrDefault("plan"),
            captured.GetValueOrDefault("executionConfiguration"),
            MechanicRegistry.Read(sdaRoot, providerAuthorityPath));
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
        if (observationProjection is not null)
        {
            outcomeEnvelope["overlay"] = observationProjection["overlay"]?.DeepClone();
            outcomeEnvelope["story"] = observationProjection["story"]?.DeepClone();
        }
        if (observedPathDigest is not null) outcomeEnvelope["observedPathDigest"] = observedPathDigest;
        ObservePhase("delivery-finalization", "completed");
        // The invocation's declared outcome is resolved and assembled: the
        // delivery result below is what the caller receives. The return fact
        // rides the observation channel once, at this resolution and nowhere
        // else. A failure that threw - a refusal, a rejected read, a crash -
        // never reaches this seam, so an invocation that never resolved its
        // outcome emits none; the compile-only stop returned before it;
        // process exit, idle time and disconnection have no path to this
        // fact, and a missing fact establishes nothing about completion,
        // failure or inactivity. The fact carries only the members this
        // instance genuinely holds; its absent members stay absent, never
        // synthesized.
        var returnFact = ExecutionFactEnvelope.OutcomeReturnedFact(outcome, instanceRootExecutionId);
        if (returnFact is not null)
        {
            try { Observe(ExecutionFactEnvelope.Stamp(returnFact, wallClock)); }
            catch { /* Observation is not execution authority. */ }
        }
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
        Action<JsonObject>? onObservation = null,
        CancellationToken cancellationToken = default,
        Action<JsonObject>? onPresentation = null)
    {
        var started = Stopwatch.GetTimestamp();
        connect ??= DatabaseConnectBoundary.Create(
            DatabaseConnectBoundary.ConnectionString(bootConfiguration),
            bootConfiguration.ConnectionCredentialReference,
            bootConfiguration.RequestTimeoutMs);
        var setupTime = Elapsed(started);
        ReadSessionEvidence? captured = null;
        DataAccess? capturedAccess = null;
        var result = await DatabaseReadSessionRunner.WithDatabaseReadSessionAsync(
            connect,
            bootConfiguration.QueryRowLimit,
            bootConfiguration.RequestTimeoutMs,
            async (session, evidence) =>
            {
                captured = evidence;
                var timings = new JsonObject { ["unit"] = "milliseconds", ["queries"] = new JsonObject() };
                DataAccessQuery query = (statement, input, options) =>
                    CountedQueryAsync(session, evidence, statement, input, options, cancellationToken);
                var dataAccess = await DataAccess.CreateAsync(
                    query, session.Authority, PersistenceProviderBindings.Create(bootConfiguration, query),
                    DeclaredReadPort.Resolve(bootConfiguration));
                capturedAccess = dataAccess;
                // The delivery's lifetime ends with it, whatever its disposition (D18).
                try
                {
                    return await InvokeDeclaredCapabilityInSessionAsync(
                        request, session, evidence, dataAccess, bootConfiguration.SdaRoot, timings, onObservation, cancellationToken,
                        bootConfiguration.CredentialVault.RealizationId, onPresentation: onPresentation,
                        vaultLocatorBindings: bootConfiguration.CredentialVault.LocatorBindings,
                        executeDeclaredChange: DeclaredChangeRunner.Create(bootConfiguration));
                }
                finally { await dataAccess.EndDeliveryAsync(); }
            },
            cancellationToken);
        if (result["outcome"] is JsonObject outcome && outcome["evidence"] is JsonObject outcomeEvidence)
        {
            if (captured is not null) outcomeEvidence["readSession"] = captured.ToJson();
            if (capturedAccess is not null) outcomeEvidence["declarations"] = capturedAccess.Declarations.ToJson();
            if (outcomeEvidence["timings"] is JsonObject outcomeTimings)
            {
                outcomeTimings["processSetup"] = setupTime;
                outcomeTimings["processTotal"] = Elapsed(started);
            }
            outcomeEvidence["process"] = new JsonObject { ["childCalls"] = new JsonArray() };
        }
        return result;
    }

    /// <summary>
    /// The declared application reference seam: the projected capability
    /// invocation port's `configuration.applicationRef` resolves through the
    /// boot's declared read (`projected-application-document`) to the selected
    /// AUTHORITY's application document bytes. The ref stays opaque; no
    /// namespace, table or SQL is named here.
    /// </summary>
    public const string ProjectedApplicationDocumentReadId = "projected-application-document";

    public static Func<string, string, CancellationToken, ValueTask<JsonObject?>> CreateDeclaredApplicationResolver(DataAccess dataAccess) =>
        async (reference, digest, cancellationToken) =>
        {
            cancellationToken.ThrowIfCancellationRequested();
            var result = await dataAccess.ReadAsync(
                ProjectedApplicationDocumentReadId,
                new JsonObject { ["ref"] = reference, ["digest"] = digest },
                new JsonObject { ["rowLimit"] = 1 }).ConfigureAwait(false);
            var record = (result["recordsets"] as JsonArray)?[0]?[0] as JsonObject;
            if (record is null) return null;
            var bytes = DataAccessAuthority.ContentBytes(record["content_bytes"]);
            return JsonNode.Parse(Encoding.UTF8.GetString(bytes)) as JsonObject
                ?? throw new InvalidOperationException("PROJECTED_APPLICATION_DOCUMENT_NOT_OBJECT");
        };

    /// <summary>
    /// The declared read runner every path adopts: the pinned read session's
    /// query seam, bounded to one coherent recordset. The carrier's reader
    /// operations and the invocation path bind the same delegate, so a
    /// declared read executes under the same host authority on either path.
    /// </summary>
    public static Func<string, JsonNode?, DeclaredReadResult> CreateReadQueryBinding(
        IReadSession readQuery,
        ReadSessionEvidence sessionEvidence,
        CancellationToken cancellationToken)
    {
        DeclaredReadResult ReadDeclared(string statement, JsonNode? readInput)
        {
            var result = CountedQueryAsync(session: readQuery, sessionEvidence, statement, readInput,
                    new JsonObject { ["rowLimit"] = 1, ["retainObjects"] = false }, cancellationToken)
                .GetAwaiter().GetResult();
            var recordsets = new List<IReadOnlyList<JsonObject>>();
            if (result?["recordsets"] is JsonArray sets)
            {
                foreach (var set in sets)
                {
                    var rows = new List<JsonObject>();
                    if (set is JsonArray array)
                        foreach (var row in array)
                            if (row is JsonObject record) rows.Add(record);
                    recordsets.Add(rows);
                }
            }
            return new DeclaredReadResult(result?["truncated"]?.GetValue<bool>() == true, recordsets);
        }
        return ReadDeclared;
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

    /// <summary>
    /// The root invocation's admission capture, emitted once at plan capture
    /// just before the graph-capture observation. The execution-ingress.v1
    /// members are captured at the runtime's own authorized ingress (the
    /// direct process-delivery surface): that surface holds no authenticated
    /// client and no caller-supplied label, so the classification is authored
    /// UNKNOWN with its basis and never inferred from the endpoint or upgraded
    /// from a caller's claim. Where the invocation verified a trusted context,
    /// the decision's validated session is captured beside it as a correlation
    /// fact - grouping only, no causal edge. Root invocations only: a nested
    /// child's admission is nested-capability-invocation.v1 and the child seam
    /// holds no process-ingress evidence.
    /// </summary>
    public static bool TryEmitRootAdmissionFacts(
        JsonObject planState, Action<JsonObject> observe, string? rootExecutionId = null,
        JsonObject? trustedDecision = null, Func<DateTimeOffset>? wallClock = null)
    {
        if (planState["canonicalGraph"] is not JsonObject canonicalGraph) return false;
        var facts = RootAdmissionFacts(canonicalGraph, rootExecutionId, trustedDecision);
        if (facts.Count == 0) return false;
        foreach (var fact in facts) observe(ExecutionFactEnvelope.Stamp(fact!.AsObject(), wallClock));
        return true;
    }

    /// <summary>
    /// The root invocation's admission facts, unstamped and in emission order:
    /// the process-ingress capture, then the correlation capture where the
    /// trusted decision carries a validated session. None for a nested child
    /// (a carried root execution identity) or a graph with no identity to root
    /// the invocation under: a root is never synthesized.
    /// </summary>
    public static JsonArray RootAdmissionFacts(
        JsonObject? canonicalGraph, string? rootExecutionId = null, JsonObject? trustedDecision = null)
    {
        var facts = new JsonArray();
        if (!string.IsNullOrEmpty(rootExecutionId)) return facts;
        if (canonicalGraph?["graphId"] is not JsonValue graphValue
            || !graphValue.TryGetValue<string>(out var graphId) || graphId.Length == 0) return facts;
        var rootExecution = "execution:" + graphId;
        facts.Add(new JsonObject
        {
            ["observationType"] = "execution-ingress-capture.v1",
            ["rootExecutionId"] = rootExecution,
            ["surface"] = "cli:process-delivery",
            ["receiptRef"] = null,
            ["authenticatedClientRef"] = null,
            ["classification"] = "UNKNOWN",
            ["classificationBasis"] =
                "direct process delivery: no authenticated client and no caller-supplied label are captured at this surface",
            ["callerSuppliedLabel"] = null
        });
        if (trustedDecision?["session"] is JsonValue sessionValue
            && sessionValue.TryGetValue<string>(out var session) && session.Length > 0)
        {
            facts.Add(new JsonObject
            {
                ["observationType"] = "execution-correlation-capture.v1",
                ["rootExecutionId"] = rootExecution,
                ["correlationRef"] = session
            });
        }
        return facts;
    }

    /// <summary>
    /// Emits the declared public graph projection once, at plan capture: after
    /// compile and before execution. The captured compile state's configuration,
    /// provider bindings, credential locators and invocation input stay out of
    /// the record; only the closed projection travels the observation channel.
    /// </summary>
    public static bool TryEmitExecutionGraphCaptured(
        JsonObject planState, Action<JsonObject> observe, string? rootExecutionId = null, Func<DateTimeOffset>? wallClock = null)
    {
        if (planState["canonicalGraph"] is not JsonObject canonicalGraph) return false;
        if (planState["canonicalGraphDigest"]?.GetValue<string>() is not { Length: > 0 } canonicalGraphDigest) return false;
        var record = SemanticExecutionGraphScheduler.PublicProjection(canonicalGraph, canonicalGraphDigest);
        // The root the graph executes under: the run's default or the nested
        // child invocation identity the caller minted. The ownership member
        // lets the host retain one graph per root and join child testimony
        // back to its invoking parent cell.
        record["rootExecutionId"] = string.IsNullOrEmpty(rootExecutionId)
            ? "execution:" + canonicalGraph["graphId"]?.GetValue<string>()
            : rootExecutionId;
        observe(ExecutionFactEnvelope.Stamp(record, wallClock));
        return true;
    }

    /// <summary>
    /// The canonical input for one invocation. A request that names JSON is bound
    /// through the capability's declared CLI input mapping (contract, path and
    /// declared fields), and the resulting document is admitted against the
    /// declared input contract by the same schema-contract admission the graph
    /// path enforces. An object already carrying the declared contract id is the
    /// canonical document and passes through unchanged. A capability that
    /// declares no input mapping keeps the parsed value verbatim. The binding
    /// and admission gate execution only: a compile-only invocation
    /// (<paramref name="bindDeclaredInput"/> false) keeps the parsed value
    /// verbatim through the declared mapping.
    /// </summary>
    public static JsonNode? CanonicalInput(
        JsonObject request, JsonObject cli, JsonObject? graphSource = null, bool bindDeclaredInput = true)
    {
        if (request["input"] is null) return null;
        return CanonicalInputValue(
            graphSource, cli["input"] as JsonObject, request["inputType"]?.GetValue<string>(), request["input"],
            new JsonObject { ["bindDeclaredInput"] = bindDeclaredInput });
    }

    /// <summary>
    /// One canonical input for the invocation, the entry every kernel carries
    /// (node <c>canonicalInputValue</c>, python <c>canonical_input_value</c>, java
    /// <c>canonicalInputValue</c>). A request that names JSON is bound through the
    /// capability's declared input mapping and admitted by its declared contract;
    /// a declared scalar type is placed at its declared path; without a declared
    /// mapping the parsed JSON value (or the typed scalar) passes verbatim. With
    /// <c>bindDeclaredInput</c> false (a compile-only stop) the parsed value is kept.
    /// </summary>
    public static JsonNode? CanonicalInputValue(
        JsonObject? graphSource, JsonObject? declared, string? inputType, JsonNode? raw, JsonObject? options = null)
    {
        if (raw is null) return null;
        var bindDeclaredInput = options?["bindDeclaredInput"] is not JsonValue bind
            || !bind.TryGetValue<bool>(out var flag) || flag;
        var declaredInput = declared;
        inputType ??= declaredInput?["type"]?.GetValue<string>() ?? "json";
        var request = new JsonObject { ["input"] = raw.DeepClone() };
        if (inputType == "json")
        {
            JsonNode? value;
            if (raw is JsonValue rawScalar && rawScalar.TryGetValue<string>(out var rawText))
            {
                try { value = JsonNode.Parse(rawText); }
                catch (JsonException)
                {
                    if (!bindDeclaredInput || !DeclaredInputMapping(declaredInput))
                        throw new InvalidOperationException("CAPABILITY_INPUT_JSON_REJECTED");
                    // An already-parsed JSON string is the scalar value itself.
                    value = JsonValue.Create(rawText);
                }
            }
            else value = raw.DeepClone();
            if (!bindDeclaredInput || !DeclaredInputMapping(declaredInput)) return value;
            return BindJsonInput(declaredInput!, value, graphSource);
        }
        if (request["input"] is not JsonValue scalarNode || !scalarNode.TryGetValue<string>(out var text))
            return request["input"]!.DeepClone();
        if (inputType is "number" or "boolean" or "text")
        {
            var path = declaredInput?["path"]?.GetValue<string>()
                ?? throw new InvalidOperationException("CAPABILITY_INPUT_NOT_DECLARED");
            var contract = declaredInput?["contract"]?.GetValue<string>()
                ?? throw new InvalidOperationException("CAPABILITY_INPUT_NOT_DECLARED");
            JsonNode? scalar = inputType switch
            {
                "number" => JsonValue.Create(double.Parse(text, System.Globalization.CultureInfo.InvariantCulture)),
                "boolean" => JsonValue.Create(text == "true"),
                _ => JsonValue.Create(text)
            };
            var canonical = new JsonObject { ["contractId"] = contract };
            SetInputPath(canonical, path, scalar);
            if (declaredInput?["fields"] is JsonObject fields)
                foreach (var field in fields)
                    SetInputPath(canonical, field.Key, field.Value?.DeepClone());
            return canonical;
        }
        throw new InvalidOperationException("CAPABILITY_INPUT_TYPE_NOT_OFFERED");
    }

    private static bool DeclaredInputMapping(JsonObject? declared) =>
        declared?["contract"]?.GetValue<string>() is { Length: > 0 }
        && declared?["path"]?.GetValue<string>() is { Length: > 0 };

    /// <summary>
    /// The declared contract catalog: the estate graph source carries its
    /// contract authorities, and a compiled plan carrier carries the same shape
    /// as a catalog.
    /// </summary>
    private static JsonObject? ContractCatalog(JsonObject? graphSource)
    {
        if (graphSource is null) return null;
        foreach (var key in new[] { "contractCatalog", "contractAuthorities" })
            if (graphSource[key] is JsonObject catalog && catalog["contracts"] is JsonObject)
                return catalog;
        return null;
    }

    private static void AdmitCanonicalInput(JsonObject? graphSource, string contractId, JsonNode? value)
    {
        using var admission = new SemanticContractCatalogAdmission(ContractCatalog(graphSource) ?? new JsonObject());
        if (!admission.AdmitsAsync(contractId, value).GetAwaiter().GetResult())
            throw new InvalidOperationException($"CAPABILITY_INPUT_JSON_REJECTED: '{contractId}'");
    }

    private static JsonNode BindJsonInput(JsonObject declared, JsonNode? value, JsonObject? graphSource)
    {
        var contract = declared["contract"]!.GetValue<string>();
        var path = declared["path"]!.GetValue<string>();
        if (value is JsonObject document && document["contractId"]?.GetValue<string>() == contract)
        {
            var passedThrough = (JsonObject)document.DeepClone();
            AdmitCanonicalInput(graphSource, contract, passedThrough);
            return passedThrough;
        }
        JsonObject canonical;
        if (value is JsonObject members)
        {
            canonical = new JsonObject { ["contractId"] = contract };
            var container = canonical;
            var segments = path.Split('.');
            foreach (var segment in segments.Take(segments.Length - 1))
            {
                if (container[segment] is not JsonObject next)
                {
                    next = new JsonObject();
                    container[segment] = next;
                }
                container = next;
            }
            foreach (var member in members) container[member.Key] = member.Value?.DeepClone();
            canonical["contractId"] = contract;
        }
        else
        {
            canonical = new JsonObject { ["contractId"] = contract };
            SetInputPath(canonical, path, value?.DeepClone());
        }
        if (declared["fields"] is JsonObject fields)
            foreach (var field in fields)
                SetInputPath(canonical, field.Key, field.Value?.DeepClone());
        AdmitCanonicalInput(graphSource, contract, canonical);
        return canonical;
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

    // The evidence names the plan the graph runner realized: the same rules,
    // the runner's and the registry's, through the same realization.
    private static JsonObject? GraphIdentity(JsonNode? plan, JsonNode? executionConfiguration, JsonObject registry)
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
        if (overlay is null && executionConfiguration is JsonObject configuration)
        {
            var context = new JsonObject();
            if (registry["overlayBindings"] is JsonArray registryRules) context["declaredOverlayBindings"] = registryRules.DeepClone();
            overlay = SemanticExecutionGraphExecutionProvider.RealizeOverlay(graph, canonical, configuration, context);
        }
        if (overlay is not null)
            identity["realizedGraphDigest"] = SemanticExecutionGraphScheduler.RealizedGraphDigest(canonical, overlay);
        return identity;
    }

    private static double Elapsed(long started) =>
        (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency;
}
