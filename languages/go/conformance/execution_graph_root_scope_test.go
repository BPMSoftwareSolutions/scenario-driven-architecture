package conformance

import (
	"reflect"
	"strings"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func TestNestedScenarioRootIsTheExecutingScenarioInput(t *testing.T) {
	fixture := loadGraphFixture(t, "conformance/execution-graph/fixtures/graph-compilation-root-scope.sources.json")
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
	seen := map[string]bool{}
	rule := []any{}
	for _, raw := range graph["requiredProviderSlots"].([]any) {
		mechanicID := raw.(map[string]any)["mechanicId"].(string)
		if seen[mechanicID] {
			continue
		}
		seen[mechanicID] = true
		rule = append(rule, map[string]any{
			"mechanicId":            mechanicID,
			"providerProfileId":     "provider:root-scope",
			"providerProfileDigest": "sha256:" + strings.Repeat("0", 64),
			"implementationRef":     "fixture-provider",
		})
	}
	execution := fixture["execution"].(map[string]any)
	result, err := platform.ExecuteSemanticExecutionGraph(
		map[string]any{"rootExecutionId": execution["rootExecutionId"], "overlayBindings": rule},
		map[string]any{"canonicalGraph": graph, "input": execution["input"]},
		map[string]any{"providers": map[string]platform.GraphProvider{
			"provider:root-scope": platform.CreateMechanicProvider(nil),
		}},
	)
	if err != nil {
		t.Fatal(err)
	}
	if result["disposition"] != "completed" {
		t.Fatalf("disposition: %v", result["disposition"])
	}
	if !reflect.DeepEqual(result["outcome"], execution["expectedOutcome"]) {
		t.Fatalf("outcome: %#v", result["outcome"])
	}
	if result["observedPathDigest"] != execution["expectedObservedPathDigest"] {
		t.Fatalf("path digest: %v", result["observedPathDigest"])
	}
}
