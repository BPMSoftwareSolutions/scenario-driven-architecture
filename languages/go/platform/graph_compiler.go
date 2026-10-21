package platform

import (
	"encoding/json"
	"fmt"
)

type pendingInvocation struct {
	operationCellID  string
	targetScenarioID string
	pointer          string
}

type declaredOutcomeVariants struct {
	variants               []any
	variantClassifications map[string]any
}

var compilerDeclaredClassifications = map[string]bool{"success": true, "failure": true}

func compilerClassifiedOutcomeVariants(value any, label string) (declaredOutcomeVariants, error) {
	values, err := compilerArray(value, label)
	if err != nil {
		return declaredOutcomeVariants{}, err
	}
	variants := []any{}
	variantClassifications := map[string]any{}
	for _, item := range values {
		if variant, ok := item.(string); ok {
			if variant == "" {
				return declaredOutcomeVariants{}, fmt.Errorf("GRAPH_COMPILER_INVALID_%s", label)
			}
			variants = append(variants, variant)
			continue
		}
		declared, err := compilerObject(item, label)
		if err != nil {
			return declaredOutcomeVariants{}, err
		}
		variantID, err := compilerText(declared["variantId"], label)
		if err != nil {
			return declaredOutcomeVariants{}, err
		}
		variants = append(variants, variantID)
		classification, present := declared["classification"]
		if !present {
			continue
		}
		classificationText, ok := classification.(string)
		if !ok || !compilerDeclaredClassifications[classificationText] {
			return declaredOutcomeVariants{}, fmt.Errorf("GRAPH_COMPILER_INVALID_OUTCOME_CLASSIFICATION: '%v'.", classification)
		}
		variantClassifications[variantID] = classificationText
	}
	return declaredOutcomeVariants{variants: variants, variantClassifications: variantClassifications}, nil
}

type SemanticExecutionGraphCompiler struct{}

