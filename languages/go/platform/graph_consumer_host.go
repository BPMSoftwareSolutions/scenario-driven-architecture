package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// GraphEventPort is a host-registered event-port implementation.
type GraphEventPort func(binding map[string]any, input any, context map[string]any) (any, error)

// GraphStateProjection is a host-registered state-projection implementation.
type GraphStateProjection func(binding map[string]any, input any, context map[string]any) (any, error)

// GraphPlatformEffectDispatcher dispatches a declared platform operation kind.
type GraphPlatformEffectDispatcher func(operationKind string, options map[string]any) (any, error)

const graphMechanicRegistryPath = "kernel/semantic-authority/consumer/go-mechanic-registry.authority.v1.json"

// GraphConsumerHost executes a graph-native v3 plan through registry-declared
// capabilities resolved to host-registered implementations.
type GraphConsumerHost struct {
	eventPorts               map[string]GraphEventPort
	stateProjections         map[string]GraphStateProjection
	platformEffectDispatcher GraphPlatformEffectDispatcher
	declaredEventPorts       map[string]string
	declaredStateProjections map[string]string
	engine                   SemanticTransformationEngine
	effectContext            *GovernedEffectContext
}

// NewGraphConsumerHost builds a host with the default mechanic registry.
func NewGraphConsumerHost(eventPorts map[string]GraphEventPort, stateProjections map[string]GraphStateProjection) *GraphConsumerHost {
	return NewGraphConsumerHostWithRegistry(eventPorts, stateProjections, nil, loadDefaultGraphRegistry())
}

// NewGraphConsumerHostWithRegistry builds a host with an explicit registry.
func NewGraphConsumerHostWithRegistry(
	eventPorts map[string]GraphEventPort,
	stateProjections map[string]GraphStateProjection,
	dispatcher GraphPlatformEffectDispatcher,
	registry map[string]any,
) *GraphConsumerHost {
	if eventPorts == nil {
		eventPorts = map[string]GraphEventPort{}
	}
	if stateProjections == nil {
		stateProjections = map[string]GraphStateProjection{}
	}
	if registry == nil {
		registry = map[string]any{}
	}
	return &GraphConsumerHost{
		eventPorts:               eventPorts,
		stateProjections:         stateProjections,
		platformEffectDispatcher: dispatcher,
		declaredEventPorts:       hostDeclarations(registry, "eventPorts"),
		declaredStateProjections: hostDeclarations(registry, "stateProjections"),
		effectContext:            CreateGovernedEffectContext(nil),
	}
}

// ExecuteGraphPlan is the package-level entry using implementations carried in
// options ("eventPorts", "stateProjections", "platformEffectDispatcher",
// "mechanicRegistry").
func ExecuteGraphPlan(application map[string]any, input any, options map[string]any) (map[string]any, error) {
	host := NewGraphConsumerHostWithRegistry(
		hostOptionConstructor[GraphEventPort](options, "eventPorts"),
		hostOptionConstructor[GraphStateProjection](options, "stateProjections"),
		hostOptionDispatcher(options),
		hostOptionRegistry(options),
	)
	return host.ExecuteGraphPlan(application, input, options)
}

