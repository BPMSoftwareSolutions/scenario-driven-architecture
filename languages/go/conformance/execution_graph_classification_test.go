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
