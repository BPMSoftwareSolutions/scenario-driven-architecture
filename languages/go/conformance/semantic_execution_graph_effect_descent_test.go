package conformance

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func effectDescentCell(t *testing.T, graph map[string]any, cellID string) map[string]any {
	t.Helper()
	for _, raw := range graph["cells"].([]any) {
		cell := raw.(map[string]any)
		if cell["cellId"] == cellID {
			return cell
		}
	}
	t.Fatalf("cell %s not found", cellID)
	return nil
}

func effectDescentSources(t *testing.T) map[string]any {
	t.Helper()
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/graph-compilation-effect-descent.sources.json")
	return fixture
}

func compileEffectDescent(t *testing.T, sources map[string]any) map[string]any {
	t.Helper()
	compiled, err := (platform.SemanticExecutionGraphCompiler{}).Compile(sources)
	if err != nil {
		t.Fatal(err)
	}
	return compiled["graph"].(map[string]any)
}

func TestGraphCompilationEffectDescentReproducesSharedFixture(t *testing.T) {
	fixture := effectDescentSources(t)
	graph := compileEffectDescent(t, fixture["sources"].(map[string]any))
	digest, err := platform.CanonicalGraphDigest(graph)
	if err != nil {
		t.Fatal(err)
	}
	if digest != fixture["expectedGraphDigest"] {
		t.Fatalf("graph digest: %s != %s", digest, fixture["expectedGraphDigest"])
	}
	if len(graph["cells"].([]any)) != int(fixture["expectedCellCount"].(float64)) {
		t.Fatalf("cells: %d", len(graph["cells"].([]any)))
	}
	if len(graph["edges"].([]any)) != int(fixture["expectedEdgeCount"].(float64)) {
		t.Fatalf("edges: %d", len(graph["edges"].([]any)))
	}

	mechanic := effectDescentCell(t, graph, "cell:mechanic:root.exchange")
	provider := effectDescentCell(t, graph, "cell:provider:exchange")
	physical := effectDescentCell(t, graph, "cell:physical:exchange")
	if provider["altitude"] != "provider" || provider["parentCellId"] != mechanic["cellId"] {
		t.Fatalf("provider: %#v", provider)
	}
	providerExecution := provider["execution"].(map[string]any)
	if providerExecution["kind"] != "provider" || providerExecution["authorityId"] != "provider:sda-governed-http-exchange-port.v1" {
		t.Fatalf("provider execution: %#v", providerExecution)
	}
	if providerExecution["providerSlotId"] != "slot:cell:provider:exchange" {
		t.Fatalf("provider slot: %#v", providerExecution)
	}
	if provider["input"].(map[string]any)["contractId"] != "intent.v1" || provider["outcome"].(map[string]any)["contractId"] != "result.v1" {
		t.Fatalf("provider ports: %#v", provider)
	}
	if physical["altitude"] != "physical" || physical["parentCellId"] != provider["cellId"] {
		t.Fatalf("physical: %#v", physical)
	}
	physicalExecution := physical["execution"].(map[string]any)
	if physicalExecution["kind"] != "physical" || physicalExecution["primitiveProfileId"] != "sda-governed-http-exchange-port.v1" {
		t.Fatalf("physical execution: %#v", physicalExecution)
	}
	if physicalExecution["observational"] != true || physicalExecution["providerSlotId"] != "slot:cell:physical:exchange" {
		t.Fatalf("physical observational: %#v", physicalExecution)
	}
	if physical["input"].(map[string]any)["contractId"] != "result.v1" || physical["outcome"].(map[string]any)["contractId"] != "result.v1" {
		t.Fatalf("physical ports: %#v", physical)
	}

	kindByEdge := map[string]string{}
	for _, raw := range graph["edges"].([]any) {
		edge := raw.(map[string]any)
		kindByEdge[edge["edgeId"].(string)] = edge["kind"].(string)
	}
	if kindByEdge["edge:descent:exchange"] != "sequence" || kindByEdge["edge:descent-return:exchange"] != "return" {
		t.Fatalf("descent edges: %#v", kindByEdge)
	}
	decomposition := map[string]any(nil)
	for _, raw := range graph["decompositions"].([]any) {
		item := raw.(map[string]any)
		if item["parentCellId"] == mechanic["cellId"] {
			decomposition = item
		}
	}
	if decomposition == nil {
		t.Fatal("operation decomposition missing")
	}
	if !reflect.DeepEqual(decomposition["entryCellIds"], []any{provider["cellId"]}) || !reflect.DeepEqual(decomposition["exitCellIds"], []any{physical["cellId"]}) {
		t.Fatalf("decomposition: %#v", decomposition)
	}
}

