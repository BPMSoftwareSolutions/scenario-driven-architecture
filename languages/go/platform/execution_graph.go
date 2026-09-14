package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// GraphProviderOutcome is the only provider-to-scheduler routing envelope.
type GraphProviderOutcome struct {
	OutcomeValue   any
	OutcomeVariant string
	Disposition    string
}

type GraphExecutionContext struct {
	GraphID            string
	CellID             string
	CellExecutionID    string
	RootExecutionID    string
	ProviderProfile    string
	Configuration      map[string]any
	PrimitiveProfile   string
	AuthorityID        string
	RootInput          any
	DecompositionInput any
	FoldIndex          int
}

func (c GraphExecutionContext) InvokePhysicalEffect(profileID string, input any, effect func() (any, error)) (any, error) {
	if c.PrimitiveProfile != profileID || c.ProviderProfile == "" {
		return nil, fmt.Errorf("UNDECLARED_PHYSICAL_EFFECT: %q", profileID)
	}
	return effect()
}

type GraphProvider func(input any, context GraphExecutionContext) (GraphProviderOutcome, error)

type SemanticExecutionGraphScheduler struct {
	graph          map[string]any
	overlay        map[string]any
	providers      map[string]GraphProvider
	cells          map[string]map[string]any
	outgoing       map[string][]map[string]any
	bindings       map[string]map[string]any
	groups         map[string]map[string]any
	recurrences    map[string]map[string]any
	decompositions map[string]map[string]any
	rootInput      any
}

func NewSemanticExecutionGraphScheduler(plan map[string]any, providers map[string]GraphProvider) (*SemanticExecutionGraphScheduler, error) {
	if textValue(plan["executionEmbodimentPlanType"]) != "consumer-execution-embodiment-plan.v3" {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_PLAN_V3")
	}
	graph, ok := plan["canonicalGraph"].(map[string]any)
	if !ok || textValue(graph["graphType"]) != "sda-semantic-execution-graph.v1" {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1")
	}
	overlay, ok := plan["realizationOverlay"].(map[string]any)
	if !ok {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_OVERLAY_V1")
	}
	digest, err := graphDigest(graph)
	if err != nil || digest != textValue(plan["canonicalGraphDigest"]) || digest != textValue(overlay["canonicalGraphDigest"]) {
		return nil, fmt.Errorf("CANONICAL_TOPOLOGY_DIVERGENCE")
	}
	scheduler := &SemanticExecutionGraphScheduler{
		graph: graph, overlay: overlay, providers: providers,
		cells: map[string]map[string]any{}, outgoing: map[string][]map[string]any{}, bindings: map[string]map[string]any{},
		groups: map[string]map[string]any{}, recurrences: map[string]map[string]any{}, decompositions: map[string]map[string]any{},
	}
	for _, value := range objectSlice(graph["cells"]) {
		scheduler.cells[textValue(value["cellId"])] = value
	}
	for _, value := range objectSlice(graph["edges"]) {
		from := objectValue(value["from"])
		id := textValue(from["cellId"])
		scheduler.outgoing[id] = append(scheduler.outgoing[id], value)
	}
	for id := range scheduler.outgoing {
		sort.Slice(scheduler.outgoing[id], func(i, j int) bool {
			return textValue(scheduler.outgoing[id][i]["edgeId"]) < textValue(scheduler.outgoing[id][j]["edgeId"])
		})
	}
	for _, value := range objectSlice(overlay["providerBindings"]) {
		scheduler.bindings[textValue(value["slotId"])] = value
	}
	for _, value := range objectSlice(graph["edgeGroups"]) {
		scheduler.groups[textValue(value["groupId"])] = value
	}
	for _, value := range objectSlice(graph["recurrenceAuthorities"]) {
		scheduler.recurrences[textValue(value["recurrenceAuthorityId"])] = value
	}
	for _, value := range objectSlice(graph["decompositions"]) {
		scheduler.decompositions[textValue(value["parentCellId"])] = value
	}
	return scheduler, nil
}

type graphToken struct {
	cellID   string
	input    any
	parent   string
	resume   string
	incoming map[string]any
}

