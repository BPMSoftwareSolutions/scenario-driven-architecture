package conformance

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/execution"
	"github.com/openai/scenario-driven-architecture/languages/go/generated"
	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func TestConsumerPlatformPhysicalMechanics(t *testing.T) {
	p := platform.New(nil, nil)
	document, err := p.ReadDocument(filepath.Join(repositoryRoot(t), "conformance", "corpus", "execution", "happy-path.json"))
	if err != nil {
		t.Fatal(err)
	}
	if document.(map[string]any)["fixtureId"] != "scenario-execution.happy-path.v1" {
		t.Fatal("document reading")
	}
	canonical, err := p.Canonicalize(map[string]any{"z": 1, "a": map[string]any{"y": 2}})
	if err != nil || canonical != `{"a":{"y":2},"z":1}` {
		t.Fatalf("canonicalization: %s %v", canonical, err)
	}
	schema := stringObjectSchema("value")
	value := map[string]any{"value": "accepted"}
	if admitted, err := p.AdmitSchema(schema, value); err != nil || !reflect.DeepEqual(admitted, value) {
		t.Fatalf("schema admission: %v", err)
	}
	if got := p.ProjectTransition(map[string]any{"output": map[string]any{"next": 1}}, value); !reflect.DeepEqual(got, map[string]any{"next": 1}) {
		t.Fatalf("transition: %v", got)
	}
	if got := p.ProjectRuntime(map[string]any{"runtime": "authority"}); !reflect.DeepEqual(got, map[string]any{"runtime": "authority"}) {
		t.Fatalf("runtime: %v", got)
	}
	delivered, err := p.DeliverInterface(`{"value":1}`, func(input any) (any, error) {
		return map[string]any{"result": input.(map[string]any)["value"].(float64) + 1}, nil
	})
	if err != nil || delivered != `{"result":2}` {
		t.Fatalf("interface delivery: %s %v", delivered, err)
	}
	var artifact bytes.Buffer
	if err := p.DeliverArtifact(map[string]any{"result": 2}, &artifact); err != nil || artifact.String() != "{\"result\":2}\n" {
		t.Fatalf("artifact delivery: %q %v", artifact.String(), err)
	}
	if _, err := p.AdmitSchema(map[string]any{"$ref": "other.v1"}, map[string]any{}); err == nil {
		t.Fatal("unsupported schema mechanic must fail closed")
	}
}

func TestConsumerPlatformZeroCodeCircuit(t *testing.T) {
	terminal := false
	scenario := generated.Scenario{
		ScenarioId: "delivery.scenario",
		Input:      generated.ScenarioInput{Contract: generated.ContractReference{ContractId: "delivery.input.v1"}},
		Event:      generated.ScenarioEvent{ExecutionAuthorityId: "delivery.authority.v1"},
		Outcome:    generated.ScenarioOutcome{Contract: generated.ContractReference{ContractId: "delivery.outcome.v1"}, Terminal: &terminal},
	}
	p := platform.New(
		map[string]map[string]any{"delivery.input.v1": stringObjectSchema("value"), "delivery.outcome.v1": stringObjectSchema("result")},
		map[string]execution.ExecutionAuthority{"delivery.authority.v1": {
			ExecutionAuthorityId: "delivery.authority.v1",
			Handler:              func(input any) (any, error) { return map[string]any{"result": input.(map[string]any)["value"]}, nil },
		}},
	)
	delivered, err := p.DeliverScenarioInterface(context.Background(), `{"value":"accepted"}`, scenario, "delivery.execution")
	if err != nil {
		t.Fatal(err)
	}
	if delivered != `{"disposition":"completed","outcome":{"result":"accepted"}}` {
		t.Fatalf("delivery: %s", delivered)
	}
	if len(p.Observations) != len(canonicalSteps) {
		t.Fatalf("telemetry count: %d", len(p.Observations))
	}
	for index, observation := range p.Observations {
		if observation.StepId != canonicalSteps[index] {
			t.Fatalf("step %d: %s", index, observation.StepId)
		}
	}
}

func TestConsumerPlatformAuthorityTransformation(t *testing.T) {
	expression := map[string]any{
		"op":    "map",
		"from":  map[string]any{"op": "path", "from": "input", "path": "items"},
		"as":    "item",
		"value": map[string]any{"op": "path", "from": "item", "path": "value"},
	}
	result, err := (platform.SemanticTransformationEngine{}).Transform(expression, map[string]any{
		"items": []any{map[string]any{"value": "a"}, map[string]any{"value": "b"}},
	})
	if err != nil || !reflect.DeepEqual(result, []any{"a", "b"}) {
		t.Fatalf("transform: %v %v", result, err)
	}
	if _, err := (platform.SemanticTransformationEngine{}).Transform(map[string]any{"op": "unknown"}, map[string]any{}); err == nil {
		t.Fatal("unknown operation must fail closed")
	}
}

func TestConsumerPlatformDurableArtifact(t *testing.T) {
	root := t.TempDir()
	reference, err := (platform.AtomicFilesystemArtifactStore{}).Store([]byte("artifact-content"), root, "artifacts", "result.txt")
	if err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(reference.Path)
	if err != nil || string(content) != "artifact-content" {
		t.Fatalf("content: %q %v", content, err)
	}
	if reference.SHA256 != "e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed" {
		t.Fatalf("digest: %s", reference.SHA256)
	}
}

func stringObjectSchema(property string) map[string]any {
	return map[string]any{
		"type": "object", "required": []any{property}, "additionalProperties": false,
		"properties": map[string]any{property: map[string]any{"type": "string", "minLength": float64(1)}},
	}
}
