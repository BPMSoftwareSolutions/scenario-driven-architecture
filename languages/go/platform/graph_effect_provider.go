package platform

import "fmt"

func CreatePlatformEffectProvider(host map[string]any) GraphProvider {
	effects := objectValue(host["effects"])
	dispatcher := host["invokePlatformEffect"]
	effectContext := governedEffectContextFromHost(host)
	return func(input any, context GraphExecutionContext) (GraphProviderOutcome, error) {
		binding := objectValue(context.Configuration["binding"])
		configuration := context.Configuration
		if binding != nil {
			if bindingConfiguration := objectValue(binding["configuration"]); bindingConfiguration != nil {
				configuration = bindingConfiguration
			}
		}
		mechanicID := ""
		if binding != nil {
			mechanicID = textValue(binding["platformCapabilityId"])
		}
		if mechanicID == "" {
			mechanicID = context.AuthorityID
		}
		if effects != nil {
			if port := effects[mechanicID]; port != nil {
				outcome, handled, err := invokeEffectPort(port, configuration, input, host)
				if handled {
					if err != nil {
						return GraphProviderOutcome{}, err
					}
					return GraphProviderOutcome{OutcomeValue: outcome}, nil
				}
			}
		}
		if port, present := governedEffectPorts[mechanicID]; present {
			outcome, err := port(configuration, input, context, effectContext)
			if err != nil {
				return GraphProviderOutcome{}, err
			}
			return GraphProviderOutcome{OutcomeValue: outcome}, nil
		}
		if dispatcher != nil {
			operationKind := textValue(configuration["operationKind"])
			if operationKind == "" {
				operationKind = mechanicID
			}
			outcome, handled, err := invokeEffectDispatcher(dispatcher, operationKind, map[string]any{
				"input": input, "configuration": configuration, "options": host,
			})
			if handled {
				if err != nil {
					return GraphProviderOutcome{}, err
				}
				return GraphProviderOutcome{OutcomeValue: outcome}, nil
			}
		}
		return GraphProviderOutcome{}, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: '%s'", mechanicID)
	}
}

func invokeEffectPort(port any, configuration map[string]any, input any, host map[string]any) (any, bool, error) {
	switch typed := port.(type) {
	case func(map[string]any, any, any, any) (any, error):
		outcome, err := typed(configuration, input, host["options"], host["effectContext"])
		return outcome, true, err
	case func(map[string]any, any, any, any) any:
		return typed(configuration, input, host["options"], host["effectContext"]), true, nil
	default:
		return nil, false, nil
	}
}

func invokeEffectDispatcher(dispatcher any, operationKind string, options map[string]any) (any, bool, error) {
	switch typed := dispatcher.(type) {
	case func(string, map[string]any) (any, error):
		outcome, err := typed(operationKind, options)
		return outcome, true, err
	case func(string, map[string]any) any:
		return typed(operationKind, options), true, nil
	default:
		return nil, false, nil
	}
}