func (s *SemanticExecutionGraphScheduler) Execute(input any, rootExecutionID string) (map[string]any, error) {
	if rootExecutionID == "" {
		rootExecutionID = "execution:" + textValue(s.graph["graphId"])
	}
	s.rootInput = input
	queue := []graphToken{{cellID: textValue(s.graph["rootCellId"]), input: input}}
	occurrences := map[string]int{}
	recurrenceCounts := map[string]int{}
	joins := map[string]map[string]any{}
	completedFirstJoins := map[string]bool{}
	cellTestimony := []any{}
	edgeTestimony := []any{}
	logicalOrder := 0
	var final *GraphProviderOutcome
	for len(queue) > 0 {
		token := queue[0]
		queue = queue[1:]
		cell, found := s.cells[token.cellID]
		if !found {
			return nil, fmt.Errorf("UNEXPECTED_CELL_EXECUTED: %q", token.cellID)
		}
		occurrences[token.cellID]++
		executionID := token.resume
		if executionID == "" {
			executionID = fmt.Sprintf("%s:%s:%d", rootExecutionID, token.cellID, occurrences[token.cellID])
		}
		if decomposition := s.decompositions[token.cellID]; decomposition != nil && token.resume == "" {
			entries := stringSlice(decomposition["entryCellIds"])
			sort.Strings(entries)
			for _, entry := range entries {
				queue = append(queue, graphToken{cellID: entry, input: token.input, parent: executionID})
			}
			continue
		}
		outcome := GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: variantOf(token.input, cell), Disposition: "completed"}
		profile := ""
		if token.resume == "" {
			var err error
			outcome, profile, err = s.executeCell(cell, token.input, executionID, rootExecutionID)
			if err != nil {
				return nil, err
			}
		}
		selected, err := s.selectEdges(token.cellID, outcome.OutcomeVariant, outcome.Disposition, recurrenceCounts)
		if err != nil {
			return nil, err
		}
		cellTestimony = append(cellTestimony, map[string]any{
			"cellId": token.cellID, "cellExecutionId": executionID, "occurrenceId": executionID,
			"outcomeVariant": outcome.OutcomeVariant, "disposition": outcome.Disposition, "providerProfileId": nullIfEmpty(profile), "logicalOrder": logicalOrder,
		})
		logicalOrder++
		if len(selected) == 0 {
			copy := outcome
			final = &copy
			continue
		}
		for _, edge := range selected {
			edgeInput := outcome.OutcomeValue
			admission := "admitted"
			if textValue(edge["kind"]) == "join" {
				to := objectValue(edge["to"])
				key := fmt.Sprintf("%s:%s:%s", edge["groupId"], to["cellId"], rootExecutionID)
				group := s.groups[textValue(edge["groupId"])]
				firstAdmitted := textValue(group["policy"]) == "first-admitted"
				if firstAdmitted && completedFirstJoins[key] {
					admission = "cancelled"
				} else {
					buffer := joins[key]
					if buffer == nil {
						buffer = map[string]any{}
						joins[key] = buffer
					}
					buffer[textValue(edge["joinSlotId"])] = edgeInput
					ready := firstAdmitted
					if !ready {
						ready = true
						for _, slot := range stringSlice(group["requiredSlotIds"]) {
							if _, exists := buffer[slot]; !exists {
								ready = false
							}
						}
					}
					if ready {
						edgeInput = buffer
						delete(joins, key)
						if firstAdmitted {
							completedFirstJoins[key] = true
						}
					} else {
						admission = "buffered"
					}
				}
			}
			edgeTestimony = append(edgeTestimony, map[string]any{"edgeId": edge["edgeId"], "admissionDisposition": admission, "logicalOrder": logicalOrder})
			logicalOrder++
			if admission != "admitted" {
				continue
			}
			to := objectValue(edge["to"])
			next := graphToken{cellID: textValue(to["cellId"]), input: edgeInput, parent: token.parent, incoming: edge}
			if textValue(edge["kind"]) == "return" {
				next.resume = token.parent
				if next.resume == "" {
					next.resume = rootExecutionID + ":" + next.cellID + ":1"
				}
			}
			queue = append(queue, next)
		}
	}
	if final == nil {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME")
	}
	pathCells := []any{}
	for _, raw := range cellTestimony {
		item := raw.(map[string]any)
		pathCells = append(pathCells, map[string]any{"cellId": item["cellId"], "occurrenceId": item["occurrenceId"], "iterationId": nil, "outcomeVariant": item["outcomeVariant"], "disposition": item["disposition"]})
	}
	pathEdges := []any{}
	for _, raw := range edgeTestimony {
		item := raw.(map[string]any)
		pathEdges = append(pathEdges, map[string]any{"edgeId": item["edgeId"], "iterationId": nil, "admissionDisposition": item["admissionDisposition"]})
	}
	pathDigest, _ := graphDigest(map[string]any{"cells": pathCells, "edges": pathEdges})
	return map[string]any{
		"disposition": final.Disposition, "outcome": final.OutcomeValue, "outcomeVariant": final.OutcomeVariant,
		"cellTestimony": cellTestimony, "edgeTestimony": edgeTestimony, "observedPathDigest": pathDigest,
	}, nil
}

