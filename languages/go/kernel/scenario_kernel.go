// Package kernel embodies the canonical Scenario Kernel execution vector.
package kernel

import (
	"context"
	"errors"
	"time"

	"github.com/openai/scenario-driven-architecture/languages/go/execution"
	"github.com/openai/scenario-driven-architecture/languages/go/generated"
)

// ScenarioKernel executes admit-input -> resolve-event-authority ->
// execute-event-authority -> admit-outcome -> resolve-disposition.
type ScenarioKernel struct {
	contracts         execution.ContractValidator
	authorityResolver execution.ExecutionAuthorityResolver
	executor          execution.SemanticExecutor
	dispositions      execution.DispositionResolver
	observer          execution.ExecutionObserver
	now               func() time.Time
}

func New(
	contracts execution.ContractValidator,
	authorityResolver execution.ExecutionAuthorityResolver,
	executor execution.SemanticExecutor,
	dispositions execution.DispositionResolver,
	observer execution.ExecutionObserver,
) *ScenarioKernel {
	return &ScenarioKernel{contracts, authorityResolver, executor, dispositions, observer, time.Now}
}

// WithClock answers the kernel reading every observation's instant from the
// host's clock; a nil clock leaves the process's own wall clock (KV-006 debt).
func (k *ScenarioKernel) WithClock(now func() time.Time) *ScenarioKernel {
	if now != nil {
		k.now = now
	}
	return k
}

func (k *ScenarioKernel) Execute(ctx context.Context, scenario generated.Scenario, options execution.ExecuteOptions) (generated.ScenarioExecution, error) {
	if err := ctx.Err(); err != nil {
		return generated.ScenarioExecution{}, err
	}
	admittedInput, err := k.contracts.Admit(ctx, scenario.Input.Contract, options.Input)
	if err != nil {
		var rejection *execution.ContractAdmissionError
		if errors.As(err, &rejection) {
			k.observe(scenario, options, "admit-input", 0, execution.ObservationAdmissionRejected)
			return k.result(scenario, options, options.Input, nil, generated.DispositionRejected), nil
		}
		return generated.ScenarioExecution{}, err
	}
	k.observe(scenario, options, "admit-input", 0, execution.ObservationObserved)

	if err := ctx.Err(); err != nil {
		return generated.ScenarioExecution{}, err
	}
	authority, err := k.authorityResolver.Resolve(ctx, scenario.Event)
	if err != nil {
		return generated.ScenarioExecution{}, err
	}
	k.observe(scenario, options, "resolve-event-authority", 1, execution.ObservationObserved)

	if err := ctx.Err(); err != nil {
		return generated.ScenarioExecution{}, err
	}
	candidateOutcome, err := k.executor.Execute(ctx, authority, admittedInput)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return generated.ScenarioExecution{}, err
		}
		k.observe(scenario, options, "execute-event-authority", 2, execution.ObservationExecutionFailed)
		return k.result(scenario, options, admittedInput, nil, generated.DispositionFailed), nil
	}
	k.observe(scenario, options, "execute-event-authority", 2, execution.ObservationObserved)

	if err := ctx.Err(); err != nil {
		return generated.ScenarioExecution{}, err
	}
	admittedOutcome, err := k.contracts.Admit(ctx, scenario.Outcome.Contract, candidateOutcome)
	if err != nil {
		var rejection *execution.ContractAdmissionError
		if errors.As(err, &rejection) {
			k.observe(scenario, options, "admit-outcome", 3, execution.ObservationAdmissionRejected)
			return k.result(scenario, options, admittedInput, candidateOutcome, generated.DispositionRejected), nil
		}
		return generated.ScenarioExecution{}, err
	}
	k.observe(scenario, options, "admit-outcome", 3, execution.ObservationObserved)
	disposition := k.dispositions.Resolve(scenario, admittedOutcome)
	k.observe(scenario, options, "resolve-disposition", 4, execution.ObservationObserved)
	return k.result(scenario, options, admittedInput, admittedOutcome, disposition), nil
}

func (k *ScenarioKernel) result(scenario generated.Scenario, options execution.ExecuteOptions, input, outcome any, disposition generated.Disposition) generated.ScenarioExecution {
	return generated.ScenarioExecution{
		ExecutionId: options.ExecutionId, ScenarioId: scenario.ScenarioId,
		RootExecutionId: options.RootExecutionId, ParentExecutionId: options.ParentExecutionId,
		Input: input, Event: scenario.Event, Outcome: outcome, Disposition: disposition,
	}
}

func (k *ScenarioKernel) observe(scenario generated.Scenario, options execution.ExecuteOptions, stepId string, sequence int, status execution.ExecutionObservationStatus) {
	k.observer.Observe(execution.ExecutionStepObservation{
		ObservationType: "scenario-execution-observation.v1", ExecutionId: options.ExecutionId,
		RootExecutionId: options.RootExecutionId, ParentExecutionId: options.ParentExecutionId,
		ScenarioId: scenario.ScenarioId, StepId: stepId, Sequence: sequence, Status: status, ObservedAt: k.now().UTC(),
	})
}
