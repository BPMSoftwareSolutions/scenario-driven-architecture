// Package execution defines the physical ports around the canonical execution vector.
package execution

import (
	"context"
	"fmt"
	"time"

	"github.com/openai/scenario-driven-architecture/languages/go/generated"
)

type ContractValidator interface {
	Admit(context.Context, generated.ContractReference, any) (any, error)
}

type ExecutionAuthority struct {
	ExecutionAuthorityId string
	Handler              any
}

type ExecutionAuthorityResolver interface {
	Resolve(context.Context, generated.ScenarioEvent) (ExecutionAuthority, error)
}

type SemanticExecutor interface {
	Execute(context.Context, ExecutionAuthority, any) (any, error)
}

type DispositionResolver interface {
	Resolve(generated.Scenario, any) generated.Disposition
}

type ExecutionObserver interface {
	Observe(ExecutionStepObservation)
}

type ExecuteOptions struct {
	ExecutionId       string
	RootExecutionId   string
	ParentExecutionId string
	Input             any
}

type ExecutionObservationStatus string

const (
	ObservationObserved          ExecutionObservationStatus = "observed"
	ObservationAdmissionRejected ExecutionObservationStatus = "admission-rejected"
	ObservationExecutionFailed   ExecutionObservationStatus = "execution-failed"
)

type ExecutionStepObservation struct {
	ObservationType   string                     `json:"observationType"`
	ExecutionId       string                     `json:"executionId"`
	RootExecutionId   string                     `json:"rootExecutionId"`
	ParentExecutionId string                     `json:"parentExecutionId,omitempty"`
	ScenarioId        string                     `json:"scenarioId"`
	StepId            string                     `json:"stepId"`
	Sequence          int                        `json:"sequence"`
	Status            ExecutionObservationStatus `json:"status"`
	ObservedAt        time.Time                  `json:"observedAt"`
}

type ContractAdmissionError struct{ Reason string }

func (e *ContractAdmissionError) Error() string {
	return fmt.Sprintf("contract admission rejected: %s", e.Reason)
}