func (s *SemanticExecutionGraphScheduler) executeCell(cell map[string]any, input any, executionID, rootExecutionID string) (GraphProviderOutcome, string, error) {
	execution := objectValue(cell["execution"])
	if textValue(execution["authorityId"]) == "operation:for-each" {
		return s.executeFold(cell, input, executionID, rootExecutionID)
	}
	slot := textValue(execution["providerSlotId"])
	if slot == "" && textValue(execution["kind"]) == "junction" {
		return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: variantOf(input, cell), Disposition: "completed"}, "", nil
	}
	binding := s.bindings[slot]
	if binding == nil {
		return GraphProviderOutcome{}, "", fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: %q", slot)
	}
	profile := textValue(binding["providerProfileId"])
	provider := s.providers[profile]
	if provider == nil {
		return GraphProviderOutcome{}, "", fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: %q", profile)
	}
	outcome, err := provider(input, GraphExecutionContext{
		GraphID: textValue(s.graph["graphId"]), CellID: textValue(cell["cellId"]), CellExecutionID: executionID,
		RootExecutionID: rootExecutionID, ProviderProfile: profile, Configuration: objectValue(execution["configuration"]), PrimitiveProfile: textValue(execution["primitiveProfileId"]),
		AuthorityID: textValue(execution["authorityId"]), RootInput: s.rootInput,
	})
	if outcome.OutcomeVariant == "" {
		outcome.OutcomeVariant = variantOf(outcome.OutcomeValue, cell)
	}
	if outcome.Disposition == "" {
		outcome.Disposition = "completed"
	}
	return outcome, profile, err
}

// executeFold is the kernel-native `operation:for-each`. The scheduler owns the
// collection read, ordering, accumulation and declared bound; the one bound
// provider is the per-element body.
func (s *SemanticExecutionGraphScheduler) executeFold(cell map[string]any, input any, executionID, rootExecutionID string) (GraphProviderOutcome, string, error) {
	execution := objectValue(cell["execution"])
	configuration := objectValue(execution["configuration"])
	collection := graphValueAtPath(input, textValue(configuration["collectionValuePath"]))
	items, ok := collection.([]any)
	if !ok {
		return GraphProviderOutcome{
			OutcomeValue:   map[string]any{"code": "FOR_EACH_COLLECTION_REJECTED", "path": configuration["collectionValuePath"]},
			OutcomeVariant: "FAILURE", Disposition: "failed",
		}, "", nil
	}
	maximum := intValue(configuration["maximumIterations"])
	if maximum < 1 || len(items) > maximum {
		return GraphProviderOutcome{}, "", fmt.Errorf("FOR_EACH_BOUND_EXCEEDED: %q", textValue(cell["cellId"]))
	}
	slot := textValue(execution["providerSlotId"])
	binding := s.bindings[slot]
	if binding == nil {
		return GraphProviderOutcome{}, "", fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: %q", slot)
	}
	profile := textValue(binding["providerProfileId"])
	provider := s.providers[profile]
	if provider == nil {
		return GraphProviderOutcome{}, "", fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: %q", profile)
	}
	results := make([]any, 0, len(items))
	for index, element := range items {
		outcome, err := provider(element, GraphExecutionContext{
			GraphID: textValue(s.graph["graphId"]), CellID: textValue(cell["cellId"]), CellExecutionID: executionID,
			RootExecutionID: rootExecutionID, ProviderProfile: profile, Configuration: configuration,
			AuthorityID: textValue(execution["authorityId"]), RootInput: s.rootInput, FoldIndex: index,
		})
		if err != nil {
			return GraphProviderOutcome{}, "", err
		}
		results = append(results, outcome.OutcomeValue)
	}
	return GraphProviderOutcome{OutcomeValue: results, OutcomeVariant: "SUCCESS", Disposition: "completed"}, profile, nil
}