func effectDescentWithDeclaredVariants(t *testing.T, primitiveProfileID string) map[string]any {
	t.Helper()
	fixture := effectDescentSources(t)
	sources := graphClone(t, fixture["sources"].(map[string]any))
	operations := sources["executionAuthorities"].([]any)[0].(map[string]any)["operations"].([]any)
	operations[0].(map[string]any)["outcomeVariants"] = []any{
		map[string]any{"variantId": "BOUND", "classification": "success"},
		map[string]any{"variantId": "CREDENTIAL_NOT_AVAILABLE", "classification": "failure"},
	}
	if primitiveProfileID != "" {
		bindings := sources["interfaceAuthority"].(map[string]any)["portBindings"].([]any)
		bindings[0].(map[string]any)["configuration"] = map[string]any{"primitiveProfileId": primitiveProfileID}
	}
	return compileEffectDescent(t, sources)
}

func TestGraphCompilationDeclaredEffectPortDescendsWithoutPrimitiveProfile(t *testing.T) {
	fixture := effectDescentSources(t)
	sources := graphClone(t, fixture["sources"].(map[string]any))
	bindings := sources["interfaceAuthority"].(map[string]any)["portBindings"].([]any)
	bindings[0].(map[string]any)["platformCapabilityId"] = "sda-custom-effect-port.v1"
	sources["eventPorts"] = []any{map[string]any{"platformCapabilityId": "sda-custom-effect-port.v1", "invocation": "effects"}}
	graph := compileEffectDescent(t, sources)
	physical := effectDescentCell(t, graph, "cell:physical:exchange")
	execution := physical["execution"].(map[string]any)
	if execution["primitiveProfileId"] != "sda-custom-effect-port.v1" || execution["observational"] != true {
		t.Fatalf("declared physical: %#v", execution)
	}

	unchanged := graphClone(t, fixture["sources"].(map[string]any))
	unchangedBindings := unchanged["interfaceAuthority"].(map[string]any)["portBindings"].([]any)
	unchangedBindings[0].(map[string]any)["platformCapabilityId"] = "sda-declarative-value-port.v1"
	unchanged["eventPorts"] = []any{map[string]any{"platformCapabilityId": "sda-declarative-value-port.v1", "invocation": "configuration"}}
	unchangedGraph := compileEffectDescent(t, unchanged)
	for _, raw := range unchangedGraph["cells"].([]any) {
		if altitude := raw.(map[string]any)["altitude"]; altitude == "provider" || altitude == "physical" {
			t.Fatalf("non-effect altitude: %v", altitude)
		}
	}
	if len(unchangedGraph["cells"].([]any)) != 2 || len(unchangedGraph["edges"].([]any)) != 1 {
		t.Fatalf("non-effect graph: cells %d edges %d", len(unchangedGraph["cells"].([]any)), len(unchangedGraph["edges"].([]any)))
	}
}

