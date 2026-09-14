package scenario.kernel.platform;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.JsonSchemaContractValidator;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.execution.ContractAdmissionException;

/**
 * Projected-consumer graph host for the Java target ("Runtime A"). It executes a
 * graph-native v3 plan, admits input/output contracts from
 * {@code plan.contractCatalog}, and dispatches declared mechanics.
 *
 * <p>Java cannot import provider modules dynamically. The mechanic registry
 * authority names the admissible capabilities and the host-registered export
 * key for each; the implementation for a key is supplied by the caller. An
 * undispatched declared capability is therefore a missing capability, never a
 * silent pass-through.</p>
 */
public final class SemanticExecutionGraphConsumerHost {
    public static final String REGISTRY_RESOURCE =
        "kernel/semantic-authority/consumer/java-mechanic-registry.authority.v1.json";
    private static final String SEMANTIC_VALUE_CONTRACT_ID = "semantic-value.v1";
    private static final Set<String> COLLECTION_OPERATORS =
        Set.of("map", "flat-map", "filter", "find", "some", "every");
    private static final SemanticTransformationEngine ENGINE = new SemanticTransformationEngine();

    @FunctionalInterface
    public interface EventPort {
        Object invoke(Map<String, Object> binding, Object input, Map<String, Object> context) throws Exception;
    }

    @FunctionalInterface
    public interface StateProjection {
        Object project(Map<String, Object> binding, Object input, Map<String, Object> context) throws Exception;
    }

    @FunctionalInterface
    public interface PlatformEffectDispatcher {
        Object invoke(String operationKind, Map<String, Object> options) throws Exception;
    }

    private final Map<String, EventPort> eventPorts;
    private final Map<String, StateProjection> stateProjections;
    private final PlatformEffectDispatcher platformEffectDispatcher;
    private final Map<String, String> declaredEventPorts;
    private final Map<String, String> declaredStateProjections;
    private final GovernedEffectContext governedEffectContext;

    public SemanticExecutionGraphConsumerHost(
        Map<String, EventPort> eventPorts,
        Map<String, StateProjection> stateProjections
    ) {
        this(eventPorts, stateProjections, null, loadDefaultRegistry());
    }

    public SemanticExecutionGraphConsumerHost(
        Map<String, EventPort> eventPorts,
        Map<String, StateProjection> stateProjections,
        PlatformEffectDispatcher platformEffectDispatcher
    ) {
        this(eventPorts, stateProjections, platformEffectDispatcher, loadDefaultRegistry());
    }

    public SemanticExecutionGraphConsumerHost(
        Map<String, EventPort> eventPorts,
        Map<String, StateProjection> stateProjections,
        PlatformEffectDispatcher platformEffectDispatcher,
        Map<String, Object> registry
    ) {
        this(eventPorts, stateProjections, platformEffectDispatcher, registry, GovernedEffectContext.create());
    }

    public SemanticExecutionGraphConsumerHost(
        Map<String, EventPort> eventPorts,
        Map<String, StateProjection> stateProjections,
        PlatformEffectDispatcher platformEffectDispatcher,
        Map<String, Object> registry,
        GovernedEffectContext governedEffectContext
    ) {
        this.eventPorts = eventPorts == null ? Map.of() : eventPorts;
        this.stateProjections = stateProjections == null ? Map.of() : stateProjections;
        this.platformEffectDispatcher = platformEffectDispatcher;
        this.declaredEventPorts = declarations(registry, "eventPorts");
        this.declaredStateProjections = declarations(registry, "stateProjections");
        this.governedEffectContext =
            governedEffectContext == null ? GovernedEffectContext.create() : governedEffectContext;
    }

    public static Map<String, Object> loadDefaultRegistry() {
        try {
            return cast(JsonDocuments.read(Path.of(REGISTRY_RESOURCE)));
        } catch (IOException | RuntimeException error) {
            throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: '" + REGISTRY_RESOURCE + "'.");
        }
    }

