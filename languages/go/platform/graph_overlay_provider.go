package platform

import "fmt"

// BuildSemanticExecutionGraphOverlay takes decoded JSON values in either
// object representation of the platform (plain, or declaration-ordered as
// DecodeJSON yields them) and reads a copy, so the caller's values never change.
func BuildSemanticExecutionGraphOverlay(declaredConfiguration any, declaredInput any) (map[string]any, error) {
	configuration, _ := hostDeepCopy(declaredConfiguration).(map[string]any)
	inputObject := objectValue(hostDeepCopy(declaredInput))
	graph := objectValue(inputObject["canonicalGraph"])
	if graph == nil {
		graph = objectValue(inputObject["graph"])
	}
	if graph == nil {
		graph = objectValue(objectValue(inputObject["plan"])["canonicalGraph"])
	}
	if graph == nil {
		return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_OVERLAY_GRAPH_MISSING")
	}
	digest := textValue(inputObject["canonicalGraphDigest"])
	if digest == "" {
		computed, err := CanonicalGraphDigest(graph)
		if err != nil {
			return nil, err
		}
		digest = computed
	}
	targetID := textValue(configuration["targetId"])
	if targetID == "" {
		targetID = textValue(inputObject["targetId"])
	}
	if targetID == "" {
		targetID = "node"
	}
	rawBindings, present := configuration["bindings"]
	bindings, ok := rawBindings.([]any)
	if !present || !ok {
		return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDINGS_MISSING")
	}
	byMechanic := map[string]map[string]any{}
	for _, value := range bindings {
		entry := objectValue(value)
		byMechanic[textValue(entry["mechanicId"])] = entry
	}
	providerBindings := []any{}
	for _, value := range objectSlice(graph["requiredProviderSlots"]) {
		mechanicID := textValue(value["mechanicId"])
		rule := byMechanic[mechanicID]
		if rule == nil {
			return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: '%s'", mechanicID)
		}
		providerBindings = append(providerBindings, map[string]any{
			"slotId":                value["slotId"],
			"cellId":                value["cellId"],
			"mechanicId":            value["mechanicId"],
			"providerProfileId":     rule["providerProfileId"],
			"providerProfileDigest": rule["providerProfileDigest"],
			"implementationRef":     rule["implementationRef"],
		})
	}
	overlayID := textValue(configuration["overlayId"])
	if overlayID == "" {
		overlayID = "overlay:" + textValue(graph["graphId"]) + ":" + targetID
	}
	return map[string]any{
		"overlayType":          "execution-graph-realization-overlay.v1",
		"overlayId":            overlayID,
		"graphId":              graph["graphId"],
		"canonicalGraphDigest": digest,
		"targetId":             targetID,
		"providerBindings":     providerBindings,
		"physicalCells":        []any{},
		"physicalEdges":        []any{},
	}, nil
}