// ExecuteGraphPlan executes a graph-native v3 plan.
func (h *GraphConsumerHost) ExecuteGraphPlan(application map[string]any, input any, options map[string]any) (map[string]any, error) {
	if options == nil {
		options = map[string]any{}
	}
	plan := objectValue(application["plan"])
	if plan == nil {
		return nil, fmt.Errorf("CONSUMER_EXECUTION_PLAN_REQUIRED")
	}
	graph := objectValue(plan["canonicalGraph"])
	overlay := objectValue(plan["realizationOverlay"])
	cellByID := map[string]map[string]any{}
	for _, cell := range objectSlice(graph["cells"]) {
		cellByID[textValue(cell["cellId"])] = cell
	}
	authorityByCell := map[string]string{}
	for cellID, cell := range cellByID {
		authorityByCell[cellID] = textValue(objectValue(cell["execution"])["authorityId"])
	}

	provider := h.graphProvider(graph, options, input, cellByID, authorityByCell)
	providers := map[string]GraphProvider{}
	for _, binding := range objectSlice(overlay["providerBindings"]) {
		providers[textValue(binding["providerProfileId"])] = provider
	}

	admission, err := hostContractAdmission(plan["contractCatalog"])
	if err != nil {
		return nil, err
	}
	var admissionFailure error
	admitContract := func(contractID string, value any, _ string, _ string) bool {
		admitted, admitErr := admission(contractID, value)
		if admitErr != nil {
			if admissionFailure == nil {
				admissionFailure = admitErr
			}
			return false
		}
		return admitted
	}

	rootExecutionID := textValue(options["rootExecutionId"])
	schedulerOptions := GraphSchedulerOptions{
		Providers:     providers,
		AdmitContract: admitContract,
		ProjectBinding: func(bindingAuthorityID string, value any, context GraphBindingContext) (any, error) {
			return h.projectBinding(plan, input, options, bindingAuthorityID, value, context)
		},
		RootExecutionID: rootExecutionID,
	}
	if cancelled, ok := options["cancelled"].(func() bool); ok {
		schedulerOptions.Cancelled = cancelled
	}
	scheduler, err := NewSemanticExecutionGraphSchedulerWithOptions(plan, schedulerOptions)
	if err != nil {
		return nil, err
	}
	graphResult, err := scheduler.Execute(input, rootExecutionID)
	if err != nil {
		return nil, err
	}
	if admissionFailure != nil {
		return nil, admissionFailure
	}

	executions := []any{}
	for _, raw := range objectSlice(graphResult["cellTestimony"]) {
		testimony := raw
		cell := cellByID[textValue(testimony["cellId"])]
		if cell == nil || textValue(cell["altitude"]) != "scenario" {
			continue
		}
		executions = append(executions, map[string]any{
			"executionId":       testimony["cellExecutionId"],
			"rootExecutionId":   testimony["rootExecutionId"],
			"parentExecutionId": testimony["parentCellExecutionId"],
			"scenarioId":        hostScenarioIDForCell(graph, textValue(testimony["cellId"])),
			"disposition":       testimony["disposition"],
			"outcome":           nil,
		})
	}
	disposition := graphResult["disposition"]
	if textValue(disposition) == "completed" {
		disposition = "terminated"
	}
	result := map[string]any{
		"disposition":    disposition,
		"outcome":        graphResult["outcome"],
		"executions":     executions,
		"observations":   []any{},
		"graphExecution": graphResult,
	}
	return result, nil
}

