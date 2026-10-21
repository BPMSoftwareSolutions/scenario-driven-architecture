package scenario.kernel.platform;

import scenario.kernel.adapters.JsonDocuments;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

public final class SemanticExecutionGraphCompiler {
    private static final List<String> DECLARED_CLASSIFICATIONS = List.of("success", "failure");
    private static final List<String> KNOWN_EFFECT_PORT_IDS = List.of(
        "sda-external-credential-reference-binding-port.v1",
        "sda-governed-http-exchange-port.v1");

    private final SemanticTransformationGraphCompiler transformationCompiler = new SemanticTransformationGraphCompiler();
    private final SemanticExecutionGraphValidator validator = new SemanticExecutionGraphValidator();

    public Map<String, Object> compile(Map<String, Object> sources) {
        Map<String, Object> capability = object(sources.get("capability"), "CAPABILITY");
        String capabilityId = text(capability.get("capabilityId"), "CAPABILITY_ID");
        String rootScenarioId = text(capability.get("rootScenarioId"), "ROOT_SCENARIO_ID");
        String authorityDigest = sources.get("authorityDigest") == null
            ? GraphNormalizer.sha256(sources) : String.valueOf(sources.get("authorityDigest"));
        List<Map<String, Object>> cells = new ArrayList<>();
        List<Map<String, Object>> edges = new ArrayList<>();
        List<Map<String, Object>> edgeGroups = new ArrayList<>();
        List<Map<String, Object>> decompositions = new ArrayList<>();
        List<Map<String, Object>> recurrenceAuthorities = new ArrayList<>();
        List<Map<String, Object>> requiredProviderSlots = new ArrayList<>();
        Map<String, Object> sourceMap = new LinkedHashMap<>();
        List<Map<String, Object>> pendingInvocations = new ArrayList<>();

        Map<String, DeclaredOutcomeVariants> declaredVariants = new LinkedHashMap<>();
        for (Object item : listOrEmpty(sources.get("scenarioOutcomes"))) {
            Map<String, Object> declared = object(item, "SCENARIO_OUTCOME");
            declaredVariants.put(
                text(declared.get("scenarioId"), "SCENARIO_OUTCOME_SCENARIO_ID"),
                declaredOutcomeVariants(declared.get("variants"), "SCENARIO_OUTCOME_VARIANTS"));
        }
        Map<String, Map<String, Object>> authorityByScenario = new LinkedHashMap<>();
        for (Object item : listOrEmpty(sources.get("executionAuthorities"))) {
            Map<String, Object> authority = object(item, "EXECUTION_AUTHORITY");
            authorityByScenario.put(text(authority.get("owningScenarioId"), "OWNING_SCENARIO_ID"), authority);
        }
        List<Map<String, Object>> bindings = new ArrayList<>();
        for (Object item : array(object(sources.get("interfaceAuthority"), "INTERFACE_AUTHORITY").get("portBindings"), "PORT_BINDINGS")) {
            bindings.add(object(item, "PORT_BINDING"));
        }
        Map<String, Map<String, Object>> bindingByPort = new LinkedHashMap<>();
        for (Map<String, Object> binding : bindings) bindingByPort.put(text(binding.get("portId"), "PORT_ID"), binding);
        List<Object> declaredEventPorts = new ArrayList<>();
        if (sources.get("eventPorts") != null) declaredEventPorts.addAll(array(sources.get("eventPorts"), "EVENT_PORTS"));
        if (sources.get("mechanicRegistry") instanceof Map<?, ?> registry && registry.get("eventPorts") != null) {
            declaredEventPorts.addAll(array(registry.get("eventPorts"), "MECHANIC_REGISTRY_EVENT_PORTS"));
        }
        Set<String> effectPortIds = new LinkedHashSet<>(KNOWN_EFFECT_PORT_IDS);
        for (Object item : declaredEventPorts) {
            Map<String, Object> eventPort = object(item, "EVENT_PORT");
            if (!"effects".equals(optionalText(eventPort.get("invocation")))) continue;
            effectPortIds.add(text(eventPort.get("platformCapabilityId"), "EVENT_PORT_ID"));
        }
        Map<String, Map<String, Object>> transformationById = new LinkedHashMap<>();
        for (Object item : listOrEmpty(sources.get("semanticTransformations"))) {
            Map<String, Object> transformation = object(item, "TRANSFORMATION");
            transformationById.put(text(transformation.get("id"), "TRANSFORMATION_ID"), transformation);
        }
        Set<String> joinTargetScenarioIds = new HashSet<>();
        List<Object> transitions = array(sources.get("transitions"), "TRANSITIONS");
        for (Object item : transitions) {
            Map<String, Object> transition = object(item, "TRANSITION");
            if ("join".equals(optionalText(transition.get("topologyKind")))) {
                joinTargetScenarioIds.add(text(object(transition.get("to"), "TRANSITION_TO").get("scenarioId"), "TO_SCENARIO_ID"));
            }
        }

        List<Object> scenarios = array(sources.get("scenarios"), "SCENARIOS");
        for (int scenarioIndex = 0; scenarioIndex < scenarios.size(); scenarioIndex++) {
            Map<String, Object> scenario = object(scenarios.get(scenarioIndex), "SCENARIO");
            String scenarioId = text(scenario.get("scenarioId"), "SCENARIO_ID");
            Map<String, Object> input = object(scenario.get("input"), "SCENARIO_INPUT");
            Map<String, Object> inputContract = object(input.get("contract"), "INPUT_CONTRACT");
            Map<String, Object> event = object(scenario.get("event"), "SCENARIO_EVENT");
            Map<String, Object> outcome = object(scenario.get("outcome"), "SCENARIO_OUTCOME");
            Map<String, Object> outcomeContract = object(outcome.get("contract"), "OUTCOME_CONTRACT");
            Map<String, Object> authority = authorityByScenario.get(scenarioId);
            if (authority == null) {
                throw new IllegalArgumentException("GRAPH_COMPILER_MISSING_EXECUTION_AUTHORITY: '" + scenarioId + "'.");
            }
            String scenarioCellId = "cell:scenario:" + scenarioId;
            String scenarioPointer = "scenarios#/" + scenarioIndex;
            DeclaredOutcomeVariants declaredScenarioOutcome = declaredVariants.get(scenarioId);
            if (declaredScenarioOutcome == null) {
                declaredScenarioOutcome = new DeclaredOutcomeVariants(
                    List.of(Boolean.TRUE.equals(outcome.get("terminal")) ? "TERMINAL" : "SUCCESS"), Map.of());
            }
            Map<String, Object> scenarioInput = new LinkedHashMap<>();
            scenarioInput.put("portId", scenarioCellId + ":input");
            scenarioInput.put("contractId", text(inputContract.get("contractId"), "INPUT_CONTRACT_ID"));
            if (joinTargetScenarioIds.contains(scenarioId)) scenarioInput.put("cardinality", "named-product");
            Map<String, Object> scenarioCell = new LinkedHashMap<>();
            scenarioCell.put("cellId", scenarioCellId);
            scenarioCell.put("semanticAddress", capabilityId + "/scenario/" + scenarioId);
            scenarioCell.put("altitude", "scenario");
            scenarioCell.put("parentCellId", null);
            scenarioCell.put("input", scenarioInput);
            scenarioCell.put("execution", mapOf(
                "kind", "scenario",
                "authorityId", text(event.get("executionAuthorityId"), "EXECUTION_AUTHORITY_ID"),
                "authorityDigest", GraphNormalizer.sha256(authority),
                "protocolRef", "cell-execution-protocol.v1"));
            Map<String, Object> scenarioOutcome = mapOf(
                "portId", scenarioCellId + ":outcome",
                "contractId", text(outcomeContract.get("contractId"), "OUTCOME_CONTRACT_ID"),
                "variants", declaredScenarioOutcome.variants());
            if (!declaredScenarioOutcome.variantClassifications().isEmpty()) {
                scenarioOutcome.put("variantClassifications", declaredScenarioOutcome.variantClassifications());
            }
            scenarioCell.put("outcome", scenarioOutcome);
            scenarioCell.put("sourcePointers", List.of(scenarioPointer));
            scenarioCell.put("sourceAuthorityDigests", List.of(authorityDigest));
            if (Boolean.TRUE.equals(outcome.get("terminal"))) scenarioCell.put("terminal", true);
            cells.add(scenarioCell);
            sourceMap.put(scenarioCellId, List.of(scenarioPointer));

            List<Object> operations = array(authority.get("operations"), "EXECUTION_OPERATIONS");
            List<String> operationCellIds = new ArrayList<>();
            for (int operationIndex = 0; operationIndex < operations.size(); operationIndex++) {
                Map<String, Object> operation = object(operations.get(operationIndex), "EXECUTION_OPERATION");
                String operationId = optionalText(operation.get("operationId"));
                if (operationId == null) operationId = scenarioId + ".operation." + (operationIndex + 1);
                String operationCellId = optionalText(operation.get("cellId"));
                if (operationCellId == null) operationCellId = "cell:mechanic:" + operationId;
                operationCellIds.add(operationCellId);
                String operationPointer = "executionAuthorities/" + scenarioId + "/operations/" + operationIndex;
                String kind = text(operation.get("kind"), "OPERATION_KIND");
                String portId = optionalText(operation.get("portId"));
                Map<String, Object> binding = portId != null ? bindingByPort.get(portId) : null;
                boolean isForEach = "for-each".equals(kind);
                String bodyProviderSlotId = null;
                if (isForEach) {
                    bodyProviderSlotId = optionalText(operation.get("bodyProviderSlotId"));
                    if (bodyProviderSlotId == null) bodyProviderSlotId = "slot:" + operationCellId + ":body";
                }
                String mechanicId;
                if (isForEach) {
                    mechanicId = text(operation.get("bodyCapabilityId"), "FOR_EACH_BODY_CAPABILITY_ID");
                } else if ("invoke-port".equals(kind)) {
                    mechanicId = text(binding == null ? null : binding.get("platformCapabilityId"), "PLATFORM_CAPABILITY_ID");
                } else {
                    mechanicId = kind;
                }
                String providerSlotId = isForEach ? bodyProviderSlotId : optionalText(operation.get("providerSlotId"));
                if (!isForEach && providerSlotId == null) providerSlotId = "slot:" + operationCellId;
                String operationInputContract = optionalText(operation.get("inputContractId"));
                if (operationInputContract == null) {
                    operationInputContract = operationIndex == 0
                        ? text(inputContract.get("contractId"), "INPUT_CONTRACT_ID") : "semantic-value.v1";
                }
                String operationOutcomeContract = optionalText(operation.get("outcomeContractId"));
                if (operationOutcomeContract == null) {
                    operationOutcomeContract = operationIndex == operations.size() - 1
                        ? text(outcomeContract.get("contractId"), "OUTCOME_CONTRACT_ID") : "semantic-value.v1";
                }
                DeclaredOutcomeVariants operationOutcome = operation.containsKey("outcomeVariants")
                    ? declaredOutcomeVariants(operation.get("outcomeVariants"), "OPERATION_OUTCOME_VARIANTS")
                    : new DeclaredOutcomeVariants(List.of("SUCCESS", "FAILURE", "CANCELLED"), Map.of());
                Map<String, Object> config = binding != null ? object(binding.get("configuration"), "PORT_CONFIGURATION") : null;
                String declaredTransformationId = config != null ? optionalText(config.get("transformationId")) : null;
                Map<String, Object> declared = declaredTransformationId != null ? transformationById.get(declaredTransformationId) : null;
                Map<String, Object> inlineExpression = config != null && declared == null && config.containsKey("expression")
                    ? object(config.get("expression"), "TRANSFORMATION_EXPRESSION") : null;
                String transformationId = declaredTransformationId != null
                    ? declaredTransformationId
                    : (inlineExpression != null && portId != null ? portId : null);
                Map<String, Object> transformation = declared;
                if (transformation == null && inlineExpression != null) {
                    transformation = mapOf("id", transformationId, "expression", inlineExpression);
                }
                Map<String, Object> cellBinding = null;
                if (binding != null && transformation != null) {
                    Map<String, Object> mergedConfiguration = new LinkedHashMap<>(config != null ? config : Map.of());
                    mergedConfiguration.put("expression", object(transformation.get("expression"), "TRANSFORMATION_EXPRESSION"));
                    cellBinding = new LinkedHashMap<>(binding);
                    cellBinding.put("configuration", mergedConfiguration);
                } else {
                    cellBinding = binding;
                }
                Map<String, Object> configuration;
                if (isForEach) {
                    configuration = new LinkedHashMap<>(operation);
                    configuration.put("bodyProviderSlotId", bodyProviderSlotId);
                } else {
                    configuration = new LinkedHashMap<>(operation);
                    if (cellBinding != null) configuration.put("binding", cellBinding);
                }
                Map<String, Object> operationExecution = new LinkedHashMap<>();
                operationExecution.put("kind", "mechanic");
                operationExecution.put("authorityId", isForEach ? "operation:for-each" : "operation:" + mechanicId);
                operationExecution.put("authorityDigest", GraphNormalizer.sha256(operation));
                operationExecution.put("protocolRef", "cell-execution-protocol.v1");
                if (providerSlotId != null) operationExecution.put("providerSlotId", providerSlotId);
                operationExecution.put("configuration", configuration);
                Map<String, Object> operationCell = new LinkedHashMap<>();
                operationCell.put("cellId", operationCellId);
                operationCell.put("semanticAddress", capabilityId + "/scenario/" + scenarioId + "/operation/" + operationId);
                operationCell.put("altitude", "mechanic");
                operationCell.put("parentCellId", scenarioCellId);
                operationCell.put("input", mapOf("portId", operationCellId + ":input", "contractId", operationInputContract));
                operationCell.put("execution", operationExecution);
                Map<String, Object> operationOutcomeFields = mapOf(
                    "portId", operationCellId + ":outcome",
                    "contractId", operationOutcomeContract,
                    "variants", operationOutcome.variants());
                if (!operationOutcome.variantClassifications().isEmpty()) {
                    operationOutcomeFields.put("variantClassifications", operationOutcome.variantClassifications());
                }
                operationCell.put("outcome", operationOutcomeFields);
                operationCell.put("sourcePointers", List.of(operationPointer));
                operationCell.put("sourceAuthorityDigests", List.of(authorityDigest));
                cells.add(operationCell);
                sourceMap.put(operationCellId, List.of(operationPointer));
                requiredProviderSlots.add(mapOf(
                    "slotId", providerSlotId,
                    "cellId", operationCellId,
                    "mechanicId", mechanicId,
                    "profileConstraints", List.of("profile-bound")));
                if ("invoke-scenario".equals(kind)) {
                    pendingInvocations.add(mapOf(
                        "operationCellId", operationCellId,
                        "targetScenarioId", text(operation.get("scenarioId"), "INVOKED_SCENARIO_ID"),
                        "pointer", operationPointer));
                }
                if (transformation != null) {
                    Map<String, Object> root = object(transformation.get("expression"), "TRANSFORMATION_EXPRESSION");
                    Map<String, Object> fragment = transformationCompiler.compile(
                        transformationId, root, operationCellId, GraphNormalizer.sha256(transformation), 10_000, operationId);
                    cells.addAll(listOf(fragment.get("cells")));
                    edges.addAll(listOf(fragment.get("edges")));
                    edgeGroups.addAll(listOf(fragment.get("edgeGroups")));
                    recurrenceAuthorities.addAll(listOf(fragment.get("recurrenceAuthorities")));
                    requiredProviderSlots.addAll(listOf(fragment.get("requiredProviderSlots")));
                    List<String> exitCellIds = strings(fragment.get("exitCellIds"));
                    for (int index = 0; index < exitCellIds.size(); index++) {
                        String exitCellId = exitCellIds.get(index);
                        Map<String, Object> returnEdge = new LinkedHashMap<>();
                        returnEdge.put("edgeId", "edge:return:" + exitCellId + ":" + operationCellId + ":" + index);
                        returnEdge.put("kind", "return");
                        returnEdge.put("from", mapOf("cellId", exitCellId, "portId", exitCellId + ":outcome"));
                        returnEdge.put("to", mapOf("cellId", operationCellId, "portId", operationCellId + ":outcome"));
                        returnEdge.put("edgeContractId", operationOutcomeContract);
                        returnEdge.put("authorityDigest", GraphNormalizer.sha256(mapOf("operationCellId", operationCellId, "exitCellId", exitCellId)));
                        returnEdge.put("sourcePointers", List.of(operationPointer));
                        edges.add(returnEdge);
                    }
                    decompositions.add(mapOf(
                        "parentCellId", operationCellId,
                        "entryCellIds", fragment.get("entryCellIds"),
                        "exitCellIds", fragment.get("exitCellIds"),
                        "returnBindingAuthorityId", "binding:return:" + operationCellId));
                }
                if ("invoke-port".equals(kind) && binding != null && effectPortIds.contains(mechanicId)) {
                    String declaredPrimitiveProfileId = config != null ? optionalText(config.get("primitiveProfileId")) : null;
                    String primitiveProfileId = declaredPrimitiveProfileId != null ? declaredPrimitiveProfileId : mechanicId;
                    String providerCellId = "cell:provider:" + operationId;
                    String physicalCellId = "cell:physical:" + operationId;
                    String providerAuthorityId = "provider:" + mechanicId;
                    String physicalAuthorityId = "physical:" + primitiveProfileId;
                    Map<String, Object> providerOutcomeFields = mapOf(
                        "portId", providerCellId + ":outcome",
                        "contractId", operationOutcomeContract,
                        "variants", operationOutcome.variants());
                    if (!operationOutcome.variantClassifications().isEmpty()) {
                        providerOutcomeFields.put("variantClassifications", operationOutcome.variantClassifications());
                    }
                    Map<String, Object> providerExecution = mapOf(
                        "kind", "provider",
                        "authorityId", providerAuthorityId,
                        "authorityDigest", GraphNormalizer.sha256(mapOf("operationCellId", operationCellId, "authorityId", providerAuthorityId)),
                        "protocolRef", "cell-execution-protocol.v1",
                        "providerSlotId", "slot:" + providerCellId,
                        "configuration", configuration);
                    Map<String, Object> providerCell = new LinkedHashMap<>();
                    providerCell.put("cellId", providerCellId);
                    providerCell.put("semanticAddress", capabilityId + "/scenario/" + scenarioId + "/operation/" + operationId + "/provider");
                    providerCell.put("altitude", "provider");
                    providerCell.put("parentCellId", operationCellId);
                    providerCell.put("input", mapOf("portId", providerCellId + ":input", "contractId", operationInputContract));
                    providerCell.put("execution", providerExecution);
                    providerCell.put("outcome", providerOutcomeFields);
                    providerCell.put("sourcePointers", List.of(operationPointer));
                    providerCell.put("sourceAuthorityDigests", List.of(authorityDigest));
                    Map<String, Object> physicalOutcomeFields = mapOf(
                        "portId", physicalCellId + ":outcome",
                        "contractId", operationOutcomeContract,
                        "variants", operationOutcome.variants());
                    if (!operationOutcome.variantClassifications().isEmpty()) {
                        physicalOutcomeFields.put("variantClassifications", operationOutcome.variantClassifications());
                    }
                    Map<String, Object> physicalExecution = mapOf(
                        "kind", "physical",
                        "authorityId", physicalAuthorityId,
                        "authorityDigest", GraphNormalizer.sha256(mapOf("operationCellId", operationCellId, "primitiveProfileId", primitiveProfileId)),
                        "protocolRef", "cell-execution-protocol.v1",
                        "primitiveProfileId", primitiveProfileId,
                        "providerSlotId", "slot:" + physicalCellId,
                        "configuration", configuration);
                    if (declaredPrimitiveProfileId == null) physicalExecution.put("observational", true);
                    Map<String, Object> physicalCell = new LinkedHashMap<>();
                    physicalCell.put("cellId", physicalCellId);
                    physicalCell.put("semanticAddress", capabilityId + "/scenario/" + scenarioId + "/operation/" + operationId + "/physical");
                    physicalCell.put("altitude", "physical");
                    physicalCell.put("parentCellId", providerCellId);
                    physicalCell.put("input", mapOf("portId", physicalCellId + ":input", "contractId", operationOutcomeContract));
                    physicalCell.put("execution", physicalExecution);
                    physicalCell.put("outcome", physicalOutcomeFields);
                    physicalCell.put("sourcePointers", List.of(operationPointer));
                    physicalCell.put("sourceAuthorityDigests", List.of(authorityDigest));
                    cells.add(providerCell);
                    cells.add(physicalCell);
                    sourceMap.put(providerCellId, List.of(operationPointer));
                    sourceMap.put(physicalCellId, List.of(operationPointer));
                    edges.add(edge("edge:descent:" + operationId, "sequence", providerCell, physicalCell,
                        GraphNormalizer.sha256(mapOf("operationCellId", operationCellId, "physicalCellId", physicalCellId)),
                        operationPointer));
                    Map<String, Object> descentReturn = new LinkedHashMap<>();
                    descentReturn.put("edgeId", "edge:descent-return:" + operationId);
                    descentReturn.put("kind", "return");
                    descentReturn.put("from", mapOf("cellId", physicalCellId, "portId", physicalCellId + ":outcome"));
                    descentReturn.put("to", mapOf("cellId", operationCellId, "portId", operationCellId + ":outcome"));
                    descentReturn.put("edgeContractId", operationOutcomeContract);
                    descentReturn.put("authorityDigest", GraphNormalizer.sha256(mapOf("operationCellId", operationCellId, "physicalCellId", physicalCellId)));
                    descentReturn.put("sourcePointers", List.of(operationPointer));
                    edges.add(descentReturn);
                    decompositions.add(mapOf(
                        "parentCellId", operationCellId,
                        "entryCellIds", List.of(providerCellId),
                        "exitCellIds", List.of(physicalCellId),
                        "returnBindingAuthorityId", "binding:return:" + operationCellId));
                    requiredProviderSlots.add(mapOf(
                        "slotId", "slot:" + providerCellId,
                        "cellId", providerCellId,
                        "mechanicId", mechanicId,
                        "profileConstraints", List.of("profile-bound")));
                    requiredProviderSlots.add(mapOf(
                        "slotId", "slot:" + physicalCellId,
                        "cellId", physicalCellId,
                        "mechanicId", mechanicId,
                        "profileConstraints", List.of("profile-bound")));
                }
            }
            if (operationCellIds.isEmpty()) {
                throw new IllegalArgumentException("GRAPH_COMPILER_EMPTY_EXECUTION_AUTHORITY: '" + scenarioId + "'.");
            }
            for (int index = 0; index < operationCellIds.size() - 1; index++) {
                Map<String, Object> fromCell = findCell(cells, operationCellIds.get(index));
                Map<String, Object> toCell = findCell(cells, operationCellIds.get(index + 1));
                edges.add(edge("edge:sequence:" + scenarioId + ":" + (index + 1), "sequence", fromCell, toCell, authorityDigest, "executionAuthorities/" + scenarioId));
            }
            Map<String, Object> lastCell = findCell(cells, operationCellIds.get(operationCellIds.size() - 1));
            Map<String, Object> scenarioCellNode = findCell(cells, scenarioCellId);
            Map<String, Object> scenarioReturn = new LinkedHashMap<>();
            scenarioReturn.put("edgeId", "edge:return:" + scenarioId);
            scenarioReturn.put("kind", "return");
            scenarioReturn.put("from", mapOf("cellId", lastCell.get("cellId"), "portId", object(lastCell.get("outcome")).get("portId")));
            scenarioReturn.put("to", mapOf("cellId", scenarioCellId, "portId", object(scenarioCellNode.get("outcome")).get("portId")));
            scenarioReturn.put("edgeContractId", object(scenarioCellNode.get("outcome")).get("contractId"));
            scenarioReturn.put("authorityDigest", authorityDigest);
            scenarioReturn.put("sourcePointers", List.of(scenarioPointer));
            edges.add(scenarioReturn);
            decompositions.add(mapOf(
                "parentCellId", scenarioCellId,
                "entryCellIds", List.of(operationCellIds.get(0)),
                "exitCellIds", List.of(operationCellIds.get(operationCellIds.size() - 1)),
                "returnBindingAuthorityId", "binding:return:" + scenarioId));
        }

        for (Map<String, Object> invocation : pendingInvocations) {
            Map<String, Object> parentCell = findCell(cells, text(invocation.get("operationCellId")));
            Map<String, Object> targetCell = findCell(cells, "cell:scenario:" + invocation.get("targetScenarioId"));
            if (parentCell == null || targetCell == null) {
                throw new IllegalArgumentException("GRAPH_COMPILER_MISSING_INVOKED_SCENARIO: '" + invocation.get("targetScenarioId") + "'.");
            }
            Set<String> reachableScenarioIds = new LinkedHashSet<>();
            ArrayDeque<String> pendingScenarioIds = new ArrayDeque<>();
            pendingScenarioIds.add(text(invocation.get("targetScenarioId")));
            while (!pendingScenarioIds.isEmpty()) {
                String scenarioId = pendingScenarioIds.removeFirst();
                if (reachableScenarioIds.contains(scenarioId)) continue;
                reachableScenarioIds.add(scenarioId);
                for (Object item : transitions) {
                    Map<String, Object> transition = object(item, "TRANSITION");
                    String fromScenarioId = text(object(transition.get("from"), "TRANSITION_FROM").get("scenarioId"), "FROM_SCENARIO_ID");
                    if (scenarioId.equals(fromScenarioId)) {
                        pendingScenarioIds.addLast(text(object(transition.get("to"), "TRANSITION_TO").get("scenarioId"), "TO_SCENARIO_ID"));
                    }
                }
            }
            List<Map<String, Object>> exitCells = new ArrayList<>();
            for (Object item : scenarios) {
                Map<String, Object> scenario = object(item, "SCENARIO");
                String scenarioId = text(scenario.get("scenarioId"), "SCENARIO_ID");
                if (reachableScenarioIds.contains(scenarioId) && Boolean.TRUE.equals(object(scenario.get("outcome"), "SCENARIO_OUTCOME").get("terminal"))) {
                    Map<String, Object> cell = findCell(cells, "cell:scenario:" + scenarioId);
                    if (cell != null) exitCells.add(cell);
                }
            }
            if (exitCells.isEmpty()) exitCells.add(targetCell);
            for (Map<String, Object> exitCell : exitCells) {
                Map<String, Object> invokeReturn = new LinkedHashMap<>();
                invokeReturn.put("edgeId", "edge:invoke-return:" + invocation.get("operationCellId") + ":" + exitCell.get("cellId"));
                invokeReturn.put("kind", "return");
                invokeReturn.put("from", mapOf("cellId", exitCell.get("cellId"), "portId", object(exitCell.get("outcome")).get("portId")));
                invokeReturn.put("to", mapOf("cellId", parentCell.get("cellId"), "portId", object(parentCell.get("outcome")).get("portId")));
                invokeReturn.put("edgeContractId", object(parentCell.get("outcome")).get("contractId"));
                invokeReturn.put("authorityDigest", GraphNormalizer.sha256(mapOf("parent", parentCell.get("cellId"), "target", exitCell.get("cellId"))));
                invokeReturn.put("sourcePointers", List.of(invocation.get("pointer")));
                if (!Objects.equals(object(exitCell.get("outcome")).get("contractId"), object(parentCell.get("outcome")).get("contractId"))
                    && !"semantic-value.v1".equals(object(parentCell.get("outcome")).get("contractId"))) {
                    invokeReturn.put("bindingAuthorityId", "binding:invoke-return:" + invocation.get("operationCellId"));
                }
                edges.add(invokeReturn);
            }
            List<String> exitCellIds = new ArrayList<>();
            for (Map<String, Object> exitCell : exitCells) exitCellIds.add(text(exitCell.get("cellId")));
            decompositions.add(mapOf(
                "parentCellId", parentCell.get("cellId"),
                "entryCellIds", List.of(targetCell.get("cellId")),
                "exitCellIds", exitCellIds,
                "returnBindingAuthorityId", "binding:invoke-return:" + invocation.get("operationCellId")));
        }

        for (int index = 0; index < transitions.size(); index++) {
            Map<String, Object> transition = object(transitions.get(index), "TRANSITION");
            Map<String, Object> from = object(transition.get("from"), "TRANSITION_FROM");
            Map<String, Object> to = object(transition.get("to"), "TRANSITION_TO");
            Map<String, Object> fromCell = findCell(cells, "cell:scenario:" + text(from.get("scenarioId"), "FROM_SCENARIO_ID"));
            Map<String, Object> toCell = findCell(cells, "cell:scenario:" + text(to.get("scenarioId"), "TO_SCENARIO_ID"));
            if (fromCell == null || toCell == null) {
                throw new IllegalArgumentException("GRAPH_COMPILER_MISSING_TRANSITION_ENDPOINT: '" + transition.get("transitionId") + "'.");
            }
            String topologyKind = optionalText(transition.get("topologyKind"));
            if (topologyKind == null) topologyKind = "sequence";
            String groupId = optionalText(transition.get("edgeGroupId"));
            Map<String, Object> edge = new LinkedHashMap<>();
            edge.put("edgeId", "edge:" + text(transition.get("transitionId"), "TRANSITION_ID"));
            edge.put("kind", topologyKind);
            edge.put("from", mapOf("cellId", fromCell.get("cellId"), "portId", object(fromCell.get("outcome")).get("portId")));
            edge.put("to", mapOf("cellId", toCell.get("cellId"), "portId", object(toCell.get("input")).get("portId")));
            edge.put("edgeContractId", text(to.get("contractId"), "TO_CONTRACT_ID"));
            edge.put("authorityDigest", GraphNormalizer.sha256(transition));
            edge.put("sourcePointers", List.of("transitions#/" + index));
            String selectsVariant = optionalText(transition.get("selectsVariant"));
            if (selectsVariant != null) edge.put("selectsVariant", selectsVariant);
            String bindingAuthorityId = optionalText(transition.get("bindingAuthorityId"));
            if (bindingAuthorityId != null) edge.put("bindingAuthorityId", bindingAuthorityId);
            if (groupId != null) edge.put("groupId", groupId);
            String joinSlotId = optionalText(transition.get("joinSlotId"));
            if (joinSlotId != null) edge.put("joinSlotId", joinSlotId);
            String recurrenceAuthorityId = optionalText(transition.get("recurrenceAuthorityId"));
            if (recurrenceAuthorityId != null) edge.put("recurrenceAuthorityId", recurrenceAuthorityId);
            edges.add(edge);
        }

        for (Object item : listOrEmpty(sources.get("edgeGroups"))) edgeGroups.add(object(item, "EDGE_GROUP"));
        for (Object item : listOrEmpty(sources.get("recurrenceAuthorities"))) recurrenceAuthorities.add(object(item, "RECURRENCE_AUTHORITY"));

        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("capabilityId", capabilityId);
        authority.put("authorityDigest", authorityDigest);
        authority.put("sourceRefs", sources.get("sourceRefs") != null ? strings(sources.get("sourceRefs")) : List.of("capability.authority.json"));
        // Graph-v2 is declared by the sources themselves; graph-v1 keeps its
        // exact output, so a v1 document carrying dispatch fields drops them.
        boolean graphV2 = "sda-semantic-execution-graph.v2".equals(optionalText(sources.get("graphType")));
        Map<String, Object> graph = new LinkedHashMap<>();
        graph.put("graphType", graphV2 ? "sda-semantic-execution-graph.v2" : "sda-semantic-execution-graph.v1");
        graph.put("graphId", "graph:" + capabilityId);
        graph.put("graphVersion", "1.0.0");
        graph.put("rootCellId", "cell:scenario:" + rootScenarioId);
        graph.put("authority", authority);
        graph.put("cells", cells);
        graph.put("edges", edges);
        graph.put("decompositions", decompositions);
        graph.put("edgeGroups", edgeGroups);
        graph.put("recurrenceAuthorities", recurrenceAuthorities);
        graph.put("requiredProviderSlots", requiredProviderSlots);
        if (graphV2) {
            for (String key : List.of("requiredExecutionFeatures", "readyArbitration", "executionBudget", "dispatchAuthorities")) {
                if (sources.get(key) != null) graph.put(key, sources.get(key));
            }
        }
        Map<String, Object> normalized = GraphNormalizer.normalizeGraph(graph);
        Map<String, Object> admission = validator.validate(normalized);
        if (!"ADMITTED".equals(admission.get("disposition"))) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_REJECTED: " + JsonDocuments.canonicalize(admission.get("findings")));
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("graph", normalized);
        result.put("sourceMap", sourceMap);
        return result;
    }

