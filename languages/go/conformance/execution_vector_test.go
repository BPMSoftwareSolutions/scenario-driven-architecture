package conformance

import (
	"context"
	"errors"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/execution"
	"github.com/openai/scenario-driven-architecture/languages/go/generated"
	"github.com/openai/scenario-driven-architecture/languages/go/kernel"
)

var canonicalSteps = []string{
	"admit-input", "resolve-event-authority", "execute-event-authority", "admit-outcome", "resolve-disposition",
}

type validatorFunc func(context.Context, generated.ContractReference, any) (any, error)

func (f validatorFunc) Admit(ctx context.Context, contract generated.ContractReference, value any) (any, error) {
	return f(ctx, contract, value)
}

type resolverFunc func(context.Context, generated.ScenarioEvent) (execution.ExecutionAuthority, error)

func (f resolverFunc) Resolve(ctx context.Context, event generated.ScenarioEvent) (execution.ExecutionAuthority, error) {
	return f(ctx, event)
}

type executorFunc func(context.Context, execution.ExecutionAuthority, any) (any, error)

func (f executorFunc) Execute(ctx context.Context, authority execution.ExecutionAuthority, input any) (any, error) {
	return f(ctx, authority, input)
}

type observerFunc func(execution.ExecutionStepObservation)

func (f observerFunc) Observe(observation execution.ExecutionStepObservation) { f(observation) }

func repositoryRoot(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot resolve conformance source path")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", ".."))
}

func TestContextCancellationRemainsPhysical(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	called := false
	validator := validatorFunc(func(context.Context, generated.ContractReference, any) (any, error) { called = true; return nil, nil })
	k := kernel.New(validator, resolverFunc(func(context.Context, generated.ScenarioEvent) (execution.ExecutionAuthority, error) {
		return execution.ExecutionAuthority{}, nil
	}), executorFunc(func(context.Context, execution.ExecutionAuthority, any) (any, error) { return nil, nil }), kernel.CanonicalDispositionResolver{}, observerFunc(func(execution.ExecutionStepObservation) {}))
	_, err := k.Execute(ctx, generated.Scenario{}, execution.ExecuteOptions{})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context cancellation, got %v", err)
	}
	if called {
		t.Fatal("a cancelled execution must not enter the semantic vector")
	}
}
