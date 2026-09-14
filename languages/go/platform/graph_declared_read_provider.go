package platform

import (
	"encoding/json"
	"fmt"
)

type DeclaredReadQuery interface {
	ReadQuery(statement string, options map[string]any) (map[string]any, error)
}

func CreateDeclaredReadProvider(host map[string]any) GraphProvider {
	return func(input any, context GraphExecutionContext) (GraphProviderOutcome, error) {
		configuration := context.Configuration
		if binding := objectValue(context.Configuration["binding"]); binding != nil {
			if bindingConfiguration := objectValue(binding["configuration"]); bindingConfiguration != nil {
				configuration = bindingConfiguration
			}
		}
		statement := textValue(configuration["statement"])
		if statement == "" {
			return GraphProviderOutcome{}, fmt.Errorf("DECLARED_READ_STATEMENT_MISSING")
		}
		query := declaredReadQuery(host["readQuery"])
		if query == nil {
			return GraphProviderOutcome{}, fmt.Errorf("DECLARED_READ_EXECUTOR_MISSING")
		}
		result, err := query(statement, map[string]any{"input": input, "rowLimit": 1, "retainObjects": false})
		if err != nil {
			return GraphProviderOutcome{}, err
		}
		if truncated, _ := result["truncated"].(bool); truncated {
			return GraphProviderOutcome{}, fmt.Errorf("DECLARED_READ_AUTHORITY_NOT_COHERENT")
		}
		recordsets, ok := result["recordsets"].([]any)
		if !ok || len(recordsets) != 1 {
			return GraphProviderOutcome{}, fmt.Errorf("DECLARED_READ_AUTHORITY_NOT_COHERENT")
		}
		first, ok := recordsets[0].([]any)
		if !ok || len(first) != 1 {
			return GraphProviderOutcome{}, fmt.Errorf("DECLARED_READ_AUTHORITY_NOT_COHERENT")
		}
		var value any = first[0]
		if column, present := configuration["resultColumn"]; present && column != nil {
			value = objectValue(first[0])[textValue(column)]
		}
		if encoded, ok := value.(string); ok {
			var parsed any
			if err := json.Unmarshal([]byte(encoded), &parsed); err != nil {
				return GraphProviderOutcome{}, err
			}
			value = parsed
		}
		return GraphProviderOutcome{OutcomeValue: value}, nil
	}
}

func declaredReadQuery(value any) func(string, map[string]any) (map[string]any, error) {
	switch typed := value.(type) {
	case func(string, map[string]any) (map[string]any, error):
		return typed
	case DeclaredReadQuery:
		return typed.ReadQuery
	default:
		return nil
	}
}