func (SemanticExecutionGraphCompiler) Compile(sources map[string]any) (map[string]any, error) {
	capability, err := compilerObject(sources["capability"], "CAPABILITY")
	if err != nil {
		return nil, err
	}
	capabilityID, err := compilerText(capability["capabilityId"], "CAPABILITY_ID")
	if err != nil {
		return nil, err
	}
	rootScenarioID, err := compilerText(capability["rootScenarioId"], "ROOT_SCENARIO_ID")
	if err != nil {
		return nil, err
	}
	authorityDigest := compilerOptionalText(sources["authorityDigest"])
	if authorityDigest == "" {
		authorityDigest, err = graphDigest(sources)
		if err != nil {
			return nil, err
		}
	}

	cells := []any{}
	edges := []any{}
	edgeGroups := []any{}
	decompositions := []any{}
	recurrenceAuthorities := []any{}
	requiredProviderSlots := []any{}
	sourceMap := map[string]any{}
	pendingInvocations := []pendingInvocation{}

	declaredVariants := map[string]declaredOutcomeVariants{}
	if raw, present := sources["scenarioOutcomes"]; present && raw != nil {
		declared, err := compilerArray(raw, "SCENARIO_OUTCOMES")
		if err != nil {
			return nil, err
		}
		for _, item := range declared {
			entry, err := compilerObject(item, "SCENARIO_OUTCOME")
			if err != nil {
				return nil, err
			}
			scenarioID, err := compilerText(entry["scenarioId"], "SCENARIO_OUTCOME_SCENARIO_ID")
			if err != nil {
				return nil, err
			}
			outcomeVariants, err := compilerClassifiedOutcomeVariants(entry["variants"], "SCENARIO_OUTCOME_VARIANTS")
			if err != nil {
				return nil, err
			}
			declaredVariants[scenarioID] = outcomeVariants
		}
	}

	scenariosRaw, err := compilerArray(sources["scenarios"], "SCENARIOS")
	if err != nil {
		return nil, err
	}
	scenarios := []map[string]any{}
	for _, item := range scenariosRaw {
		scenario, err := compilerObject(item, "SCENARIO")
		if err != nil {
			return nil, err
		}
		scenarios = append(scenarios, scenario)
	}

	executionAuthorities, err := compilerArray(sources["executionAuthorities"], "EXECUTION_AUTHORITIES")
	if err != nil {
		return nil, err
	}
	authorityByScenario := map[string]map[string]any{}
	for _, item := range executionAuthorities {
		authority, err := compilerObject(item, "EXECUTION_AUTHORITY")
		if err != nil {
			return nil, err
		}
		owner, err := compilerText(authority["owningScenarioId"], "OWNING_SCENARIO_ID")
		if err != nil {
			return nil, err
		}
		authorityByScenario[owner] = authority
	}

	bindingsRaw, err := compilerArray(objectValue(sources["interfaceAuthority"])["portBindings"], "PORT_BINDINGS")
	if err != nil {
		return nil, err
	}
	bindingByPort := map[string]map[string]any{}
	for _, value := range bindingsRaw {
		binding, err := compilerObject(value, "PORT_BINDING")
		if err != nil {
			return nil, err
		}
		portID, err := compilerText(binding["portId"], "PORT_ID")
		if err != nil {
			return nil, err
		}
		bindingByPort[portID] = binding
	}

	declaredEventPorts := []any{}
	if raw, present := sources["eventPorts"]; present && raw != nil {
		entries, err := compilerArray(raw, "EVENT_PORTS")
		if err != nil {
			return nil, err
		}
		declaredEventPorts = append(declaredEventPorts, entries...)
	}
	if registry, ok := sources["mechanicRegistry"].(map[string]any); ok {
		if raw, present := registry["eventPorts"]; present && raw != nil {
			entries, err := compilerArray(raw, "MECHANIC_REGISTRY_EVENT_PORTS")
			if err != nil {
				return nil, err
			}
			declaredEventPorts = append(declaredEventPorts, entries...)
		}
	}
	effectPortIDs := map[string]bool{
		"sda-external-credential-reference-binding-port.v1": true,
		"sda-governed-http-exchange-port.v1":                true,
	}
	for _, value := range declaredEventPorts {
		entry, err := compilerObject(value, "EVENT_PORT")
		if err != nil {
			return nil, err
		}
		if compilerOptionalText(entry["invocation"]) != "effects" {
			continue
		}
		portID, err := compilerText(entry["platformCapabilityId"], "EVENT_PORT_ID")
		if err != nil {
			return nil, err
		}
		effectPortIDs[portID] = true
	}

	transformationByID := map[string]map[string]any{}
	if raw, present := sources["semanticTransformations"]; present && raw != nil {
		items, err := compilerArray(raw, "SEMANTIC_TRANSFORMATIONS")
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			transformation, err := compilerObject(item, "SEMANTIC_TRANSFORMATION")
			if err != nil {
				return nil, err
			}
			id, err := compilerText(transformation["id"], "TRANSFORMATION_ID")
			if err != nil {
				return nil, err
			}
			transformationByID[id] = transformation
		}
	}

	transitionsRaw, err := compilerArray(sources["transitions"], "TRANSITIONS")
	if err != nil {
		return nil, err
	}
	transitions := []map[string]any{}
	joinTargetScenarioIDs := map[string]bool{}
	for _, item := range transitionsRaw {
		transition, err := compilerObject(item, "TRANSITION")
		if err != nil {
			return nil, err
		}
		transitions = append(transitions, transition)
		if compilerOptionalText(transition["topologyKind"]) == "join" {
			to, err := compilerObject(transition["to"], "TRANSITION_TO")
			if err != nil {
				return nil, err
			}
			targetScenarioID, err := compilerText(to["scenarioId"], "TO_SCENARIO_ID")
			if err != nil {
				return nil, err
			}
			joinTargetScenarioIDs[targetScenarioID] = true
		}
	}

	for scenarioIndex, scenario := range scenarios {
		scenarioID, err := compilerText(scenario["scenarioId"], "SCENARIO_ID")
		if err != nil {
			return nil, err
		}
		input, err := compilerObject(scenario["input"], "SCENARIO_INPUT")
		if err != nil {
			return nil, err
		}
		inputContract, err := compilerObject(input["contract"], "INPUT_CONTRACT")
		if err != nil {
			return nil, err
		}
		event, err := compilerObject(scenario["event"], "SCENARIO_EVENT")
		if err != nil {
			return nil, err
		}
		outcome, err := compilerObject(scenario["outcome"], "SCENARIO_OUTCOME")
		if err != nil {
			return nil, err
		}
		outcomeContract, err := compilerObject(outcome["contract"], "OUTCOME_CONTRACT")
		if err != nil {
			return nil, err
		}
		authority := authorityByScenario[scenarioID]
		if authority == nil {
			return nil, fmt.Errorf("GRAPH_COMPILER_MISSING_EXECUTION_AUTHORITY: '%s'.", scenarioID)
		}
		scenarioCellID := "cell:scenario:" + scenarioID
		scenarioPointer := fmt.Sprintf("scenarios#/%d", scenarioIndex)
		inputContractID, err := compilerText(inputContract["contractId"], "INPUT_CONTRACT_ID")
		if err != nil {
			return nil, err
		}
		outcomeContractID, err := compilerText(outcomeContract["contractId"], "OUTCOME_CONTRACT_ID")
		if err != nil {
			return nil, err
		}
		scenarioInput := map[string]any{"portId": scenarioCellID + ":input", "contractId": inputContractID}
		if joinTargetScenarioIDs[scenarioID] {
			scenarioInput["cardinality"] = "named-product"
		}
		scenarioOutcome := map[string]any{"portId": scenarioCellID + ":outcome", "contractId": outcomeContractID}
		if declared, present := declaredVariants[scenarioID]; present {
			scenarioOutcome["variants"] = declared.variants
			if len(declared.variantClassifications) > 0 {
				scenarioOutcome["variantClassifications"] = declared.variantClassifications
			}
		} else if terminal, _ := outcome["terminal"].(bool); terminal {
			scenarioOutcome["variants"] = []any{"TERMINAL"}
		} else {
			scenarioOutcome["variants"] = []any{"SUCCESS"}
		}
		eventAuthorityID := textValue(event["executionAuthorityId"])
		if _, err := compilerText(event["executionAuthorityId"], "EXECUTION_AUTHORITY_ID"); err != nil {
			return nil, err
		}
		scenarioAuthorityDigest, err := graphDigest(authority)
		if err != nil {
			return nil, err
		}
		scenarioCell := map[string]any{
			"cellId":                 scenarioCellID,
			"semanticAddress":        capabilityID + "/scenario/" + scenarioID,
			"altitude":               "scenario",
			"parentCellId":           nil,
			"input":                  scenarioInput,
			"execution":              map[string]any{"kind": "scenario", "authorityId": eventAuthorityID, "authorityDigest": scenarioAuthorityDigest, "protocolRef": "cell-execution-protocol.v1"},
			"outcome":                scenarioOutcome,
			"sourcePointers":         []any{scenarioPointer},
			"sourceAuthorityDigests": []any{authorityDigest},
		}
		if terminal, _ := outcome["terminal"].(bool); terminal {
			scenarioCell["terminal"] = true
		}
		cells = append(cells, scenarioCell)
		sourceMap[scenarioCellID] = []any{scenarioPointer}

		operations, err := compilerArray(authority["operations"], "EXECUTION_OPERATIONS")
		if err != nil {
			return nil, err
		}
		operationCellIDs := []string{}
		for operationIndex, rawOperation := range operations {
			operation, err := compilerObject(rawOperation, "EXECUTION_OPERATION")
			if err != nil {
				return nil, err
			}
			operationID := compilerOptionalText(operation["operationId"])
			if operationID == "" {
				operationID = fmt.Sprintf("%s.operation.%d", scenarioID, operationIndex+1)
			}
			operationCellID := compilerOptionalText(operation["cellId"])
			if operationCellID == "" {
				operationCellID = "cell:mechanic:" + operationID
			}
			operationCellIDs = append(operationCellIDs, operationCellID)
			operationPointer := fmt.Sprintf("executionAuthorities/%s/operations/%d", scenarioID, operationIndex)
			kind, err := compilerText(operation["kind"], "OPERATION_KIND")
			if err != nil {
				return nil, err
			}
			portID := compilerOptionalText(operation["portId"])
			var binding map[string]any
			if portID != "" {
				binding = bindingByPort[portID]
			}
			isForEach := kind == "for-each"
			bodyProviderSlotID := ""
			if isForEach {
				bodyProviderSlotID = compilerOptionalText(operation["bodyProviderSlotId"])
				if bodyProviderSlotID == "" {
					bodyProviderSlotID = "slot:" + operationCellID + ":body"
				}
			}
			var mechanicID string
			switch {
			case isForEach:
				mechanicID, err = compilerText(operation["bodyCapabilityId"], "FOR_EACH_BODY_CAPABILITY_ID")
			case kind == "invoke-port":
				mechanicID, err = compilerText(binding["platformCapabilityId"], "PLATFORM_CAPABILITY_ID")
			default:
				mechanicID = kind
			}
			if err != nil {
				return nil, err
			}
			providerSlotID := ""
			if isForEach {
				providerSlotID = bodyProviderSlotID
			} else {
				providerSlotID = compilerOptionalText(operation["providerSlotId"])
				if providerSlotID == "" {
					providerSlotID = "slot:" + operationCellID
				}
			}
			operationInputContract := compilerOptionalText(operation["inputContractId"])
			if operationInputContract == "" {
				if operationIndex == 0 {
					operationInputContract = inputContractID
				} else {
					operationInputContract = "semantic-value.v1"
				}
			}
			operationOutcomeContract := compilerOptionalText(operation["outcomeContractId"])
			if operationOutcomeContract == "" {
				if operationIndex == len(operations)-1 {
					operationOutcomeContract = outcomeContractID
				} else {
					operationOutcomeContract = "semantic-value.v1"
				}
			}
			operationOutcome := map[string]any{"variants": []any{"SUCCESS", "FAILURE", "CANCELLED"}}
			if outcomeVariantsValue, present := operation["outcomeVariants"]; present {
				declaredOutcome, err := compilerClassifiedOutcomeVariants(outcomeVariantsValue, "OPERATION_OUTCOME_VARIANTS")
				if err != nil {
					return nil, err
				}
				operationOutcome = map[string]any{"variants": declaredOutcome.variants}
				if len(declaredOutcome.variantClassifications) > 0 {
					operationOutcome["variantClassifications"] = declaredOutcome.variantClassifications
				}
			}
			var config map[string]any
			if binding != nil {
				config, err = compilerObject(binding["configuration"], "PORT_CONFIGURATION")
				if err != nil {
					return nil, err
				}
			}
			declaredTransformationID := ""
			if config != nil {
				declaredTransformationID = compilerOptionalText(config["transformationId"])
			}
			var declaredTransformation map[string]any
			if declaredTransformationID != "" {
				declaredTransformation = transformationByID[declaredTransformationID]
			}
			var inlineExpression map[string]any
			if config != nil && declaredTransformation == nil {
				if expressionValue, present := config["expression"]; present && expressionValue != nil {
					inlineExpression, err = compilerObject(expressionValue, "TRANSFORMATION_EXPRESSION")
					if err != nil {
						return nil, err
					}
				}
			}
			transformationID := declaredTransformationID
			if transformationID == "" && inlineExpression != nil && portID != "" {
				transformationID = portID
			}
			var transformation map[string]any
			if declaredTransformation != nil {
				transformation = declaredTransformation
			} else if inlineExpression != nil {
				transformation = map[string]any{"id": transformationID, "expression": inlineExpression}
			}
			var cellBinding map[string]any
			if binding != nil && transformation != nil {
				cellBinding = graphCopyObject(binding)
				cellConfiguration := graphCopyObject(config)
				cellConfiguration["expression"] = objectValue(transformation["expression"])
				cellBinding["configuration"] = cellConfiguration
			} else {
				cellBinding = binding
			}
			configuration := graphCopyObject(operation)
			if isForEach {
				configuration["bodyProviderSlotId"] = bodyProviderSlotID
			} else if cellBinding != nil {
				configuration["binding"] = cellBinding
			}
			operationDigest, err := graphDigest(operation)
			if err != nil {
				return nil, err
			}
			mechanicOutcome := map[string]any{"portId": operationCellID + ":outcome", "contractId": operationOutcomeContract}
			for key, value := range operationOutcome {
				mechanicOutcome[key] = value
			}
			operationAuthorityID := "operation:" + mechanicID
			if isForEach {
				operationAuthorityID = "operation:for-each"
			}
			cells = append(cells, map[string]any{
				"cellId":          operationCellID,
				"semanticAddress": capabilityID + "/scenario/" + scenarioID + "/operation/" + operationID,
				"altitude":        "mechanic",
				"parentCellId":    scenarioCellID,
				"input":           map[string]any{"portId": operationCellID + ":input", "contractId": operationInputContract},
				"execution": map[string]any{
					"kind":            "mechanic",
					"authorityId":     operationAuthorityID,
					"authorityDigest": operationDigest,
					"protocolRef":     "cell-execution-protocol.v1",
					"providerSlotId":  providerSlotID,
					"configuration":   configuration,
				},
				"outcome":                mechanicOutcome,
				"sourcePointers":         []any{operationPointer},
				"sourceAuthorityDigests": []any{authorityDigest},
			})
			sourceMap[operationCellID] = []any{operationPointer}
			requiredProviderSlots = append(requiredProviderSlots, map[string]any{"slotId": providerSlotID, "cellId": operationCellID, "mechanicId": mechanicID, "profileConstraints": []any{"profile-bound"}})
			if kind == "invoke-scenario" {
				targetScenarioID, err := compilerText(operation["scenarioId"], "INVOKED_SCENARIO_ID")
				if err != nil {
					return nil, err
				}
				pendingInvocations = append(pendingInvocations, pendingInvocation{operationCellID: operationCellID, targetScenarioID: targetScenarioID, pointer: operationPointer})
			}
			if transformation != nil {
				root, err := compilerObject(transformation["expression"], "TRANSFORMATION_EXPRESSION")
				if err != nil {
					return nil, err
				}
				transformationDigest, err := graphDigest(transformation)
				if err != nil {
					return nil, err
				}
				fragment, err := (SemanticTransformationGraphCompiler{}).Compile(transformationID, root, operationCellID, transformationDigest, 10000, operationID)
				if err != nil {
					return nil, err
				}
				cells = append(cells, fragment.cells...)
				edges = append(edges, fragment.edges...)
				edgeGroups = append(edgeGroups, fragment.edgeGroups...)
				recurrenceAuthorities = append(recurrenceAuthorities, fragment.recurrenceAuthorities...)
				requiredProviderSlots = append(requiredProviderSlots, fragment.requiredProviderSlots...)
				for index, exitCellIDValue := range fragment.exitCellIDs {
					exitCellID := textValue(exitCellIDValue)
					returnDigest, err := graphDigest(map[string]any{"operationCellId": operationCellID, "exitCellId": exitCellID})
					if err != nil {
						return nil, err
					}
					edges = append(edges, map[string]any{
						"edgeId":          fmt.Sprintf("edge:return:%s:%s:%d", exitCellID, operationCellID, index),
						"kind":            "return",
						"from":            map[string]any{"cellId": exitCellID, "portId": exitCellID + ":outcome"},
						"to":              map[string]any{"cellId": operationCellID, "portId": operationCellID + ":outcome"},
						"edgeContractId":  operationOutcomeContract,
						"authorityDigest": returnDigest,
						"sourcePointers":  []any{operationPointer},
					})
				}
				decompositions = append(decompositions, map[string]any{
					"parentCellId":             operationCellID,
					"entryCellIds":             fragment.entryCellIDs,
					"exitCellIds":              fragment.exitCellIDs,
					"returnBindingAuthorityId": "binding:return:" + operationCellID,
				})
			}
			if kind == "invoke-port" && binding != nil && effectPortIDs[mechanicID] {
				declaredPrimitiveProfileID := ""
				if config != nil {
					declaredPrimitiveProfileID = compilerOptionalText(config["primitiveProfileId"])
				}
				primitiveProfileID := declaredPrimitiveProfileID
				if primitiveProfileID == "" {
					primitiveProfileID = mechanicID
				}
				providerCellID := "cell:provider:" + operationID
				physicalCellID := "cell:physical:" + operationID
				providerAuthorityID := "provider:" + mechanicID
				physicalAuthorityID := "physical:" + primitiveProfileID
				providerAuthorityDigest, err := graphDigest(map[string]any{"operationCellId": operationCellID, "authorityId": providerAuthorityID})
				if err != nil {
					return nil, err
				}
				physicalAuthorityDigest, err := graphDigest(map[string]any{"operationCellId": operationCellID, "primitiveProfileId": primitiveProfileID})
				if err != nil {
					return nil, err
				}
				descentDigest, err := graphDigest(map[string]any{"operationCellId": operationCellID, "physicalCellId": physicalCellID})
				if err != nil {
					return nil, err
				}
				providerOutcome := map[string]any{"portId": providerCellID + ":outcome", "contractId": operationOutcomeContract}
				for key, value := range operationOutcome {
					providerOutcome[key] = value
				}
				physicalOutcome := map[string]any{"portId": physicalCellID + ":outcome", "contractId": operationOutcomeContract}
				for key, value := range operationOutcome {
					physicalOutcome[key] = value
				}
				providerCell := map[string]any{
					"cellId":          providerCellID,
					"semanticAddress": capabilityID + "/scenario/" + scenarioID + "/operation/" + operationID + "/provider",
					"altitude":        "provider",
					"parentCellId":    operationCellID,
					"input":           map[string]any{"portId": providerCellID + ":input", "contractId": operationInputContract},
					"execution": map[string]any{
						"kind":            "provider",
						"authorityId":     providerAuthorityID,
						"authorityDigest": providerAuthorityDigest,
						"protocolRef":     "cell-execution-protocol.v1",
						"providerSlotId":  "slot:" + providerCellID,
						"configuration":   configuration,
					},
					"outcome":                providerOutcome,
					"sourcePointers":         []any{operationPointer},
					"sourceAuthorityDigests": []any{authorityDigest},
				}
				physicalExecution := map[string]any{
					"kind":               "physical",
					"authorityId":        physicalAuthorityID,
					"authorityDigest":    physicalAuthorityDigest,
					"protocolRef":        "cell-execution-protocol.v1",
					"primitiveProfileId": primitiveProfileID,
					"providerSlotId":     "slot:" + physicalCellID,
					"configuration":      configuration,
				}
				if declaredPrimitiveProfileID == "" {
					physicalExecution["observational"] = true
				}
				physicalCell := map[string]any{
					"cellId":                 physicalCellID,
					"semanticAddress":        capabilityID + "/scenario/" + scenarioID + "/operation/" + operationID + "/physical",
					"altitude":               "physical",
					"parentCellId":           providerCellID,
					"input":                  map[string]any{"portId": physicalCellID + ":input", "contractId": operationOutcomeContract},
					"execution":              physicalExecution,
					"outcome":                physicalOutcome,
					"sourcePointers":         []any{operationPointer},
					"sourceAuthorityDigests": []any{authorityDigest},
				}
				cells = append(cells, providerCell, physicalCell)
				sourceMap[providerCellID] = []any{operationPointer}
				sourceMap[physicalCellID] = []any{operationPointer}
				edges = append(edges, compilerEdge("edge:descent:"+operationID, "sequence", providerCell, physicalCell, descentDigest, operationPointer))
				edges = append(edges, map[string]any{
					"edgeId":          "edge:descent-return:" + operationID,
					"kind":            "return",
					"from":            map[string]any{"cellId": physicalCellID, "portId": physicalCellID + ":outcome"},
					"to":              map[string]any{"cellId": operationCellID, "portId": operationCellID + ":outcome"},
					"edgeContractId":  operationOutcomeContract,
					"authorityDigest": descentDigest,
					"sourcePointers":  []any{operationPointer},
				})
				decompositions = append(decompositions, map[string]any{
					"parentCellId":             operationCellID,
					"entryCellIds":             []any{providerCellID},
					"exitCellIds":              []any{physicalCellID},
					"returnBindingAuthorityId": "binding:return:" + operationCellID,
				})
				requiredProviderSlots = append(requiredProviderSlots, map[string]any{"slotId": "slot:" + providerCellID, "cellId": providerCellID, "mechanicId": mechanicID, "profileConstraints": []any{"profile-bound"}})
				requiredProviderSlots = append(requiredProviderSlots, map[string]any{"slotId": "slot:" + physicalCellID, "cellId": physicalCellID, "mechanicId": mechanicID, "profileConstraints": []any{"profile-bound"}})
			}
		}
		if len(operationCellIDs) == 0 {
			return nil, fmt.Errorf("GRAPH_COMPILER_EMPTY_EXECUTION_AUTHORITY: '%s'.", scenarioID)
		}
		for index := 0; index < len(operationCellIDs)-1; index++ {
			fromCell := findCompiledCell(cells, operationCellIDs[index])
			toCell := findCompiledCell(cells, operationCellIDs[index+1])
			edges = append(edges, compilerEdge(fmt.Sprintf("edge:sequence:%s:%d", scenarioID, index+1), "sequence", fromCell, toCell, authorityDigest, "executionAuthorities/"+scenarioID))
		}
		lastCell := findCompiledCell(cells, operationCellIDs[len(operationCellIDs)-1])
		scenarioCell = findCompiledCell(cells, scenarioCellID)
		edges = append(edges, map[string]any{
			"edgeId":          "edge:return:" + scenarioID,
			"kind":            "return",
			"from":            map[string]any{"cellId": textValue(lastCell["cellId"]), "portId": textValue(objectValue(lastCell["outcome"])["portId"])},
			"to":              map[string]any{"cellId": scenarioCellID, "portId": textValue(objectValue(scenarioCell["outcome"])["portId"])},
			"edgeContractId":  textValue(objectValue(scenarioCell["outcome"])["contractId"]),
			"authorityDigest": authorityDigest,
			"sourcePointers":  []any{scenarioPointer},
		})
		decompositions = append(decompositions, map[string]any{
			"parentCellId":             scenarioCellID,
			"entryCellIds":             []any{operationCellIDs[0]},
			"exitCellIds":              []any{operationCellIDs[len(operationCellIDs)-1]},
			"returnBindingAuthorityId": "binding:return:" + scenarioID,
		})
	}

	for _, invocation := range pendingInvocations {
		parentCell := findCompiledCell(cells, invocation.operationCellID)
		targetCell := findCompiledCell(cells, "cell:scenario:"+invocation.targetScenarioID)
		if parentCell == nil || targetCell == nil {
			return nil, fmt.Errorf("GRAPH_COMPILER_MISSING_INVOKED_SCENARIO: '%s'.", invocation.targetScenarioID)
		}
		reachableScenarioIDs := map[string]bool{}
		pendingScenarioIDs := []string{invocation.targetScenarioID}
		for len(pendingScenarioIDs) > 0 {
			scenarioID := pendingScenarioIDs[0]
			pendingScenarioIDs = pendingScenarioIDs[1:]
			if reachableScenarioIDs[scenarioID] {
				continue
			}
			reachableScenarioIDs[scenarioID] = true
			for _, transition := range transitions {
				from, err := compilerObject(transition["from"], "TRANSITION_FROM")
				if err != nil {
					return nil, err
				}
				to, err := compilerObject(transition["to"], "TRANSITION_TO")
				if err != nil {
					return nil, err
				}
				fromScenarioID, err := compilerText(from["scenarioId"], "FROM_SCENARIO_ID")
				if err != nil {
					return nil, err
				}
				if fromScenarioID == scenarioID {
					toScenarioID, err := compilerText(to["scenarioId"], "TO_SCENARIO_ID")
					if err != nil {
						return nil, err
					}
					pendingScenarioIDs = append(pendingScenarioIDs, toScenarioID)
				}
			}
		}
		exitCells := []map[string]any{}
		for _, scenario := range scenarios {
			scenarioID, err := compilerText(scenario["scenarioId"], "SCENARIO_ID")
			if err != nil {
				return nil, err
			}
			if !reachableScenarioIDs[scenarioID] {
				continue
			}
			scenarioOutcome, err := compilerObject(scenario["outcome"], "SCENARIO_OUTCOME")
			if err != nil {
				return nil, err
			}
			if terminal, _ := scenarioOutcome["terminal"].(bool); !terminal {
				continue
			}
			if cell := findCompiledCell(cells, "cell:scenario:"+scenarioID); cell != nil {
				exitCells = append(exitCells, cell)
			}
		}
		if len(exitCells) == 0 {
			exitCells = append(exitCells, targetCell)
		}
		for _, exitCell := range exitCells {
			exitCellID := textValue(exitCell["cellId"])
			invokeDigest, err := graphDigest(map[string]any{"parent": textValue(parentCell["cellId"]), "target": exitCellID})
			if err != nil {
				return nil, err
			}
			edge := map[string]any{
				"edgeId":          fmt.Sprintf("edge:invoke-return:%s:%s", invocation.operationCellID, exitCellID),
				"kind":            "return",
				"from":            map[string]any{"cellId": exitCellID, "portId": textValue(objectValue(exitCell["outcome"])["portId"])},
				"to":              map[string]any{"cellId": textValue(parentCell["cellId"]), "portId": textValue(objectValue(parentCell["outcome"])["portId"])},
				"edgeContractId":  textValue(objectValue(parentCell["outcome"])["contractId"]),
				"authorityDigest": invokeDigest,
				"sourcePointers":  []any{invocation.pointer},
			}
			if textValue(objectValue(exitCell["outcome"])["contractId"]) != textValue(objectValue(parentCell["outcome"])["contractId"]) && textValue(objectValue(parentCell["outcome"])["contractId"]) != "semantic-value.v1" {
				edge["bindingAuthorityId"] = "binding:invoke-return:" + invocation.operationCellID
			}
			edges = append(edges, edge)
		}
		exitCellIDs := []any{}
		for _, cell := range exitCells {
			exitCellIDs = append(exitCellIDs, textValue(cell["cellId"]))
		}
		decompositions = append(decompositions, map[string]any{
			"parentCellId":             textValue(parentCell["cellId"]),
			"entryCellIds":             []any{textValue(targetCell["cellId"])},
			"exitCellIds":              exitCellIDs,
			"returnBindingAuthorityId": "binding:invoke-return:" + invocation.operationCellID,
		})
	}

	for index, transition := range transitions {
		from, err := compilerObject(transition["from"], "TRANSITION_FROM")
		if err != nil {
			return nil, err
		}
		to, err := compilerObject(transition["to"], "TRANSITION_TO")
		if err != nil {
			return nil, err
		}
		fromScenarioID, err := compilerText(from["scenarioId"], "FROM_SCENARIO_ID")
		if err != nil {
			return nil, err
		}
		toScenarioID, err := compilerText(to["scenarioId"], "TO_SCENARIO_ID")
		if err != nil {
			return nil, err
		}
		fromCell := findCompiledCell(cells, "cell:scenario:"+fromScenarioID)
		toCell := findCompiledCell(cells, "cell:scenario:"+toScenarioID)
		if fromCell == nil || toCell == nil {
			return nil, fmt.Errorf("GRAPH_COMPILER_MISSING_TRANSITION_ENDPOINT: '%s'.", textValue(transition["transitionId"]))
		}
		topologyKind := compilerOptionalText(transition["topologyKind"])
		if topologyKind == "" {
			topologyKind = "sequence"
		}
		transitionID, err := compilerText(transition["transitionId"], "TRANSITION_ID")
		if err != nil {
			return nil, err
		}
		toContractID, err := compilerText(to["contractId"], "TO_CONTRACT_ID")
		if err != nil {
			return nil, err
		}
		transitionDigest, err := graphDigest(transition)
		if err != nil {
			return nil, err
		}
		edge := map[string]any{
			"edgeId":          "edge:" + transitionID,
			"kind":            topologyKind,
			"from":            map[string]any{"cellId": textValue(fromCell["cellId"]), "portId": textValue(objectValue(fromCell["outcome"])["portId"])},
			"to":              map[string]any{"cellId": textValue(toCell["cellId"]), "portId": textValue(objectValue(toCell["input"])["portId"])},
			"edgeContractId":  toContractID,
			"authorityDigest": transitionDigest,
			"sourcePointers":  []any{fmt.Sprintf("transitions#/%d", index)},
		}
		if value := compilerOptionalText(transition["selectsVariant"]); value != "" {
			edge["selectsVariant"] = value
		}
		if value := compilerOptionalText(transition["bindingAuthorityId"]); value != "" {
			edge["bindingAuthorityId"] = value
		}
		if value := compilerOptionalText(transition["edgeGroupId"]); value != "" {
			edge["groupId"] = value
		}
		if value := compilerOptionalText(transition["joinSlotId"]); value != "" {
			edge["joinSlotId"] = value
		}
		if value := compilerOptionalText(transition["recurrenceAuthorityId"]); value != "" {
			edge["recurrenceAuthorityId"] = value
		}
		edges = append(edges, edge)
	}

	if raw, present := sources["edgeGroups"]; present && raw != nil {
		declaredGroups, err := compilerArray(raw, "EDGE_GROUPS")
		if err != nil {
			return nil, err
		}
		for _, value := range declaredGroups {
			group, err := compilerObject(value, "EDGE_GROUP")
			if err != nil {
				return nil, err
			}
			edgeGroups = append(edgeGroups, graphCopyObject(group))
		}
	}
	if raw, present := sources["recurrenceAuthorities"]; present && raw != nil {
		declaredAuthorities, err := compilerArray(raw, "RECURRENCE_AUTHORITIES")
		if err != nil {
			return nil, err
		}
		for _, value := range declaredAuthorities {
			authority, err := compilerObject(value, "RECURRENCE_AUTHORITY")
			if err != nil {
				return nil, err
			}
			recurrenceAuthorities = append(recurrenceAuthorities, graphCopyObject(authority))
		}
	}

	sourceRefs := []any{"capability.authority.json"}
	if raw, present := sources["sourceRefs"]; present && raw != nil {
		sourceRefs = []any{}
		for _, value := range stringSlice(raw) {
			sourceRefs = append(sourceRefs, value)
		}
	}

	// Graph-v2 is declared by the sources themselves; graph-v1 keeps its
	// exact output, so a v1 document carrying dispatch fields drops them.
	graphV2 := compilerOptionalText(sources["graphType"]) == "sda-semantic-execution-graph.v2"
	graphFields := map[string]any{
		"graphType":             "sda-semantic-execution-graph.v1",
		"graphId":               "graph:" + capabilityID,
		"graphVersion":          "1.0.0",
		"rootCellId":            "cell:scenario:" + rootScenarioID,
		"authority":             map[string]any{"capabilityId": capabilityID, "authorityDigest": authorityDigest, "sourceRefs": sourceRefs},
		"cells":                 cells,
		"edges":                 edges,
		"decompositions":        decompositions,
		"edgeGroups":            edgeGroups,
		"recurrenceAuthorities": recurrenceAuthorities,
		"requiredProviderSlots": requiredProviderSlots,
	}
	if graphV2 {
		graphFields["graphType"] = "sda-semantic-execution-graph.v2"
		for _, key := range []string{"requiredExecutionFeatures", "readyArbitration", "executionBudget", "dispatchAuthorities"} {
			if value := sources[key]; value != nil {
				graphFields[key] = value
			}
		}
	}
	graph := NormalizeGraph(graphFields)
	admission := (SemanticExecutionGraphValidator{}).Validate(graph, nil)
	if admission.Disposition != "ADMITTED" {
		encoded, _ := json.Marshal(admission.Findings)
		return nil, fmt.Errorf("SEMANTIC_EXECUTION_GRAPH_REJECTED: %s", string(encoded))
	}
	return map[string]any{"graph": graph, "sourceMap": sourceMap}, nil
}

