package conformance

import (
	"reflect"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func TestGraphCompilationClassificationReproducesCanonicalDigest(t *testing.T) {
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/graph-compilation-classification.sources.json")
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
	cells := graph["cells"].([]any)
	if len(cells) != int(fixture["expectedCellCount"].(float64)) {
		t.Fatalf("cells: %d", len(cells))
	}
	if len(graph["edges"].([]any)) != int(fixture["expectedEdgeCount"].(float64)) {
		t.Fatalf("edges: %d", len(graph["edges"].([]any)))
	}
	classified := map[string]any{}
	for _, item := range cells {
		cell := item.(map[string]any)
		outcome := cell["outcome"].(map[string]any)
		if classifications, present := outcome["variantClassifications"]; present {
			classified[cell["cellId"].(string)] = classifications
		}
	}
	expectedClassified := map[string]any{
		"cell:scenario:root":      map[string]any{"SUCCESS": "success", "FAILURE": "failure"},
		"cell:mechanic:root.fold": map[string]any{"SUCCESS": "success", "FAILURE": "failure", "CANCELLED": "failure"},
	}
	if !reflect.DeepEqual(classified, expectedClassified) {
		t.Fatalf("classified cells: %#v", classified)
	}
}

func TestSchedulerOutcomeClassificationFollowsDeclaredVariants(t *testing.T) {
	root := schedCell("cell:classified-root", map[string]any{
		"variants":               []any{"SUCCESS", "FAILURE"},
		"variantClassifications": map[string]any{"FAILURE": "failure"},
	})
	undeclared := schedCell("cell:unclassified", map[string]any{"variants": []any{"SUCCESS", "FAILURE"}})
	terminal := schedCell("cell:classified-terminal", map[string]any{
		"variants":               []any{"SUCCESS"},
		"variantClassifications": map[string]any{"SUCCESS": "success"},
		"terminal":               true,
	})
	first := schedEdge("edge:classified-root", "sequence", root, undeclared, nil)
	second := schedEdge("edge:unclassified-terminal", "sequence", undeclared, terminal, nil)
	source := schedGraph("outcome-classification", root, []any{root, undeclared, terminal}, []any{first, second}, nil)
	overlay := schedOverlay(t, source, nil)
	providers := map[string]platform.GraphProvider{
		"provider:cell:classified-root": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"stage": "root"}, OutcomeVariant: "FAILURE"}, nil
		},
		"provider:cell:unclassified": func(_ any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: map[string]any{"stage": "unclassified"}, OutcomeVariant: "FAILURE"}, nil
		},
		"provider:cell:classified-terminal": func(input any, _ platform.GraphExecutionContext) (platform.GraphProviderOutcome, error) {
			return platform.GraphProviderOutcome{OutcomeValue: input}, nil
		},
	}
	result := schedRun(t, source, overlay, providers, map[string]any{"request": 1})
	if result["disposition"] != "completed" {
		t.Fatalf("disposition: %v", result["disposition"])
	}
	testimony := result["cellTestimony"].([]any)
	declared := testimony[0].(map[string]any)
	if declared["outcomeVariant"] != "FAILURE" || declared["disposition"] != "completed" || declared["outcomeClassification"] != "failure" {
		t.Fatalf("declared classification: %#v", declared)
	}
	absent := testimony[1].(map[string]any)
	if absent["outcomeVariant"] != "FAILURE" {
		t.Fatalf("undeclared variant: %#v", absent)
	}
	if _, present := absent["outcomeClassification"]; present {
		t.Fatalf("undeclared classification: %#v", absent)
	}
	if testimony[2].(map[string]any)["outcomeClassification"] != "success" {
		t.Fatalf("success classification: %#v", testimony[2])
	}
	if declared["semanticAddress"] != "fixture/cell:classified-root" {
		t.Fatalf("declared semantic address: %#v", declared)
	}
	display, _ := declared["display"].(map[string]any)
	entry, _ := display["entry"].(map[string]any)
	if entry["status"] != "failed" || entry["text"] != "fixture/cell:classified-root" {
		t.Fatalf("declared display entry: %#v", declared["display"])
	}
	edgeTestimony := result["edgeTestimony"].([]any)
	firstEdge := edgeTestimony[0].(map[string]any)
	if firstEdge["semanticAddress"] != "fixture/cell:unclassified" {
		t.Fatalf("edge semantic address: %#v", firstEdge)
	}
	edgeDisplay, _ := firstEdge["display"].(map[string]any)
	edgeEntry, _ := edgeDisplay["entry"].(map[string]any)
	if edgeEntry["status"] != "completed" || edgeEntry["text"] != "fixture/cell:unclassified" || edgeEntry["admission"] != "admitted" {
		t.Fatalf("edge display entry: %#v", firstEdge["display"])
	}
}
