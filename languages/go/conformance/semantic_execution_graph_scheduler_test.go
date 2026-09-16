package conformance

import (
	"reflect"
	"strings"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

const schedulerDigest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

func schedCell(id string, options map[string]any) map[string]any {
	var slot any = "slot:" + id
	if value, present := options["slot"]; present {
		if flag, isBool := value.(bool); isBool && !flag {
			slot = nil
		}
	}
	altitude := "mechanic"
	if value, ok := options["altitude"].(string); ok {
		altitude = value
	}
	kind := "mechanic"
	if value, ok := options["kind"].(string); ok {
		kind = value
	} else if altitude == "physical" {
		kind = "physical"
	}
	authorityID := "authority:" + id
	if value, ok := options["authorityId"].(string); ok {
		authorityID = value
	}
	variants := []any{"SUCCESS"}
	if value, ok := options["variants"].([]any); ok {
		variants = value
	}
	inputContract := "value.v1"
	if value, ok := options["inputContract"].(string); ok {
		inputContract = value
	}
	outcomeContract := "value.v1"
	if value, ok := options["outcomeContract"].(string); ok {
		outcomeContract = value
	}
	execution := map[string]any{
		"kind": kind, "authorityId": authorityID, "authorityDigest": schedulerDigest, "protocolRef": "cell-execution-protocol.v1",
	}
	if slot != nil {
		execution["providerSlotId"] = slot
	}
	if value, ok := options["primitiveProfileId"].(string); ok {
		execution["primitiveProfileId"] = value
	}
	if value, ok := options["configuration"].(map[string]any); ok {
		execution["configuration"] = value
	}
	input := map[string]any{"portId": id + ":input", "contractId": inputContract}
	if value, ok := options["cardinality"].(string); ok {
		input["cardinality"] = value
	}
	outcome := map[string]any{"portId": id + ":outcome", "contractId": outcomeContract, "variants": variants}
	if value, ok := options["variantClassifications"].(map[string]any); ok {
		outcome["variantClassifications"] = value
	}
	cell := map[string]any{
		"cellId": id, "semanticAddress": "fixture/" + id, "altitude": altitude,
		"parentCellId":           options["parentCellId"],
		"input":                  input,
		"execution":              execution,
		"outcome":                outcome,
		"sourcePointers":         []any{"fixture.json#/" + id},
		"sourceAuthorityDigests": []any{schedulerDigest},
	}
	if terminal, ok := options["terminal"].(bool); ok && terminal {
		cell["terminal"] = true
	}
	return cell
}

func schedEdge(id, kind string, from, to map[string]any, options map[string]any) map[string]any {
	fromOutcome := from["outcome"].(map[string]any)
	toInput := to["input"].(map[string]any)
	toOutcome := to["outcome"].(map[string]any)
	toPort := toInput["portId"]
	if kind == "return" {
		toPort = toOutcome["portId"]
	}
	edge := map[string]any{
		"edgeId": id, "kind": kind,
		"from":            map[string]any{"cellId": from["cellId"], "portId": fromOutcome["portId"]},
		"to":              map[string]any{"cellId": to["cellId"], "portId": toPort},
		"edgeContractId":  toInput["contractId"],
		"authorityDigest": schedulerDigest,
		"sourcePointers":  []any{"fixture.json#/edges/" + id},
	}
	for key, value := range options {
		edge[key] = value
	}
	return edge
}

func schedGraph(id string, root map[string]any, cells, edges []any, options map[string]any) map[string]any {
	slots := []any{}
	for _, raw := range cells {
		cell := raw.(map[string]any)
		execution := cell["execution"].(map[string]any)
		if slotID, ok := execution["providerSlotId"].(string); ok && slotID != "" {
			slots = append(slots, map[string]any{
				"slotId": slotID, "cellId": cell["cellId"], "mechanicId": cell["cellId"], "profileConstraints": []any{"deterministic"},
			})
		}
	}
	decompositions := options["decompositions"]
	if decompositions == nil {
		decompositions = []any{}
	}
	edgeGroups := options["edgeGroups"]
	if edgeGroups == nil {
		edgeGroups = []any{}
	}
	recurrenceAuthorities := options["recurrenceAuthorities"]
	if recurrenceAuthorities == nil {
		recurrenceAuthorities = []any{}
	}
	return map[string]any{
		"graphType": "sda-semantic-execution-graph.v1", "graphId": "graph:" + id, "graphVersion": "1.0.0",
		"rootCellId": root["cellId"],
		"authority":  map[string]any{"capabilityId": id, "authorityDigest": schedulerDigest, "sourceRefs": []any{"fixture.json"}},
		"cells":      cells, "edges": edges, "decompositions": decompositions, "edgeGroups": edgeGroups,
		"recurrenceAuthorities": recurrenceAuthorities, "requiredProviderSlots": slots,
	}
}

func schedOverlay(t *testing.T, source map[string]any, providersByCell map[string]string) map[string]any {
	t.Helper()
	digest, err := platform.CanonicalGraphDigest(source)
	if err != nil {
		t.Fatal(err)
	}
	bindings := []any{}
	for _, raw := range source["requiredProviderSlots"].([]any) {
		slot := raw.(map[string]any)
		cellID := slot["cellId"].(string)
		profile := "provider:" + cellID
		if providersByCell != nil {
			if override, present := providersByCell[cellID]; present {
				profile = override
			}
		}
		bindings = append(bindings, map[string]any{
			"slotId": slot["slotId"], "cellId": slot["cellId"], "mechanicId": slot["mechanicId"],
			"providerProfileId": profile, "providerProfileDigest": schedulerDigest, "implementationRef": "fixture-provider",
		})
	}
	return map[string]any{
		"overlayType": "execution-graph-realization-overlay.v1", "overlayId": "overlay:" + source["graphId"].(string) + ":go",
		"graphId": source["graphId"], "canonicalGraphDigest": digest, "targetId": "go",
		"providerBindings": bindings, "physicalCells": []any{}, "physicalEdges": []any{},
	}
}

func schedPlan(t *testing.T, source, overlay map[string]any) map[string]any {
	t.Helper()
	digest, err := platform.CanonicalGraphDigest(source)
	if err != nil {
		t.Fatal(err)
	}
	return map[string]any{
		"executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
		"canonicalGraph":              source, "canonicalGraphDigest": digest, "realizationOverlay": overlay,
	}
}

func schedRun(t *testing.T, source, overlay map[string]any, providers map[string]platform.GraphProvider, input any) map[string]any {
	t.Helper()
	scheduler, err := platform.NewSemanticExecutionGraphScheduler(schedPlan(t, source, overlay), providers)
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute(input, "")
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func schedCellIDs(t *testing.T, testimony any) []any {
	t.Helper()
	ids := []any{}
	for _, raw := range testimony.([]any) {
		ids = append(ids, raw.(map[string]any)["cellId"])
	}
	return ids
}

func schedEdgeIDs(t *testing.T, testimony any) []any {
	t.Helper()
	ids := []any{}
	for _, raw := range testimony.([]any) {
		ids = append(ids, raw.(map[string]any)["edgeId"])
	}
	return ids
}

func TestSchedulerSelectionExecutesOneDeclaredBranch(t *testing.T) {
	root := schedCell("cell:choose", map[string]any{"variants": []any{"LEFT", "RIGHT"}})
	left := schedCell("cell:left", map[string]any{"terminal": true})
	right := schedCell("cell:right", map[string]any{"terminal": true})
	leftEdge := schedEdge("edge:left", "selection", root, left, map[string]any{"selectsVariant": "LEFT", "groupId": "group:choice"})
	rightEdge := schedEdge("edge:right", "selection", root, right, map[string]any{"selectsVariant": "RIGHT", "groupId": "group:choice"})
	source := schedGraph("selection", root, []any{root, left, right}, []any{leftEdge, rightEdge}, map[string]any{
		"edgeGroups": []any{map[string]any{"groupId": "group:choice", "kind": "selection", "edgeIds": []any{"edge:left", "edge:right"}, "policy": "exactly-one", "exhaustive": true, "exclusive": true}},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:choose": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"chosen": "left"}, OutcomeVariant: "LEFT"}, nil
		},
		"provider:cell:left": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			response := map[string]any{}
			for key, item := range value {
				response[key] = item
			}
			response["result"] = "left"
			return platform.GraphProviderOutcome{OutcomeValue: response}, nil
		},
		"provider:cell:right": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"result": "right"}}, nil
		},
	}
	result := schedRun(t, source, overlay, providers, map[string]any{"request": true})
	if result["outcome"].(map[string]any)["result"] != "left" {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if !reflect.DeepEqual(schedCellIDs(t, result["cellTestimony"]), []any{"cell:choose", "cell:left"}) {
		t.Fatalf("cells: %#v", schedCellIDs(t, result["cellTestimony"]))
	}
	if !reflect.DeepEqual(schedEdgeIDs(t, result["edgeTestimony"]), []any{"edge:left"}) {
		t.Fatalf("edges: %#v", schedEdgeIDs(t, result["edgeTestimony"]))
	}
}

