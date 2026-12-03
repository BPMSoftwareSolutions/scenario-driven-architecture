package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"time"

	"github.com/openai/scenario-driven-architecture/languages/go/execution"
	"github.com/openai/scenario-driven-architecture/languages/go/generated"
	"github.com/openai/scenario-driven-architecture/languages/go/generatedexecution"
	"github.com/openai/scenario-driven-architecture/languages/go/kernel"
)

// ScenarioAdmissionRejected is the leading code of an admit refusal that is the
// contract's rejection rather than a failure of the port.
const ScenarioAdmissionRejected = "CONTRACT_ADMISSION_REJECTED"

var scenarioLeadingCode = regexp.MustCompile(`^[A-Z][A-Z0-9_]*`)

// ExecuteScenario is the scenario kernel at a JSON boundary: it runs the
// canonical execution vector over a scenario declared as JSON and answers the
// ScenarioExecution as JSON. ExecuteGeneratedScenario does the same through the
// projected kernel. The three adapter-variable ports are functions over JSON
// values, so any host (or a declared stub) can serve them:
//
//   - admit(contract, value) answers the admitted value. A refusal whose leading
//     code is CONTRACT_ADMISSION_REJECTED is the contract's rejection; any other
//     refusal is not an admission outcome and propagates.
//   - resolve(event) answers the execution authority: an object whose
//     executionAuthorityId names it. The executor receives exactly that answer.
//   - execute(authority, admittedInput) answers the candidate outcome.
//
// A contract reference crosses as {contractId, schemaId?, version?, digest?} and
// an event as {eventId, executionAuthorityId, executionAuthorityVersion?,
// executionAuthorityDigest?}: the members the scenario declares, nothing else.
func ExecuteScenario(scenario, options any, admit func(any, any) (any, error), resolve func(any) (any, error), execute func(any, any) (any, error), observe func(any), clock func() time.Time) (any, error) {
	return executeScenarioWith(scenario, options, admit, resolve, execute, observe, func(ports scenarioPorts) scenarioExecutor {
		return kernel.New(ports, ports, ports, kernel.CanonicalDispositionResolver{}, ports).WithClock(clock)
	})
}

// ExecuteGeneratedScenario is ExecuteScenario through the projected kernel.
func ExecuteGeneratedScenario(scenario, options any, admit func(any, any) (any, error), resolve func(any) (any, error), execute func(any, any) (any, error), observe func(any), clock func() time.Time) (any, error) {
	return executeScenarioWith(scenario, options, admit, resolve, execute, observe, func(ports scenarioPorts) scenarioExecutor {
		return generatedexecution.New(ports, ports, ports, kernel.CanonicalDispositionResolver{}, ports).WithClock(clock)
	})
}

type scenarioExecutor interface {
	Execute(context.Context, generated.Scenario, execution.ExecuteOptions) (generated.ScenarioExecution, error)
}

func executeScenarioWith(scenario, options any, admit func(any, any) (any, error), resolve func(any) (any, error), execute func(any, any) (any, error), observe func(any), kernelOf func(scenarioPorts) scenarioExecutor) (any, error) {
	var declared generated.Scenario
	if err := scenarioDecode(scenario, &declared); err != nil {
		return nil, fmt.Errorf("SCENARIO_NOT_DECLARED: %w", err)
	}
	var declaredOptions struct {
		ExecutionId       string `json:"executionId"`
		RootExecutionId   string `json:"rootExecutionId"`
		ParentExecutionId string `json:"parentExecutionId"`
	}
	if err := scenarioDecode(options, &declaredOptions); err != nil {
		return nil, fmt.Errorf("SCENARIO_EXECUTION_OPTION_MISSING: %w", err)
	}
	result, err := kernelOf(scenarioPorts{admit, resolve, execute, observe}).Execute(context.Background(), declared, execution.ExecuteOptions{
		ExecutionId:       declaredOptions.ExecutionId,
		RootExecutionId:   declaredOptions.RootExecutionId,
		ParentExecutionId: declaredOptions.ParentExecutionId,
		Input:             scenarioMember(options, "input"),
	})
	if err != nil {
		return nil, err
	}
	var parent any
	if result.ParentExecutionId != "" {
		parent = result.ParentExecutionId
	}
	var disposition any
	if result.Disposition != "" {
		disposition = string(result.Disposition)
	}
	return map[string]any{
		"executionId":       result.ExecutionId,
		"scenarioId":        result.ScenarioId,
		"rootExecutionId":   result.RootExecutionId,
		"parentExecutionId": parent,
		"input":             result.Input,
		"event":             scenarioEventJSON(result.Event),
		"outcome":           result.Outcome,
		"disposition":       disposition,
	}, nil
}

