package platform

import (
	"fmt"
	"strings"
)

const nativeContractAdmissionID = "sda-schema-contract-admission.v1"

func ExecuteSemanticExecutionGraph(configuration map[string]any, input any, context map[string]any) (map[string]any, error) {
	plan, err := executeGraphPlan(input, configuration)
	if err != nil {
		return nil, err
	}
	providers, err := resolveGraphProviders(plan, configuration, context)
	if err != nil {
		return nil, err
	}
	admitContract, err := resolveContractAdmission(plan, context)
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
	scheduler, err := NewSemanticExecutionGraphSchedulerWithOptions(plan, GraphSchedulerOptions{
		Providers:       providers,
		AdmitContract:   admitContract,
		RootExecutionID: rootExecutionID,
	})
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
			"targetId": configuration["targetId"], "overlayId": configuration["overlayId"],
			"bindings": synthesizeNativeContractAdmission(bindings),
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
	// The carrier stamps the plan pair: graph-v1 graph bytes ride plan v3,
	// graph-v2 declared dispatch rides plan v4, and the dispatch declaration
	// is preserved on the plan exactly as the other language hosts carry it.
	graphV2 := textValue(graph["graphType"]) == "sda-semantic-execution-graph.v2"
	planType := "consumer-execution-embodiment-plan.v3"
	if graphV2 {
		planType = "consumer-execution-embodiment-plan.v4"
	}
	result := map[string]any{
		"executionEmbodimentPlanType": planType,
		"target":                      target,
		"canonicalGraph":              graph,
		"canonicalGraphDigest":        digest,
		"realizationOverlay":          mergedOverlay,
	}
	if graphV2 {
		for _, key := range []string{"dispatchAuthorities", "executionBudget", "readyArbitration", "requiredExecutionFeatures"} {
			if value := graph[key]; value != nil {
				result[key] = value
			}
		}
	}
	if catalog := hostObjectMap(carrier["contractCatalog"]); catalog != nil {
		result["contractCatalog"] = carrier["contractCatalog"]
	}
	return result, nil
}

func synthesizeNativeContractAdmission(bindings []any) []any {
	for _, entry := range bindings {
		if textValue(objectValue(entry)["mechanicId"]) == nativeContractAdmissionID {
			return bindings
		}
	}
	return append(bindings, map[string]any{
		"mechanicId":            nativeContractAdmissionID,
		"providerProfileId":     nativeContractAdmissionID,
		"providerProfileDigest": "sha256:" + strings.Repeat("0", 64),
		"implementationRef":     "kernel:native-contract-admission",
	})
}

func resolveGraphProviders(plan map[string]any, configuration map[string]any, context map[string]any) (map[string]GraphProvider, error) {
	bindings := objectSlice(objectValue(plan["realizationOverlay"])["providerBindings"])
	nativeRequired := false
	for _, binding := range bindings {
		if textValue(binding["providerProfileId"]) == nativeContractAdmissionID {
			nativeRequired = true
			break
		}
	}
	providers := map[string]GraphProvider{}
	resolved := false
	if value, present := context["providers"]; present && value != nil {
		if typed, ok := value.(map[string]GraphProvider); ok {
			for key, provider := range typed {
				providers[key] = provider
			}
			resolved = true
		} else if generic, ok := value.(map[string]any); ok {
			for key, entry := range generic {
				if provider, ok := entry.(GraphProvider); ok {
					providers[key] = provider
				}
			}
			resolved = true
		}
	}
	if !resolved {
		if resolver, ok := context["resolveProvider"].(func(map[string]any, map[string]any) GraphProvider); ok {
			for _, binding := range bindings {
				providers[textValue(binding["providerProfileId"])] = resolver(binding, configuration)
			}
			resolved = true
		}
	}
	if !resolved {
		nativeOnly := len(bindings) > 0
		for _, binding := range bindings {
			if textValue(binding["providerProfileId"]) != nativeContractAdmissionID {
				nativeOnly = false
				break
			}
		}
		if !nativeOnly {
			return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING")
		}
	}
	if nativeRequired {
		if _, present := providers[nativeContractAdmissionID]; !present {
			providers[nativeContractAdmissionID] = CreateMechanicProvider(nil)
		}
	}
	return providers, nil
}

func resolveContractAdmission(plan map[string]any, context map[string]any) (func(string, any, string, string) bool, error) {
	if admit, ok := context["admitContract"].(func(string, any, string, string) bool); ok && admit != nil {
		return admit, nil
	}
	contracts := hostObjectMap(hostField(plan["contractCatalog"], "contracts"))
	if len(contracts) == 0 {
		return nil, nil
	}
	admission, err := NewSemanticContractCatalogAdmission(plan["contractCatalog"])
	if err != nil {
		return nil, err
	}
	return func(contractID string, value any, _ string, _ string) bool {
		admitted, admitErr := admission.Admits(contractID, value)
		return admitErr == nil && admitted
	}, nil
}