func (h *GraphConsumerHost) graphProvider(
	graph map[string]any,
	options map[string]any,
	rootInput any,
	cellByID map[string]map[string]any,
	authorityByCell map[string]string,
) GraphProvider {
	terminalCells := hostFixtureTerminalCells(graph)
	graphOutcomes := hostObjectMap(options["graphOutcomes"])
	graphOutcomeCatalog := hostObjectMap(options["graphOutcomeCatalog"])
	portOutcomes := hostObjectMap(options["portOutcomes"])
	occurrenceByKey := map[string]int{}
	collectionOccurrenceByCell := map[string]int{}

	return func(input any, context GraphExecutionContext) (GraphProviderOutcome, error) {
		cellID := context.CellID
		configuration := context.Configuration
		scenarioID := terminalCells[cellID]
		portID := ""
		if configuration != nil && textValue(configuration["kind"]) == "invoke-port" {
			if declared, ok := configuration["portId"].(string); ok {
				portID = declared
			}
		}
		if portID == "" {
			if cell := cellByID[cellID]; cell != nil {
				portID = strings.Split(textValue(cell["semanticAddress"]), "#/")[0]
			}
		}

		var declared any
		if scenarioID != "" {
			if value, present := graphOutcomes[scenarioID]; present && value != nil {
				declared = value
			}
		}
		if declared == nil && portID != "" {
			if declaredPort, present := portOutcomes[portID]; present {
				fixtureOutput, err := hostFixturePortOutput(portID, declaredPort, input)
				if err != nil {
					return GraphProviderOutcome{}, err
				}
				declared = map[string]any{"outcomeValue": fixtureOutput}
			}
		}
		if declared != nil {
			occurrenceKey := scenarioID
			if occurrenceKey == "" {
				occurrenceKey = portID
			}
			occurrence := occurrenceByKey[occurrenceKey]
			occurrenceByKey[occurrenceKey] = occurrence + 1
			selected := declared
			if candidates, ok := declared.([]any); ok {
				index := occurrence
				if index >= len(candidates) {
					index = len(candidates) - 1
				}
				if index < 0 {
					index = 0
				}
				if len(candidates) > 0 {
					selected = candidates[index]
				}
			}
			selectedMap := hostObjectMap(selected)
			if selectedMap == nil {
				return GraphProviderOutcome{}, fmt.Errorf("FIXTURE_GRAPH_OUTCOME_INVALID: '%s'.", occurrenceKey)
			}
			var referenced any
			if reference, ok := selectedMap["outcomeRef"].(string); ok {
				value, present := graphOutcomeCatalog[reference]
				if !present {
					return GraphProviderOutcome{}, fmt.Errorf("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '%s'.", reference)
				}
				referenced = value
			}
			fixtureValue := selectedMap["outcomeValue"]
			if fixtureValue == nil {
				fixtureValue = referenced
			}
			if fixtureValue == nil {
				fixtureValue = input
				if rootObject, ok := rootInput.(map[string]any); ok {
					fixtureValue = hostDeepCopy(rootObject)
					if variant, ok := selectedMap["outcomeVariant"].(string); ok {
						clone := hostObjectMap(fixtureValue)
						clone["outcomeVariant"] = variant
						fixtureValue = clone
					}
				}
			}
			resolved, err := hostResolveFixtureGraphValue(fixtureValue, graphOutcomeCatalog)
			if err != nil {
				return GraphProviderOutcome{}, err
			}
			outcome := GraphProviderOutcome{OutcomeValue: hostDeepCopy(resolved)}
			if variant, ok := selectedMap["outcomeVariant"].(string); ok {
				outcome.OutcomeVariant = variant
			}
			if disposition, ok := selectedMap["disposition"].(string); ok {
				outcome.Disposition = disposition
			}
			return outcome, nil
		}

		if configuration != nil && textValue(configuration["kind"]) == "invoke-port" {
			if sourceBinding := hostObjectMap(configuration["binding"]); sourceBinding != nil {
				platformCapabilityID := textValue(sourceBinding["platformCapabilityId"])
				bindingConfiguration := hostObjectMap(sourceBinding["configuration"])
				if bindingConfiguration == nil {
					bindingConfiguration = map[string]any{}
				}
				operationKind := textValue(bindingConfiguration["operationKind"])
				if operationKind != "" && operationKind != "invoke-port" {
					if h.platformEffectDispatcher == nil {
						return GraphProviderOutcome{}, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: '%s'.", operationKind)
					}
					dispatched, err := h.platformEffectDispatcher(operationKind, map[string]any{
						"input":           input,
						"configuration":   bindingConfiguration,
						"options":         options,
						"rootExecutionId": context.RootExecutionID,
					})
					if err != nil {
						return GraphProviderOutcome{}, err
					}
					return GraphProviderOutcome{OutcomeValue: dispatched}, nil
				}
				port, err := h.resolveEventPort(platformCapabilityID)
				if err != nil {
					return GraphProviderOutcome{}, err
				}
				invocationBinding := map[string]any{
					"bindingId":            "port:" + textValue(configuration["portId"]),
					"mechanicType":         "event-port",
					"providerCapabilityId": platformCapabilityID,
					"configuration":        bindingConfiguration,
				}
				portContext := map[string]any{
					"rootInput":       context.RootInput,
					"rootExecutionId": context.RootExecutionID,
					"cellId":          context.CellID,
					"cellExecutionId": context.CellExecutionID,
					"executions":      []any{},
					"signal":          options["signal"],
				}
				produced, err := port(invocationBinding, input, portContext)
				if err != nil {
					return GraphProviderOutcome{}, err
				}
				return GraphProviderOutcome{OutcomeValue: produced}, nil
			}
		}

		var expression any = configuration
		if configuration != nil {
			if sourceBinding := hostObjectMap(configuration["binding"]); sourceBinding != nil {
				if bindingConfiguration := hostObjectMap(sourceBinding["configuration"]); bindingConfiguration != nil {
					if candidate, present := bindingConfiguration["expression"]; present && candidate != nil {
						expression = candidate
					}
				}
			}
		}
		if expressionMap := hostObjectMap(expression); expressionMap != nil {
			if operation, ok := expressionMap["op"].(string); ok {
				transformationInput := input
				if context.DecompositionInput != nil {
					transformationInput = context.DecompositionInput
				}
				root := context.RootInput
				if root == nil {
					root = input
				}
				outcomeValue, evaluateErr := h.engine.TransformScoped(expressionMap, transformationInput, root)
				if evaluateErr != nil {
					return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "VALUE"}, nil
				}
				if outcomeValue == nil {
					pathScope := ""
					if operation == "path" {
						pathScope = "input"
						if from, ok := expressionMap["from"].(string); ok && from != "" {
							pathScope = from
						}
					}
					if pathScope == "input" || pathScope == "root" {
						return GraphProviderOutcome{OutcomeValue: false, OutcomeVariant: "FALSE"}, nil
					}
					return GraphProviderOutcome{}, fmt.Errorf("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE")
				}
				if hostCollectionOperator(operation) {
					occurrence := collectionOccurrenceByCell[cellID]
					collectionOccurrenceByCell[cellID] = occurrence + 1
					iterations := 0
					if from := expressionMap["from"]; from != nil {
						if source, sourceErr := h.engine.TransformScoped(hostObjectMap(from), transformationInput, root); sourceErr == nil {
							if items, ok := source.([]any); ok {
								iterations = len(items)
							}
						}
					}
					variant := "STOP"
					if occurrence < iterations {
						variant = "CONTINUE"
					}
					return GraphProviderOutcome{OutcomeValue: outcomeValue, OutcomeVariant: variant}, nil
				}
				return GraphProviderOutcome{OutcomeValue: outcomeValue}, nil
			}
		}
		if authorityByCell[cellID] == "mechanic:identity.v1" {
			return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "VALUE"}, nil
		}
		return GraphProviderOutcome{}, fmt.Errorf("UNDECLARED_EXECUTION_MECHANIC: '%s'.", cellID)
	}
}

