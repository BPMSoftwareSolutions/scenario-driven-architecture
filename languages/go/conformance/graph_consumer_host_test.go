package conformance

import (
	"encoding/json"
	"os"
	"path/filepath"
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