func TestSchedulerObservationalEffectDescentInvokesProviderOnce(t *testing.T) {
	graph := effectDescentWithDeclaredVariants(t, "")
	physical := effectDescentCell(t, graph, "cell:physical:exchange")
	if physical["execution"].(map[string]any)["observational"] != true {
		t.Fatalf("physical: %#v", physical)
	}
	overlay := schedOverlay(t, graph, nil)
	providerEvidence := map[string]any{
		"reachedStage": "credential-binding", "exchangeCount": 0, "transportDisposition": "denied", "redactionVerified": true, "httpStatus": 0,
	}
	providerValue := map[string]any{
		"outcomeVariant": "BOUND", "reachedStage": "credential-binding", "exchangeCount": 0,
		"transportDisposition": "denied", "redactionVerified": true, "httpStatus": 0, "credentialMaterial": "must-not-surface",
	}
	providerCalls := 0
	physicalCalls := 0
	providers := map[string]platform.GraphProvider{
		"provider:cell:provider:exchange": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			providerCalls++
			if !reflect.DeepEqual(input, map[string]any{"symbol": "AVGO"}) {
				t.Fatalf("provider input: %#v", input)
			}
			return platform.GraphProviderOutcome{OutcomeValue: providerValue, OutcomeVariant: "BOUND"}, nil
		},
		"provider:cell:physical:exchange": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			physicalCalls++
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"outcomeVariant": "CREDENTIAL_NOT_AVAILABLE"}}, nil
		},
		"provider:cell:mechanic:root.exchange": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	result := schedRun(t, graph, overlay, providers, map[string]any{"symbol": "AVGO"})
	if providerCalls != 1 {
		t.Fatalf("provider calls: %d", providerCalls)
	}
	if physicalCalls != 0 {
		t.Fatalf("physical calls: %d", physicalCalls)
	}
	if !reflect.DeepEqual(result["outcome"], providerValue) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	byCell := map[string]map[string]any{}
	for _, raw := range result["cellTestimony"].([]any) {
		item := raw.(map[string]any)
		byCell[item["cellId"].(string)] = item
	}
	providerTestimony := byCell["cell:provider:exchange"]
	physicalTestimony := byCell["cell:physical:exchange"]
	operationTestimony := byCell["cell:mechanic:root.exchange"]
	if providerTestimony["outcomeVariant"] != "BOUND" || physicalTestimony["outcomeVariant"] != "BOUND" {
		t.Fatalf("descent variants: %#v %#v", providerTestimony["outcomeVariant"], physicalTestimony["outcomeVariant"])
	}
	if !reflect.DeepEqual(physicalTestimony["providerEvidence"], providerEvidence) {
		t.Fatalf("provider evidence: %#v", physicalTestimony["providerEvidence"])
	}
	if physicalTestimony["outcomeClassification"] != "success" {
		t.Fatalf("classification: %#v", physicalTestimony["outcomeClassification"])
	}
	if physicalTestimony["outcomeDigest"] != providerTestimony["outcomeDigest"] {
		t.Fatalf("descent digest: %v != %v", physicalTestimony["outcomeDigest"], providerTestimony["outcomeDigest"])
	}
	if operationTestimony["outcomeVariant"] != "BOUND" || operationTestimony["outcomeDigest"] != providerTestimony["outcomeDigest"] {
		t.Fatalf("operation outcome: %#v", operationTestimony)
	}
	encoded, err := json.Marshal(result["cellTestimony"])
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "credentialMaterial") {
		t.Fatalf("unbounded evidence surfaced: %s", string(encoded))
	}
}

func TestSchedulerExecutablePhysicalCellRunsWithPortInput(t *testing.T) {
	graph := effectDescentWithDeclaredVariants(t, "primitive:http-exchange")
	physical := effectDescentCell(t, graph, "cell:physical:exchange")
	execution := physical["execution"].(map[string]any)
	if execution["primitiveProfileId"] != "primitive:http-exchange" || execution["observational"] != nil {
		t.Fatalf("physical: %#v", execution)
	}
	overlay := schedOverlay(t, graph, nil)
	providerCalls := 0
	physicalCalls := 0
	var physicalInput any
	providers := map[string]platform.GraphProvider{
		"provider:cell:provider:exchange": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			providerCalls++
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"outcomeVariant": "BOUND", "reachedStage": "credential-binding"}}, nil
		},
		"provider:cell:physical:exchange": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			physicalCalls++
			physicalInput = input
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"outcomeVariant": "CREDENTIAL_NOT_AVAILABLE", "transportDisposition": "denied"}}, nil
		},
		"provider:cell:mechanic:root.exchange": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	result := schedRun(t, graph, overlay, providers, map[string]any{"symbol": "AVGO"})
	if providerCalls != 1 || physicalCalls != 1 {
		t.Fatalf("calls: provider %d physical %d", providerCalls, physicalCalls)
	}
	if !reflect.DeepEqual(physicalInput, map[string]any{"symbol": "AVGO"}) {
		t.Fatalf("physical input: %#v", physicalInput)
	}
	if !reflect.DeepEqual(result["outcome"], map[string]any{"outcomeVariant": "BOUND", "reachedStage": "credential-binding"}) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	byCell := map[string]map[string]any{}
	for _, raw := range result["cellTestimony"].([]any) {
		item := raw.(map[string]any)
		byCell[item["cellId"].(string)] = item
	}
	if byCell["cell:mechanic:root.exchange"]["outcomeVariant"] != "BOUND" {
		t.Fatalf("operation descent artifact: %#v", byCell["cell:mechanic:root.exchange"])
	}
	if !reflect.DeepEqual(byCell["cell:physical:exchange"]["providerEvidence"], map[string]any{"transportDisposition": "denied"}) {
		t.Fatalf("physical evidence: %#v", byCell["cell:physical:exchange"]["providerEvidence"])
	}
}