func TestSchedulerBooleanSelectionJunctionRoutesTruthyCarrier(t *testing.T) {
	predicate := schedCell("cell:boolean-object-predicate", map[string]any{
		"kind": "junction", "authorityId": "junction:boolean-selection.v1", "slot": false, "variants": []any{"TRUE", "FALSE"},
	})
	truthy := schedCell("cell:boolean-object-truthy", map[string]any{"terminal": true})
	falsey := schedCell("cell:boolean-object-falsey", map[string]any{"terminal": true})
	trueEdge := schedEdge("edge:boolean-object:true", "selection", predicate, truthy, map[string]any{"selectsVariant": "TRUE", "groupId": "group:boolean-object"})
	falseEdge := schedEdge("edge:boolean-object:false", "selection", predicate, falsey, map[string]any{"selectsVariant": "FALSE", "groupId": "group:boolean-object"})
	source := schedGraph("boolean-object-selection", predicate, []any{predicate, truthy, falsey}, []any{trueEdge, falseEdge}, map[string]any{
		"edgeGroups": []any{map[string]any{
			"groupId": "group:boolean-object", "kind": "selection", "edgeIds": []any{trueEdge["edgeId"], falseEdge["edgeId"]},
			"policy": "exactly-one", "exhaustive": true, "exclusive": true, "defaultEdgeId": falseEdge["edgeId"],
		}},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:boolean-object-truthy": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"selected": "truthy", "value": input}}, nil
		},
		"provider:cell:boolean-object-falsey": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"selected": "falsey", "value": input}}, nil
		},
	}
	input := map[string]any{"disposition": "HOLD", "findings": []any{map[string]any{"code": "missing-input"}}}
	result := schedRun(t, source, overlay, providers, input)
	if result["outcome"].(map[string]any)["selected"] != "truthy" {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if !reflect.DeepEqual(schedEdgeIDs(t, result["edgeTestimony"]), []any{trueEdge["edgeId"]}) {
		t.Fatalf("edges: %#v", schedEdgeIDs(t, result["edgeTestimony"]))
	}
}

