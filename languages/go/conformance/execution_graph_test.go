package conformance

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func TestPlanV3ExecutesSharedCanonicalPath(t *testing.T) {
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "cross-target-selection.plan.v3.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture map[string]any
	if err := json.Unmarshal(content, &fixture); err != nil {
		t.Fatal(err)
	}
	providers := map[string]platform.GraphProvider{
		"portable:cell:choose": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			return platform.GraphProviderOutcome{OutcomeValue: value, OutcomeVariant: value["route"].(string)}, nil
		},
		"portable:cell:left": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"selected": "LEFT", "requestId": value["requestId"]}}, nil
		},
		"portable:cell:right": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"selected": "RIGHT", "requestId": value["requestId"]}}, nil
		},
	}
	scheduler, err := platform.NewSemanticExecutionGraphScheduler(fixture["plan"].(map[string]any), providers)
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute(fixture["input"], fixture["rootExecutionId"].(string))
	if err != nil {
		t.Fatal(err)
	}
	expected := fixture["expected"].(map[string]any)
	if !reflect.DeepEqual(result["outcome"], expected["outcome"]) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if result["observedPathDigest"] != expected["observedPathDigest"] {
		t.Fatalf("path digest: %s != %s", result["observedPathDigest"], expected["observedPathDigest"])
	}
}

func TestForEachParityExecutesSharedCanonicalPath(t *testing.T) {
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "for-each-parity.plan.v3.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture map[string]any
	if err := json.Unmarshal(content, &fixture); err != nil {
		t.Fatal(err)
	}
	providers := map[string]platform.GraphProvider{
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
	scheduler, err := platform.NewSemanticExecutionGraphScheduler(fixture["plan"].(map[string]any), providers)
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute(fixture["input"], fixture["rootExecutionId"].(string))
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
		t.Fatalf("path digest: %s != %s", result["observedPathDigest"], expected["observedPathDigest"])
	}
	cellIds := make([]any, 0)
	for _, item := range result["cellTestimony"].([]any) {
		cellIds = append(cellIds, item.(map[string]any)["cellId"])
	}
	if !reflect.DeepEqual(cellIds, expected["selectedCellIds"]) {
		t.Fatalf("selected cells: %#v", cellIds)
	}
	edgeIds := make([]any, 0)
	for _, item := range result["edgeTestimony"].([]any) {
		edgeIds = append(edgeIds, item.(map[string]any)["edgeId"])
	}
	if !reflect.DeepEqual(edgeIds, expected["selectedEdgeIds"]) {
		t.Fatalf("selected edges: %#v", edgeIds)
	}
}

func TestGraphCompilationReproducesCanonicalDigest(t *testing.T) {
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture map[string]any
	if err := json.Unmarshal(content, &fixture); err != nil {
		t.Fatal(err)
	}
	compiled, err := (platform.SemanticExecutionGraphCompiler{}).Compile(fixture["sources"].(map[string]any))
	if err != nil {
		t.Fatal(err)
	}
	graph := compiled["graph"].(map[string]any)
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
}

func TestDecomposedRecurrenceRejoinExecutesSharedFixture(t *testing.T) {
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "decomposed-recurrence-rejoin.plan.v3.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture map[string]any
	if err := json.Unmarshal(content, &fixture); err != nil {
		t.Fatal(err)
	}
	providers := map[string]platform.GraphProvider{
		"portable:cell:scope-root": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
		"portable:cell:scope-loop": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			value := input.(map[string]any)
			pass, _ := value["pass"].(float64)
			variant := "CONTINUE"
			if pass != 0 {
				variant = "STOP"
			}
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"pass": pass + 1}, OutcomeVariant: variant}, nil
		},
		"portable:cell:scope-done": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"findings": []any{}}}, nil
		},
		"portable:cell:scope-review": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"review": "AGREE"}}, nil
		},
		"portable:cell:scope-joined": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	scheduler, err := platform.NewSemanticExecutionGraphScheduler(fixture["plan"].(map[string]any), providers)
	if err != nil {
		t.Fatal(err)
	}
	result, err := scheduler.Execute(fixture["input"], "")
	if err != nil {
		t.Fatal(err)
	}
	expected := fixture["expected"].(map[string]any)
	if !reflect.DeepEqual(result["outcome"], expected["outcome"]) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	for _, edgeID := range []string{"edge:scope-join:findings", "edge:scope-join:review"} {
		for _, raw := range result["edgeTestimony"].([]any) {
			item := raw.(map[string]any)
			if item["edgeId"] == edgeID && item["iterationId"] != nil {
				t.Fatalf("join edge %s must not carry an iteration", edgeID)
			}
		}
	}
}
