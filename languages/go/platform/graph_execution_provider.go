package platform

import "fmt"

func ExecuteSemanticExecutionGraph(configuration map[string]any, input any, context map[string]any) (map[string]any, error) {
	plan, err := executeGraphPlan(input, configuration)
	if err != nil {
		return nil, err
	}
	providers, err := resolveGraphProviders(plan, configuration, context)
	if err != nil {
		return nil, err
	}
	caseInput := input
	if inputObject, ok := input.(map[string]any); ok {
		if value, present := inputObject["input"]; present {
			caseInput = value
		} else if rootInput, present := context["rootInput"]; present && rootInput != nil {
			caseInput = rootInput
		}
	} else if rootInput, present := context["rootInput"]; present && rootInput != nil {
		caseInput = rootInput
	}
	rootExecutionID := textValue(configuration["rootExecutionId"])
	if value, present := context["rootExecutionId"]; present {
		if text, ok := value.(string); ok {
			rootExecutionID = text
		}
	}
	scheduler, err := NewSemanticExecutionGraphScheduler(plan, providers)
	if err != nil {
		return nil, err
	}
	return scheduler.Execute(caseInput, rootExecutionID)
}

func executeGraphPlan(input any, configuration map[string]any) (map[string]any, error) {
	carrier := objectValue(input)
	if plan := objectValue(objectValue(input)["plan"]); plan != nil {
		carrier = plan
	}
	if carrier == nil {
		return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING")
	}
	graph := objectValue(carrier["canonicalGraph"])
	if graph == nil {
		graph = objectValue(carrier["graph"])
	}
	if graph == nil {
		return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING")
	}
	digest := textValue(carrier["canonicalGraphDigest"])
	if digest == "" {
		computed, err := CanonicalGraphDigest(graph)
		if err != nil {
			return nil, err
		}
		digest = computed
	}
	overlay := objectValue(carrier["realizationOverlay"])
	if overlay == nil {
		bindings, ok := configuration["overlayBindings"].([]any)
		if !ok {
			return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING")
		}
		built, err := BuildSemanticExecutionGraphOverlay(map[string]any{
			"targetId": configuration["targetId"], "overlayId": configuration["overlayId"], "bindings": bindings,
		}, map[string]any{"canonicalGraph": graph, "canonicalGraphDigest": digest})
		if err != nil {
			return nil, err
		}
		overlay = built
	}
	mergedOverlay := map[string]any{}
	for key, value := range overlay {
		mergedOverlay[key] = value
	}
	if textValue(mergedOverlay["canonicalGraphDigest"]) == "" {
		mergedOverlay["canonicalGraphDigest"] = digest
	}
	target := textValue(carrier["target"])
	if target == "" {
		target = "node"
	}
	return map[string]any{
		"executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
		"target":                      target,
		"canonicalGraph":              graph,
		"canonicalGraphDigest":        digest,
		"realizationOverlay":          mergedOverlay,
	}, nil
}

func resolveGraphProviders(plan map[string]any, configuration map[string]any, context map[string]any) (map[string]GraphProvider, error) {
	if value, present := context["providers"]; present && value != nil {
		if providers, ok := value.(map[string]GraphProvider); ok {
			return providers, nil
		}
		if generic, ok := value.(map[string]any); ok {
			providers := map[string]GraphProvider{}
			for key, entry := range generic {
				if provider, ok := entry.(GraphProvider); ok {
					providers[key] = provider
				}
			}
			return providers, nil
		}
	}
	if resolver, ok := context["resolveProvider"].(func(map[string]any, map[string]any) GraphProvider); ok {
		bindings := objectSlice(objectValue(plan["realizationOverlay"])["providerBindings"])
		providers := map[string]GraphProvider{}
		for _, binding := range bindings {
			providers[textValue(binding["providerProfileId"])] = resolver(binding, configuration)
		}
		return providers, nil
	}
	return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING")
}
