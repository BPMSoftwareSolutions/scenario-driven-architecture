package conformance

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/execution"
	"github.com/openai/scenario-driven-architecture/languages/go/generated"
	"github.com/openai/scenario-driven-architecture/languages/go/generatedexecution"
	"github.com/openai/scenario-driven-architecture/languages/go/kernel"
)

var canonicalSteps = []string{
	"admit-input", "resolve-event-authority", "execute-event-authority", "admit-outcome", "resolve-disposition",
}

type fixture struct {
	FixtureId             string             `json:"fixtureId"`
	Scenario              generated.Scenario `json:"scenario"`
	Input                 any                `json:"input"`
	AdmitInput            admissionBehavior  `json:"admitInput"`
	ExecuteEventAuthority *executionBehavior `json:"executeEventAuthority"`
	AdmitOutcome          *admissionBehavior `json:"admitOutcome"`
}

type admissionBehavior struct {
	Outcome       string `json:"outcome"`
	AdmittedValue any    `json:"admittedValue"`
}

type executionBehavior struct {
	Outcome          string `json:"outcome"`
	CandidateOutcome any    `json:"candidateOutcome"`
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

func TestSharedExecutionVector(t *testing.T) {
	runSharedExecutionVector(t, func(validator execution.ContractValidator, resolver execution.ExecutionAuthorityResolver, executor execution.SemanticExecutor, observer execution.ExecutionObserver) scenarioExecutor {
		return kernel.New(validator, resolver, executor, kernel.CanonicalDispositionResolver{}, observer)
	})
}

func TestGeneratedExecutionVector(t *testing.T) {
	runSharedExecutionVector(t, func(validator execution.ContractValidator, resolver execution.ExecutionAuthorityResolver, executor execution.SemanticExecutor, observer execution.ExecutionObserver) scenarioExecutor {
		return generatedexecution.New(validator, resolver, executor, kernel.CanonicalDispositionResolver{}, observer)
	})
}

type scenarioExecutor interface {
	Execute(context.Context, generated.Scenario, execution.ExecuteOptions) (generated.ScenarioExecution, error)
}

type executorFactory func(execution.ContractValidator, execution.ExecutionAuthorityResolver, execution.SemanticExecutor, execution.ExecutionObserver) scenarioExecutor

func runSharedExecutionVector(t *testing.T, factory executorFactory) {
	t.Helper()
	root := repositoryRoot(t)
	fixturePaths, err := filepath.Glob(filepath.Join(root, "conformance", "corpus", "execution", "*.json"))
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(fixturePaths)
	if len(fixturePaths) != 5 {
		t.Fatalf("expected all five shared fixtures, got %d", len(fixturePaths))
	}
	expectations := loadExpectations(t, root)
	for _, fixturePath := range fixturePaths {
		fixturePath := fixturePath
		t.Run(filepath.Base(fixturePath), func(t *testing.T) {
			var value fixture
			decodeFile(t, fixturePath, &value)
			admissions := []admissionBehavior{value.AdmitInput}
			if value.AdmitOutcome != nil {
				admissions = append(admissions, *value.AdmitOutcome)
			}
			validator := validatorFunc(func(_ context.Context, _ generated.ContractReference, _ any) (any, error) {
				behavior := admissions[0]
				admissions = admissions[1:]
				if behavior.Outcome == "reject" {
					return nil, &execution.ContractAdmissionError{Reason: "fixture rejection"}
				}
				return behavior.AdmittedValue, nil
			})
			resolver := resolverFunc(func(_ context.Context, event generated.ScenarioEvent) (execution.ExecutionAuthority, error) {
				return execution.ExecutionAuthority{ExecutionAuthorityId: event.ExecutionAuthorityId}, nil
			})
			executor := executorFunc(func(_ context.Context, _ execution.ExecutionAuthority, input any) (any, error) {
				if value.ExecuteEventAuthority == nil {
					return input, nil
				}
				if value.ExecuteEventAuthority.Outcome == "throw" {
					return nil, errors.New("fixture execution failure")
				}
				return value.ExecuteEventAuthority.CandidateOutcome, nil
			})
			observations := make([]execution.ExecutionStepObservation, 0, 5)
			observer := observerFunc(func(observation execution.ExecutionStepObservation) { observations = append(observations, observation) })
			executionId := value.FixtureId + ".execution"
			result, err := factory(validator, resolver, executor, observer).Execute(
				context.Background(), value.Scenario,
				execution.ExecuteOptions{ExecutionId: executionId, RootExecutionId: executionId, Input: value.Input},
			)
			if err != nil {
				t.Fatalf("execute: %v", err)
			}
			if result.Disposition != expectations[value.FixtureId] {
				t.Fatalf("disposition: got %q want %q", result.Disposition, expectations[value.FixtureId])
			}
			verifyClosure(t, value.Scenario, executionId, observations)
		})
	}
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

func TestAuthorityComesFromScenarioData(t *testing.T) {
	terminal := true
	scenario := generated.Scenario{
		ScenarioId: "authority.scenario",
		Input:      generated.ScenarioInput{Contract: generated.ContractReference{ContractId: "input.unique"}},
		Event:      generated.ScenarioEvent{ExecutionAuthorityId: "authority.unique"},
		Outcome:    generated.ScenarioOutcome{Contract: generated.ContractReference{ContractId: "outcome.unique"}, Terminal: &terminal},
	}
	contracts := []string{}
	authorities := []string{}
	validator := validatorFunc(func(_ context.Context, contract generated.ContractReference, value any) (any, error) {
		contracts = append(contracts, contract.ContractId)
		return value, nil
	})
	resolver := resolverFunc(func(_ context.Context, event generated.ScenarioEvent) (execution.ExecutionAuthority, error) {
		authorities = append(authorities, event.ExecutionAuthorityId)
		return execution.ExecutionAuthority{ExecutionAuthorityId: event.ExecutionAuthorityId}, nil
	})
	result, err := kernel.New(validator, resolver, executorFunc(func(_ context.Context, _ execution.ExecutionAuthority, input any) (any, error) {
		return input, nil
	}), kernel.CanonicalDispositionResolver{}, observerFunc(func(execution.ExecutionStepObservation) {})).Execute(
		context.Background(), scenario, execution.ExecuteOptions{Input: map[string]any{}},
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(contracts) != 2 || contracts[0] != "input.unique" || contracts[1] != "outcome.unique" {
		t.Fatalf("contracts: %v", contracts)
	}
	if len(authorities) != 1 || authorities[0] != "authority.unique" {
		t.Fatalf("authorities: %v", authorities)
	}
	if result.Disposition != generated.DispositionTerminated {
		t.Fatalf("disposition: %s", result.Disposition)
	}
}

func loadExpectations(t *testing.T, root string) map[string]generated.Disposition {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(root, "conformance", "expectations", "execution", "*.json"))
	if err != nil {
		t.Fatal(err)
	}
	result := map[string]generated.Disposition{}
	for _, path := range paths {
		var document struct {
			FixtureId string `json:"fixtureId"`
			Expected  struct {
				Disposition generated.Disposition `json:"disposition"`
			} `json:"expected"`
		}
		decodeFile(t, path, &document)
		result[document.FixtureId] = document.Expected.Disposition
	}
	return result
}

func decodeFile(t *testing.T, path string, target any) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, target); err != nil {
		t.Fatalf("decode %s: %v", path, err)
	}
}

func verifyClosure(t *testing.T, scenario generated.Scenario, executionId string, observations []execution.ExecutionStepObservation) {
	t.Helper()
	if len(observations) == 0 {
		t.Fatal("execution must produce testimony")
	}
	for index, observation := range observations {
		if observation.StepId != canonicalSteps[index] {
			t.Fatalf("step %d: got %q want %q", index, observation.StepId, canonicalSteps[index])
		}
		if observation.ExecutionId != executionId || observation.RootExecutionId != executionId || observation.ScenarioId != scenario.ScenarioId {
			t.Fatalf("invalid lineage: %+v", observation)
		}
		if observation.Sequence != index {
			t.Fatalf("sequence: got %d want %d", observation.Sequence, index)
		}
		stoppedEarly := index == len(observations)-1 && len(observations) < len(canonicalSteps)
		if stoppedEarly && observation.Status == execution.ObservationObserved {
			t.Fatal("an early stop must testify to a terminal status")
		}
		if !stoppedEarly && observation.Status != execution.ObservationObserved {
			t.Fatalf("completed step status: %s", observation.Status)
		}
	}
}