func TestSchedulerBoundedRecurrenceRepeatsOnlyThroughAdmittedEdge(t *testing.T) {
	loop := schedCell("cell:loop", map[string]any{"variants": []any{"CONTINUE", "STOP"}})
	done := schedCell("cell:done", map[string]any{"terminal": true})
	recur := schedEdge("edge:recur", "recurrence", loop, loop, map[string]any{"selectsVariant": "CONTINUE", "groupId": "group:recur", "recurrenceAuthorityId": "recurrence:loop"})
	stop := schedEdge("edge:stop", "selection", loop, done, map[string]any{"selectsVariant": "STOP", "groupId": "group:stop"})
	source := schedGraph("recurrence", loop, []any{loop, done}, []any{recur, stop}, map[string]any{
		"edgeGroups": []any{
			map[string]any{"groupId": "group:recur", "kind": "recurrence", "edgeIds": []any{"edge:recur"}, "policy": "bounded"},
			map[string]any{"groupId": "group:stop", "kind": "selection", "edgeIds": []any{"edge:stop"}, "policy": "exactly-one", "exhaustive": true, "exclusive": true},
		},
		"recurrenceAuthorities": []any{map[string]any{
			"recurrenceAuthorityId": "recurrence:loop", "continuationVariant": "CONTINUE", "stopVariant": "STOP",
			"maximumIterations": 3, "cancellationPolicy": "immediate", "authorityDigest": schedulerDigest,
		}},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:loop": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			count := value["count"].(int)
			variant := "STOP"
			if count < 2 {
				variant = "CONTINUE"
			}
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"count": count + 1}, OutcomeVariant: variant}, nil
		},
		"provider:cell:done": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	result := schedRun(t, source, overlay, providers, map[string]any{"count": 0})
	if result["outcome"].(map[string]any)["count"] != 3 {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	recurrences := 0
	for _, raw := range result["edgeTestimony"].([]any) {
		if raw.(map[string]any)["edgeId"] == "edge:recur" {
			recurrences++
		}
	}
	if recurrences != 2 {
		t.Fatalf("recurrences: %d", recurrences)
	}
	iterations := []any{}
	for _, raw := range result["edgeTestimony"].([]any) {
		item := raw.(map[string]any)
		if item["edgeId"] == "edge:recur" {
			iterations = append(iterations, item["iterationId"])
		}
	}
	if !reflect.DeepEqual(iterations, []any{"iteration:recurrence:loop:1", "iteration:recurrence:loop:2"}) {
		t.Fatalf("iterations: %#v", iterations)
	}
	alwaysContinue := map[string]platform.GraphProvider{
		"provider:cell:loop": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			count := value["count"].(int)
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"count": count + 1}, OutcomeVariant: "CONTINUE"}, nil
		},
		"provider:cell:done": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	scheduler, err := platform.NewSemanticExecutionGraphScheduler(schedPlan(t, source, overlay), alwaysContinue)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := scheduler.Execute(map[string]any{"count": 0}, ""); err == nil || !strings.Contains(err.Error(), "RECURRENCE_BOUND_EXCEEDED") {
		t.Fatalf("bound exceeded: %v", err)
	}
}