    private Map<String, Object> edge(
        String edgeId,
        String kind,
        Map<String, Object> from,
        Map<String, Object> to,
        String authorityDigest,
        String sourcePointer
    ) {
        Map<String, Object> fromInput = object(from.get("input"));
        Map<String, Object> toInput = object(to.get("input"));
        Map<String, Object> fromOutcome = object(from.get("outcome"));
        Map<String, Object> edge = new LinkedHashMap<>();
        edge.put("edgeId", edgeId);
        edge.put("kind", kind);
        edge.put("from", mapOf("cellId", from.get("cellId"), "portId", fromOutcome.get("portId")));
        edge.put("to", mapOf("cellId", to.get("cellId"), "portId", toInput.get("portId")));
        edge.put("edgeContractId", toInput.get("contractId"));
        edge.put("authorityDigest", authorityDigest);
        edge.put("sourcePointers", List.of(sourcePointer));
        if (!Objects.equals(fromOutcome.get("contractId"), toInput.get("contractId"))) {
            edge.put("bindingAuthorityId", "binding:" + edgeId);
        }
        return edge;
    }

    private static Map<String, Object> findCell(List<Map<String, Object>> cells, String cellId) {
        for (Map<String, Object> cell : cells) {
            if (cellId.equals(cell.get("cellId"))) return cell;
        }
        return null;
    }