func graphValueAtPath(value any, declaredPath string) any {
	var segments []string
	if strings.HasPrefix(declaredPath, "/") {
		for _, segment := range strings.Split(declaredPath[1:], "/") {
			segments = append(segments, strings.ReplaceAll(strings.ReplaceAll(segment, "~1", "/"), "~0", "~"))
		}
	} else {
		segments = strings.Split(declaredPath, ".")
	}
	current := value
	for _, segment := range segments {
		if segment == "" {
			continue
		}
		switch typed := current.(type) {
		case []any:
			index, err := strconv.Atoi(segment)
			if err != nil || index < 0 || index >= len(typed) {
				return nil
			}
			current = typed[index]
		case map[string]any:
			entry, exists := typed[segment]
			if !exists {
				return nil
			}
			current = entry
		default:
			return nil
		}
	}
	return current
}

func (s *SemanticExecutionGraphScheduler) selectEdges(cellID, variant, disposition string, recurrenceCounts map[string]int) ([]map[string]any, error) {
	edges := append([]map[string]any(nil), s.outgoing[cellID]...)
	filtered := []map[string]any{}
	for _, edge := range edges {
		kind := textValue(edge["kind"])
		if disposition == "failed" || disposition == "rejected" {
			if kind == "failure" || (kind == "selection" && textValue(edge["selectsVariant"]) == variant) {
				filtered = append(filtered, edge)
			}
		} else if disposition == "cancelled" {
			if kind == "cancellation" {
				filtered = append(filtered, edge)
			}
		} else if kind != "failure" && kind != "cancellation" {
			filtered = append(filtered, edge)
		}
	}
	selections := []map[string]any{}
	matched := []map[string]any{}
	for _, edge := range filtered {
		if textValue(edge["kind"]) == "selection" {
			selections = append(selections, edge)
			if textValue(edge["selectsVariant"]) == variant {
				matched = append(matched, edge)
			}
		}
	}
	if len(selections) > 0 {
		if len(matched) > 0 {
			filtered = matched
		} else {
			without := []map[string]any{}
			for _, edge := range filtered {
				if textValue(edge["kind"]) != "selection" {
					without = append(without, edge)
				}
			}
			filtered = without
		}
	}
	result := []map[string]any{}
	for _, edge := range filtered {
		if textValue(edge["kind"]) == "recurrence" {
			if textValue(edge["selectsVariant"]) != variant {
				continue
			}
			authorityID := textValue(edge["recurrenceAuthorityId"])
			recurrenceCounts[authorityID]++
			if recurrenceCounts[authorityID] > intValue(s.recurrences[authorityID]["maximumIterations"]) {
				return nil, fmt.Errorf("RECURRENCE_BOUND_EXCEEDED: %q", authorityID)
			}
		}
		result = append(result, edge)
	}
	return result, nil
}

func graphDigest(value any) (string, error) {
	encoded, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(encoded)
	return "sha256:" + hex.EncodeToString(digest[:]), nil
}

func objectSlice(value any) []map[string]any {
	values, _ := value.([]any)
	result := make([]map[string]any, 0, len(values))
	for _, item := range values {
		if object, ok := item.(map[string]any); ok {
			result = append(result, object)
		}
	}
	return result
}

func objectValue(value any) map[string]any {
	result, _ := value.(map[string]any)
	return result
}

func stringSlice(value any) []string {
	values, _ := value.([]any)
	result := make([]string, 0, len(values))
	for _, item := range values {
		result = append(result, textValue(item))
	}
	return result
}

func textValue(value any) string {
	result, _ := value.(string)
	return result
}

func intValue(value any) int {
	switch number := value.(type) {
	case float64:
		return int(number)
	case int:
		return number
	default:
		return 0
	}
}

func nullIfEmpty(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func variantOf(value any, cell map[string]any) string {
	if boolean, ok := value.(bool); ok {
		if boolean {
			return "TRUE"
		}
		return "FALSE"
	}
	if object, ok := value.(map[string]any); ok {
		for _, key := range []string{"outcomeVariant", "variant", "route", "disposition", "status", "kind"} {
			if result := textValue(object[key]); result != "" {
				return result
			}
		}
	}
	outcome := objectValue(cell["outcome"])
	variants := stringSlice(outcome["variants"])
	if len(variants) == 1 {
		return variants[0]
	}
	return "SUCCESS"
}
