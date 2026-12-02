package conformance

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

// ---- shared corpus helpers ----

type dispatchCorpusVector struct {
	ID       string          `json:"id"`
	Entry    string          `json:"entry"`
	Refused  string          `json:"refused"`
	Input    json.RawMessage `json:"input"`
	Expected json.RawMessage `json:"expected"`
}

func dispatchCorpus(t *testing.T) map[string]dispatchCorpusVector {
	t.Helper()
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "corpus", "sej", "graph-dispatch.v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	// The graph-dispatch suite's vectors, as the scheduler fixtures read them.
	var suite struct {
		Vectors []struct {
			VectorID string `json:"vectorId"`
			Steps    []struct {
				Input struct {
					Entry string          `json:"entry"`
					Input json.RawMessage `json:"input"`
				} `json:"input"`
				Expected struct {
					Value   json.RawMessage `json:"value"`
					Refusal string          `json:"refusal"`
				} `json:"expected"`
			} `json:"steps"`
		} `json:"vectors"`
	}
	if err := json.Unmarshal(content, &suite); err != nil {
		t.Fatal(err)
	}
	byID := map[string]dispatchCorpusVector{}
	for _, vector := range suite.Vectors {
		step := vector.Steps[0]
		byID[vector.VectorID] = dispatchCorpusVector{ID: vector.VectorID, Entry: step.Input.Entry, Refused: step.Expected.Refusal,
			Input: step.Input.Input, Expected: step.Expected.Value}
	}
	return byID
}