func compilerObject(value any, label string) (map[string]any, error) {
	object, ok := value.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("GRAPH_COMPILER_INVALID_%s", label)
	}
	return object, nil
}

func compilerArray(value any, label string) ([]any, error) {
	array, ok := value.([]any)
	if !ok {
		return nil, fmt.Errorf("GRAPH_COMPILER_INVALID_%s", label)
	}
	return array, nil
}

func compilerText(value any, label string) (string, error) {
	text, ok := value.(string)
	if !ok || text == "" {
		return "", fmt.Errorf("GRAPH_COMPILER_INVALID_%s", label)
	}
	return text, nil
}

func compilerOptionalText(value any) string {
	if text, ok := value.(string); ok && text != "" {
		return text
	}
	return ""
}

func findCompiledCell(cells []any, cellID string) map[string]any {
	for _, item := range cells {
		cell := objectValue(item)
		if textValue(cell["cellId"]) == cellID {
			return cell
		}
	}
	return nil
}

func compilerEdge(edgeID, kind string, fromCell, toCell map[string]any, authorityDigest, sourcePointer string) map[string]any {
	fromOutcome := objectValue(fromCell["outcome"])
	toInput := objectValue(toCell["input"])
	edge := map[string]any{
		"edgeId":          edgeID,
		"kind":            kind,
		"from":            map[string]any{"cellId": textValue(fromCell["cellId"]), "portId": textValue(fromOutcome["portId"])},
		"to":              map[string]any{"cellId": textValue(toCell["cellId"]), "portId": textValue(toInput["portId"])},
		"edgeContractId":  textValue(toInput["contractId"]),
		"authorityDigest": authorityDigest,
		"sourcePointers":  []any{sourcePointer},
	}
	if textValue(fromOutcome["contractId"]) != textValue(toInput["contractId"]) {
		edge["bindingAuthorityId"] = "binding:" + edgeID
	}
	return edge
}