    public Map<String, Object> executeGraphPlan(
        Map<String, Object> application,
        Object input,
        Map<String, Object> options
    ) throws Exception {
        Map<String, Object> opts = options == null ? Map.of() : options;
        Map<String, Object> plan = cast(application.get("plan"));
        Map<String, Object> graph = cast(plan.get("canonicalGraph"));
        Map<String, Object> overlay = cast(plan.get("realizationOverlay"));

        Map<String, Map<String, Object>> cellById = new LinkedHashMap<>();
        for (Object rawCell : list(graph.get("cells"))) {
            Map<String, Object> cell = cast(rawCell);
            cellById.put(text(cell.get("cellId")), cell);
        }
        Map<String, String> authorityIdByCell = new LinkedHashMap<>();
        for (Map.Entry<String, Map<String, Object>> entry : cellById.entrySet()) {
            authorityIdByCell.put(entry.getKey(), text(object(entry.getValue().get("execution")).get("authorityId")));
        }

        SemanticExecutionGraphScheduler.Provider provider =
            provider(plan, graph, opts, input, cellById, authorityIdByCell);

        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        for (Object rawBinding : list(overlay.get("providerBindings"))) {
            Map<String, Object> binding = cast(rawBinding);
            providers.put(text(binding.get("providerProfileId")), provider);
        }

        String rootExecutionId = opts.get("rootExecutionId") instanceof String declared ? declared : null;
        Object cancelled = opts.get("cancelled");
        SemanticExecutionGraphScheduler.BindingProjector projector =
            (bindingAuthorityId, value, context) -> projectBinding(plan, input, opts, bindingAuthorityId, value, context);
        Map<String, Object> contractCatalog = plan.get("contractCatalog") instanceof Map<?, ?> rawCatalog
            ? cast(rawCatalog) : null;
        SemanticExecutionGraphScheduler.Options schedulerOptions = SemanticExecutionGraphScheduler.Options
            .builder(providers)
            .admitContract(createSynchronousSchemaAdmission(contractCatalog))
            .projectBinding(projector)
            .rootExecutionId(rootExecutionId)
            .cancelled(cancelled instanceof SemanticExecutionGraphScheduler.Cancelled candidate ? candidate : null)
            .build();
        Map<String, Object> graphResult = new SemanticExecutionGraphScheduler(graph, overlay, schedulerOptions)
            .execute(input, rootExecutionId);

        List<Map<String, Object>> executions = new ArrayList<>();
        for (Object rawTestimony : list(graphResult.get("cellTestimony"))) {
            Map<String, Object> testimony = cast(rawTestimony);
            Map<String, Object> cell = cellById.get(text(testimony.get("cellId")));
            if (cell == null || !"scenario".equals(text(cell.get("altitude")))) continue;
            Map<String, Object> execution = new LinkedHashMap<>();
            execution.put("executionId", testimony.get("cellExecutionId"));
            execution.put("rootExecutionId", testimony.get("rootExecutionId"));
            execution.put("parentExecutionId", testimony.get("parentCellExecutionId"));
            execution.put("scenarioId", scenarioIdForCell(graph, text(testimony.get("cellId"))));
            execution.put("disposition", testimony.get("disposition"));
            execution.put("outcome", null);
            executions.add(execution);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", "completed".equals(text(graphResult.get("disposition")))
            ? "terminated" : graphResult.get("disposition"));
        result.put("outcome", graphResult.get("outcome"));
        result.put("executions", executions);
        result.put("observations", new ArrayList<>());
        result.put("graphExecution", graphResult);
        return result;
    }

