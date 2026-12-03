package conformance

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func loadGraphHostEffectFixture(t *testing.T) (map[string]any, map[string]any) {
	t.Helper()
	path := filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "graph-host-effect.plan.v3.json")
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var fixture map[string]any
	if err := json.Unmarshal(content, &fixture); err != nil {
		t.Fatal(err)
	}
	decoded, err := platform.DecodeJSON(content)
	if err != nil {
		t.Fatal(err)
	}
	orderedPlan := platform.DecodedField(decoded, "plan")
	plan := fixture["plan"].(map[string]any)
	plan["contractCatalog"] = platform.DecodedField(orderedPlan, "contractCatalog")
	return fixture, plan
}

// referenceHostRegistry is the registry a host declares for the host-owned
// ports: the reference host's default provider authority (the built-in registry
// holds none of them, ADR-0018).
func referenceHostRegistry(t *testing.T) map[string]any {
	t.Helper()
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "kernel", "semantic-authority", "consumer", "go-reference-host-provider-authority.v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	var registry map[string]any
	if err := json.Unmarshal(content, &registry); err != nil {
		t.Fatal(err)
	}
	return registry
}

func TestGraphConsumerHostDispatchesDeclaredEffect(t *testing.T) {
	fixture, plan := loadGraphHostEffectFixture(t)
	expected := fixture["expected"].(map[string]any)
	rootExecutionID := fixture["rootExecutionId"].(string)

	dispatched := []map[string]any{}
	eventPorts := map[string]platform.GraphEventPort{
		"observeGovernedHttpExchange": func(binding map[string]any, input any, context map[string]any) (any, error) {
			dispatched = append(dispatched, map[string]any{
				"capability":      binding["providerCapabilityId"],
				"input":           input,
				"rootExecutionId": context["rootExecutionId"],
				"rootInput":       context["rootInput"],
			})
			return map[string]any{"observedExchange": input}, nil
		},
	}
	host := platform.NewGraphConsumerHostWithRegistry(eventPorts, nil, nil, referenceHostRegistry(t))
	result, err := host.ExecuteGraphPlan(
		map[string]any{"plan": plan},
		fixture["input"],
		map[string]any{"rootExecutionId": rootExecutionID},
	)
	if err != nil {
		t.Fatal(err)
	}
	if result["disposition"] != expected["disposition"] {
		t.Fatalf("disposition: %#v", result["disposition"])
	}
	if !reflect.DeepEqual(result["outcome"], expected["outcome"]) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	graphExecution := result["graphExecution"].(map[string]any)
	if graphExecution["observedPathDigest"] != expected["observedPathDigest"] {
		t.Fatalf("observedPathDigest: %s != %s", graphExecution["observedPathDigest"], expected["observedPathDigest"])
	}
	if len(dispatched) != 1 {
		t.Fatalf("dispatches: %#v", dispatched)
	}
	if dispatched[0]["capability"] != "sda-governed-http-exchange-port.v1" {
		t.Fatalf("capability: %#v", dispatched[0]["capability"])
	}
	if !reflect.DeepEqual(dispatched[0]["input"], fixture["input"]) {
		t.Fatalf("input: %#v", dispatched[0]["input"])
	}
	if dispatched[0]["rootExecutionId"] != rootExecutionID {
		t.Fatalf("rootExecutionId: %#v", dispatched[0]["rootExecutionId"])
	}
}

func TestGraphConsumerHostRejectsWrongInputContract(t *testing.T) {
	fixture, plan := loadGraphHostEffectFixture(t)
	rootExecutionID := fixture["rootExecutionId"].(string)

	dispatched := []map[string]any{}
	eventPorts := map[string]platform.GraphEventPort{
		"observeGovernedHttpExchange": func(_ map[string]any, input any, _ map[string]any) (any, error) {
			dispatched = append(dispatched, map[string]any{"input": input})
			return map[string]any{}, nil
		},
	}
	host := platform.NewGraphConsumerHost(eventPorts, nil)
	result, err := host.ExecuteGraphPlan(
		map[string]any{"plan": plan},
		map[string]any{"value": 42},
		map[string]any{"rootExecutionId": rootExecutionID},
	)
	if err != nil {
		t.Fatal(err)
	}
	if result["disposition"] != "rejected" {
		t.Fatalf("disposition: %#v", result["disposition"])
	}
	graphExecution := result["graphExecution"].(map[string]any)
	if graphExecution["outcomeVariant"] != "INPUT_REJECTED" {
		t.Fatalf("outcomeVariant: %#v", graphExecution["outcomeVariant"])
	}
	if len(dispatched) != 0 {
		t.Fatalf("a rejected input contract must not dispatch the effect: %#v", dispatched)
	}
}

func TestGraphConsumerHostUndeclaredPortSurfacesMissingCapability(t *testing.T) {
	fixture, plan := loadGraphHostEffectFixture(t)
	rootExecutionID := fixture["rootExecutionId"].(string)

	graphContent, err := json.Marshal(plan["canonicalGraph"])
	if err != nil {
		t.Fatal(err)
	}
	var graph map[string]any
	if err := json.Unmarshal(graphContent, &graph); err != nil {
		t.Fatal(err)
	}
	for _, raw := range graph["cells"].([]any) {
		execution := raw.(map[string]any)["execution"].(map[string]any)
		configuration, ok := execution["configuration"].(map[string]any)
		if !ok {
			continue
		}
		binding, ok := configuration["binding"].(map[string]any)
		if !ok {
			continue
		}
		binding["platformCapabilityId"] = "sda-undeclared-effect-port.v1"
	}
	digest, err := platform.CanonicalGraphDigest(graph)
	if err != nil {
		t.Fatal(err)
	}
	overlayContent, err := json.Marshal(plan["realizationOverlay"])
	if err != nil {
		t.Fatal(err)
	}
	var overlay map[string]any
	if err := json.Unmarshal(overlayContent, &overlay); err != nil {
		t.Fatal(err)
	}
	overlay["canonicalGraphDigest"] = digest
	undeclaredPlan := map[string]any{}
	for key, value := range plan {
		undeclaredPlan[key] = value
	}
	undeclaredPlan["canonicalGraph"] = graph
	undeclaredPlan["canonicalGraphDigest"] = digest
	undeclaredPlan["realizationOverlay"] = overlay

	host := platform.NewGraphConsumerHost(nil, nil)
	result, err := host.ExecuteGraphPlan(
		map[string]any{"plan": undeclaredPlan},
		fixture["input"],
		map[string]any{"rootExecutionId": rootExecutionID},
	)
	if err != nil {
		t.Fatal(err)
	}
	if result["disposition"] != "failed" {
		t.Fatalf("disposition: %#v", result["disposition"])
	}
	failure := result["outcome"].(map[string]any)
	message, _ := failure["message"].(string)
	if !strings.Contains(message, "MISSING_SDA_PLATFORM_CAPABILITY") {
		t.Fatalf("message: %#v", failure)
	}
}