func TestSchedulerRecurrenceConsumesInputBudgetAndContinuationVariants(t *testing.T) {
	loop := schedCell("cell:budgeted-loop", map[string]any{"variants": []any{"RETRY", "REGENERATE", "STOP"}})
	done := schedCell("cell:budgeted-done", map[string]any{"terminal": true})
	retry := schedEdge("edge:budgeted-retry", "recurrence", loop, loop, map[string]any{"selectsVariant": "RETRY", "groupId": "group:budgeted", "recurrenceAuthorityId": "recurrence:budgeted"})
	regenerate := schedEdge("edge:budgeted-regenerate", "recurrence", loop, loop, map[string]any{"selectsVariant": "REGENERATE", "groupId": "group:budgeted", "recurrenceAuthorityId": "recurrence:budgeted"})
	stop := schedEdge("edge:budgeted-stop", "selection", loop, done, map[string]any{"selectsVariant": "STOP", "groupId": "group:budgeted-stop"})
	source := schedGraph("budgeted-recurrence", loop, []any{loop, done}, []any{retry, regenerate, stop}, map[string]any{
		"edgeGroups": []any{
			map[string]any{"groupId": "group:budgeted", "kind": "recurrence", "edgeIds": []any{"edge:budgeted-retry", "edge:budgeted-regenerate"}, "policy": "bounded"},
			map[string]any{"groupId": "group:budgeted-stop", "kind": "selection", "edgeIds": []any{"edge:budgeted-stop"}, "policy": "exactly-one", "exhaustive": true, "exclusive": true},
		},
		"recurrenceAuthorities": []any{map[string]any{
			"recurrenceAuthorityId": "recurrence:budgeted", "continuationVariant": "RETRY", "continuationVariants": []any{"RETRY", "REGENERATE"},
			"stopVariant": "STOP", "maximumIterations": 10, "budgetContractId": "request.v1", "budgetValuePath": "/attemptBudget",
			"cancellationPolicy": "immediate", "authorityDigest": schedulerDigest,
		}},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:budgeted-loop": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			count := value["count"].(int)
			value["count"] = count + 1
			variant := "RETRY"
			if count%2 != 0 {
				variant = "REGENERATE"
			}
			return platform.GraphProviderOutcome{OutcomeValue: value, OutcomeVariant: variant}, nil
		},
		"provider:cell:budgeted-done": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	scheduler, err := platform.NewSemanticExecutionGraphScheduler(schedPlan(t, source, overlay), providers)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := scheduler.Execute(map[string]any{"attemptBudget": 2, "count": 0}, ""); err == nil || !strings.Contains(err.Error(), "RECURRENCE_BOUND_EXCEEDED") {
		t.Fatalf("budget bound: %v", err)
	}

	rejectBudget, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(schedPlan(t, source, overlay), platform.GraphSchedulerOptions{
		Providers:     providers,
		AdmitContract: func(contractID string, _ any, _, _ string) bool { return contractID != "request.v1" },
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rejectBudget.Execute(map[string]any{"attemptBudget": 2, "count": 0}, ""); err == nil || !strings.Contains(err.Error(), "RECURRENCE_BUDGET_CONTRACT_REJECTED") {
		t.Fatalf("budget contract: %v", err)
	}
	missingBudget, err := platform.NewSemanticExecutionGraphScheduler(schedPlan(t, source, overlay), providers)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := missingBudget.Execute(map[string]any{"count": 0}, ""); err == nil || !strings.Contains(err.Error(), "RECURRENCE_BUDGET_VALUE_REJECTED") {
		t.Fatalf("budget value: %v", err)
	}

	mismatched := graphClone(t, source)
	for _, raw := range mismatched["edges"].([]any) {
		edge := raw.(map[string]any)
		if edge["edgeId"] == "edge:budgeted-regenerate" {
			edge["selectsVariant"] = "UNDECLARED"
		}
	}
	codes := map[string]bool{}
	for _, finding := range (platform.SemanticExecutionGraphValidator{}).Validate(mismatched, nil).Findings {
		codes[finding.Code] = true
	}
	if !codes["RECURRENCE_CONTINUATION_VARIANT_MISMATCH"] {
		t.Fatalf("findings: %#v", codes)
	}
}

func TestSchedulerRouteCancelledRecurrenceFollowsDeclaredEdge(t *testing.T) {
	loop := schedCell("cell:cancel-loop", map[string]any{"variants": []any{"CONTINUE", "STOP"}})
	done := schedCell("cell:cancel-done", map[string]any{"terminal": true})
	cancelled := schedCell("cell:cancelled", map[string]any{"terminal": true})
	recur := schedEdge("edge:cancel-recur", "recurrence", loop, loop, map[string]any{"selectsVariant": "CONTINUE", "groupId": "group:cancel-recur", "recurrenceAuthorityId": "recurrence:cancel"})
	stop := schedEdge("edge:cancel-stop", "selection", loop, done, map[string]any{"selectsVariant": "STOP", "groupId": "group:cancel-stop"})
	cancel := schedEdge("edge:cancel-route", "cancellation", loop, cancelled, map[string]any{"groupId": "group:cancel-route"})
	source := schedGraph("route-cancelled", loop, []any{loop, done, cancelled}, []any{recur, stop, cancel}, map[string]any{
		"edgeGroups": []any{
			map[string]any{"groupId": "group:cancel-recur", "kind": "recurrence", "edgeIds": []any{"edge:cancel-recur"}, "policy": "bounded"},
			map[string]any{"groupId": "group:cancel-stop", "kind": "selection", "edgeIds": []any{"edge:cancel-stop"}, "policy": "exactly-one", "exhaustive": true, "exclusive": true},
			map[string]any{"groupId": "group:cancel-route", "kind": "cancellation", "edgeIds": []any{"edge:cancel-route"}, "policy": "first-match"},
		},
		"recurrenceAuthorities": []any{map[string]any{
			"recurrenceAuthorityId": "recurrence:cancel", "continuationVariant": "CONTINUE", "stopVariant": "STOP",
			"maximumIterations": 3, "cancellationPolicy": "route-cancelled", "authorityDigest": schedulerDigest,
		}},
	})
	overlay := schedOverlay(t, source, nil)
	checks := 0
	providers := map[string]platform.GraphProvider{
		"provider:cell:cancel-loop": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "CONTINUE"}, nil
		},
		"provider:cell:cancel-done": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
		"provider:cell:cancelled": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			response := map[string]any{}
			for key, item := range value {
				response[key] = item
			}
			response["routedCancellation"] = true
			return platform.GraphProviderOutcome{OutcomeValue: response}, nil
		},
	}
	scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(schedPlan(t, source, overlay), platform.GraphSchedulerOptions{
		Providers: providers,
		Cancelled: func() bool { checks++; return checks > 1 },
	})
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute(map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	if result["disposition"] != "completed" {
		t.Fatalf("disposition: %v", result["disposition"])
	}
	if !reflect.DeepEqual(result["outcome"], map[string]any{"routedCancellation": true}) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	found := false
	for _, edgeID := range schedEdgeIDs(t, result["edgeTestimony"]) {
		if edgeID == "edge:cancel-route" {
			found = true
		}
	}
	if !found {
		t.Fatalf("edges: %#v", schedEdgeIDs(t, result["edgeTestimony"]))
	}
}

func TestSchedulerFailureAndCancellationUseDeclaredRoutes(t *testing.T) {
	for _, item := range []struct {
		kind        string
		disposition string
		variant     string
	}{
		{"failure", "failed", "FAILURE"},
		{"cancellation", "cancelled", "CANCELLED"},
	} {
		root := schedCell("cell:"+item.kind, map[string]any{"variants": []any{item.variant}})
		terminal := schedCell("cell:"+item.kind+":terminal", map[string]any{"terminal": true})
		route := schedEdge("edge:"+item.kind, item.kind, root, terminal, map[string]any{"groupId": "group:" + item.kind})
		source := schedGraph(item.kind, root, []any{root, terminal}, []any{route}, map[string]any{
			"edgeGroups": []any{map[string]any{"groupId": "group:" + item.kind, "kind": item.kind, "edgeIds": []any{route["edgeId"]}, "policy": "first-match"}},
		})
		overlay := schedOverlay(t, source, nil)
		providers := map[string]platform.GraphProvider{
			"provider:" + root["cellId"].(string): func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
				return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"routed": item.kind}, OutcomeVariant: item.variant, Disposition: item.disposition}, nil
			},
			"provider:" + terminal["cellId"].(string): func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
				return platform.GraphProviderOutcome{OutcomeValue: input}, nil
			},
		}
		result := schedRun(t, source, overlay, providers, map[string]any{})
		if !reflect.DeepEqual(schedEdgeIDs(t, result["edgeTestimony"]), []any{route["edgeId"]}) {
			t.Fatalf("%s edges: %#v", item.kind, schedEdgeIDs(t, result["edgeTestimony"]))
		}
	}
}