    private record DeclaredOutcomeVariants(List<String> variants, Map<String, Object> variantClassifications) {}

    private static DeclaredOutcomeVariants declaredOutcomeVariants(Object values, String label) {
        List<String> variants = new ArrayList<>();
        Map<String, Object> variantClassifications = new LinkedHashMap<>();
        for (Object value : array(values, label)) {
            if (value instanceof String string) {
                variants.add(text(string, label));
                continue;
            }
            Map<String, Object> declared = object(value, label);
            String variantId = text(declared.get("variantId"), label);
            variants.add(variantId);
            if (!declared.containsKey("classification")) continue;
            Object classification = declared.get("classification");
            if (!(classification instanceof String string) || !DECLARED_CLASSIFICATIONS.contains(string)) {
                throw new IllegalArgumentException(
                    "GRAPH_COMPILER_INVALID_OUTCOME_CLASSIFICATION: '" + String.valueOf(classification) + "'.");
            }
            variantClassifications.put(variantId, string);
        }
        return new DeclaredOutcomeVariants(variants, variantClassifications);
    }

    private static Map<String, Object> object(Object value, String label) {
        if (value instanceof Map<?, ?>) return cast(value);
        throw new IllegalArgumentException("GRAPH_COMPILER_INVALID_" + label);
    }