    public static SemanticExecutionGraphScheduler.ContractAdmission createSynchronousSchemaAdmission(
        Map<String, Object> contractCatalog
    ) {
        Map<String, Object> catalog = contractCatalog;
        if (catalog == null || !(catalog.get("contracts") instanceof Map<?, ?> rawContracts)) {
            throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.");
        }
        Map<String, Map<String, Object>> schemas = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : rawContracts.entrySet()) {
            String contractId = text(entry.getKey());
            if (!(entry.getValue() instanceof Map<?, ?> rawEntry)) {
                throw new IllegalStateException("CONTRACT_AUTHORITY_INVALID: '" + contractId + "'.");
            }
            Map<String, Object> contractEntry = cast(rawEntry);
            if (!(contractEntry.get("schema") instanceof Map<?, ?> rawSchema)) {
                throw new IllegalStateException("CONTRACT_AUTHORITY_INVALID: '" + contractId + "'.");
            }
            Map<String, Object> schema = cast(rawSchema);
            verifySchemaDigest(contractEntry, schema, contractId);
            schemas.put(contractId, schema);
        }
        if (!schemas.containsKey(SEMANTIC_VALUE_CONTRACT_ID)) {
            schemas.put(SEMANTIC_VALUE_CONTRACT_ID, semanticValueSchema());
        }
        JsonSchemaContractValidator validator = new JsonSchemaContractValidator(schemas);
        return (contractId, value, direction, cellId) -> {
            if (SEMANTIC_VALUE_CONTRACT_ID.equals(contractId)) {
                return true;
            }
            if (contractId == null || !schemas.containsKey(contractId)) {
                throw new ContractAdmissionException(
                    "MISSING_SDA_PLATFORM_CAPABILITY: schema '" + contractId + "' is unavailable.");
            }
            try {
                validator.admitSchema(schemas.get(contractId), value);
                return true;
            } catch (ContractAdmissionException rejected) {
                return false;
            }
        };
    }

    private SemanticExecutionGraphScheduler.Provider provider(
        Map<String, Object> plan,
        Map<String, Object> graph,
        Map<String, Object> options,
        Object input,
        Map<String, Map<String, Object>> cellById,
        Map<String, String> authorityIdByCell
    ) {
        Map<String, String> terminalCells = fixtureTerminalCells(graph);
        Map<String, Object> graphOutcomes = objectOrEmpty(options.get("graphOutcomes"));
        Map<String, Object> graphOutcomeCatalog = objectOrEmpty(options.get("graphOutcomeCatalog"));
        Map<String, Object> portOutcomes = objectOrEmpty(options.get("portOutcomes"));
        Map<String, Integer> occurrenceByKey = new LinkedHashMap<>();
        Map<String, Integer> collectionOccurrenceByCell = new LinkedHashMap<>();
        return (admittedInput, context) -> {
            String scenarioId = terminalCells.get(context.cellId());
            Map<String, Object> configuration = context.configuration();
            String semanticAddress = text(cellById.get(context.cellId()).get("semanticAddress"));
            String portId = configuration != null && "invoke-port".equals(text(configuration.get("kind")))
                && configuration.get("portId") instanceof String declaredPort
                ? declaredPort : semanticAddress.split("#/")[0];

            Object declared = scenarioId != null ? graphOutcomes.get(scenarioId) : null;
            if (declared == null && portId != null && portOutcomes.containsKey(portId)) {
                Map<String, Object> wrapper = new LinkedHashMap<>();
                wrapper.put("outcomeValue", fixturePortOutput(portId, portOutcomes.get(portId), admittedInput));
                declared = wrapper;
            }
            if (declared != null) {
                String occurrenceKey = scenarioId != null ? scenarioId : portId;
                int occurrence = occurrenceByKey.getOrDefault(occurrenceKey, 0);
                occurrenceByKey.put(occurrenceKey, occurrence + 1);
                Object selectedValue = declared instanceof List<?> candidates
                    ? candidates.get(Math.min(occurrence, candidates.size() - 1)) : declared;
                if (!(selectedValue instanceof Map<?, ?> rawSelected)) {
                    throw new IllegalStateException("FIXTURE_GRAPH_OUTCOME_INVALID: '" + occurrenceKey + "'.");
                }
                Map<String, Object> selected = cast(rawSelected);
                Object referencedValue = null;
                if (selected.get("outcomeRef") instanceof String reference) {
                    if (!graphOutcomeCatalog.containsKey(reference)) {
                        throw new IllegalStateException("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + reference + "'.");
                    }
                    referencedValue = graphOutcomeCatalog.get(reference);
                }
                Object fixtureValue = selected.get("outcomeValue");
                if (fixtureValue == null) fixtureValue = referencedValue;
                if (fixtureValue == null) {
                    fixtureValue = input != null && input instanceof Map<?, ?> ? deepCopy(input) : admittedInput;
                    if (fixtureValue instanceof Map<?, ?> objectValue && selected.get("outcomeVariant") instanceof String variant) {
                        Map<String, Object> mutated = new LinkedHashMap<>(cast(objectValue));
                        mutated.put("outcomeVariant", variant);
                        fixtureValue = mutated;
                    }
                }
                fixtureValue = resolveFixtureGraphValue(fixtureValue, graphOutcomeCatalog);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(
                    deepCopy(fixtureValue),
                    selected.get("outcomeVariant") instanceof String variant ? variant : null,
                    selected.get("disposition") instanceof String disposition ? disposition : "completed");
            }

            if (configuration != null && "invoke-port".equals(text(configuration.get("kind")))
                && configuration.get("binding") instanceof Map<?, ?> rawBinding) {
                Map<String, Object> binding = cast(rawBinding);
                String platformCapabilityId = text(binding.get("platformCapabilityId"));
                Map<String, Object> bindingConfiguration = binding.get("configuration") instanceof Map<?, ?> rawConfiguration
                    ? cast(rawConfiguration) : Map.of();
                String operationKind = bindingConfiguration.get("operationKind") instanceof String declaredOperation
                    ? declaredOperation : null;
                if (operationKind != null && !"invoke-port".equals(operationKind)) {
                    if (platformEffectDispatcher == null) {
                        throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: '" + operationKind + "'.");
                    }
                    Map<String, Object> dispatchOptions = new LinkedHashMap<>();
                    dispatchOptions.put("input", admittedInput);
                    dispatchOptions.put("configuration", bindingConfiguration);
                    dispatchOptions.put("options", options);
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(
                        platformEffectDispatcher.invoke(operationKind, dispatchOptions));
                }
                EventPort port = resolveEventPort(platformCapabilityId);
                Map<String, Object> invocationBinding = new LinkedHashMap<>();
                invocationBinding.put("bindingId", "port:" + configuration.get("portId"));
                invocationBinding.put("mechanicType", "event-port");
                invocationBinding.put("providerCapabilityId", platformCapabilityId);
                invocationBinding.put("configuration", bindingConfiguration);
                Map<String, Object> portContext = new LinkedHashMap<>();
                portContext.put("rootInput", context.rootInput());
                portContext.put("rootExecutionId", context.rootExecutionId());
                portContext.put("cellId", context.cellId());
                portContext.put("cellExecutionId", context.cellExecutionId());
                portContext.put("executions", new ArrayList<>());
                portContext.put("signal", options.get("signal"));
                return new SemanticExecutionGraphScheduler.ProviderOutcome(
                    port.invoke(invocationBinding, admittedInput, portContext));
            }

            Object expression = configuration;
            if (configuration != null && configuration.get("binding") instanceof Map<?, ?> rawBinding
                && cast(rawBinding).get("configuration") instanceof Map<?, ?> rawConfiguration
                && cast(rawConfiguration).get("expression") != null) {
                expression = cast(rawConfiguration).get("expression");
            }
            if (expression instanceof Map<?, ?> rawExpression && rawExpression.get("op") instanceof String operation) {
                Map<String, Object> expressionMap = cast(rawExpression);
                Object transformationInput = context.decompositionInput() != null
                    ? context.decompositionInput() : admittedInput;
                Object root = context.rootInput() != null ? context.rootInput() : admittedInput;
                try {
                    Object outcomeValue = ENGINE.evaluateExpression(expressionMap, transformationInput, root);
                    if (outcomeValue == null) {
                        String pathScope = "path".equals(operation)
                            ? stringOr(expressionMap.get("from"), "input") : null;
                        if ("input".equals(pathScope) || "root".equals(pathScope)) {
                            return new SemanticExecutionGraphScheduler.ProviderOutcome(false, "FALSE", null);
                        }
                        throw new IllegalStateException("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
                    }
                    if (COLLECTION_OPERATORS.contains(operation)) {
                        int occurrence = collectionOccurrenceByCell.getOrDefault(context.cellId(), 0);
                        collectionOccurrenceByCell.put(context.cellId(), occurrence + 1);
                        Object source = expressionMap.get("from") != null
                            ? ENGINE.evaluateExpression(expressionMap.get("from"), transformationInput, root)
                            : List.of();
                        int iterations = source instanceof List<?> items ? items.size() : 0;
                        return new SemanticExecutionGraphScheduler.ProviderOutcome(
                            outcomeValue, occurrence < iterations ? "CONTINUE" : "STOP", null);
                    }
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(outcomeValue);
                } catch (RuntimeException lexicalFallback) {
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(admittedInput, "VALUE", null);
                }
            }
            if ("mechanic:identity.v1".equals(authorityIdByCell.get(context.cellId()))) {
                return new SemanticExecutionGraphScheduler.ProviderOutcome(admittedInput, "VALUE", null);
            }
            throw new IllegalStateException("UNDECLARED_EXECUTION_MECHANIC: '" + context.cellId() + "'.");
        };
    }

    private Object projectBinding(
        Map<String, Object> plan,
        Object rootInput,
        Map<String, Object> options,
        String bindingAuthorityId,
        Object value,
        SemanticExecutionGraphScheduler.BindingContext context
    ) throws Exception {
        Map<String, Object> authority = null;
        for (Object rawAuthority : list(plan.get("bindingAuthorities"))) {
            Map<String, Object> candidate = cast(rawAuthority);
            if (bindingAuthorityId.equals(text(candidate.get("id")))) {
                authority = candidate;
                break;
            }
        }
        if (authority == null) {
            throw new IllegalStateException("EDGE_BINDING_AUTHORITY_MISSING: '" + bindingAuthorityId + "'.");
        }
        if (!(authority.get("binding") instanceof Map<?, ?> rawBinding)) {
            throw new IllegalStateException("EDGE_BINDING_REALIZATION_MISSING: '" + bindingAuthorityId + "'.");
        }
        Map<String, Object> sourceBinding = cast(rawBinding);
        String platformCapabilityId = text(sourceBinding.get("platformCapabilityId"));
        StateProjection projector = resolveStateProjection(platformCapabilityId);
        Map<String, Object> binding = new LinkedHashMap<>();
        binding.put("bindingId", "projection:" + bindingAuthorityId);
        binding.put("mechanicType", "state-projection");
        binding.put("providerCapabilityId", platformCapabilityId);
        binding.put("configuration", sourceBinding.get("configuration") instanceof Map<?, ?> rawConfiguration
            ? cast(rawConfiguration) : Map.of());
        Map<String, Object> projectionContext = new LinkedHashMap<>();
        projectionContext.put("rootInput", rootInput);
        projectionContext.put("rootExecutionId", context.rootExecutionId());
        projectionContext.put("sourceCellExecutionId", context.sourceCellExecutionId());
        projectionContext.put("signal", options.get("signal"));
        return projector.project(binding, value, projectionContext);
    }

    private EventPort resolveEventPort(String platformCapabilityId) {
        if (platformCapabilityId == null) {
            throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: 'null'.");
        }
        String export = declaredEventPorts.get(platformCapabilityId);
        EventPort port = export == null ? null : eventPorts.get(export);
        if (port != null) return port;
        GovernedEffectPorts.GovernedEffectPort governed = GovernedEffectPorts.port(platformCapabilityId);
        if (governed != null) {
            return (binding, input, context) -> governed.invoke(
                binding != null && binding.get("configuration") instanceof Map<?, ?> rawConfiguration
                    ? cast(rawConfiguration) : Map.of(),
                input,
                executionContext(context),
                context != null && context.get("effectContext") instanceof GovernedEffectContext declared
                    ? declared : governedEffectContext);
        }
        throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: '" + platformCapabilityId + "'.");
    }

    private static SemanticExecutionGraphScheduler.ExecutionContext executionContext(Map<String, Object> context) {
        Map<String, Object> resolved = context == null ? Map.of() : context;
        return new SemanticExecutionGraphScheduler.ExecutionContext(
            null,
            resolved.get("cellId") instanceof String cellId ? cellId : null,
            resolved.get("cellExecutionId") instanceof String cellExecutionId ? cellExecutionId : null,
            resolved.get("rootExecutionId") instanceof String rootExecutionId ? rootExecutionId : null,
            null,
            null,
            null,
            resolved.get("rootInput"),
            null);
    }

    private StateProjection resolveStateProjection(String platformCapabilityId) {
        if (platformCapabilityId == null) {
            throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: 'null'.");
        }
        String export = declaredStateProjections.get(platformCapabilityId);
        StateProjection projection = export == null ? null : stateProjections.get(export);
        if (projection == null) {
            throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: '" + platformCapabilityId + "'.");
        }
        return projection;
    }

    private static Map<String, String> declarations(Map<String, Object> registry, String key) {
        Map<String, String> result = new LinkedHashMap<>();
        if (registry == null) return result;
        for (Object rawEntry : list(registry.get(key))) {
            Map<String, Object> entry = cast(rawEntry);
            String capabilityId = text(entry.get("platformCapabilityId"));
            String export = entry.get("providerExport") instanceof String declared ? declared : null;
            if (export != null) result.put(capabilityId, export);
        }
        return result;
    }

    private static String scenarioIdForCell(Map<String, Object> graph, String cellId) {
        Map<String, Map<String, Object>> cells = new LinkedHashMap<>();
        for (Object rawCell : list(graph.get("cells"))) {
            Map<String, Object> cell = cast(rawCell);
            cells.put(text(cell.get("cellId")), cell);
        }
        Map<String, Object> cell = cells.get(cellId);
        while (cell != null && !"scenario".equals(text(cell.get("altitude")))) {
            cell = cell.get("parentCellId") != null ? cells.get(text(cell.get("parentCellId"))) : null;
        }
        if (cell == null) return null;
        String[] parts = text(cell.get("semanticAddress")).split("/scenario/");
        return parts[parts.length - 1];
    }

    private static Map<String, String> fixtureTerminalCells(Map<String, Object> graph) {
        Map<String, Map<String, Object>> decompositions = new LinkedHashMap<>();
        for (Object rawDecomposition : list(graph.get("decompositions"))) {
            Map<String, Object> decomposition = cast(rawDecomposition);
            decompositions.put(text(decomposition.get("parentCellId")), decomposition);
        }
        Map<String, String> result = new LinkedHashMap<>();
        for (Object rawCell : list(graph.get("cells"))) {
            Map<String, Object> cell = cast(rawCell);
            if (!"scenario".equals(text(cell.get("altitude")))) continue;
            String cursor = text(cell.get("cellId"));
            Map<String, Object> decomposition = decompositions.get(cursor);
            if (decomposition != null) {
                List<Object> exits = list(decomposition.get("exitCellIds"));
                if (!exits.isEmpty()) cursor = text(exits.get(exits.size() - 1));
            }
            String scenarioId = scenarioIdForCell(graph, text(cell.get("cellId")));
            if (scenarioId != null) result.put(cursor, scenarioId);
        }
        return result;
    }

    private static Object fixturePortOutput(String portId, Object declared, Object input) {
        Object selected = declared;
        if (declared instanceof Map<?, ?> rawDeclared && rawDeclared.get("byCarrierType") instanceof Map<?, ?> byCarrier) {
            String carrierType = input instanceof Map<?, ?> inputMap ? text(inputMap.get("carrierType")) : "null";
            if (byCarrier.get(carrierType) != null) selected = byCarrier.get(carrierType);
        }
        if (!(selected instanceof Map<?, ?> rawSelected) || selected instanceof List<?>) {
            throw new IllegalStateException("FIXTURE_PORT_OUTCOME_INVALID: '" + portId + "'.");
        }
        Map<String, Object> carrier = cast(rawSelected);
        if ("FAILURE".equals(text(carrier.get("status")))) {
            Object error = carrier.get("error");
            String code = error instanceof Map<?, ?> errorMap ? text(errorMap.get("code")) : null;
            throw new IllegalStateException(code != null ? code : "FIXTURE_PORT_FAILURE: '" + portId + "'.");
        }
        if (carrier.containsKey("output")) return deepCopy(carrier.get("output"));
        if (!carrier.containsKey("status")) return deepCopy(carrier);
        throw new IllegalStateException("FIXTURE_PORT_OUTPUT_MISSING: '" + portId + "'.");
    }

    private static Object resolveFixtureGraphValue(Object value, Map<String, Object> catalog) {
        return resolveFixtureGraphValue(value, catalog, new ArrayList<>());
    }

    private static Object resolveFixtureGraphValue(Object value, Map<String, Object> catalog, List<String> stack) {
        if (value instanceof List<?> items) {
            List<Object> result = new ArrayList<>();
            for (Object item : items) result.add(resolveFixtureGraphValue(item, catalog, stack));
            return result;
        }
        if (!(value instanceof Map<?, ?> rawMap)) return deepCopy(value);
        Map<String, Object> map = cast(rawMap);
        if (map.size() == 1 && map.get("$fixtureRef") instanceof String reference) {
            if (!catalog.containsKey(reference)) {
                throw new IllegalStateException("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '" + reference + "'.");
            }
            if (stack.contains(reference)) {
                List<String> chain = new ArrayList<>(stack);
                chain.add(reference);
                throw new IllegalStateException("FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '" + String.join(" -> ", chain) + "'.");
            }
            List<String> next = new ArrayList<>(stack);
            next.add(reference);
            return resolveFixtureGraphValue(catalog.get(reference), catalog, next);
        }
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : map.entrySet()) {
            result.put(entry.getKey(), resolveFixtureGraphValue(entry.getValue(), catalog, stack));
        }
        return result;
    }

    private static void verifySchemaDigest(Map<String, Object> entry, Map<String, Object> schema, String contractId) {
        if (!(entry.get("schemaDigest") instanceof String declared) || declared.isBlank()) return;
        String observed = sha256Hex(jsonStringify(schema));
        String normalized = declared.startsWith("sha256:") ? declared.substring("sha256:".length()) : declared;
        if (!observed.equalsIgnoreCase(normalized)) {
            String subject = entry.get("schemaId") instanceof String schemaId ? schemaId : contractId;
            throw new IllegalStateException("CONTRACT_AUTHORITY_DIGEST_MISMATCH: '" + subject + "'.");
        }
    }

    private static Map<String, Object> semanticValueSchema() {
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("$schema", "https://json-schema.org/draft/2020-12/schema");
        schema.put("$id", "https://schemas.scenario-driven.dev/kernel/semantic-value.v1.schema.json");
        List<Object> oneOf = new ArrayList<>();
        for (String type : List.of("null", "boolean", "number", "string", "array", "object")) {
            Map<String, Object> member = new LinkedHashMap<>();
            member.put("type", type);
            oneOf.add(member);
        }
        schema.put("oneOf", oneOf);
        return schema;
    }

    private static String jsonStringify(Object value) {
        StringBuilder output = new StringBuilder();
        writeJson(value, output);
        return output.toString();
    }

    private static void writeJson(Object value, StringBuilder output) {
        if (value == null) {
            output.append("null");
        } else if (value instanceof String text) {
            writeJsonString(text, output);
        } else if (value instanceof Boolean booleanValue) {
            output.append(booleanValue ? "true" : "false");
        } else if (value instanceof BigDecimal decimal) {
            output.append(decimal.stripTrailingZeros().toPlainString());
        } else if (value instanceof Number) {
            output.append(value);
        } else if (value instanceof List<?> items) {
            output.append('[');
            for (int index = 0; index < items.size(); index++) {
                if (index > 0) output.append(',');
                writeJson(items.get(index), output);
            }
            output.append(']');
        } else if (value instanceof Map<?, ?> map) {
            output.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!first) output.append(',');
                first = false;
                writeJsonString(text(entry.getKey()), output);
                output.append(':');
                writeJson(entry.getValue(), output);
            }
            output.append('}');
        } else {
            throw new IllegalStateException("CONTRACT_AUTHORITY_INVALID: unsupported schema value.");
        }
    }

    private static void writeJsonString(String value, StringBuilder output) {
        output.append('"');
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"' -> output.append("\\\"");
                case '\\' -> output.append("\\\\");
                case '\b' -> output.append("\\b");
                case '\f' -> output.append("\\f");
                case '\n' -> output.append("\\n");
                case '\r' -> output.append("\\r");
                case '\t' -> output.append("\\t");
                default -> {
                    if (character < 0x20) output.append(String.format("\\u%04x", (int) character));
                    else output.append(character);
                }
            }
        }
        output.append('"');
    }

    private static String sha256Hex(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder();
            for (byte item : digest) result.append(String.format("%02x", item));
            return result.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static Object deepCopy(Object value) {
        if (value instanceof List<?> items) {
            List<Object> result = new ArrayList<>();
            for (Object item : items) result.add(deepCopy(item));
            return result;
        }
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(text(entry.getKey()), deepCopy(entry.getValue()));
            return result;
        }
        return value;
    }

    private static Map<String, Object> objectOrEmpty(Object value) {
        return value instanceof Map<?, ?> map ? cast(map) : Map.of();
    }

    private static String stringOr(Object value, String fallback) {
        return value instanceof String text ? text : fallback;
    }

    private static String text(Object value) {
        return value == null ? "null" : String.valueOf(value);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Object value) {
        return value instanceof List<?> items ? (List<Object>) items : List.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }
}
