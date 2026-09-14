// Package platform provides admitted, domain-neutral consumer mechanics.
package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/openai/scenario-driven-architecture/languages/go/execution"
	"github.com/openai/scenario-driven-architecture/languages/go/generated"
	"github.com/openai/scenario-driven-architecture/languages/go/kernel"
)

const missingCapability = "MISSING_SDA_PLATFORM_CAPABILITY"

type AdmittedConsumerPlatform struct {
	Schemas      map[string]map[string]any
	Authorities  map[string]execution.ExecutionAuthority
	Observations []execution.ExecutionStepObservation
}

func New(schemas map[string]map[string]any, authorities map[string]execution.ExecutionAuthority) *AdmittedConsumerPlatform {
	return &AdmittedConsumerPlatform{Schemas: schemas, Authorities: authorities}
}

func (p *AdmittedConsumerPlatform) ReadDocument(path string) (any, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var document any
	if err := json.Unmarshal(data, &document); err != nil {
		return nil, err
	}
	return document, nil
}

func (p *AdmittedConsumerPlatform) Canonicalize(value any) (string, error) {
	encoded, err := json.Marshal(value)
	return string(encoded), err
}

func (p *AdmittedConsumerPlatform) AdmitSchema(schema map[string]any, value any) (any, error) {
	if _, unsupported := schema["$ref"]; unsupported {
		return nil, fmt.Errorf("%s: external schema references", missingCapability)
	}
	if schemaType, _ := schema["type"].(string); schemaType == "object" {
		object, ok := value.(map[string]any)
		if !ok {
			return nil, &execution.ContractAdmissionError{Reason: "expected object"}
		}
		properties, _ := schema["properties"].(map[string]any)
		if required, ok := schema["required"].([]any); ok {
			for _, item := range required {
				name, _ := item.(string)
				if _, found := object[name]; !found {
					return nil, &execution.ContractAdmissionError{Reason: "missing " + name}
				}
			}
		}
		if additional, ok := schema["additionalProperties"].(bool); ok && !additional {
			for name := range object {
				if _, found := properties[name]; !found {
					return nil, &execution.ContractAdmissionError{Reason: "additional property " + name}
				}
			}
		}
		for name, property := range properties {
			candidate, found := object[name]
			if !found {
				continue
			}
			definition, _ := property.(map[string]any)
			if definition["type"] == "string" {
				text, ok := candidate.(string)
				if !ok {
					return nil, &execution.ContractAdmissionError{Reason: name + " must be a string"}
				}
				if minimum, ok := definition["minLength"].(float64); ok && len(text) < int(minimum) {
					return nil, &execution.ContractAdmissionError{Reason: name + " is too short"}
				}
			}
		}
	}
	return value, nil
}

func (p *AdmittedConsumerPlatform) ProjectTransition(binding map[string]any, _ any) any {
	return binding["output"]
}
func (p *AdmittedConsumerPlatform) ProjectRuntime(authority any) any { return authority }

func (p *AdmittedConsumerPlatform) DeliverInterface(encoded string, handler func(any) (any, error)) (string, error) {
	var input any
	if err := json.Unmarshal([]byte(encoded), &input); err != nil {
		return "", err
	}
	result, err := handler(input)
	if err != nil {
		return "", err
	}
	return p.Canonicalize(result)
}

func (p *AdmittedConsumerPlatform) DeliverArtifact(value any, writer io.Writer) error {
	encoded, err := p.Canonicalize(value)
	if err != nil {
		return err
	}
	_, err = io.WriteString(writer, encoded+"\n")
	return err
}

func (p *AdmittedConsumerPlatform) DeliverScenarioInterface(ctx context.Context, encoded string, scenario generated.Scenario, executionId string) (string, error) {
	var input any
	if err := json.Unmarshal([]byte(encoded), &input); err != nil {
		return "", err
	}
	validator := schemaValidator{platform: p}
	resolver := authorityResolver{platform: p}
	executor := semanticExecutor{}
	observer := executionObserver{platform: p}
	result, err := kernel.New(validator, resolver, executor, kernel.CanonicalDispositionResolver{}, observer).Execute(
		ctx, scenario, execution.ExecuteOptions{ExecutionId: executionId, RootExecutionId: executionId, Input: input},
	)
	if err != nil {
		return "", err
	}
	return p.Canonicalize(map[string]any{"disposition": result.Disposition, "outcome": result.Outcome})
}

type schemaValidator struct{ platform *AdmittedConsumerPlatform }

