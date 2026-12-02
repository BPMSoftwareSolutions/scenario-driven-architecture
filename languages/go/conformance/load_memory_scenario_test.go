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

type memoryScenarioBody struct {
	root string
	base string
	body string
}

func newMemoryScenarioBody(t *testing.T) memoryScenarioBody {
	t.Helper()
	root := t.TempDir()
	base := "embodiments/cap-one/scenarios/demo-scenario/go"
	body := base + "/body"
	writeMemoryScenarioSource(t, filepath.Join(root, filepath.FromSlash(base), "body", "composition.go"),
		"package composition\n\nfunc CreateScenario(ctx map[string]any) (any, error) {\n\treturn map[string]any{\"scenario\": Scenario, \"context\": ctx}, nil\n}\n")
	writeMemoryScenarioSource(t, filepath.Join(root, filepath.FromSlash(base), "body", "helper.go"),
		"package composition\n\nconst Scenario = \"demo\"\n")
	return memoryScenarioBody{root: root, base: base, body: body}
}

func writeMemoryScenarioSource(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func memoryScenarioFile(t *testing.T, root string, relativePath string) platform.MemoryFile {
	t.Helper()
	content, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(relativePath)))
	if err != nil {
		t.Fatal(err)
	}
	return platform.MemoryFile{RelativePath: relativePath, Content: string(content), Digest: platform.MemoryScenarioDigest(string(content))}
}

func (b memoryScenarioBody) plan(t *testing.T) platform.MemoryPlan {
	t.Helper()
	return platform.MemoryPlan{
		Files: []platform.MemoryFile{
			memoryScenarioFile(t, b.root, b.body+"/composition.go"),
			memoryScenarioFile(t, b.root, b.body+"/helper.go"),
		},
		Receipts:           []platform.MemoryReceipt{{Base: b.base, Plan: platform.MemoryReceiptPlan{ScenarioId: "demo"}}},
		SelectedScenarioId: "demo",
	}
}

func TestLoadMemoryScenarioCompilesABodyFromTheResourceMap(t *testing.T) {
	body := newMemoryScenarioBody(t)
	result, err := platform.LoadMemoryScenario(body.plan(t))
	if err != nil {
		t.Fatal(err)
	}
	outcome, err := result.CreateScenario(map[string]any{"observer": nil})
	if err != nil {
		t.Fatal(err)
	}
	expected := map[string]any{"scenario": "demo", "context": map[string]any{"observer": nil}}
	if !reflect.DeepEqual(outcome, expected) {
		t.Fatalf("outcome: %#v", outcome)
	}
	accessIds := []string{}
	for _, access := range result.Accesses {
		if access.Kind == "resource" {
			accessIds = append(accessIds, access.Id)
		}
	}
	expectedIds := []string{
		platform.MemoryScenarioOrigin + body.body + "/composition.go",
		platform.MemoryScenarioOrigin + body.body + "/helper.go",
	}
	if !reflect.DeepEqual(accessIds, expectedIds) {
		t.Fatalf("accesses: %#v", accessIds)
	}
	moduleIds := []string{}
	for _, module := range result.Modules {
		moduleIds = append(moduleIds, module.Id)
	}
	if !reflect.DeepEqual(moduleIds, expectedIds) {
		t.Fatalf("modules: %#v", moduleIds)
	}
	if len(result.ExternalDependencies) != 0 {
		t.Fatalf("external dependencies: %#v", result.ExternalDependencies)
	}
}

func TestLoadMemoryScenarioRejectsAMissingCompositionEntry(t *testing.T) {
	body := newMemoryScenarioBody(t)
	plan := body.plan(t)
	content := "package composition\n\nconst Scenario = \"demo\"\n"
	plan.Files[0].Content = content
	plan.Files[0].Digest = platform.MemoryScenarioDigest(content)
	_, err := platform.LoadMemoryScenario(plan)
	if err == nil || !strings.Contains(err.Error(), "MEMORY_COMPOSITION_ENTRY_MISSING") {
		t.Fatalf("err: %v", err)
	}
}

func TestGoMechanicRegistryAuthorityParses(t *testing.T) {
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "kernel", "semantic-authority", "consumer", "go-mechanic-registry.authority.v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	var registry map[string]any
	if err := json.Unmarshal(content, &registry); err != nil {
		t.Fatal(err)
	}
	if registry["language"] != "go" || registry["registryType"] != "go-mechanic-registry-authority.v1" || registry["authorityId"] != "go-mechanic-registry-authority.v1" {
		t.Fatalf("registry: %#v", registry)
	}
	if registry["providerModuleRoot"] != "languages/go" {
		t.Fatalf("providerModuleRoot: %#v", registry["providerModuleRoot"])
	}
	for _, profile := range registry["graphProviderProfiles"].([]any) {
		if _, err := os.Stat(filepath.Join(repositoryRoot(t), "languages", "go", profile.(map[string]any)["providerModule"].(string))); err != nil {
			t.Fatal(err)
		}
	}
}