func dispatchDecode(t *testing.T, raw json.RawMessage) map[string]any {
	t.Helper()
	var value map[string]any
	if err := json.Unmarshal(raw, &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func dispatchAssertJSON(t *testing.T, actual, expected any, label string) {
	t.Helper()
	actualJSON, err := json.Marshal(actual)
	if err != nil {
		t.Fatalf("%s actual: %v", label, err)
	}
	expectedJSON, err := json.Marshal(expected)
	if err != nil {
		t.Fatalf("%s expected: %v", label, err)
	}
	if string(actualJSON) != string(expectedJSON) {
		t.Fatalf("%s: want %s\ngot  %s", label, expectedJSON, actualJSON)
	}
}

func dispatchText(value any) string {
	text, _ := value.(string)
	return text
}

func dispatchAuthoritiesFromCorpus(t *testing.T) []any {
	t.Helper()
	input := dispatchDecode(t, dispatchCorpus(t)["admits-concurrent-pair"].Input)
	return input["dispatchAuthorities"].([]any)
}

// ---- graph-v2 fixture builders ----

func dispatchToAny(values []string) []any {
	result := make([]any, 0, len(values))
	for _, value := range values {
		result = append(result, value)
	}
	return result
}

func dispatchGraphV2(id string, root map[string]any, cells, edges []any, options map[string]any) map[string]any {
	graph := schedGraph(id, root, cells, edges, options)
	graph["graphType"] = "sda-semantic-execution-graph.v2"
	graph["graphVersion"] = "2.0.0"
	graph["requiredExecutionFeatures"] = []any{"declared-concurrent-dispatch.v1"}
	graph["readyArbitration"] = "causal-activation-order.v1"
	if budget, present := options["executionBudget"]; present {
		graph["executionBudget"] = budget
	}
	if authorities, present := options["dispatchAuthorities"]; present {
		graph["dispatchAuthorities"] = authorities
	}
	return graph
}

func dispatchAuthority(legs []string, mode string, capacity, effectPermits int) map[string]any {
	return map[string]any{
		"dispatchAuthorityId": "dispatch-pair.v1", "mode": mode, "legCount": len(legs),
		"maximumActiveBranches": capacity, "maximumInFlightEffects": effectPermits,
		"readyOrder": "declared-edge-order", "branchFailure": "collect", "ownership": "join-before-return",
	}
}

func dispatchGroups(broadcastEdgeIDs, joinEdgeIDs []any, legs []string) []any {
	return []any{
		map[string]any{
			"groupId": "dispatch-pair", "kind": "broadcast", "policy": "all", "edgeIds": broadcastEdgeIDs,
			"dispatchAuthorityId": "dispatch-pair.v1", "completionJoinGroupId": "collect-pair",
		},
		map[string]any{
			"groupId": "collect-pair", "kind": "join", "policy": "all-required", "edgeIds": joinEdgeIDs,
			"joinCellId": "cell:join", "requiredSlotIds": dispatchToAny(legs),
		},
	}
}

// dispatchBroadcastPlan is a graph-v2 broadcast whose legs are direct provider
// cells.
func dispatchBroadcastPlan(t *testing.T, legs []string, mode string, capacity, effectPermits, deadlineMs int) map[string]any {
	t.Helper()
	root := schedCell("cell:root", nil)
	joinCell := schedCell("cell:join", nil)
	cells := []any{root}
	edges := []any{}
	broadcastEdgeIDs := []any{}
	joinEdgeIDs := []any{}
	for _, leg := range legs {
		legCell := schedCell("cell:"+leg, nil)
		cells = append(cells, legCell)
		broadcastEdgeIDs = append(broadcastEdgeIDs, "enter-"+leg)
		joinEdgeIDs = append(joinEdgeIDs, "settle-"+leg, "fail-"+leg)
		edges = append(edges, schedEdge("enter-"+leg, "broadcast", root, legCell, map[string]any{"groupId": "dispatch-pair"}))
		edges = append(edges, schedEdge("settle-"+leg, "join", legCell, joinCell, map[string]any{"groupId": "collect-pair", "joinSlotId": leg}))
		edges = append(edges, schedEdge("fail-"+leg, "failure", legCell, joinCell, map[string]any{"groupId": "collect-pair", "joinSlotId": leg}))
	}
	cells = append(cells, joinCell)
	budget := map[string]any{"maximumInFlightEffects": effectPermits}
	if deadlineMs > 0 {
		budget["deadlineMs"] = deadlineMs
	}
	graph := dispatchGraphV2("graph:concurrent-dispatch", root, cells, edges, map[string]any{
		"edgeGroups":          dispatchGroups(broadcastEdgeIDs, joinEdgeIDs, legs),
		"dispatchAuthorities": []any{dispatchAuthority(legs, mode, capacity, effectPermits)},
		"executionBudget":     budget,
	})
	overlay := schedOverlay(t, graph, nil)
	return dispatchPlanCarrier(t, graph, overlay)
}

// dispatchDecomposedPlan is a graph-v2 broadcast whose legs are scenario cells:
// each leg decomposes into a provider entry plus a descendant junction, and
// the leg scenario routes its declared join settlement after the descendant
// return. The provider therefore starts inside a decomposition, not on the
// direct broadcast leg token.
func dispatchDecomposedPlan(t *testing.T, legs []string, mode string, capacity, effectPermits int) map[string]any {
	t.Helper()
	root := schedCell("cell:root", nil)
	joinCell := schedCell("cell:join", nil)
	cells := []any{root}
	edges := []any{}
	decompositions := []any{}
	broadcastEdgeIDs := []any{}
	joinEdgeIDs := []any{}
	for _, leg := range legs {
		scenario := schedCell("cell:scenario:"+leg, map[string]any{
			"altitude": "scenario", "kind": "scenario", "slot": false, "authorityId": "operation:cell:scenario:" + leg,
		})
		entry := schedCell("cell:"+leg, map[string]any{"parentCellId": "cell:scenario:" + leg})
		tail := schedCell("cell:tail:"+leg, map[string]any{
			"parentCellId": "cell:scenario:" + leg, "kind": "junction", "authorityId": "junction:single-route.v1",
			"slot": false, "variants": []any{"SUCCESS"},
		})
		cells = append(cells, scenario, entry, tail)
		broadcastEdgeIDs = append(broadcastEdgeIDs, "enter-"+leg)
		joinEdgeIDs = append(joinEdgeIDs, "settle-"+leg, "fail-"+leg)
		decompositions = append(decompositions, map[string]any{
			"parentCellId": "cell:scenario:" + leg, "entryCellIds": []any{"cell:" + leg},
			"exitCellIds": []any{"cell:tail:" + leg}, "returnBindingAuthorityId": "binding:return:cell:scenario:" + leg,
		})
		edges = append(edges, schedEdge("enter-"+leg, "broadcast", root, scenario, map[string]any{"groupId": "dispatch-pair"}))
		edges = append(edges, schedEdge("work-"+leg, "sequence", entry, tail, nil))
		edges = append(edges, schedEdge("return-"+leg, "return", tail, scenario, nil))
		edges = append(edges, schedEdge("settle-"+leg, "join", scenario, joinCell, map[string]any{"groupId": "collect-pair", "joinSlotId": leg}))
		edges = append(edges, schedEdge("fail-"+leg, "failure", entry, joinCell, map[string]any{"groupId": "collect-pair", "joinSlotId": leg}))
	}
	cells = append(cells, joinCell)
	graph := dispatchGraphV2("graph:decomposed-dispatch", root, cells, edges, map[string]any{
		"edgeGroups":          dispatchGroups(broadcastEdgeIDs, joinEdgeIDs, legs),
		"dispatchAuthorities": []any{dispatchAuthority(legs, mode, capacity, effectPermits)},
		"executionBudget":     map[string]any{"maximumInFlightEffects": effectPermits},
		"decompositions":      decompositions,
	})
	overlay := schedOverlay(t, graph, nil)
	return dispatchPlanCarrier(t, graph, overlay)
}

func dispatchPlanCarrier(t *testing.T, graph, overlay map[string]any) map[string]any {
	t.Helper()
	digest, err := platform.CanonicalGraphDigest(graph)
	if err != nil {
		t.Fatal(err)
	}
	plan := map[string]any{
		"executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v4",
		"canonicalGraph":              graph, "canonicalGraphDigest": digest, "realizationOverlay": overlay,
	}
	for _, key := range []string{"dispatchAuthorities", "executionBudget", "readyArbitration", "requiredExecutionFeatures"} {
		if value := graph[key]; value != nil {
			plan[key] = value
		}
	}
	return plan
}

// ---- concurrent harness ----

type dispatchHarness struct {
	mu          sync.Mutex
	legs        []string
	started     map[string]bool
	completed   map[string]bool
	release     map[string]chan struct{}
	releaseOnce map[string]*sync.Once
	live        int
	maxObserved int
	providers   map[string]platform.GraphProvider
}

func newDispatchHarness(legs []string, failing string) *dispatchHarness {
	harness := &dispatchHarness{
		legs: legs, started: map[string]bool{}, completed: map[string]bool{},
		release: map[string]chan struct{}{}, releaseOnce: map[string]*sync.Once{},
	}
	for _, leg := range legs {
		harness.release[leg] = make(chan struct{})
		harness.releaseOnce[leg] = &sync.Once{}
	}
	harness.providers = map[string]platform.GraphProvider{
		"provider:cell:root": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"branch": "root"}, OutcomeVariant: "SUCCESS"}, nil
		},
		"provider:cell:join": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "SUCCESS"}, nil
		},
	}
	for _, leg := range legs {
		if leg == failing {
			harness.providers["provider:cell:"+leg] = harness.failingProvider(leg)
		} else {
			harness.providers["provider:cell:"+leg] = harness.gatedProvider(leg)
		}
	}
	return harness
}