func (h *GraphConsumerHost) projectBinding(
	plan map[string]any,
	rootInput any,
	options map[string]any,
	bindingAuthorityID string,
	value any,
	context GraphBindingContext,
) (any, error) {
	var authority map[string]any
	for _, candidate := range objectSlice(plan["bindingAuthorities"]) {
		if textValue(candidate["id"]) == bindingAuthorityID {
			authority = candidate
			break
		}
	}
	if authority == nil {
		return nil, fmt.Errorf("EDGE_BINDING_AUTHORITY_MISSING: '%s'.", bindingAuthorityID)
	}
	sourceBinding := objectValue(authority["binding"])
	if sourceBinding == nil {
		return nil, fmt.Errorf("EDGE_BINDING_REALIZATION_MISSING: '%s'.", bindingAuthorityID)
	}
	platformCapabilityID := textValue(sourceBinding["platformCapabilityId"])
	projector, err := h.resolveStateProjection(platformCapabilityID)
	if err != nil {
		return nil, err
	}
	configuration := map[string]any{}
	if declared := objectValue(sourceBinding["configuration"]); declared != nil {
		configuration = declared
	}
	binding := map[string]any{
		"bindingId":            "projection:" + bindingAuthorityID,
		"mechanicType":         "state-projection",
		"providerCapabilityId": platformCapabilityID,
		"configuration":        configuration,
	}
	projectionContext := map[string]any{
		"rootInput":             rootInput,
		"rootExecutionId":       context.RootExecutionID,
		"sourceCellExecutionId": context.SourceCellExecutionID,
		"signal":                options["signal"],
	}
	return projector(binding, value, projectionContext)
}