func TestSchedulerFirstAdmittedJoinContinuesOnce(t *testing.T) {
	root := schedCell("cell:first-broadcast", nil)
	fast := schedCell("cell:fast", nil)
	slow := schedCell("cell:slow", nil)
	joined := schedCell("cell:first-joined", map[string]any{"terminal": true})
	broadcastEdges := []any{
		schedEdge("edge:first:cell:fast", "broadcast", root, fast, map[string]any{"groupId": "group:first-broadcast"}),
		schedEdge("edge:first:cell:slow", "broadcast", root, slow, map[string]any{"groupId": "group:first-broadcast"}),
	}
	joinEdges := []any{
		schedEdge("edge:first-join:fast", "join", fast, joined, map[string]any{"groupId": "group:first-join", "joinSlotId": "fast"}),
		schedEdge("edge:first-join:slow", "join", slow, joined, map[string]any{"groupId": "group:first-join", "joinSlotId": "slow"}),
	}
	source := schedGraph("first-admitted", root, []any{root, fast, slow, joined}, append(broadcastEdges, joinEdges...), map[string]any{
		"edgeGroups": []any{
			map[string]any{"groupId": "group:first-broadcast", "kind": "broadcast", "edgeIds": []any{"edge:first:cell:fast", "edge:first:cell:slow"}, "policy": "all"},
			map[string]any{"groupId": "group:first-join", "kind": "join", "edgeIds": []any{"edge:first-join:fast", "edge:first-join:slow"}, "policy": "first-admitted", "joinCellId": joined["cellId"], "requiredSlotIds": []any{}},
		},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{}
	for _, raw := range []any{root, fast, slow, joined} {
		cell := raw.(map[string]any)
		cellID := cell["cellId"].(string)
		providers["provider:"+cellID] = func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			if cellID == joined["cellId"] {
				return platform.GraphProviderOutcome{OutcomeValue: input}, nil
			}
			return platform.GraphProviderOutcome{OutcomeValue: cellID}, nil
		}
	}
	result := schedRun(t, source, overlay, providers, "start")
	if !reflect.DeepEqual(result["outcome"], map[string]any{"fast": "cell:fast"}) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	joinedCount := 0
	for _, raw := range result["cellTestimony"].([]any) {
		if raw.(map[string]any)["cellId"] == joined["cellId"] {
			joinedCount++
		}
	}
	if joinedCount != 1 {
		t.Fatalf("joined executions: %d", joinedCount)
	}
	for _, raw := range result["edgeTestimony"].([]any) {
		item := raw.(map[string]any)
		if item["edgeId"] == "edge:first-join:slow" && item["admissionDisposition"] != "cancelled" {
			t.Fatalf("slow admission: %#v", item)
		}
	}
}

func TestSchedulerBroadcastAndAllRequiredJoinWaitForThreeLegs(t *testing.T) {
	root := schedCell("cell:broadcast", nil)
	a := schedCell("cell:a", nil)
	b := schedCell("cell:b", nil)
	c := schedCell("cell:c", nil)
	join := schedCell("cell:join", map[string]any{"terminal": true, "cardinality": "named-product"})
	broadcastEdges := []any{
		schedEdge("edge:broadcast:cell:a", "broadcast", root, a, map[string]any{"groupId": "group:broadcast"}),
		schedEdge("edge:broadcast:cell:b", "broadcast", root, b, map[string]any{"groupId": "group:broadcast"}),
		schedEdge("edge:broadcast:cell:c", "broadcast", root, c, map[string]any{"groupId": "group:broadcast"}),
	}
	joinEdges := []any{
		schedEdge("edge:join:a", "join", a, join, map[string]any{"groupId": "group:join", "joinSlotId": "a", "bindingAuthorityId": "binding:join:a"}),
		schedEdge("edge:join:b", "join", b, join, map[string]any{"groupId": "group:join", "joinSlotId": "b", "bindingAuthorityId": "binding:join:b"}),
		schedEdge("edge:join:c", "join", c, join, map[string]any{"groupId": "group:join", "joinSlotId": "c", "bindingAuthorityId": "binding:join:c"}),
	}
	source := schedGraph("fanout-join", root, []any{root, a, b, c, join}, append(broadcastEdges, joinEdges...), map[string]any{
		"edgeGroups": []any{
			map[string]any{"groupId": "group:broadcast", "kind": "broadcast", "edgeIds": []any{"edge:broadcast:cell:a", "edge:broadcast:cell:b", "edge:broadcast:cell:c"}, "policy": "all"},
			map[string]any{"groupId": "group:join", "kind": "join", "edgeIds": []any{"edge:join:a", "edge:join:b", "edge:join:c"}, "policy": "all-required", "joinCellId": join["cellId"], "requiredSlotIds": []any{"a", "b", "c"}},
		},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{}
	for _, raw := range []any{root, a, b, c, join} {
		cell := raw.(map[string]any)
		cellID := cell["cellId"].(string)
		providers["provider:"+cellID] = func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			if cellID == join["cellId"] {
				return platform.GraphProviderOutcome{OutcomeValue: input}, nil
			}
			return platform.GraphProviderOutcome{OutcomeValue: cellID}, nil
		}
	}
	scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(schedPlan(t, source, overlay), platform.GraphSchedulerOptions{
		Providers: providers,
		ProjectBinding: func(bindingAuthorityID string, input any, _ platform.GraphBindingContext) (any, error) {
			return bindingAuthorityID + ":" + input.(string), nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute("start", "")
	if err != nil {
		t.Fatal(err)
	}
	expected := map[string]any{
		"a": "binding:join:a:cell:a", "b": "binding:join:b:cell:b", "c": "binding:join:c:cell:c",
	}
	if !reflect.DeepEqual(result["outcome"], expected) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	buffered := 0
	for _, raw := range result["edgeTestimony"].([]any) {
		if raw.(map[string]any)["admissionDisposition"] == "buffered" {
			buffered++
		}
	}
	if buffered != 2 {
		t.Fatalf("buffered: %d", buffered)
	}
}

func TestSchedulerNestedDecompositionReturnsThroughParentOutcome(t *testing.T) {
	parent := schedCell("cell:parent", map[string]any{"altitude": "scenario", "kind": "scenario", "slot": false, "terminal": true})
	child := schedCell("cell:child", map[string]any{"parentCellId": parent["cellId"]})
	returned := schedEdge("edge:return", "return", child, parent, nil)
	source := schedGraph("nested", parent, []any{parent, child}, []any{returned}, map[string]any{
		"decompositions": []any{map[string]any{"parentCellId": parent["cellId"], "entryCellIds": []any{child["cellId"]}, "exitCellIds": []any{child["cellId"]}, "returnBindingAuthorityId": "binding:return"}},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:child": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			response := map[string]any{}
			for key, item := range value {
				response[key] = item
			}
			response["nested"] = true
			return platform.GraphProviderOutcome{OutcomeValue: response}, nil
		},
	}
	result := schedRun(t, source, overlay, providers, map[string]any{"value": 1})
	if !reflect.DeepEqual(result["outcome"], map[string]any{"value": 1, "nested": true}) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if !reflect.DeepEqual(schedCellIDs(t, result["cellTestimony"]), []any{child["cellId"], parent["cellId"]}) {
		t.Fatalf("cells: %#v", schedCellIDs(t, result["cellTestimony"]))
	}
}

func TestSchedulerDecomposedTransformationRetainsEnteringCarrier(t *testing.T) {
	transformation := schedCell("cell:lexical-transformation", map[string]any{"altitude": "scenario", "kind": "scenario", "slot": false, "terminal": true})
	precedingLeaf := schedCell("cell:lexical-preceding-leaf", map[string]any{"parentCellId": transformation["cellId"]})
	finalExpression := schedCell("cell:lexical-final-expression", map[string]any{"parentCellId": transformation["cellId"]})
	sequence := schedEdge("edge:lexical-sequence", "sequence", precedingLeaf, finalExpression, nil)
	returned := schedEdge("edge:lexical-return", "return", finalExpression, transformation, nil)
	source := schedGraph("decomposed-transformation-lexical-input", transformation, []any{transformation, precedingLeaf, finalExpression}, []any{sequence, returned}, map[string]any{
		"decompositions": []any{map[string]any{
			"parentCellId": transformation["cellId"], "entryCellIds": []any{precedingLeaf["cellId"]},
			"exitCellIds": []any{finalExpression["cellId"]}, "returnBindingAuthorityId": "binding:lexical-return",
		}},
	})
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:lexical-preceding-leaf": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: false}, nil
		},
		"provider:cell:lexical-final-expression": func(input any, context platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{
				"enteringCarrier": context.DecompositionInput, "precedingLeafOutcome": input,
			}}, nil
		},
	}
	result := schedRun(t, source, overlay, providers, map[string]any{"scenarioId": "preserved"})
	expected := map[string]any{"enteringCarrier": map[string]any{"scenarioId": "preserved"}, "precedingLeafOutcome": false}
	if !reflect.DeepEqual(result["outcome"], expected) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
}

func TestSchedulerDecomposedTransformationParentExecutesOnce(t *testing.T) {
	transformation := schedCell("cell:bound-transformation", map[string]any{
		"authorityId": "operation:sda-authority-transformation-port.v1", "terminal": true,
	})
	testimonyLeaf := schedCell("cell:bound-transformation-testimony", map[string]any{"parentCellId": transformation["cellId"]})
	returned := schedEdge("edge:bound-transformation-return", "return", testimonyLeaf, transformation, nil)
	source := schedGraph("decomposed-bound-transformation", transformation, []any{transformation, testimonyLeaf}, []any{returned}, map[string]any{
		"decompositions": []any{map[string]any{
			"parentCellId": transformation["cellId"], "entryCellIds": []any{testimonyLeaf["cellId"]},
			"exitCellIds": []any{testimonyLeaf["cellId"]}, "returnBindingAuthorityId": "binding:bound-transformation-return",
		}},
	})
	overlay := schedOverlay(t, source, nil)
	parentExecutions := 0
	enteringCarrier := map[string]any{"observedFacts": []any{map[string]any{"semanticIdentity": "interfaces.authority.json"}}}
	providers := map[string]platform.GraphProvider{
		"provider:cell:bound-transformation-testimony": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: "partial-child-value"}, nil
		},
		"provider:cell:bound-transformation": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			parentExecutions++
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"enteringCarrier": input, "projected": true}}, nil
		},
	}
	result := schedRun(t, source, overlay, providers, enteringCarrier)
	if parentExecutions != 1 {
		t.Fatalf("parent executions: %d", parentExecutions)
	}
	if !reflect.DeepEqual(result["outcome"], map[string]any{"enteringCarrier": enteringCarrier, "projected": true}) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if !reflect.DeepEqual(schedCellIDs(t, result["cellTestimony"]), []any{testimonyLeaf["cellId"], transformation["cellId"]}) {
		t.Fatalf("cells: %#v", schedCellIDs(t, result["cellTestimony"]))
	}
}