func (h *dispatchHarness) gatedProvider(leg string) platform.GraphProvider {
	return func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
		h.mu.Lock()
		h.started[leg] = true
		h.live++
		if h.live > h.maxObserved {
			h.maxObserved = h.live
		}
		h.mu.Unlock()
		<-h.release[leg]
		h.mu.Lock()
		h.live--
		h.completed[leg] = true
		h.mu.Unlock()
		return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"branch": leg}, OutcomeVariant: "SUCCESS"}, nil
	}
}

func (h *dispatchHarness) failingProvider(leg string) platform.GraphProvider {
	return func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
		h.mu.Lock()
		h.started[leg] = true
		h.completed[leg] = true
		h.mu.Unlock()
		return platform.GraphProviderOutcome{}, fmt.Errorf("declared failure from %s", leg)
	}
}

func (h *dispatchHarness) releaseLeg(leg string) {
	h.releaseOnce[leg].Do(func() { close(h.release[leg]) })
}

func (h *dispatchHarness) startOrder() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	order := []string{}
	for _, leg := range h.legs {
		if h.started[leg] {
			order = append(order, leg)
		}
	}
	return order
}

func (h *dispatchHarness) startCount() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.started)
}

func (h *dispatchHarness) hasCompleted(leg string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.completed[leg]
}

func (h *dispatchHarness) observedMax() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.maxObserved
}

type dispatchExecution struct {
	result map[string]any
	err    error
	done   chan struct{}
}

func startDispatchExecution(scheduler *platform.SemanticExecutionGraphScheduler, input any) *dispatchExecution {
	execution := &dispatchExecution{done: make(chan struct{})}
	go func() {
		execution.result, execution.err = scheduler.Execute(input, "")
		close(execution.done)
	}()
	return execution
}

func (e *dispatchExecution) isDone() bool {
	select {
	case <-e.done:
		return true
	default:
		return false
	}
}

func (e *dispatchExecution) wait(t *testing.T) (map[string]any, error) {
	t.Helper()
	select {
	case <-e.done:
		return e.result, e.err
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for the invocation")
		return nil, nil
	}
}

