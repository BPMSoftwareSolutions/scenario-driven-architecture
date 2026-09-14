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

func loadGraphFixture(t *testing.T, relative string) map[string]any {
	t.Helper()
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), relative))
	if err != nil {
		t.Fatal(err)
	}
	var fixture map[string]any
	if err := json.Unmarshal(content, &fixture); err != nil {
		t.Fatal(err)
	}
	return fixture
}

func graphClone(t *testing.T, value map[string]any) map[string]any {
	t.Helper()
	content, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var clone map[string]any
	if err := json.Unmarshal(content, &clone); err != nil {
		t.Fatal(err)
	}
	return clone
}

func parityOverlayRule() []any {
	return []any{
		map[string]any{
			"mechanicId":            "sda-memory-scenario-loader.v1",
			"providerProfileId":     "provider:parity.fold:body",
			"providerProfileDigest": "sha256:" + strings.Repeat("0", 64),
			"implementationRef":     "fixture",
		},
		map[string]any{
			"mechanicId":            "parity-compare",
			"providerProfileId":     "provider:parity.compare",
			"providerProfileDigest": "sha256:" + strings.Repeat("0", 64),
			"implementationRef":     "fixture",
		},
	}
}

func parityProviders() map[string]platform.GraphProvider {
	return map[string]platform.GraphProvider{
		"provider:parity.fold:body": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			element := input.(map[string]any)
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{
				"caseId": element["caseId"], "actual": element["actual"], "expected": element["expected"],
			}}, nil
		},
		"provider:parity.compare": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			results := input.([]any)
			passed := true
			cases := make([]any, 0, len(results))
			for _, item := range results {
				result := item.(map[string]any)
				if !reflect.DeepEqual(result["actual"], result["expected"]) {
					passed = false
				}
				cases = append(cases, result["caseId"])
			}
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"passed": passed, "cases": cases}}, nil
		},
	}
}

func TestOverlayBuilderMaterializesOneBindingPerRequiredSlot(t *testing.T) {
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json")
	plan := fixture["plan"].(map[string]any)
	graph := plan["canonicalGraph"].(map[string]any)

	overlay, err := platform.BuildSemanticExecutionGraphOverlay(
		map[string]any{"targetId": "go", "bindings": parityOverlayRule()},
		map[string]any{"canonicalGraph": graph, "canonicalGraphDigest": plan["canonicalGraphDigest"]},
	)
	if err != nil {
		t.Fatal(err)
	}
	if overlay["canonicalGraphDigest"] != plan["canonicalGraphDigest"] {
		t.Fatalf("digest: %v", overlay["canonicalGraphDigest"])
	}
	slots := graph["requiredProviderSlots"].([]any)
	bindings := overlay["providerBindings"].([]any)
	if len(bindings) != len(slots) {
		t.Fatalf("bindings: %d != %d", len(bindings), len(slots))
	}
	for index, raw := range slots {
		slot := raw.(map[string]any)
		binding := bindings[index].(map[string]any)
		if binding["slotId"] != slot["slotId"] || binding["cellId"] != slot["cellId"] || binding["mechanicId"] != slot["mechanicId"] {
			t.Fatalf("binding %d: %#v", index, binding)
		}
	}
	profiles := []string{}
	for _, raw := range bindings {
		profiles = append(profiles, raw.(map[string]any)["providerProfileId"].(string))
	}
	if !reflect.DeepEqual(profiles, []string{"provider:parity.compare", "provider:parity.fold:body"}) {
		t.Fatalf("profiles: %#v", profiles)
	}
}