func (h *GraphConsumerHost) resolveEventPort(platformCapabilityID string) (GraphEventPort, error) {
	if export := h.declaredEventPorts[platformCapabilityID]; export != "" {
		if port := h.eventPorts[export]; port != nil {
			return port, nil
		}
		if port := h.builtinEventPorts()[export]; port != nil {
			return port, nil
		}
	}
	return nil, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: '%s'.", platformCapabilityID)
}

func (h *GraphConsumerHost) builtinEventPorts() map[string]GraphEventPort {
	return map[string]GraphEventPort{
		"bindExternalCredentialReference": func(binding map[string]any, input any, context map[string]any) (any, error) {
			configuration := hostObjectMap(binding["configuration"])
			if configuration == nil {
				configuration = map[string]any{}
			}
			return BindExternalCredentialReference(configuration, input, effectGraphExecutionContext(context), h.effectContext)
		},
		"observeGovernedHttpExchange": func(binding map[string]any, input any, context map[string]any) (any, error) {
			configuration := hostObjectMap(binding["configuration"])
			if configuration == nil {
				configuration = map[string]any{}
			}
			return ObserveGovernedHTTPExchange(configuration, input, effectGraphExecutionContext(context), h.effectContext)
		},
	}
}

func effectGraphExecutionContext(context map[string]any) GraphExecutionContext {
	return GraphExecutionContext{RootExecutionID: textValue(context["rootExecutionId"])}
}

func (h *GraphConsumerHost) resolveStateProjection(platformCapabilityID string) (GraphStateProjection, error) {
	if export := h.declaredStateProjections[platformCapabilityID]; export != "" {
		if projection := h.stateProjections[export]; projection != nil {
			return projection, nil
		}
	}
	return nil, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: '%s'.", platformCapabilityID)
}

// CreateSynchronousSchemaAdmission builds a synchronous contract admission
// function from a plan contract catalog.
func CreateSynchronousSchemaAdmission(contractCatalog any) (func(contractID string, value any) (bool, error), error) {
	return hostContractAdmission(contractCatalog)
}

func hostContractAdmission(contractCatalog any) (func(contractID string, value any) (bool, error), error) {
	contracts := hostObjectMap(hostField(contractCatalog, "contracts"))
	if contracts == nil {
		return nil, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.")
	}
	schemas := map[string]map[string]any{}
	for contractID, rawEntry := range contracts {
		schemaRaw := hostField(rawEntry, "schema")
		if schemaRaw == nil {
			return nil, fmt.Errorf("CONTRACT_AUTHORITY_INVALID: '%s'.", contractID)
		}
		if err := hostVerifySchemaDigest(rawEntry, schemaRaw, contractID); err != nil {
			return nil, err
		}
		normalized := hostObjectMap(denormalizeValue(schemaRaw))
		if normalized == nil {
			normalized = map[string]any{}
		}
		schemas[contractID] = normalized
	}
	if _, present := schemas["semantic-value.v1"]; !present {
		schemas["semantic-value.v1"] = hostSemanticValueSchema()
	}
	platform := &AdmittedConsumerPlatform{}
	return func(contractID string, value any) (bool, error) {
		if contractID == "semantic-value.v1" {
			return true, nil
		}
		schema, present := schemas[contractID]
		if !present {
			return false, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: schema '%s' is unavailable.", contractID)
		}
		if _, err := platform.AdmitSchema(schema, value); err != nil {
			return false, nil
		}
		return true, nil
	}, nil
}

func hostVerifySchemaDigest(entry any, schema any, contractID string) error {
	declared := textValue(hostField(entry, "schemaDigest"))
	if declared == "" {
		return nil
	}
	encoded, err := json.Marshal(schema)
	if err != nil {
		return err
	}
	digest := sha256.Sum256(encoded)
	observed := hex.EncodeToString(digest[:])
	normalized := strings.TrimPrefix(declared, "sha256:")
	if !strings.EqualFold(observed, normalized) {
		subject := textValue(hostField(entry, "schemaId"))
		if subject == "" {
			subject = contractID
		}
		return fmt.Errorf("CONTRACT_AUTHORITY_DIGEST_MISMATCH: '%s'.", subject)
	}
	return nil
}