func dispatchWaitFor(t *testing.T, condition func() bool, what string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

func dispatchSettlementSlots(t *testing.T, result map[string]any) []string {
	t.Helper()
	settlements, ok := result["outcome"].([]any)
	if !ok {
		t.Fatalf("outcome is not a settlement array: %#v", result["outcome"])
	}
	slots := []string{}
	for _, raw := range settlements {
		item, ok := raw.(map[string]any)
		if !ok {
			t.Fatalf("settlement is not an object: %#v", raw)
		}
		slots = append(slots, dispatchText(item["slotId"]))
	}
	return slots
}

func dispatchEdgeOrder(result map[string]any, wanted map[string]bool) []string {
	order := []string{}
	testimony, _ := result["edgeTestimony"].([]any)
	for _, raw := range testimony {
		item, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		edgeID := dispatchText(item["edgeId"])
		if wanted[edgeID] {
			order = append(order, edgeID)
		}
	}
	return order
}

// ---- compiler sources ----

func dispatchCompilationSources() map[string]any {
	return map[string]any{
		"graphType":                 "sda-semantic-execution-graph.v2",
		"capability":                map[string]any{"capabilityId": "dispatch-v2", "rootScenarioId": "root"},
		"requiredExecutionFeatures": []any{"declared-concurrent-dispatch.v1"},
		"readyArbitration":          "causal-activation-order.v1",
		"executionBudget":           map[string]any{"maximumInFlightEffects": 2},
		"scenarios": []any{map[string]any{
			"scenarioId": "root",
			"input":      map[string]any{"inputId": "in", "contract": map[string]any{"contractId": "in.v1"}},
			"event":      map[string]any{"eventId": "event", "executionAuthorityId": "root.v1"},
			"outcome":    map[string]any{"outcomeId": "out", "contract": map[string]any{"contractId": "out.v1"}, "terminal": true},
		}},
		"transitions": []any{},
		"executionAuthorities": []any{map[string]any{
			"id": "root.v1", "owningScenarioId": "root",
			"operations": []any{map[string]any{
				"kind": "invoke-port", "operationId": "root.op", "cellId": "cell:root.op",
				"portId": "transform-port", "providerSlotId": "slot:root.op",
				"inputContractId": "in.v1", "outcomeContractId": "out.v1",
			}},
		}},
		"interfaceAuthority": map[string]any{
			"interfaceAuthorityType": "consumer-interface-authority.v1",
			"portBindings": []any{map[string]any{
				"portId": "transform-port", "platformCapabilityId": "sda-declarative-value-port.v1",
				"configuration": map[string]any{"outcome": map[string]any{"carrierType": "out.v1"}},
			}},
		},
	}
}

func TestSemanticExecutionGraphConcurrentDispatch(t *testing.T) {
	t.Run("graph v2 plan admission stores the shared SEJ ruling before any provider runs", func(t *testing.T) {
		plan := dispatchBroadcastPlan(t, []string{"a", "p"}, "concurrent", 2, 2, 0)
		calls := 0
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{
			Providers: map[string]platform.GraphProvider{
				"provider:cell:root": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
					calls++
					return platform.GraphProviderOutcome{}, nil
				},
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if scheduler.PlanType() != "consumer-execution-embodiment-plan.v4" {
			t.Fatalf("plan type: %s", scheduler.PlanType())
		}
		dispatchAssertJSON(t, scheduler.DispatchAdmission(),
			dispatchDecode(t, dispatchCorpus(t)["admits-concurrent-pair"].Expected), "dispatch admission")
		if calls != 0 {
			t.Fatalf("provider calls before execution: %d", calls)
		}
	})

	t.Run("shared dispatch refusals propagate their exact codes", func(t *testing.T) {
		policy := platform.GraphDispatchPolicy{}
		corpus := dispatchCorpus(t)
		for _, item := range []struct{ id, code string }{
			{"refuses-unknown-mode", "DISPATCH_MODE_UNSUPPORTED"},
			{"refuses-concurrent-capacity-below-two", "DISPATCH_CAPACITY_INSUFFICIENT"},
			{"refuses-serial-capacity-not-one", "DISPATCH_BOUNDS_INVALID"},
			{"refuses-ready-order-not-declared", "DISPATCH_READY_ORDER_UNSUPPORTED"},
			{"refuses-branch-failure-not-collect", "DISPATCH_BRANCH_FAILURE_UNSUPPORTED"},
			{"refuses-ownership-not-join-before-return", "DISPATCH_OWNERSHIP_UNSUPPORTED"},
		} {
			input := dispatchDecode(t, corpus[item.id].Input)
			_, err := policy.Admit(input["dispatchAuthorities"].([]any), input["requiredExecutionFeatures"].([]any))
			refusal, ok := err.(*platform.Refusal)
			if !ok || refusal.Code != item.code {
				t.Fatalf("%s: want %s, got %v", item.id, item.code, err)
			}
		}
		admitted := dispatchDecode(t, corpus["admits-concurrent-pair"].Input)
		if _, err := policy.Admit(admitted["dispatchAuthorities"].([]any), []any{"undeclared-feature.v1"}); err == nil || err.Error() != "DISPATCH_FEATURE_UNSUPPORTED" {
			t.Fatalf("feature refusal: %v", err)
		}
		aboveRaw, err := json.Marshal(admitted["dispatchAuthorities"])
		if err != nil {
			t.Fatal(err)
		}
		var above []any
		if err := json.Unmarshal(aboveRaw, &above); err != nil {
			t.Fatal(err)
		}
		authority := above[0].(map[string]any)
		authority["maximumActiveBranches"] = 9
		authority["maximumInFlightEffects"] = 9
		if _, err := policy.Admit(above, []any{"declared-concurrent-dispatch.v1"}); err == nil || err.Error() != "DISPATCH_CAPACITY_INSUFFICIENT" {
			t.Fatalf("ceiling refusal: %v", err)
		}
		// The shared entries this host exposes are the pinned authority's entries.
		planned := dispatchDecode(t, corpus["plans-concurrent-up-to-capacity"].Input)
		planResult, err := policy.Plan(
			planned["dispatchAuthority"].(map[string]any), planned["ready"].([]any),
			int(planned["activeCount"].(float64)), int(planned["availableBranchPermits"].(float64)),
			int(planned["availableEffectPermits"].(float64)), planned["cancelled"].(bool), planned["deadlineExpired"].(bool),
		)
		if err != nil {
			t.Fatal(err)
		}
		dispatchAssertJSON(t, planResult, dispatchDecode(t, corpus["plans-concurrent-up-to-capacity"].Expected), "plan vector")
		reduced := dispatchDecode(t, corpus["settles-last-required-admits"].Input)
		reduceResult, err := policy.Reduce(
			reduced["dispatchAuthority"].(map[string]any), reduced["joinAuthority"].(map[string]any),
			reduced["completion"].(map[string]any), reduced["state"].(map[string]any),
		)
		if err != nil {
			t.Fatal(err)
		}
		dispatchAssertJSON(t, reduceResult, dispatchDecode(t, corpus["settles-last-required-admits"].Expected), "reduce vector")
		joined := dispatchDecode(t, corpus["join-admits-when-all-present"].Input)
		joinResult, err := policy.Join(joined["joinAuthority"].(map[string]any), joined["slots"].(map[string]any))
		if err != nil {
			t.Fatal(err)
		}
		dispatchAssertJSON(t, joinResult, dispatchDecode(t, corpus["join-admits-when-all-present"].Expected), "join vector")
	})

	t.Run("the accepted graph and plan pairs are exact", func(t *testing.T) {
		v2Plan := dispatchBroadcastPlan(t, []string{"a", "p"}, "concurrent", 2, 2, 0)
		v2UnderV3 := graphClone(t, v2Plan)
		v2UnderV3["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3"
		if _, err := platform.NewSemanticExecutionGraphScheduler(v2UnderV3, map[string]platform.GraphProvider{}); err == nil || err.Error() != "GRAPH_SCHEDULER_REQUIRES_PLAN_V4" {
			t.Fatalf("v2 under v3: %v", err)
		}

		v1Cell := schedCell("cell:v1-root", map[string]any{"terminal": true})
		v1Source := schedGraph("v1-pair", v1Cell, []any{v1Cell}, []any{}, nil)
		v1Overlay := schedOverlay(t, v1Source, nil)
		v1Plan := schedPlan(t, v1Source, v1Overlay)
		v1Scheduler, err := platform.NewSemanticExecutionGraphScheduler(v1Plan, map[string]platform.GraphProvider{})
		if err != nil {
			t.Fatal(err)
		}
		if v1Scheduler.PlanType() != "consumer-execution-embodiment-plan.v3" || v1Scheduler.DispatchAdmission() != nil {
			t.Fatalf("v1 scheduler: %s %#v", v1Scheduler.PlanType(), v1Scheduler.DispatchAdmission())
		}
		v1UnderV4 := graphClone(t, v1Plan)
		v1UnderV4["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v4"
		if _, err := platform.NewSemanticExecutionGraphScheduler(v1UnderV4, map[string]platform.GraphProvider{}); err == nil || err.Error() != "GRAPH_SCHEDULER_REQUIRES_PLAN_V3" {
			t.Fatalf("v1 under v4: %v", err)
		}
		unknownPlan := graphClone(t, v1Plan)
		unknownPlan["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v9"
		if _, err := platform.NewSemanticExecutionGraphScheduler(unknownPlan, map[string]platform.GraphProvider{}); err == nil || err.Error() != "GRAPH_SCHEDULER_REQUIRES_PLAN_V3" {
			t.Fatalf("unknown plan: %v", err)
		}
	})

	t.Run("concurrent broadcast starts both branches before either is released", func(t *testing.T) {
		plan := dispatchBroadcastPlan(t, []string{"a", "p"}, "concurrent", 2, 2, 0)
		harness := newDispatchHarness([]string{"a", "p"}, "")
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{Providers: harness.providers})
		if err != nil {
			t.Fatal(err)
		}
		execution := startDispatchExecution(scheduler, map[string]any{"request": 1})

		dispatchWaitFor(t, func() bool { return harness.startCount() == 2 }, "both branches to start")
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("start order: %#v", got)
		}
		if execution.isDone() {
			t.Fatal("invocation finished before either branch was released")
		}

		harness.releaseLeg("a")
		dispatchWaitFor(t, func() bool { return harness.hasCompleted("a") }, "the first branch to complete")
		time.Sleep(20 * time.Millisecond)
		if execution.isDone() {
			t.Fatal("invocation finished while the sibling branch was still released")
		}
		if harness.hasCompleted("p") {
			t.Fatal("released sibling completed before its release")
		}
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("start order: %#v", got)
		}

		harness.releaseLeg("p")
		result, err := execution.wait(t)
		if err != nil {
			t.Fatal(err)
		}
		if result["disposition"] != "completed" {
			t.Fatalf("disposition: %v", result["disposition"])
		}
		if got := dispatchSettlementSlots(t, result); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("settlement slots: %#v", got)
		}
		for index, raw := range result["outcome"].([]any) {
			settlement := raw.(map[string]any)["settlement"].(map[string]any)
			if settlement["disposition"] != "completed" || settlement["terminal"] != true {
				t.Fatalf("settlement %d: %#v", index, settlement)
			}
		}
	})

	t.Run("serial authority gates decomposed scenario legs until settlement commits", func(t *testing.T) {
		plan := dispatchDecomposedPlan(t, []string{"a", "p"}, "serial", 1, 2)
		harness := newDispatchHarness([]string{"a", "p"}, "")
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{Providers: harness.providers})
		if err != nil {
			t.Fatal(err)
		}
		execution := startDispatchExecution(scheduler, map[string]any{"request": 1})

		dispatchWaitFor(t, func() bool { return harness.startCount() == 1 }, "the first decomposed serial leg to start")
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a"}) {
			t.Fatalf("start order: %#v", got)
		}
		// Guard: a pre-fix scheduler released the leg scope when the
		// descendant provider returned, so leg P's provider would start here
		// without leg A's settlement contribution. The serial scope must still
		// be held by A alone.
		time.Sleep(150 * time.Millisecond)
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a"}) {
			t.Fatalf("serial scope released early: %#v", got)
		}
		if harness.hasCompleted("p") || execution.isDone() {
			t.Fatal("serial invocation advanced before the first leg settled")
		}

		harness.releaseLeg("a")
		dispatchWaitFor(t, func() bool { return harness.startCount() == 2 }, "the next decomposed leg after settlement")
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("start order: %#v", got)
		}
		harness.releaseLeg("p")
		result, err := execution.wait(t)
		if err != nil {
			t.Fatal(err)
		}
		if result["disposition"] != "completed" {
			t.Fatalf("disposition: %v", result["disposition"])
		}
		if got := dispatchSettlementSlots(t, result); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("settlement slots: %#v", got)
		}
		settlements := dispatchEdgeOrder(result, map[string]bool{"settle-a": true, "settle-p": true})
		if !reflect.DeepEqual(settlements, []string{"settle-a", "settle-p"}) {
			t.Fatalf("settlement edges: %#v", settlements)
		}
	})

	t.Run("concurrent authority overlaps decomposed scenario legs with per-activation input", func(t *testing.T) {
		plan := dispatchDecomposedPlan(t, []string{"a", "p"}, "concurrent", 2, 2)
		harness := newDispatchHarness([]string{"a", "p"}, "")
		settled := make(chan string, 8)
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{
			Providers: harness.providers,
			OnTestimony: func(entry map[string]any) {
				if entry["testimonyType"] != "edge-execution-testimony.v1" {
					return
				}
				edgeID := dispatchText(entry["edgeId"])
				if edgeID == "settle-a" || edgeID == "settle-p" {
					settled <- edgeID
				}
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		execution := startDispatchExecution(scheduler, map[string]any{"request": 1})

		dispatchWaitFor(t, func() bool { return harness.startCount() == 2 }, "both decomposed branches to start")
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("start order: %#v", got)
		}

		harness.releaseLeg("p")
		select {
		case edgeID := <-settled:
			if edgeID != "settle-p" {
				t.Fatalf("first settlement: %s", edgeID)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for settle-p")
		}
		if harness.hasCompleted("a") {
			t.Fatal("leg A completed before its release")
		}
		harness.releaseLeg("a")
		result, err := execution.wait(t)
		if err != nil {
			t.Fatal(err)
		}
		if result["disposition"] != "completed" {
			t.Fatalf("disposition: %v", result["disposition"])
		}
		if got := dispatchSettlementSlots(t, result); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("settlement slots: %#v", got)
		}
		if got := dispatchEdgeOrder(result, map[string]bool{"settle-a": true, "settle-p": true}); !reflect.DeepEqual(got, []string{"settle-p", "settle-a"}) {
			t.Fatalf("settlement edges: %#v", got)
		}
	})

	t.Run("concurrent dispatch never exceeds the declared bounds or declared order", func(t *testing.T) {
		plan := dispatchBroadcastPlan(t, []string{"a", "b", "c"}, "concurrent", 2, 2, 0)
		harness := newDispatchHarness([]string{"a", "b", "c"}, "")
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{Providers: harness.providers})
		if err != nil {
			t.Fatal(err)
		}
		execution := startDispatchExecution(scheduler, map[string]any{"request": 1})

		dispatchWaitFor(t, func() bool { return harness.startCount() == 2 }, "the declared branch capacity to fill")
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a", "b"}) {
			t.Fatalf("start order: %#v", got)
		}
		if harness.observedMax() != 2 {
			t.Fatalf("observed max: %d", harness.observedMax())
		}

		harness.releaseLeg("a")
		dispatchWaitFor(t, func() bool { return harness.startCount() == 3 }, "the third leg after a release")
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a", "b", "c"}) {
			t.Fatalf("start order: %#v", got)
		}
		if harness.observedMax() > 2 {
			t.Fatalf("observed max above capacity: %d", harness.observedMax())
		}

		harness.releaseLeg("b")
		harness.releaseLeg("c")
		result, err := execution.wait(t)
		if err != nil {
			t.Fatal(err)
		}
		if harness.observedMax() != 2 {
			t.Fatalf("observed max: %d", harness.observedMax())
		}
		if got := dispatchSettlementSlots(t, result); !reflect.DeepEqual(got, []string{"a", "b", "c"}) {
			t.Fatalf("settlement slots: %#v", got)
		}
	})

	t.Run("a failed branch settles collect without cancelling its sibling", func(t *testing.T) {
		plan := dispatchBroadcastPlan(t, []string{"a", "p"}, "concurrent", 2, 2, 0)
		harness := newDispatchHarness([]string{"a", "p"}, "a")
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{Providers: harness.providers})
		if err != nil {
			t.Fatal(err)
		}
		execution := startDispatchExecution(scheduler, map[string]any{"request": 1})

		dispatchWaitFor(t, func() bool { return harness.startCount() == 2 }, "both branches to start")
		harness.releaseLeg("p")
		result, err := execution.wait(t)
		if err != nil {
			t.Fatal(err)
		}
		if result["disposition"] != "completed" {
			t.Fatalf("disposition: %v", result["disposition"])
		}
		outcomes := result["outcome"].([]any)
		if got := dispatchSettlementSlots(t, result); !reflect.DeepEqual(got, []string{"a", "p"}) {
			t.Fatalf("settlement slots: %#v", got)
		}
		failed := outcomes[0].(map[string]any)["settlement"].(map[string]any)
		if failed["disposition"] != "failed" || failed["terminal"] != true {
			t.Fatalf("failed settlement: %#v", failed)
		}
		completed := outcomes[1].(map[string]any)["settlement"].(map[string]any)
		if completed["disposition"] != "completed" {
			t.Fatalf("completed settlement: %#v", completed)
		}
		if !harness.hasCompleted("p") {
			t.Fatal("sibling branch did not run")
		}
	})

	t.Run("the deadline stops new starts and drains started work", func(t *testing.T) {
		plan := dispatchBroadcastPlan(t, []string{"a", "b", "c"}, "concurrent", 2, 2, 1)
		harness := newDispatchHarness([]string{"a", "b", "c"}, "")
		var clock atomic.Int64
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{
			Providers: harness.providers,
			Monotonic: func() float64 { return float64(clock.Load()) },
		})
		if err != nil {
			t.Fatal(err)
		}
		execution := startDispatchExecution(scheduler, map[string]any{"request": 1})

		dispatchWaitFor(t, func() bool { return harness.startCount() == 2 }, "the first two legs to start")
		clock.Store(1000)
		harness.releaseLeg("a")
		harness.releaseLeg("b")

		_, err = execution.wait(t)
		if err == nil || err.Error() != "GRAPH_DISPATCH_DEADLINE_EXPIRED" {
			t.Fatalf("deadline error: %v", err)
		}
		if got := harness.startOrder(); !reflect.DeepEqual(got, []string{"a", "b"}) {
			t.Fatalf("start order: %#v", got)
		}
		if harness.hasCompleted("c") {
			t.Fatal("third leg started after the deadline")
		}
		if !harness.hasCompleted("a") || !harness.hasCompleted("b") {
			t.Fatal("started work was not drained")
		}
	})

	t.Run("compiler v2 preserves the dispatch declaration and compiler v1 stays unchanged", func(t *testing.T) {
		sources := dispatchCompilationSources()
		sources["dispatchAuthorities"] = dispatchAuthoritiesFromCorpus(t)
		compiled, err := (platform.SemanticExecutionGraphCompiler{}).Compile(sources)
		if err != nil {
			t.Fatal(err)
		}
		graph := compiled["graph"].(map[string]any)
		if graph["graphType"] != "sda-semantic-execution-graph.v2" {
			t.Fatalf("compiled graph type: %v", graph["graphType"])
		}
		dispatchAssertJSON(t, graph["requiredExecutionFeatures"], sources["requiredExecutionFeatures"], "requiredExecutionFeatures")
		dispatchAssertJSON(t, graph["readyArbitration"], sources["readyArbitration"], "readyArbitration")
		dispatchAssertJSON(t, graph["executionBudget"], sources["executionBudget"], "executionBudget")
		dispatchAssertJSON(t, graph["dispatchAuthorities"], sources["dispatchAuthorities"], "dispatchAuthorities")

		authorityGraph := graphClone(t, sources)
		authorityGraph["rootScenarioId"] = "root"
		forwarded, err := platform.CompilationSources(map[string]any{
			"capability":     map[string]any{"capabilityId": "dispatch-v2", "rootScenarioId": "root"},
			"authorityGraph": authorityGraph,
		})
		if err != nil {
			t.Fatal(err)
		}
		for _, key := range []string{"graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration"} {
			dispatchAssertJSON(t, forwarded[key], sources[key], key)
		}

		v1Sources := graphClone(t, sources)
		for _, key := range []string{"graphType", "requiredExecutionFeatures", "readyArbitration", "executionBudget", "dispatchAuthorities"} {
			delete(v1Sources, key)
		}
		v1Compiled, err := (platform.SemanticExecutionGraphCompiler{}).Compile(v1Sources)
		if err != nil {
			t.Fatal(err)
		}
		v1Graph := v1Compiled["graph"].(map[string]any)
		if v1Graph["graphType"] != "sda-semantic-execution-graph.v1" {
			t.Fatalf("v1 graph type: %v", v1Graph["graphType"])
		}
		for _, key := range []string{"dispatchAuthorities", "requiredExecutionFeatures", "readyArbitration", "executionBudget"} {
			if _, present := v1Graph[key]; present {
				t.Fatalf("v1 graph carries %s", key)
			}
		}

		fixtureContent, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json"))
		if err != nil {
			t.Fatal(err)
		}
		var fixture map[string]any
		if err := json.Unmarshal(fixtureContent, &fixture); err != nil {
			t.Fatal(err)
		}
		fixtureCompiled, err := (platform.SemanticExecutionGraphCompiler{}).Compile(fixture["sources"].(map[string]any))
		if err != nil {
			t.Fatal(err)
		}
		fixtureGraph := fixtureCompiled["graph"].(map[string]any)
		if fixtureGraph["graphType"] != "sda-semantic-execution-graph.v1" {
			t.Fatalf("fixture graph type: %v", fixtureGraph["graphType"])
		}
		fixtureDigest, err := platform.CanonicalGraphDigest(fixtureGraph)
		if err != nil {
			t.Fatal(err)
		}
		if fixtureDigest != fixture["expectedGraphDigest"] {
			t.Fatalf("fixture digest: %s != %v", fixtureDigest, fixture["expectedGraphDigest"])
		}
	})

	t.Run("a compiled graph v2 executes after admission", func(t *testing.T) {
		compiled, err := (platform.SemanticExecutionGraphCompiler{}).Compile(dispatchCompilationSources())
		if err != nil {
			t.Fatal(err)
		}
		graph := compiled["graph"].(map[string]any)
		overlay := schedOverlay(t, graph, nil)
		plan := dispatchPlanCarrier(t, graph, overlay)
		calls := 0
		scheduler, err := platform.NewSemanticExecutionGraphSchedulerWithOptions(plan, platform.GraphSchedulerOptions{
			Providers: map[string]platform.GraphProvider{
				"provider:cell:root.op": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
					calls++
					return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"echo": input}, OutcomeVariant: "SUCCESS"}, nil
				},
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if scheduler.DispatchAdmission() == nil || scheduler.DispatchAdmission()["status"] != "ADMITTED" {
			t.Fatalf("dispatch admission: %#v", scheduler.DispatchAdmission())
		}
		result, err := scheduler.Execute(map[string]any{"request": 1}, "")
		if err != nil {
			t.Fatal(err)
		}
		if calls != 1 {
			t.Fatalf("provider calls: %d", calls)
		}
		if result["disposition"] != "completed" {
			t.Fatalf("disposition: %v", result["disposition"])
		}
		if !reflect.DeepEqual(result["outcome"], map[string]any{"echo": map[string]any{"request": 1}}) {
			t.Fatalf("outcome: %#v", result["outcome"])
		}
	})

	t.Run("the carrier entry stamps plan v4 and preserves the dispatch declaration", func(t *testing.T) {
		sources := dispatchCompilationSources()
		sources["dispatchAuthorities"] = dispatchAuthoritiesFromCorpus(t)
		compiled, err := (platform.SemanticExecutionGraphCompiler{}).Compile(sources)
		if err != nil {
			t.Fatal(err)
		}
		graph := compiled["graph"].(map[string]any)
		calls := 0
		result, err := platform.ExecuteSemanticExecutionGraph(
			map[string]any{
				"targetId": "go",
				"overlayBindings": []any{map[string]any{
					"mechanicId": "sda-declarative-value-port.v1", "providerProfileId": "provider:cell:root.op",
					"providerProfileDigest": "sha256:" + strings.Repeat("0", 64), "implementationRef": "fixture-provider",
				}},
			},
			map[string]any{"plan": map[string]any{"canonicalGraph": graph}, "input": map[string]any{"request": 1}},
			map[string]any{
				"providers": map[string]platform.GraphProvider{
					"provider:cell:root.op": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
						calls++
						return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"echo": input}, OutcomeVariant: "SUCCESS"}, nil
					},
				},
			},
		)
		if err != nil {
			t.Fatal(err)
		}
		if calls != 1 {
			t.Fatalf("provider calls: %d", calls)
		}
		if result["disposition"] != "completed" {
			t.Fatalf("disposition: %v", result["disposition"])
		}
		if !reflect.DeepEqual(result["outcome"], map[string]any{"echo": map[string]any{"request": 1}}) {
			t.Fatalf("outcome: %#v", result["outcome"])
		}
	})

	t.Run("graph v1 plans still execute byte-identically on the serial token loop", func(t *testing.T) {
		content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "graph-host-effect.plan.v3.json"))
		if err != nil {
			t.Fatal(err)
		}
		var fixture map[string]any
		if err := json.Unmarshal(content, &fixture); err != nil {
			t.Fatal(err)
		}
		scheduler, err := platform.NewSemanticExecutionGraphScheduler(fixture["plan"].(map[string]any), map[string]platform.GraphProvider{
			"host:effect-provider": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
				return platform.GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "SUCCESS"}, nil
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if scheduler.PlanType() != "consumer-execution-embodiment-plan.v3" || scheduler.DispatchAdmission() != nil {
			t.Fatalf("v1 scheduler: %s %#v", scheduler.PlanType(), scheduler.DispatchAdmission())
		}
		result, err := scheduler.Execute(fixture["input"], fixture["rootExecutionId"].(string))
		if err != nil {
			t.Fatal(err)
		}
		if result["disposition"] != "completed" {
			t.Fatalf("disposition: %v", result["disposition"])
		}
		if !reflect.DeepEqual(result["outcome"], fixture["input"]) {
			t.Fatalf("outcome: %#v", result["outcome"])
		}
		expected := fixture["expected"].(map[string]any)
		if result["observedPathDigest"] != expected["observedPathDigest"] {
			t.Fatalf("observed path digest: %v != %v", result["observedPathDigest"], expected["observedPathDigest"])
		}
		if len(result["cellTestimony"].([]any)) != 2 {
			t.Fatalf("cell testimony: %#v", result["cellTestimony"])
		}
	})
}
