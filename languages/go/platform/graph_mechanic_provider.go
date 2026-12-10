package platform

import (
	"errors"
	"fmt"
)

func CreateMechanicProvider(_ any) GraphProvider {
	occurrences := map[string]int{}
	return func(input any, context GraphExecutionContext) (GraphProviderOutcome, error) {
		expression := context.Configuration
		portCell := false
		if binding := objectValue(context.Configuration["binding"]); binding != nil {
			if bindingConfiguration := objectValue(binding["configuration"]); bindingConfiguration != nil {
				if nested := objectValue(bindingConfiguration["expression"]); nested != nil {
					expression = nested
					portCell = true
				}
			}
		}
		op, isExpression := expression["op"].(string)
		if !isExpression {
			// Only the declared identity authority passes the carrier through; any other mechanic is undeclared.
			if context.AuthorityID == "mechanic:identity.v1" {
				return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "VALUE"}, nil
			}
			return GraphProviderOutcome{}, fmt.Errorf("UNDECLARED_EXECUTION_MECHANIC: '%s'", context.CellID)
		}
		transformationInput := input
		if context.DecompositionInput != nil {
			transformationInput = context.DecompositionInput
		}
		root := transformationInput
		if context.RootInput != nil {
			root = context.RootInput
		}
		outcome, err := safeTransformScoped(expression, transformationInput, root)
		if err != nil {
			if portCell && declaredRefusal(err) {
				return GraphProviderOutcome{}, err
			}
			return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "VALUE"}, nil
		}
		if outcome == nil {
			if lexicalOperandAbsent(op, expression) {
				return GraphProviderOutcome{}, fmt.Errorf("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE")
			}
			return GraphProviderOutcome{OutcomeValue: nil, OutcomeVariant: "VALUE"}, nil
		}
		if graphCollectionOperators[op] {
			count := occurrences[context.CellID]
			occurrences[context.CellID] = count + 1
			iterations := 0
			if from, present := expression["from"]; present && from != nil {
				source, sourceErr := safeTransformScopedValue(from, transformationInput, root)
				if sourceErr != nil {
					return GraphProviderOutcome{}, sourceErr
				}
				if list, ok := source.([]any); ok {
					iterations = len(list)
				}
			}
			variant := "STOP"
			if count < iterations {
				variant = "CONTINUE"
			}
			return GraphProviderOutcome{OutcomeValue: outcome, OutcomeVariant: variant}, nil
		}
		return GraphProviderOutcome{OutcomeValue: outcome}, nil
	}
}

// A declared refuse (the expression's own) fails the port's cell, whose
// configuration binds the expression; the refusal's code is the failure message.
// A mechanic cell of the decomposition evaluates a node without its enclosing
// bindings, so it keeps answering its input, as does every operand ruling
// (conformance/suites/value-graph-cell-outcome.v1.json).
func declaredRefusal(err error) bool {
	var refusal *Refusal
	return errors.As(err, &refusal) && refusal.Declared
}

// Absence is one value: a null, whether declared or an absent path, is the
// cell's outcome value. Only a literal or let whose value member is absent
// entirely is the lexical-binding refusal
// (conformance/suites/value-graph-cell-outcome.v1.json).
func lexicalOperandAbsent(op string, expression map[string]any) bool {
	if op != "literal" && op != "let" {
		return false
	}
	_, present := expression["value"]
	return !present
}

func safeTransformScoped(expression map[string]any, input any, root any) (any, error) {
	return safeTransformScopedValue(expression, input, root)
}

func safeTransformScopedValue(value any, input any, root any) (outcome any, err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			outcome = nil
			err = fmt.Errorf("%v", recovered)
		}
	}()
	expression, ok := value.(map[string]any)
	if !ok {
		return value, nil
	}
	return (SemanticTransformationEngine{}).TransformScoped(expression, input, root)
}