func hostSemanticValueSchema() map[string]any {
	oneOf := []any{}
	for _, schemaType := range []string{"null", "boolean", "number", "string", "array", "object"} {
		oneOf = append(oneOf, map[string]any{"type": schemaType})
	}
	return map[string]any{
		"$schema": "https://json-schema.org/draft/2020-12/schema",
		"$id":     "https://schemas.scenario-driven.dev/kernel/semantic-value.v1.schema.json",
		"oneOf":   oneOf,
	}
}

func hostScenarioIDForCell(graph map[string]any, cellID string) string {
	cells := map[string]map[string]any{}
	for _, cell := range objectSlice(graph["cells"]) {
		cells[textValue(cell["cellId"])] = cell
	}
	cell := cells[cellID]
	for cell != nil && textValue(cell["altitude"]) != "scenario" {
		parent := textValue(cell["parentCellId"])
		if parent == "" {
			cell = nil
			break
		}
		cell = cells[parent]
	}
	if cell == nil {
		return ""
	}
	parts := strings.Split(textValue(cell["semanticAddress"]), "/scenario/")
	return parts[len(parts)-1]
}

func hostFixtureTerminalCells(graph map[string]any) map[string]string {
	decompositions := map[string]map[string]any{}
	for _, decomposition := range objectSlice(graph["decompositions"]) {
		decompositions[textValue(decomposition["parentCellId"])] = decomposition
	}
	result := map[string]string{}
	for _, cell := range objectSlice(graph["cells"]) {
		if textValue(cell["altitude"]) != "scenario" {
			continue
		}
		cellID := textValue(cell["cellId"])
		cursor := cellID
		if decomposition := decompositions[cellID]; decomposition != nil {
			exits := stringSlice(decomposition["exitCellIds"])
			if len(exits) > 0 {
				cursor = exits[len(exits)-1]
			}
		}
		if scenarioID := hostScenarioIDForCell(graph, cellID); scenarioID != "" {
			result[cursor] = scenarioID
		}
	}
	return result
}

func hostFixturePortOutput(portID string, declared any, input any) (any, error) {
	selected := declared
	if declaredMap := hostObjectMap(declared); declaredMap != nil {
		if byCarrier := hostObjectMap(declaredMap["byCarrierType"]); byCarrier != nil {
			carrierType := ""
			if inputMap := hostObjectMap(input); inputMap != nil {
				if value, ok := inputMap["carrierType"].(string); ok {
					carrierType = value
				}
			}
			if candidate, present := byCarrier[carrierType]; present && candidate != nil {
				selected = candidate
			}
		}
	}
	selectedMap := hostObjectMap(selected)
	if selectedMap == nil {
		return nil, fmt.Errorf("FIXTURE_PORT_OUTCOME_INVALID: '%s'.", portID)
	}
	if textValue(selectedMap["status"]) == "FAILURE" {
		code := textValue(hostField(selectedMap["error"], "code"))
		if code == "" {
			return nil, fmt.Errorf("FIXTURE_PORT_FAILURE: '%s'.", portID)
		}
		return nil, fmt.Errorf("%s", code)
	}
	if output, present := selectedMap["output"]; present {
		return hostDeepCopy(output), nil
	}
	if _, present := selectedMap["status"]; !present {
		return hostDeepCopy(selectedMap), nil
	}
	return nil, fmt.Errorf("FIXTURE_PORT_OUTPUT_MISSING: '%s'.", portID)
}

func hostResolveFixtureGraphValue(value any, catalog map[string]any) (any, error) {
	return hostResolveFixtureGraphValueStack(value, catalog, nil)
}

