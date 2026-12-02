package platform

import "fmt"

// The declared sources members are exactly the members the compiler reads. The
// invocation carrier threads the request input through the graph source as a
// sibling `input` member; it is execution input, never authority, so the
// duck-typed fast path normalizes to the declared member set instead of
// returning the object whole, as every kernel does
// (conformance/suites/semantic-execution-graph-compile.v1.json).
var declaredSourcesMembers = []string{
	"scenarios", "transitions", "executionAuthorities", "interfaceAuthority",
	"semanticTransformations", "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities",
	"graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures",
	"readyArbitration", "sourceRefs", "eventPorts", "mechanicRegistry", "authorityDigest",
}

func declaredSources(input map[string]any, capability map[string]any) map[string]any {
	sources := map[string]any{
		"capability": map[string]any{"capabilityId": capability["capabilityId"], "rootScenarioId": capability["rootScenarioId"]},
	}
	for _, member := range declaredSourcesMembers {
		if value, present := input[member]; present && value != nil {
			sources[member] = value
		}
	}
	return sources
}

func CompilationSources(input any) (map[string]any, error) {
	inputObject, ok := input.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID")
	}
	capability := objectValue(inputObject["capability"])
	if capability != nil {
		if _, declared := capability["capabilityId"].(string); declared {
			if _, scenarios := inputObject["scenarios"].([]any); scenarios {
				return declaredSources(inputObject, capability), nil
			}
		}
	}
	graph := inputObject
	if authorityGraph := objectValue(inputObject["authorityGraph"]); authorityGraph != nil {
		graph = authorityGraph
	}
	var capabilityID any
	if capability != nil {
		capabilityID = capability["capabilityId"]
	} else {
		capabilityID = inputObject["capabilityId"]
	}
	capabilityIDText, declaredCapability := capabilityID.(string)
	rootScenarioID, declaredRoot := graph["rootScenarioId"].(string)
	_, declaredScenarios := graph["scenarios"].([]any)
	if !declaredCapability || !declaredRoot || !declaredScenarios {
		return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID")
	}
	sources := map[string]any{
		"capability":           map[string]any{"capabilityId": capabilityIDText, "rootScenarioId": rootScenarioID},
		"scenarios":            graph["scenarios"],
		"transitions":          compilationValueOrEmpty(graph["transitions"]),
		"executionAuthorities": compilationValueOrEmpty(graph["executionAuthorities"]),
		"interfaceAuthority":   graph["interfaceAuthority"],
	}
	for _, key := range []string{"scenarioOutcomes", "edgeGroups", "recurrenceAuthorities"} {
		if value := graph[key]; value != nil {
			sources[key] = value
		}
	}
	// Graph-v2 dispatch declarations pass through the declared-authority shape
	// untouched, so the compiler's v2 output path can preserve them.
	for _, key := range []string{"graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration"} {
		if value := graph[key]; value != nil {
			sources[key] = value
		}
	}
	transformations := graph["semanticTransformations"]
	if transformations == nil {
		transformations = inputObject["semanticTransformations"]
	}
	if transformations != nil {
		sources["semanticTransformations"] = transformations
	}
	sourceRefs := graph["sourceRefs"]
	if sourceRefs == nil {
		sourceRefs = inputObject["sourceRefs"]
	}
	if sourceRefs != nil {
		sources["sourceRefs"] = sourceRefs
	}
	if authorityDigest := inputObject["authorityDigest"]; authorityDigest != nil {
		sources["authorityDigest"] = authorityDigest
	}
	return sources, nil
}

func CompileSemanticExecutionGraph(_ any, declared any) (map[string]any, error) {
	// The boundary takes a decoded JSON value in either object representation
	// of the platform (plain, or declaration-ordered as DecodeJSON yields it)
	// and compiles a copy, so the caller's value is never changed.
	input := hostDeepCopy(declared)
	sources, err := CompilationSources(input)
	if err != nil {
		return nil, err
	}
	compiled, err := (SemanticExecutionGraphCompiler{}).Compile(sources)
	if err != nil {
		return nil, err
	}
	graph := objectValue(compiled["graph"])
	digest, err := CanonicalGraphDigest(graph)
	if err != nil {
		return nil, err
	}
	result := map[string]any{}
	for key, value := range compiled {
		result[key] = value
	}
	result["canonicalGraph"] = graph
	result["canonicalGraphDigest"] = digest
	if inputObject, ok := input.(map[string]any); ok {
		if value, present := inputObject["input"]; present {
			result["input"] = value
		}
	}
	return result, nil
}

func compilationValueOrEmpty(value any) any {
	if value == nil {
		return []any{}
	}
	if list, ok := value.([]any); ok && len(list) == 0 {
		return []any{}
	}
	return value
}