func TestMechanicProviderEvaluatesExpressionsAndIdentity(t *testing.T) {
	provider := platform.CreateMechanicProvider(nil)

	built, err := provider(map[string]any{"value": 2}, platform.GraphExecutionContext{
		CellID:             "cell:object",
		Configuration:      map[string]any{"op": "object", "fields": map[string]any{"doubled": map[string]any{"op": "path", "from": "input", "path": "value"}}},
		DecompositionInput: map[string]any{"value": 2},
		RootInput:          map[string]any{"value": 2},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(built.OutcomeValue, map[string]any{"doubled": 2}) {
		t.Fatalf("object: %#v", built.OutcomeValue)
	}

	identity, err := provider(map[string]any{"kept": true}, platform.GraphExecutionContext{CellID: "cell:identity"})
	if err != nil {
		t.Fatal(err)
	}
	if identity.OutcomeVariant != "VALUE" || !reflect.DeepEqual(identity.OutcomeValue, map[string]any{"kept": true}) {
		t.Fatalf("identity: %#v %q", identity.OutcomeValue, identity.OutcomeVariant)
	}

	missing, err := provider(map[string]any{}, platform.GraphExecutionContext{
		CellID:        "cell:missing",
		Configuration: map[string]any{"op": "path", "from": "input", "path": "absent"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if missing.OutcomeVariant != "FALSE" || missing.OutcomeValue != false {
		t.Fatalf("missing path: %#v %q", missing.OutcomeValue, missing.OutcomeVariant)
	}
}

func TestMechanicProviderContinuesCollectionOccurrences(t *testing.T) {
	provider := platform.CreateMechanicProvider(nil)
	expression := map[string]any{
		"op":    "map",
		"from":  map[string]any{"op": "path", "from": "input", "path": "cases"},
		"as":    "item",
		"value": map[string]any{"op": "literal", "value": 1},
	}
	variants := []string{}
	for index := 0; index < 4; index++ {
		outcome, err := provider(map[string]any{"cases": []any{1, 2, 3}}, platform.GraphExecutionContext{
			CellID:        "cell:collection",
			Configuration: expression,
		})
		if err != nil {
			t.Fatal(err)
		}
		variants = append(variants, outcome.OutcomeVariant)
	}
	if !reflect.DeepEqual(variants, []string{"CONTINUE", "CONTINUE", "CONTINUE", "STOP"}) {
		t.Fatalf("variants: %#v", variants)
	}
}

func TestDeclaredReadProviderExecutesDeclaredStatement(t *testing.T) {
	var observedOptions map[string]any
	provider := platform.CreateDeclaredReadProvider(map[string]any{
		"readQuery": func(statement string, options map[string]any) (map[string]any, error) {
			observedOptions = options
			return map[string]any{"truncated": false, "recordsets": []any{[]any{map[string]any{"graph_source": `{"answer":42}`}}}}, nil
		},
	})
	outcome, err := provider(map[string]any{"payload": map[string]any{"name": "alpha"}}, platform.GraphExecutionContext{
		CellID: "cell:read",
		Configuration: map[string]any{
			"kind": "invoke-port", "portId": "p",
			"binding": map[string]any{"configuration": map[string]any{"statement": "SELECT graph_source", "resultColumn": "graph_source"}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(outcome.OutcomeValue, map[string]any{"answer": float64(42)}) {
		t.Fatalf("outcome: %#v", outcome.OutcomeValue)
	}
	if observedOptions["rowLimit"] != 1 || observedOptions["retainObjects"] != false {
		t.Fatalf("options: %#v", observedOptions)
	}
	if observedOptions["input"] == nil {
		t.Fatalf("input option missing")
	}

	if _, err := provider(map[string]any{}, platform.GraphExecutionContext{CellID: "cell:empty", Configuration: map[string]any{}}); err == nil || !strings.Contains(err.Error(), "DECLARED_READ_STATEMENT_MISSING") {
		t.Fatalf("missing statement: %v", err)
	}
}

func TestPlatformEffectProviderDispatchesHostEffect(t *testing.T) {
	provider := platform.CreatePlatformEffectProvider(map[string]any{
		"effects": map[string]any{
			"sda-governed-http-exchange-port.v1": func(configuration map[string]any, input any, options any, effectContext any) (any, error) {
				return map[string]any{"observed": input}, nil
			},
		},
	})
	outcome, err := provider(map[string]any{"request": 1}, platform.GraphExecutionContext{
		CellID: "cell:effect",
		Configuration: map[string]any{
			"kind": "invoke-port", "portId": "p",
			"binding": map[string]any{"platformCapabilityId": "sda-governed-http-exchange-port.v1", "configuration": map[string]any{}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(outcome.OutcomeValue, map[string]any{"observed": map[string]any{"request": 1}}) {
		t.Fatalf("outcome: %#v", outcome.OutcomeValue)
	}

	_, err = provider(map[string]any{}, platform.GraphExecutionContext{
		CellID: "cell:unknown",
		Configuration: map[string]any{
			"kind": "invoke-port", "portId": "p",
			"binding": map[string]any{"platformCapabilityId": "sda-unknown.v1"},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "MISSING_SDA_PLATFORM_CAPABILITY: 'sda-unknown.v1'") {
		t.Fatalf("missing capability: %v", err)
	}
}

func TestCompilationProviderReproducesCanonicalGraphDigest(t *testing.T) {
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/graph-compilation.sources.json")
	compiled, err := platform.CompileSemanticExecutionGraph(map[string]any{}, fixture["sources"])
	if err != nil {
		t.Fatal(err)
	}
	if compiled["canonicalGraphDigest"] != fixture["expectedGraphDigest"] {
		t.Fatalf("digest: %v", compiled["canonicalGraphDigest"])
	}
	graph := compiled["canonicalGraph"].(map[string]any)
	digest, err := platform.CanonicalGraphDigest(graph)
	if err != nil {
		t.Fatal(err)
	}
	if digest != fixture["expectedGraphDigest"] {
		t.Fatalf("recomputed digest: %s", digest)
	}
}

func TestExecutionProviderRunsForEachParityFromDeclaredBindingRule(t *testing.T) {
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json")
	plan := graphClone(t, fixture["plan"].(map[string]any))
	delete(plan, "realizationOverlay")
	configuration := map[string]any{
		"rootExecutionId": fixture["rootExecutionId"],
		"overlayBindings": parityOverlayRule(),
	}
	result, err := platform.ExecuteSemanticExecutionGraph(
		configuration,
		map[string]any{"plan": plan, "input": fixture["input"]},
		map[string]any{"providers": parityProviders()},
	)
	if err != nil {
		t.Fatal(err)
	}
	expected := fixture["expected"].(map[string]any)
	if result["disposition"] != expected["disposition"] {
		t.Fatalf("disposition: %v", result["disposition"])
	}
	if !reflect.DeepEqual(result["outcome"], expected["outcome"]) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if result["observedPathDigest"] != expected["observedPathDigest"] {
		t.Fatalf("path digest: %s", result["observedPathDigest"])
	}
}

func TestExecutionProviderBackfillsMissingOverlayDigest(t *testing.T) {
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json")
	plan := graphClone(t, fixture["plan"].(map[string]any))
	overlay := plan["realizationOverlay"].(map[string]any)
	delete(overlay, "canonicalGraphDigest")
	result, err := platform.ExecuteSemanticExecutionGraph(
		map[string]any{"rootExecutionId": fixture["rootExecutionId"]},
		map[string]any{"plan": plan, "input": fixture["input"]},
		map[string]any{"providers": parityProviders()},
	)
	if err != nil {
		t.Fatal(err)
	}
	if result["observedPathDigest"] != fixture["expected"].(map[string]any)["observedPathDigest"] {
		t.Fatalf("path digest: %s", result["observedPathDigest"])
	}
}

func TestExecutionProviderResolvesProvidersFromOverlayBindings(t *testing.T) {
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json")
	plan := graphClone(t, fixture["plan"].(map[string]any))
	delete(plan, "realizationOverlay")
	providers := parityProviders()
	resolver := func(binding map[string]any, _ map[string]any) platform.GraphProvider {
		return providers[binding["providerProfileId"].(string)]
	}
	result, err := platform.ExecuteSemanticExecutionGraph(
		map[string]any{"rootExecutionId": fixture["rootExecutionId"], "overlayBindings": parityOverlayRule()},
		map[string]any{"plan": plan, "input": fixture["input"]},
		map[string]any{"resolveProvider": resolver},
	)
	if err != nil {
		t.Fatal(err)
	}
	if result["observedPathDigest"] != fixture["expected"].(map[string]any)["observedPathDigest"] {
		t.Fatalf("path digest: %s", result["observedPathDigest"])
	}
}
