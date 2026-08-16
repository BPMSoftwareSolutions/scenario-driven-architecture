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