// scenarioMember is a member of a decoded JSON object, ordered or not.
func scenarioMember(value any, key string) any {
	if members, ok := value.(map[string]any); ok {
		return members[key]
	}
	return DecodedField(value, key)
}

func scenarioDecode(value any, target any) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return json.Unmarshal(encoded, target)
}

func scenarioPresent(members ...string) map[string]any {
	present := map[string]any{}
	for index := 0; index+1 < len(members); index += 2 {
		if members[index+1] != "" {
			present[members[index]] = members[index+1]
		}
	}
	return present
}

func scenarioContractJSON(contract generated.ContractReference) map[string]any {
	return scenarioPresent("contractId", contract.ContractId, "schemaId", contract.SchemaId, "version", contract.Version, "digest", contract.Digest)
}

func scenarioEventJSON(event generated.ScenarioEvent) map[string]any {
	return scenarioPresent("eventId", event.EventId, "executionAuthorityId", event.ExecutionAuthorityId,
		"executionAuthorityVersion", event.ExecutionAuthorityVersion, "executionAuthorityDigest", event.ExecutionAuthorityDigest)
}

// scenarioPorts serves the kernel's ports over the JSON functions.
type scenarioPorts struct {
	admit   func(any, any) (any, error)
	resolve func(any) (any, error)
	execute func(any, any) (any, error)
	observe func(any)
}

func (p scenarioPorts) Admit(_ context.Context, contract generated.ContractReference, value any) (any, error) {
	admitted, err := p.admit(scenarioContractJSON(contract), value)
	if err != nil && scenarioLeadingCode.FindString(err.Error()) == ScenarioAdmissionRejected {
		return nil, &execution.ContractAdmissionError{Reason: err.Error()}
	}
	return admitted, err
}

func (p scenarioPorts) Resolve(_ context.Context, event generated.ScenarioEvent) (execution.ExecutionAuthority, error) {
	authority, err := p.resolve(scenarioEventJSON(event))
	if err != nil {
		return execution.ExecutionAuthority{}, err
	}
	identity, _ := scenarioMember(authority, "executionAuthorityId").(string)
	return execution.ExecutionAuthority{ExecutionAuthorityId: identity, Handler: authority}, nil
}

func (p scenarioPorts) Execute(_ context.Context, authority execution.ExecutionAuthority, admittedInput any) (any, error) {
	return p.execute(authority.Handler, admittedInput)
}

// Observe answers the host observer the observation as JSON: the members the
// schema declares, observedAt in the canonical UTC millisecond form.
func (p scenarioPorts) Observe(observation execution.ExecutionStepObservation) {
	if p.observe == nil {
		return
	}
	var parent any
	if observation.ParentExecutionId != "" {
		parent = observation.ParentExecutionId
	}
	p.observe(map[string]any{
		"observationType":   observation.ObservationType,
		"executionId":       observation.ExecutionId,
		"rootExecutionId":   observation.RootExecutionId,
		"parentExecutionId": parent,
		"scenarioId":        observation.ScenarioId,
		"stepId":            observation.StepId,
		"sequence":          observation.Sequence,
		"status":            string(observation.Status),
		"observedAt":        observation.ObservedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
	})
}