    private static Map<String, Object> object(Object value) {
        return cast(value);
    }

    private static List<Object> array(Object value, String label) {
        if (value instanceof List<?> list) return new ArrayList<>(list);
        throw new IllegalArgumentException("GRAPH_COMPILER_INVALID_" + label);
    }

    private static String text(Object value, String label) {
        if (value instanceof String string && !string.isEmpty()) return string;
        throw new IllegalArgumentException("GRAPH_COMPILER_INVALID_" + label);
    }

    private static String text(Object value) {
        return String.valueOf(value);
    }

    private static String optionalText(Object value) {
        if (value instanceof String string && !string.isEmpty()) return string;
        return null;
    }

    private static List<String> strings(Object value) {
        List<String> result = new ArrayList<>();
        if (value instanceof List<?> values) for (Object item : values) result.add(String.valueOf(item));
        return result;
    }

    private static List<Map<String, Object>> listOf(Object value) {
        List<Map<String, Object>> result = new ArrayList<>();
        if (value instanceof List<?> values) for (Object item : values) result.add(cast(item));
        return result;
    }

    private static List<Object> listOrEmpty(Object value) {
        if (value instanceof List<?> list) return new ArrayList<>(list);
        return new ArrayList<>();
    }

    private static Map<String, Object> mapOf(Object... pairs) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int index = 0; index < pairs.length; index += 2) map.put((String) pairs[index], pairs[index + 1]);
        return map;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