func hostResolveFixtureGraphValueStack(value any, catalog map[string]any, stack []string) (any, error) {
	if items, ok := value.([]any); ok {
		result := make([]any, len(items))
		for index, item := range items {
			resolved, err := hostResolveFixtureGraphValueStack(item, catalog, stack)
			if err != nil {
				return nil, err
			}
			result[index] = resolved
		}
		return result, nil
	}
	object := hostObjectMap(value)
	if object == nil {
		return hostDeepCopy(value), nil
	}
	if len(object) == 1 {
		if reference, ok := object["$fixtureRef"].(string); ok {
			referenced, present := catalog[reference]
			if !present {
				return nil, fmt.Errorf("FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '%s'.", reference)
			}
			for _, prior := range stack {
				if prior == reference {
					return nil, fmt.Errorf("FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '%s'.", strings.Join(append(append([]string{}, stack...), reference), " -> "))
				}
			}
			return hostResolveFixtureGraphValueStack(referenced, catalog, append(append([]string{}, stack...), reference))
		}
	}
	result := map[string]any{}
	for key, item := range object {
		resolved, err := hostResolveFixtureGraphValueStack(item, catalog, stack)
		if err != nil {
			return nil, err
		}
		result[key] = resolved
	}
	return result, nil
}

func hostDeclarations(registry map[string]any, key string) map[string]string {
	result := map[string]string{}
	for _, entry := range objectSlice(registry[key]) {
		capabilityID := textValue(entry["platformCapabilityId"])
		if export := textValue(entry["providerExport"]); export != "" {
			result[capabilityID] = export
		}
	}
	return result
}

func hostCollectionOperator(operation string) bool {
	switch operation {
	case "map", "flat-map", "filter", "find", "some", "every":
		return true
	default:
		return false
	}
}

func hostObjectMap(value any) map[string]any {
	switch typed := value.(type) {
	case map[string]any:
		return typed
	case *jsonObject:
		result := make(map[string]any, typed.length())
		for _, key := range typed.order {
			result[key] = typed.fields[key]
		}
		return result
	default:
		return nil
	}
}

func hostField(value any, key string) any {
	switch typed := value.(type) {
	case map[string]any:
		return typed[key]
	case *jsonObject:
		field, _ := typed.get(key)
		return field
	default:
		return nil
	}
}

func hostDeepCopy(value any) any {
	switch typed := value.(type) {
	case map[string]any:
		result := make(map[string]any, len(typed))
		for key, item := range typed {
			result[key] = hostDeepCopy(item)
		}
		return result
	case *jsonObject:
		result := make(map[string]any, typed.length())
		for _, key := range typed.order {
			result[key] = hostDeepCopy(typed.fields[key])
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = hostDeepCopy(item)
		}
		return result
	default:
		return value
	}
}

func loadDefaultGraphRegistry() map[string]any {
	path, found := hostFindRepositoryFile(graphMechanicRegistryPath)
	if !found {
		return map[string]any{}
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return map[string]any{}
	}
	var registry map[string]any
	if err := json.Unmarshal(content, &registry); err != nil {
		return map[string]any{}
	}
	return registry
}

func hostFindRepositoryFile(relative string) (string, bool) {
	directory, err := os.Getwd()
	if err != nil {
		return "", false
	}
	for {
		candidate := filepath.Join(directory, filepath.FromSlash(relative))
		if info, statErr := os.Stat(candidate); statErr == nil && !info.IsDir() {
			return candidate, true
		}
		parent := filepath.Dir(directory)
		if parent == directory {
			return "", false
		}
		directory = parent
	}
}

func hostOptionRegistry(options map[string]any) map[string]any {
	if options == nil {
		return nil
	}
	if registry, ok := options["mechanicRegistry"].(map[string]any); ok {
		return registry
	}
	return nil
}

func hostOptionDispatcher(options map[string]any) GraphPlatformEffectDispatcher {
	if options == nil {
		return nil
	}
	if dispatcher, ok := options["platformEffectDispatcher"].(GraphPlatformEffectDispatcher); ok {
		return dispatcher
	}
	return nil
}

func hostOptionConstructor[T any](options map[string]any, key string) map[string]T {
	if options == nil {
		return nil
	}
	if values, ok := options[key].(map[string]T); ok {
		return values
	}
	return nil
}