func TestSchedulerPhysicalEffectsRequirePhysicalCellAndTestimony(t *testing.T) {
	physical := schedCell("cell:physical", map[string]any{
		"altitude": "physical", "kind": "physical", "primitiveProfileId": "primitive:test", "terminal": true,
	})
	source := schedGraph("physical", physical, []any{physical}, []any{}, nil)
	overlay := schedOverlay(t, source, nil)
	effects := []any{}
	scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(schedPlan(t, source, overlay), platform.GraphSchedulerOptions{
		Providers: map[string]platform.GraphProvider{
			"provider:cell:physical": func(input any, context platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
				outcome, effectErr := context.InvokePhysicalEffect("primitive:test", input, func() (any, error) {
					return map[string]any{"effected": true}, nil
				})
				return platform.GraphProviderOutcome{OutcomeValue: outcome}, effectErr
			},
		},
		EffectSink: func(item map[string]any) { effects = append(effects, item) },
	})
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute(map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	if result["outcome"].(map[string]any)["effected"] != true {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if len(effects) != 1 {
		t.Fatalf("effects: %#v", effects)
	}
	if effects[0].(map[string]any)["primitiveProfileId"] != "primitive:test" {
		t.Fatalf("effect: %#v", effects[0])
	}

	mechanic := schedCell("cell:mechanic-effect", map[string]any{
		"primitiveProfileId": "primitive:test", "terminal": true,
	})
	mechanicSource := schedGraph("mechanic-effect", mechanic, []any{mechanic}, []any{}, nil)
	mechanicOverlay := schedOverlay(t, mechanicSource, nil)
	mechanicScheduler, err := platform.NewSemanticExecutionGraphScheduler(schedPlan(t, mechanicSource, mechanicOverlay), map[string]platform.GraphProvider{
		"provider:cell:mechanic-effect": func(input any, context platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			outcome, effectErr := context.InvokePhysicalEffect("primitive:test", input, func() (any, error) {
				return map[string]any{"effected": true}, nil
			})
			if effectErr != nil {
				return platform.GraphProviderOutcome{OutcomeValue: effectErr.Error(), OutcomeVariant: "FAILURE", Disposition: "failed"}, nil
			}
			return platform.GraphProviderOutcome{OutcomeValue: outcome}, nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	mechanicResult, err := mechanicScheduler.Execute(map[string]any{}, "")
	if err != nil {
		t.Fatal(err)
	}
	if mechanicResult["disposition"] != "failed" || !strings.Contains(mechanicResult["outcome"].(string), "UNDECLARED_PHYSICAL_EFFECT") {
		t.Fatalf("mechanic effect: %#v", mechanicResult)
	}
}

func TestSchedulerConstructorRejectsNonAdmittedGraph(t *testing.T) {
	a := schedCell("cell:a", nil)
	b := schedCell("cell:b", nil)
	ab := schedEdge("edge:ab", "sequence", a, b, nil)
	ba := schedEdge("edge:ba", "sequence", b, a, nil)
	source := schedGraph("invalid-cycle", a, []any{a, b}, []any{ab, ba}, nil)
	overlay := schedOverlay(t, source, nil)
	_, err := platform.NewSemanticExecutionGraphScheduler(schedPlan(t, source, overlay), map[string]platform.GraphProvider{})
	if err == nil || !strings.Contains(err.Error(), "GRAPH_SCHEDULER_ADMISSION_REJECTED") || !strings.Contains(err.Error(), "UNDECLARED_RECURRENCE") {
		t.Fatalf("admission: %v", err)
	}
}

func TestSchedulerContractAdmissionRejectsInputAndOutcome(t *testing.T) {
	cell := schedCell("cell:contract", map[string]any{"terminal": true, "inputContract": "in.v1", "outcomeContract": "out.v1"})
	source := schedGraph("contract", cell, []any{cell}, []any{}, nil)
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:contract": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	rejectedInput, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(schedPlan(t, source, overlay), platform.GraphSchedulerOptions{
		Providers:     providers,
		AdmitContract: func(_ string, _ any, direction, _ string) bool { return direction != "input" },
	})
	if err != nil {
		t.Fatal(err)
	}
	inputResult, err := rejectedInput.Execute(map[string]any{"value": 1}, "")
	if err != nil {
		t.Fatal(err)
	}
	if inputResult["disposition"] != "rejected" || inputResult["outcomeVariant"] != "INPUT_REJECTED" {
		t.Fatalf("input: %#v", inputResult)
	}
	rejectedOutcome, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(schedPlan(t, source, overlay), platform.GraphSchedulerOptions{
		Providers:     providers,
		AdmitContract: func(_ string, _ any, direction, _ string) bool { return direction != "outcome" },
	})
	if err != nil {
		t.Fatal(err)
	}
	outcomeResult, err := rejectedOutcome.Execute(map[string]any{"value": 1}, "")
	if err != nil {
		t.Fatal(err)
	}
	if outcomeResult["disposition"] != "rejected" || outcomeResult["outcomeVariant"] != "OUTCOME_REJECTED" {
		t.Fatalf("outcome: %#v", outcomeResult)
	}
}

func TestSchedulerCompleteCurrentCancellation(t *testing.T) {
	loop := schedCell("cell:complete-loop", map[string]any{"variants": []any{"CONTINUE", "STOP"}})
	done := schedCell("cell:complete-done", map[string]any{"terminal": true})
	recur := schedEdge("edge:complete-recur", "recurrence", loop, loop, map[string]any{"selectsVariant": "CONTINUE", "groupId": "group:complete-recur", "recurrenceAuthorityId": "recurrence:complete"})
	stop := schedEdge("edge:complete-stop", "selection", loop, done, map[string]any{"selectsVariant": "STOP", "groupId": "group:complete-stop"})
	source := schedGraph("complete-current", loop, []any{loop, done}, []any{recur, stop}, map[string]any{
		"edgeGroups": []any{
			map[string]any{"groupId": "group:complete-recur", "kind": "recurrence", "edgeIds": []any{"edge:complete-recur"}, "policy": "bounded"},
			map[string]any{"groupId": "group:complete-stop", "kind": "selection", "edgeIds": []any{"edge:complete-stop"}, "policy": "exactly-one", "exhaustive": true, "exclusive": true},
		},
		"recurrenceAuthorities": []any{map[string]any{
			"recurrenceAuthorityId": "recurrence:complete", "continuationVariant": "CONTINUE", "stopVariant": "STOP",
			"maximumIterations": 3, "cancellationPolicy": "complete-current", "authorityDigest": schedulerDigest,
		}},
	})
	overlay := schedOverlay(t, source, nil)
	checks := 0
	providers := map[string]platform.GraphProvider{
		"provider:cell:complete-loop": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			count := value["count"].(int)
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"count": count + 1}, OutcomeVariant: "CONTINUE"}, nil
		},
		"provider:cell:complete-done": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(schedPlan(t, source, overlay), platform.GraphSchedulerOptions{
		Providers: providers,
		Cancelled: func() bool { checks++; return checks > 1 },
	})
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute(map[string]any{"count": 0}, "")
	if err != nil {
		t.Fatal(err)
	}
	if result["disposition"] != "cancelled" || result["outcomeVariant"] != "CANCELLED" {
		t.Fatalf("result: %#v", result)
	}
	if !reflect.DeepEqual(result["outcome"], map[string]any{"count": 2}) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
}

func TestSchedulerSelectionDefaultEdgeAndStringInference(t *testing.T) {
	root := schedCell("cell:route", map[string]any{"variants": []any{"LEFT", "RIGHT"}})
	left := schedCell("cell:route-left", map[string]any{"terminal": true})
	right := schedCell("cell:route-right", map[string]any{"terminal": true})
	leftEdge := schedEdge("edge:route-left", "selection", root, left, map[string]any{"selectsVariant": "LEFT", "groupId": "group:route"})
	rightEdge := schedEdge("edge:route-right", "selection", root, right, map[string]any{"selectsVariant": "RIGHT", "groupId": "group:route"})
	source := schedGraph("route-default", root, []any{root, left, right}, []any{leftEdge, rightEdge}, map[string]any{
		"edgeGroups": []any{map[string]any{
			"groupId": "group:route", "kind": "selection", "edgeIds": []any{"edge:route-left", "edge:route-right"},
			"policy": "exactly-one", "exhaustive": true, "exclusive": true, "defaultEdgeId": leftEdge["edgeId"],
		}},
	})
	overlay := schedOverlay(t, source, nil)
	defaultProviders := map[string]platform.GraphProvider{
		"provider:cell:route": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"disposition": "OTHER"}}, nil
		},
		"provider:cell:route-left": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"branch": "left", "input": input}}, nil
		},
		"provider:cell:route-right": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"branch": "right", "input": input}}, nil
		},
	}
	defaultResult := schedRun(t, source, overlay, defaultProviders, map[string]any{})
	if !reflect.DeepEqual(schedEdgeIDs(t, defaultResult["edgeTestimony"]), []any{"edge:route-left"}) {
		t.Fatalf("default edges: %#v", schedEdgeIDs(t, defaultResult["edgeTestimony"]))
	}
	if defaultResult["outcome"].(map[string]any)["branch"] != "left" {
		t.Fatalf("default outcome: %#v", defaultResult["outcome"])
	}
	stringProviders := map[string]platform.GraphProvider{
		"provider:cell:route": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: "RIGHT"}, nil
		},
		"provider:cell:route-left": defaultProviders["provider:cell:route-left"],
		"provider:cell:route-right": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"branch": "right", "input": input}}, nil
		},
	}
	stringResult := schedRun(t, source, overlay, stringProviders, map[string]any{})
	if !reflect.DeepEqual(schedEdgeIDs(t, stringResult["edgeTestimony"]), []any{"edge:route-right"}) {
		t.Fatalf("string edges: %#v", schedEdgeIDs(t, stringResult["edgeTestimony"]))
	}
}

func TestSchedulerUndeclaredEdgeBindingMechanicRejected(t *testing.T) {
	from := schedCell("cell:bind-from", nil)
	to := schedCell("cell:bind-to", map[string]any{"terminal": true})
	bound := schedEdge("edge:bind", "sequence", from, to, map[string]any{"bindingAuthorityId": "binding:missing"})
	source := schedGraph("undeclared-binding", from, []any{from, to}, []any{bound}, nil)
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:bind-from": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"value": 1}}, nil
		},
		"provider:cell:bind-to": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	scheduler, err := platform.NewSemanticExecutionGraphScheduler(schedPlan(t, source, overlay), providers)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := scheduler.Execute(map[string]any{}, ""); err == nil || !strings.Contains(err.Error(), "UNDECLARED_EDGE_BINDING_MECHANIC") {
		t.Fatalf("binding: %v", err)
	}
}