func (v schemaValidator) Admit(_ context.Context, contract generated.ContractReference, value any) (any, error) {
	schema, ok := v.platform.Schemas[contract.ContractId]
	if !ok {
		return nil, fmt.Errorf("%s: schema %s", missingCapability, contract.ContractId)
	}
	return v.platform.AdmitSchema(schema, value)
}

type authorityResolver struct{ platform *AdmittedConsumerPlatform }

func (r authorityResolver) Resolve(_ context.Context, event generated.ScenarioEvent) (execution.ExecutionAuthority, error) {
	authority, ok := r.platform.Authorities[event.ExecutionAuthorityId]
	if !ok {
		return execution.ExecutionAuthority{}, fmt.Errorf("%s: authority %s", missingCapability, event.ExecutionAuthorityId)
	}
	return authority, nil
}

type semanticExecutor struct{}

func (semanticExecutor) Execute(_ context.Context, authority execution.ExecutionAuthority, input any) (any, error) {
	handler, ok := authority.Handler.(func(any) (any, error))
	if !ok {
		return nil, fmt.Errorf("%s: authority handler", missingCapability)
	}
	return handler(input)
}

type executionObserver struct{ platform *AdmittedConsumerPlatform }

func (o executionObserver) Observe(value execution.ExecutionStepObservation) {
	o.platform.Observations = append(o.platform.Observations, value)
}

type SemanticTransformationEngine struct{}

func (SemanticTransformationEngine) Transform(expression map[string]any, input any) (any, error) {
	return transform(expression, map[string]any{"input": input, "root": input})
}

func (SemanticTransformationEngine) TransformScoped(expression map[string]any, input any, root any) (any, error) {
	return transform(expression, map[string]any{"input": input, "root": root})
}

func transform(expression map[string]any, scope map[string]any) (any, error) {
	op, _ := expression["op"].(string)
	switch op {
	case "literal":
		return expression["value"], nil
	case "path":
		from, _ := expression["from"].(string)
		if from == "" {
			from = "input"
		}
		path, _ := expression["path"].(string)
		return graphValueAtPath(scope[from], path), nil
	case "object":
		fields, _ := expression["fields"].(map[string]any)
		result := make(map[string]any, len(fields))
		for key, value := range fields {
			child, ok := value.(map[string]any)
			if !ok {
				result[key] = value
				continue
			}
			evaluated, err := transform(child, scope)
			if err != nil {
				return nil, err
			}
			result[key] = evaluated
		}
		return result, nil
	case "map":
		from, _ := expression["from"].(map[string]any)
		collection, err := transform(from, scope)
		if err != nil {
			return nil, err
		}
		items, ok := collection.([]any)
		if !ok {
			return nil, fmt.Errorf("map source is not an array")
		}
		alias, _ := expression["as"].(string)
		body, _ := expression["value"].(map[string]any)
		results := make([]any, 0, len(items))
		for _, item := range items {
			nested := make(map[string]any, len(scope)+1)
			for key, value := range scope {
				nested[key] = value
			}
			nested[alias] = item
			value, err := transform(body, nested)
			if err != nil {
				return nil, err
			}
			results = append(results, value)
		}
		return results, nil
	default:
		return nil, fmt.Errorf("%s: transformation operation %q", missingCapability, op)
	}
}

func splitPath(value string) []string {
	if value == "" {
		return nil
	}
	result := []string{}
	start := 0
	for index := range value {
		if value[index] == '.' {
			result = append(result, value[start:index])
			start = index + 1
		}
	}
	return append(result, value[start:])
}

type ArtifactReference struct {
	Path   string
	SHA256 string
}
type AtomicFilesystemArtifactStore struct{}

func (AtomicFilesystemArtifactStore) Store(content []byte, root string, segments ...string) (ArtifactReference, error) {
	target := filepath.Join(append([]string{root}, segments...)...)
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return ArtifactReference{}, err
	}
	temporary, err := os.CreateTemp(filepath.Dir(target), ".sda-artifact-*")
	if err != nil {
		return ArtifactReference{}, err
	}
	temporaryPath := temporary.Name()
	defer os.Remove(temporaryPath)
	if _, err := temporary.Write(content); err != nil {
		temporary.Close()
		return ArtifactReference{}, err
	}
	if err := temporary.Sync(); err != nil {
		temporary.Close()
		return ArtifactReference{}, err
	}
	if err := temporary.Close(); err != nil {
		return ArtifactReference{}, err
	}
	if err := os.Rename(temporaryPath, target); err != nil {
		return ArtifactReference{}, err
	}
	digest := sha256.Sum256(content)
	return ArtifactReference{Path: target, SHA256: hex.EncodeToString(digest[:])}, nil
}
