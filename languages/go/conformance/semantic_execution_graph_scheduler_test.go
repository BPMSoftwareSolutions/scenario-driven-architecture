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

func schedEdgeIDs(t *testing.T, testimony any) []any {
	t.Helper()
	ids := []any{}
	for _, raw := range testimony.([]any) {
		ids = append(ids, raw.(map[string]any)["edgeId"])
	}
	return ids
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
