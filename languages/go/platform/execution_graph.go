package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// GraphProviderOutcome is the only provider-to-scheduler routing envelope.
type GraphProviderOutcome struct {
	OutcomeValue   any    `json:"outcomeValue"`
	OutcomeVariant string `json:"outcomeVariant"`
	Disposition    string `json:"disposition"`
}

type GraphExecutionContext struct {
	GraphID            string
	CellID             string
	CellExecutionID    string
	RootExecutionID    string
	ProviderProfile    string
	Configuration      map[string]any
	PrimitiveProfile   string
	AuthorityID        string
	RootInput          any
	DecompositionInput any
	FoldIndex          int
	IterationID        string
	CellAltitude       string
	EffectSink         func(map[string]any)
	// Context is the invocation's native cancellation/deadline mechanism. It
	// is not serialized policy: a provider may observe it, and graph-v1 leaves
	// it nil.
	Context context.Context
}

func (c GraphExecutionContext) InvokePhysicalEffect(profileID string, input any, effect func() (any, error)) (any, error) {
	if c.CellAltitude != "physical" || c.PrimitiveProfile != profileID || c.ProviderProfile == "" {
		return nil, fmt.Errorf("UNDECLARED_PHYSICAL_EFFECT: '%s' from '%s'.", profileID, c.CellID)
	}
	result, err := effect()
	if err != nil {
		return nil, err
	}
	if c.EffectSink != nil {
		inputDigest, _ := graphDigest(input)
		outcomeDigest, _ := graphDigest(result)
		c.EffectSink(map[string]any{
			"effectId":           fmt.Sprintf("%s:%s", c.CellExecutionID, profileID),
			"primitiveProfileId": profileID,
			"cellExecutionId":    c.CellExecutionID,
			"providerProfileId":  c.ProviderProfile,
			"inputDigest":        inputDigest,
			"outcomeDigest":      outcomeDigest,
		})
	}
	return result, nil
}

type GraphProvider func(input any, context GraphExecutionContext) (GraphProviderOutcome, error)

type GraphBindingContext struct {
	Edge                  map[string]any
	SourceCell            map[string]any
	TargetCell            map[string]any
	RootExecutionID       string
	SourceCellExecutionID string
}

type GraphSchedulerOptions struct {
	Providers       map[string]GraphProvider
	Cancelled       func() bool
	AdmitContract   func(contractID string, value any, direction string, cellID string) bool
	ProjectBinding  func(bindingAuthorityID string, input any, context GraphBindingContext) (any, error)
	RootExecutionID string
	EffectSink      func(map[string]any)
	// Context is the invocation's native cancellation/deadline mechanism for
	// graph-v2 concurrent dispatch. The zero value is context.Background().
	Context context.Context
	// Monotonic is the invocation's monotonic clock in milliseconds; tests
	// inject a fake clock. The zero value reads the wall's monotonic base.
	Monotonic func() float64
	// OnTestimony observes committed graph-v2 testimony as the coordinator
	// emits it. It never runs on a worker goroutine.
	OnTestimony func(map[string]any)
}

type SemanticExecutionGraphScheduler struct {
	graph             map[string]any
	overlay           map[string]any
	options           GraphSchedulerOptions
	providers         map[string]GraphProvider
	cancelled         func() bool
	admitContract     func(contractID string, value any, direction string, cellID string) bool
	projectBinding    func(bindingAuthorityID string, input any, context GraphBindingContext) (any, error)
	effectSink        func(map[string]any)
	context           context.Context
	monotonic         func() float64
	planType          string
	graphV2           bool
	dispatchAdmission map[string]any
	cells             map[string]map[string]any
	outgoing          map[string][]map[string]any
	bindings          map[string]map[string]any
	groups            map[string]map[string]any
	groupList         []map[string]any
	recurrences       map[string]map[string]any
	decompositions    map[string]map[string]any
	rootInput         any
	rootExecution     string

	portInputByProviderCell          map[string]any
	providerOutcomeByParentExecution map[string]GraphProviderOutcome
	scenarioInputByExecutionID       map[string]any
	parentExecutionIDByExecutionID   map[string]string
	cellIDByExecutionID              map[string]string
	scenarioAncestorByCellID         map[string]string
}

func NewSemanticExecutionGraphScheduler(plan map[string]any, providers map[string]GraphProvider) (*SemanticExecutionGraphScheduler, error) {
	return NewSemanticExecutionGraphSchedulerWithOptions(plan, GraphSchedulerOptions{Providers: providers})
}

func NewSemanticExecutionGraphSchedulerWithOptions(plan map[string]any, options GraphSchedulerOptions) (*SemanticExecutionGraphScheduler, error) {
	planType := textValue(plan["executionEmbodimentPlanType"])
	if planType != "consumer-execution-embodiment-plan.v3" && planType != "consumer-execution-embodiment-plan.v4" {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_PLAN_V3")
	}
	graph, ok := plan["canonicalGraph"].(map[string]any)
	if !ok {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1")
	}
	graphType := textValue(graph["graphType"])
	graphV2 := graphType == "sda-semantic-execution-graph.v2"
	// The accepted graph/plan pairs are exact: plan v4 carries graph v2 only,
	// plan v3 carries graph v1 only. Any other pairing refuses before a
	// provider can run.
	if graphV2 && planType != "consumer-execution-embodiment-plan.v4" {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_PLAN_V4")
	}
	if !graphV2 && planType == "consumer-execution-embodiment-plan.v4" {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_PLAN_V3")
	}
	if graphType != "sda-semantic-execution-graph.v1" && !graphV2 {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1")
	}
	overlay, ok := plan["realizationOverlay"].(map[string]any)
	if !ok {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_REQUIRES_OVERLAY_V1")
	}
	digest, err := CanonicalGraphDigest(graph)
	if err != nil || digest != textValue(plan["canonicalGraphDigest"]) || digest != textValue(overlay["canonicalGraphDigest"]) {
		return nil, fmt.Errorf("CANONICAL_TOPOLOGY_DIVERGENCE")
	}
	monotonic := options.Monotonic
	if monotonic == nil {
		monotonic = defaultMonotonicMilliseconds
	}
	invocationContext := options.Context
	if invocationContext == nil {
		invocationContext = context.Background()
	}
	scheduler := &SemanticExecutionGraphScheduler{
		graph: graph, overlay: overlay, options: options, providers: options.Providers,
		cancelled: options.Cancelled, admitContract: options.AdmitContract,
		projectBinding: options.ProjectBinding, effectSink: options.EffectSink,
		context: invocationContext, monotonic: monotonic, planType: planType, graphV2: graphV2,
		cells: map[string]map[string]any{}, outgoing: map[string][]map[string]any{}, bindings: map[string]map[string]any{},
		groups: map[string]map[string]any{}, recurrences: map[string]map[string]any{}, decompositions: map[string]map[string]any{},
		portInputByProviderCell: map[string]any{}, providerOutcomeByParentExecution: map[string]GraphProviderOutcome{},
		scenarioInputByExecutionID: map[string]any{}, parentExecutionIDByExecutionID: map[string]string{},
		cellIDByExecutionID: map[string]string{}, scenarioAncestorByCellID: map[string]string{},
	}
	// The structural validator admits the graph and its overlay before any
	// dispatch admission or provider runs, as in every kernel.
	admission := (SemanticExecutionGraphValidator{}).Validate(graph, overlay)
	if admission.Disposition != "ADMITTED" {
		findings, marshalErr := json.Marshal(admission.Findings)
		if marshalErr != nil {
			return nil, fmt.Errorf("GRAPH_SCHEDULER_ADMISSION_REJECTED: []")
		}
		return nil, fmt.Errorf("GRAPH_SCHEDULER_ADMISSION_REJECTED: %s", string(findings))
	}
	if graphV2 {
		// Graph-v2 admission is the shared resolver's ruling, computed from
		// host facts before any provider can run.
		scheduler.dispatchAdmission, err = scheduler.admitDeclaredDispatch(plan)
		if err != nil {
			return nil, err
		}
		// The first admitted profile settles declared joins with the shared
		// all-required reducer. A graph declaring any other join policy is
		// refused here, before a provider can run.
		for _, group := range objectSlice(graph["edgeGroups"]) {
			if textValue(group["kind"]) == "join" && textValue(group["policy"]) != "all-required" {
				return nil, fmt.Errorf("GRAPH_DISPATCH_JOIN_POLICY_UNSUPPORTED")
			}
		}
	}
	for _, value := range objectSlice(graph["cells"]) {
		scheduler.cells[textValue(value["cellId"])] = value
	}
	for _, cell := range scheduler.cells {
		cursor := cell
		for cursor != nil && textValue(cursor["altitude"]) != "scenario" {
			parent := textValue(cursor["parentCellId"])
			if parent == "" {
				cursor = nil
			} else {
				cursor = scheduler.cells[parent]
			}
		}
		if cursor != nil {
			scheduler.scenarioAncestorByCellID[textValue(cell["cellId"])] = textValue(cursor["cellId"])
		}
	}
	for _, value := range objectSlice(graph["edges"]) {
		from := objectValue(value["from"])
		id := textValue(from["cellId"])
		scheduler.outgoing[id] = append(scheduler.outgoing[id], value)
	}
	for id := range scheduler.outgoing {
		sort.SliceStable(scheduler.outgoing[id], func(i, j int) bool {
			return graphLocaleCompare(textValue(scheduler.outgoing[id][i]["edgeId"]), textValue(scheduler.outgoing[id][j]["edgeId"])) < 0
		})
	}
	for _, value := range objectSlice(overlay["providerBindings"]) {
		scheduler.bindings[textValue(value["slotId"])] = value
	}
	for _, value := range objectSlice(graph["edgeGroups"]) {
		scheduler.groups[textValue(value["groupId"])] = value
		scheduler.groupList = append(scheduler.groupList, value)
	}
	for _, value := range objectSlice(graph["recurrenceAuthorities"]) {
		scheduler.recurrences[textValue(value["recurrenceAuthorityId"])] = value
	}
	for _, value := range objectSlice(graph["decompositions"]) {
		scheduler.decompositions[textValue(value["parentCellId"])] = value
	}
	return scheduler, nil
}

// admitDeclaredDispatch admits the graph-v2 dispatch declaration against the
// shared SEJ authority and the host's declared features and ceilings. It runs
// in the constructor, before any provider can start.
func (s *SemanticExecutionGraphScheduler) admitDeclaredDispatch(plan map[string]any) (map[string]any, error) {
	requiredExecutionFeatures, _ := s.graph["requiredExecutionFeatures"].([]any)
	if requiredExecutionFeatures == nil {
		requiredExecutionFeatures, _ = plan["requiredExecutionFeatures"].([]any)
	}
	if len(requiredExecutionFeatures) == 0 {
		return nil, fmt.Errorf("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED")
	}
	for _, raw := range requiredExecutionFeatures {
		feature, ok := raw.(string)
		if !ok || !AdmitsExecutionFeature(feature) {
			return nil, fmt.Errorf("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED")
		}
	}
	readyArbitration := textValue(s.graph["readyArbitration"])
	if readyArbitration == "" {
		readyArbitration = textValue(plan["readyArbitration"])
	}
	if readyArbitration != "causal-activation-order.v1" {
		return nil, fmt.Errorf("READY_ARBITRATION_UNSUPPORTED")
	}
	dispatchAuthorities, _ := s.graph["dispatchAuthorities"].([]any)
	if dispatchAuthorities == nil {
		dispatchAuthorities, _ = plan["dispatchAuthorities"].([]any)
	}
	declaredAuthorityIDs := map[string]bool{}
	for _, authority := range objectSlice(dispatchAuthorities) {
		if authorityID := textValue(authority["dispatchAuthorityId"]); authorityID != "" {
			declaredAuthorityIDs[authorityID] = true
		}
	}
	for _, group := range objectSlice(s.graph["edgeGroups"]) {
		if textValue(group["kind"]) != "broadcast" {
			continue
		}
		dispatchAuthorityID := textValue(group["dispatchAuthorityId"])
		if dispatchAuthorityID == "" || !declaredAuthorityIDs[dispatchAuthorityID] {
			return nil, fmt.Errorf("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED")
		}
	}
	return (GraphDispatchPolicy{}).Admit(dispatchAuthorities, requiredExecutionFeatures)
}

// PlanType is the admitted carrier plan type for this scheduler.
func (s *SemanticExecutionGraphScheduler) PlanType() string { return s.planType }

// DispatchAdmission is the shared admit-dispatch ruling for a graph-v2 plan,
// stored before any provider can run; nil for graph-v1 plans.
func (s *SemanticExecutionGraphScheduler) DispatchAdmission() map[string]any {
	return s.dispatchAdmission
}

func defaultMonotonicMilliseconds() float64 {
	return float64(time.Now().UnixNano()) / float64(time.Millisecond)
}

type graphToken struct {
	cellID             string
	input              any
	parent             string
	resume             string
	resumeInput        any
	incoming           map[string]any
	iterationID        string
	returnIterations   []string
	decompositionInput []any
	cancellationRouted bool
	// resumeInputRecorded tells a recorded JSON null resumeInput apart from none
	// (conformance/suites/consumer-graph-execution.v1.json).
	resumeInputRecorded bool
}

func (s *SemanticExecutionGraphScheduler) Execute(input any, rootExecutionID string) (map[string]any, error) {
	if s.graphV2 {
		return s.executeConcurrentV2(input, rootExecutionID)
	}
	return s.executeSerialV1(input, rootExecutionID)
}

// executeSerialV1 is graph-v1's exact token loop, moved verbatim. Graph-v1
// digests, testimony order and observed path digests must remain
// byte-identical, so this body never consults the dispatch admission.
func (s *SemanticExecutionGraphScheduler) executeSerialV1(input any, rootExecutionID string) (map[string]any, error) {
	if rootExecutionID == "" {
		rootExecutionID = s.options.RootExecutionID
	}
	if rootExecutionID == "" {
		rootExecutionID = "execution:" + textValue(s.graph["graphId"])
	}
	s.rootExecution = rootExecutionID
	s.rootInput = input
	canonicalDigest, err := CanonicalGraphDigest(s.graph)
	if err != nil {
		return nil, err
	}
	realizedDigest, err := RealizedGraphDigest(s.graph, s.overlay)
	if err != nil {
		return nil, err
	}
	rootCellID := textValue(s.graph["rootCellId"])
	queue := []graphToken{{cellID: rootCellID, input: input}}
	occurrences := map[string]int{}
	recurrenceCounts := map[string]int{}
	recurrenceLimits := map[string]int{}
	for _, authority := range objectSlice(s.graph["recurrenceAuthorities"]) {
		authorityID := textValue(authority["recurrenceAuthorityId"])
		limit := intValue(authority["maximumIterations"])
		budgetContractID := textValue(authority["budgetContractId"])
		budgetValuePath := textValue(authority["budgetValuePath"])
		if budgetContractID != "" && budgetValuePath != "" {
			if !s.admit(budgetContractID, input, "input", rootCellID) {
				return nil, fmt.Errorf("RECURRENCE_BUDGET_CONTRACT_REJECTED: '%s'.", authorityID)
			}
			declared, isInteger := graphInteger(graphValueAtPath(input, budgetValuePath))
			if !isInteger || declared < 1 {
				return nil, fmt.Errorf("RECURRENCE_BUDGET_VALUE_REJECTED: '%s' at '%s'.", authorityID, budgetValuePath)
			}
			if declared < limit {
				limit = declared
			}
		}
		recurrenceLimits[authorityID] = limit
	}
	joins := map[string]map[string]any{}
	completedFirstJoins := map[string]bool{}
	cellTestimony := []any{}
	edgeTestimony := []any{}
	var final *GraphProviderOutcome
	logicalOrder := 0
	for len(queue) > 0 {
		token := queue[0]
		queue = queue[1:]
		cell := s.cells[token.cellID]
		if cell == nil {
			return nil, fmt.Errorf("UNEXPECTED_CELL_EXECUTED: '%s'.", token.cellID)
		}
		var recurrenceAuthority map[string]any
		if textValue(token.incoming["kind"]) == "recurrence" {
			recurrenceAuthority = s.recurrences[textValue(token.incoming["recurrenceAuthorityId"])]
		}
		cancellationRequested := !token.cancellationRouted && s.cancelled != nil && s.cancelled()
		if cancellationRequested && (recurrenceAuthority == nil || textValue(recurrenceAuthority["cancellationPolicy"]) == "immediate") {
			outcome := token.input
			if final != nil {
				outcome = final.OutcomeValue
			}
			return s.result("cancelled", outcome, "CANCELLED", cellTestimony, edgeTestimony), nil
		}
		routeCancellation := cancellationRequested && textValue(recurrenceAuthority["cancellationPolicy"]) == "route-cancelled"
		completeThenCancel := cancellationRequested && textValue(recurrenceAuthority["cancellationPolicy"]) == "complete-current"
		occurrences[token.cellID]++
		executionID := token.resume
		if executionID == "" {
			executionID = fmt.Sprintf("%s:%s:%d", rootExecutionID, token.cellID, occurrences[token.cellID])
		}
		if _, present := s.parentExecutionIDByExecutionID[executionID]; !present {
			s.parentExecutionIDByExecutionID[executionID] = token.parent
		}
		if _, present := s.cellIDByExecutionID[executionID]; !present {
			s.cellIDByExecutionID[executionID] = token.cellID
		}
		if token.resume == "" && textValue(cell["altitude"]) == "scenario" {
			s.scenarioInputByExecutionID[executionID] = token.input
		}
		decomposition := s.decompositions[token.cellID]
		if decomposition != nil && token.resume == "" && !routeCancellation {
			if !s.admit(textValue(objectValue(cell["input"])["contractId"]), token.input, "input", token.cellID) {
				rejected := GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: "INPUT_REJECTED", Disposition: "rejected"}
				final = &rejected
				s.complete(cell, executionID, token, rejected, nil, canonicalDigest, realizedDigest, &cellTestimony, logicalOrder)
				logicalOrder++
				continue
			}
			for _, entry := range sortedText(stringSlice(decomposition["entryCellIds"])) {
				queue = append(queue, graphToken{
					cellID:             entry,
					input:              token.input,
					parent:             executionID,
					iterationID:        token.iterationID,
					returnIterations:   appendText(token.returnIterations, token.iterationID),
					decompositionInput: appendAny(token.decompositionInput, token.input),
				})
			}
			continue
		}
		var completed GraphProviderOutcome
		switch {
		case routeCancellation:
			completed = GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: "CANCELLED", Disposition: "cancelled"}
		case token.resume != "" && textValue(objectValue(cell["execution"])["authorityId"]) == "operation:sda-authority-transformation-port.v1":
			enteringInput := token.resumeInput
			if !token.resumeInputRecorded {
				enteringInput = token.input
			}
			reentered := token
			reentered.input = enteringInput
			reentered.decompositionInput = appendAny(token.decompositionInput, enteringInput)
			var err error
			completed, _, err = s.executeCell(cell, enteringInput, executionID, rootExecutionID, reentered)
			if err != nil {
				return nil, err
			}
		case token.resume != "":
			var descentOutcome *GraphProviderOutcome
			if textValue(token.incoming["kind"]) == "return" {
				if returnSource := s.cells[textValue(objectValue(token.incoming["from"])["cellId"])]; returnSource != nil && textValue(returnSource["altitude"]) == "physical" {
					if providerParent := s.cells[textValue(returnSource["parentCellId"])]; providerParent != nil && textValue(providerParent["altitude"]) == "provider" {
						if outcome, present := s.providerOutcomeByParentExecution[token.resume]; present {
							copy := outcome
							descentOutcome = &copy
						}
					}
				}
			}
			if descentOutcome != nil {
				completed = *descentOutcome
			} else {
				completed = GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: variantOf(token.input, cell), Disposition: "completed"}
			}
		case !s.admit(textValue(objectValue(cell["input"])["contractId"]), token.input, "input", token.cellID):
			completed = GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: "INPUT_REJECTED", Disposition: "rejected"}
		default:
			var err error
			completed, _, err = s.executeCell(cell, token.input, executionID, rootExecutionID, token)
			if err != nil {
				return nil, err
			}
		}
		if !s.admit(textValue(objectValue(cell["outcome"])["contractId"]), completed.OutcomeValue, "outcome", token.cellID) && completed.Disposition == "completed" {
			completed = GraphProviderOutcome{OutcomeValue: completed.OutcomeValue, OutcomeVariant: "OUTCOME_REJECTED", Disposition: "rejected"}
		}
		if textValue(cell["altitude"]) == "provider" && token.parent != "" {
			s.providerOutcomeByParentExecution[token.parent] = completed
		}
		selected, selectErr := s.selectEdges(token.cellID, completed.OutcomeVariant, completed.Disposition, recurrenceCounts, recurrenceLimits)
		if selectErr != nil {
			return nil, selectErr
		}
		s.complete(cell, executionID, token, completed, selected, canonicalDigest, realizedDigest, &cellTestimony, logicalOrder)
		logicalOrder++
		if routeCancellation && len(selected) == 0 {
			return nil, fmt.Errorf("RECURRENCE_CANCELLATION_ROUTE_MISSING: '%s' from '%s'.", textValue(recurrenceAuthority["recurrenceAuthorityId"]), token.cellID)
		}
		if completeThenCancel {
			return s.result("cancelled", completed.OutcomeValue, "CANCELLED", cellTestimony, edgeTestimony), nil
		}
		if len(selected) == 0 {
			copy := completed
			final = &copy
			continue
		}
		for _, edge := range selected {
			target := s.cells[textValue(objectValue(edge["to"])["cellId"])]
			edgeInput := completed.OutcomeValue
			if bindingAuthorityID := textValue(edge["bindingAuthorityId"]); bindingAuthorityID != "" {
				if s.projectBinding == nil {
					return nil, fmt.Errorf("UNDECLARED_EDGE_BINDING_MECHANIC: '%s'.", bindingAuthorityID)
				}
				projected, projectErr := s.projectBinding(bindingAuthorityID, completed.OutcomeValue, GraphBindingContext{
					Edge: edge, SourceCell: cell, TargetCell: target, RootExecutionID: rootExecutionID, SourceCellExecutionID: executionID,
				})
				if projectErr != nil {
					return nil, projectErr
				}
				edgeInput = projected
			}
			admission := "admitted"
			if textValue(edge["kind"]) == "join" {
				group := s.groups[textValue(edge["groupId"])]
				bufferKey := fmt.Sprintf("%s:%s:%s", textValue(edge["groupId"]), textValue(objectValue(edge["to"])["cellId"]), firstNonEmpty(token.iterationID, rootExecutionID))
				firstAdmitted := textValue(group["policy"]) == "first-admitted"
				if firstAdmitted && completedFirstJoins[bufferKey] {
					admission = "cancelled"
				}
				if admission != "cancelled" {
					buffer := joins[bufferKey]
					if buffer == nil {
						buffer = map[string]any{}
					}
					buffer[textValue(edge["joinSlotId"])] = edgeInput
					joins[bufferKey] = buffer
					ready := firstAdmitted
					if !ready {
						ready = true
						for _, slot := range stringSlice(group["requiredSlotIds"]) {
							if _, present := buffer[slot]; !present {
								ready = false
							}
						}
					}
					if !ready {
						admission = "buffered"
					} else {
						edgeInput = sortedObject(buffer)
						delete(joins, bufferKey)
						if firstAdmitted {
							completedFirstJoins[bufferKey] = true
						}
					}
				}
			}
			iterationID := token.iterationID
			if textValue(edge["kind"]) == "recurrence" {
				iterationID = fmt.Sprintf("iteration:%s:%d", textValue(edge["recurrenceAuthorityId"]), recurrenceCounts[textValue(edge["recurrenceAuthorityId"])])
			}
			returnIterations := token.returnIterations
			decompositionInputs := token.decompositionInput
			destinationIterationID := iterationID
			if textValue(edge["kind"]) == "return" {
				destinationIterationID = ""
				if len(returnIterations) > 0 {
					destinationIterationID = returnIterations[len(returnIterations)-1]
				}
			}
			destinationReturnIterations := returnIterations
			if textValue(edge["kind"]) == "return" {
				destinationReturnIterations = nil
				if len(returnIterations) > 0 {
					destinationReturnIterations = returnIterations[:len(returnIterations)-1]
				}
			}
			destinationDecompositionInputs := decompositionInputs
			if textValue(edge["kind"]) == "return" {
				destinationDecompositionInputs = nil
				if len(decompositionInputs) > 0 {
					destinationDecompositionInputs = decompositionInputs[:len(decompositionInputs)-1]
				}
			}
			sourceOutcomeDigest, _ := graphDigest(completed.OutcomeValue)
			targetSemanticAddress := textValue(target["semanticAddress"])
			testimony := map[string]any{
				"testimonyType": "edge-execution-testimony.v1", "graphId": textValue(s.graph["graphId"]),
				"canonicalGraphDigest": canonicalDigest, "edgeId": edge["edgeId"], "edgeAuthorityDigest": edge["authorityDigest"],
				"sourceCellExecutionId": executionID, "sourceOutcomeDigest": sourceOutcomeDigest,
				"destinationCellId": objectValue(edge["to"])["cellId"], "destinationPortId": objectValue(edge["to"])["portId"],
				"admissionDisposition": admission, "logicalOrder": logicalOrder,
			}
			if targetSemanticAddress != "" {
				testimony["semanticAddress"] = targetSemanticAddress
				testimony["display"] = displayEntry(admissionDisplayStatus(admission), targetSemanticAddress, admission)
			}
			if bindingAuthorityID := textValue(edge["bindingAuthorityId"]); bindingAuthorityID != "" {
				bindingResultDigest, _ := graphDigest(edgeInput)
				testimony["bindingAuthorityId"] = edge["bindingAuthorityId"]
				testimony["bindingResultDigest"] = bindingResultDigest
			}
			if groupID := textValue(edge["groupId"]); groupID != "" {
				testimony["groupId"] = edge["groupId"]
			}
			if iterationID != "" {
				testimony["iterationId"] = iterationID
			}
			edgeTestimony = append(edgeTestimony, testimony)
			logicalOrder++
			if admission != "admitted" {
				continue
			}
			next := graphToken{
				cellID:   textValue(objectValue(edge["to"])["cellId"]),
				input:    edgeInput,
				parent:   token.parent,
				incoming: edge,
			}
			if textValue(edge["kind"]) == "return" {
				next.resume = token.parent
				if next.resume == "" {
					next.resume = fmt.Sprintf("%s:%s:1", rootExecutionID, next.cellID)
				}
				if len(decompositionInputs) > 0 {
					next.resumeInput = decompositionInputs[len(decompositionInputs)-1]
					next.resumeInputRecorded = true
				}
			}
			if destinationIterationID != "" {
				next.iterationID = destinationIterationID
			}
			if len(destinationReturnIterations) > 0 {
				next.returnIterations = destinationReturnIterations
			}
			if len(destinationDecompositionInputs) > 0 {
				next.decompositionInput = destinationDecompositionInputs
			}
			if textValue(edge["kind"]) == "cancellation" {
				next.cancellationRouted = true
			}
			queue = append(queue, next)
		}
	}
	if final == nil {
		pending := []any{}
		keys := make([]string, 0, len(joins))
		for key := range joins {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			slots := sortedText(textSlice(joins[key]))
			pending = append(pending, map[string]any{"key": key, "receivedSlotIds": slots})
		}
		payload, _ := json.Marshal(map[string]any{"pendingJoins": pending})
		return nil, fmt.Errorf("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME: %s", string(payload))
	}
	return s.result(final.Disposition, final.OutcomeValue, final.OutcomeVariant, cellTestimony, edgeTestimony), nil
}

func (s *SemanticExecutionGraphScheduler) admit(contractID string, value any, direction, cellID string) bool {
	if s.admitContract == nil {
		return true
	}
	return s.admitContract(contractID, value, direction, cellID)
}

func (s *SemanticExecutionGraphScheduler) scenarioRootInput(cellID, parentExecutionID string) any {
	expected := s.scenarioAncestorByCellID[cellID]
	cursor := parentExecutionID
	for cursor != "" {
		if input, present := s.scenarioInputByExecutionID[cursor]; present && s.cellIDByExecutionID[cursor] == expected {
			return input
		}
		cursor = s.parentExecutionIDByExecutionID[cursor]
	}
	return s.rootInput
}

func (s *SemanticExecutionGraphScheduler) executeCell(cell map[string]any, input any, executionID, rootExecutionID string, token graphToken) (GraphProviderOutcome, string, error) {
	scenarioRoot := s.scenarioRootInput(textValue(cell["cellId"]), token.parent)
	if token.resume == "" && textValue(cell["altitude"]) == "scenario" {
		scenarioRoot = input
	}
	execution := objectValue(cell["execution"])
	if textValue(execution["authorityId"]) == "operation:for-each" {
		return s.executeFold(cell, input, executionID, rootExecutionID, scenarioRoot)
	}
	slot := textValue(execution["providerSlotId"])
	binding := s.bindings[slot]
	profile := ""
	var provider GraphProvider
	if binding != nil {
		profile = textValue(binding["providerProfileId"])
		provider = s.providers[profile]
	}
	if textValue(cell["altitude"]) == "physical" {
		if observational, _ := execution["observational"].(bool); observational {
			if slot != "" && binding == nil {
				return GraphProviderOutcome{}, "", fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: '%s'.", slot)
			}
			return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: variantOf(input, cell), Disposition: "completed"}, "", nil
		}
	}
	if slot != "" && (binding == nil || provider == nil) {
		return GraphProviderOutcome{}, "", fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: '%s'.", slot)
	}
	if provider == nil && textValue(execution["kind"]) != "junction" {
		return GraphProviderOutcome{}, "", fmt.Errorf("UNDECLARED_EXECUTION_MECHANIC: '%s'.", textValue(cell["cellId"]))
	}
	if textValue(cell["altitude"]) == "provider" {
		s.portInputByProviderCell[textValue(cell["cellId"])] = input
	}
	context := GraphExecutionContext{
		GraphID: textValue(s.graph["graphId"]), CellID: textValue(cell["cellId"]), CellExecutionID: executionID,
		RootExecutionID: rootExecutionID, RootInput: scenarioRoot, AuthorityID: textValue(execution["authorityId"]),
		ProviderProfile: profile, Configuration: objectValue(execution["configuration"]),
		PrimitiveProfile: textValue(execution["primitiveProfileId"]), CellAltitude: textValue(cell["altitude"]),
		EffectSink: s.effectSink, IterationID: token.iterationID,
	}
	if len(token.decompositionInput) > 0 {
		context.DecompositionInput = token.decompositionInput[len(token.decompositionInput)-1]
	}
	if provider == nil && textValue(execution["kind"]) == "junction" && textValue(execution["authorityId"]) == "junction:boolean-selection.v1" {
		return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: boolVariant(graphTruthy(input)), Disposition: "completed"}, "", nil
	}
	if provider == nil {
		return providerOutcome(input, cell), "", nil
	}
	invocationInput := input
	if textValue(cell["altitude"]) == "physical" {
		if portInput, present := s.portInputByProviderCell[textValue(cell["parentCellId"])]; present {
			invocationInput = portInput
		}
	}
	raw, err := provider(invocationInput, context)
	if err != nil {
		return GraphProviderOutcome{OutcomeValue: map[string]any{"code": "CELL_EXECUTION_FAILED", "message": err.Error()}, OutcomeVariant: "FAILURE", Disposition: "failed"}, profile, nil
	}
	if raw.OutcomeVariant == "" {
		raw.OutcomeVariant = variantOf(raw.OutcomeValue, cell)
	}
	if raw.Disposition == "" {
		raw.Disposition = "completed"
	}
	return raw, profile, nil
}

// executeFold is the kernel-native `operation:for-each`. The scheduler owns the
// collection read, per-element admission, accumulation, ordering and the declared
// bound; the one bound provider is the per-element body.
func (s *SemanticExecutionGraphScheduler) executeFold(cell map[string]any, input any, executionID, rootExecutionID string, scenarioRoot any) (GraphProviderOutcome, string, error) {
	execution := objectValue(cell["execution"])
	configuration := objectValue(execution["configuration"])
	cellID := textValue(cell["cellId"])
	collection := graphValueAtPath(input, textValue(configuration["collectionValuePath"]))
	items, ok := collection.([]any)
	if !ok {
		return GraphProviderOutcome{
			OutcomeValue:   map[string]any{"code": "FOR_EACH_COLLECTION_REJECTED", "path": configuration["collectionValuePath"]},
			OutcomeVariant: "FAILURE", Disposition: "failed",
		}, "", nil
	}
	if !s.admit(textValue(configuration["collectionContractId"]), collection, "input", cellID) {
		return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "INPUT_REJECTED", Disposition: "rejected"}, "", nil
	}
	maximum := intValue(configuration["maximumIterations"])
	if maximum < 1 || len(items) > maximum {
		return GraphProviderOutcome{}, "", fmt.Errorf("FOR_EACH_BOUND_EXCEEDED: '%s'.", cellID)
	}
	slot := textValue(execution["providerSlotId"])
	binding := s.bindings[slot]
	profile := ""
	var provider GraphProvider
	if binding != nil {
		profile = textValue(binding["providerProfileId"])
		provider = s.providers[profile]
	}
	if binding == nil || provider == nil {
		return GraphProviderOutcome{}, "", fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: '%s'.", slot)
	}
	results := make([]any, 0, len(items))
	for index, element := range items {
		if !s.admit(textValue(configuration["elementContractId"]), element, "input", cellID) {
			return GraphProviderOutcome{OutcomeValue: input, OutcomeVariant: "INPUT_REJECTED", Disposition: "rejected"}, "", nil
		}
		outcome, err := provider(element, GraphExecutionContext{
			GraphID: textValue(s.graph["graphId"]), CellID: cellID, CellExecutionID: executionID,
			RootExecutionID: rootExecutionID, ProviderProfile: profile, Configuration: configuration,
			AuthorityID: textValue(execution["authorityId"]), RootInput: scenarioRoot, FoldIndex: index,
		})
		if err != nil {
			return GraphProviderOutcome{}, "", err
		}
		results = append(results, outcome.OutcomeValue)
	}
	return GraphProviderOutcome{OutcomeValue: results, OutcomeVariant: "SUCCESS", Disposition: "completed"}, profile, nil
}

func (s *SemanticExecutionGraphScheduler) selectEdges(cellID, variant, disposition string, recurrenceCounts, recurrenceLimits map[string]int) ([]map[string]any, error) {
	candidates := []map[string]any{}
	for _, edge := range s.outgoing[cellID] {
		kind := textValue(edge["kind"])
		switch {
		case disposition == "failed" || disposition == "rejected":
			if kind == "failure" || (kind == "selection" && textValue(edge["selectsVariant"]) == variant) {
				candidates = append(candidates, edge)
			}
		case disposition == "cancelled":
			if kind == "cancellation" {
				candidates = append(candidates, edge)
			}
		default:
			if kind != "failure" && kind != "cancellation" {
				candidates = append(candidates, edge)
			}
		}
	}
	selections := []map[string]any{}
	for _, edge := range candidates {
		if textValue(edge["kind"]) == "selection" {
			selections = append(selections, edge)
		}
	}
	if len(selections) > 0 {
		matched := []map[string]any{}
		for _, edge := range selections {
			if textValue(edge["selectsVariant"]) == variant {
				matched = append(matched, edge)
			}
		}
		var group map[string]any
		for _, candidate := range s.groupList {
			groupID := textValue(candidate["groupId"])
			for _, selection := range selections {
				if textValue(selection["groupId"]) == groupID {
					group = candidate
					break
				}
			}
			if group != nil {
				break
			}
		}
		var fallback map[string]any
		if group != nil {
			if defaultEdgeID := textValue(group["defaultEdgeId"]); defaultEdgeID != "" {
				for _, selection := range selections {
					if textValue(selection["edgeId"]) == defaultEdgeID {
						fallback = selection
						break
					}
				}
			}
		}
		switch {
		case len(matched) > 0:
			candidates = matched
		case fallback != nil:
			candidates = []map[string]any{fallback}
		default:
			without := []map[string]any{}
			for _, edge := range candidates {
				if textValue(edge["kind"]) != "selection" {
					without = append(without, edge)
				}
			}
			candidates = without
		}
	}
	recurrence := []map[string]any{}
	for _, edge := range candidates {
		if textValue(edge["kind"]) == "recurrence" && textValue(edge["selectsVariant"]) == variant {
			recurrence = append(recurrence, edge)
		}
	}
	for _, edge := range recurrence {
		authorityID := textValue(edge["recurrenceAuthorityId"])
		count := recurrenceCounts[authorityID] + 1
		limit, present := recurrenceLimits[authorityID]
		if !present {
			authority := s.recurrences[authorityID]
			limit = 0
			if authority != nil {
				limit = intValue(authority["maximumIterations"])
			}
		}
		if count > limit {
			return nil, fmt.Errorf("RECURRENCE_BOUND_EXCEEDED: '%s'.", authorityID)
		}
		recurrenceCounts[authorityID] = count
	}
	result := []map[string]any{}
	if len(recurrence) > 0 {
		result = append(result, recurrence...)
	} else {
		for _, edge := range candidates {
			if textValue(edge["kind"]) != "recurrence" || textValue(edge["selectsVariant"]) == variant {
				result = append(result, edge)
			}
		}
	}
	sort.SliceStable(result, func(i, j int) bool {
		return graphLocaleCompare(textValue(result[i]["edgeId"]), textValue(result[j]["edgeId"])) < 0
	})
	return result, nil
}

// The declared display entry status. A declared classification wins; only an
// undeclared variant falls back to the mechanical disposition. The kernel
// states the status token, never a glyph.
func entryStatus(classification, disposition string) string {
	if classification == "success" {
		return "completed"
	}
	if classification == "failure" {
		return "failed"
	}
	if disposition == "" {
		return "unobserved"
	}
	if disposition == "completed" {
		return "completed"
	}
	return "failed"
}

func admissionDisplayStatus(admission string) string {
	switch admission {
	case "admitted":
		return "completed"
	case "rejected", "cancelled":
		return "failed"
	}
	return "unobserved"
}

// The declared per-event display entry: the declared status token and the
// declared semantic address as its text. No prose is composed here.
func displayEntry(status, semanticAddress, admission string) map[string]any {
	entry := map[string]any{"status": status, "text": semanticAddress}
	if admission != "" {
		entry["admission"] = admission
	}
	return map[string]any{"entry": entry}
}

func (s *SemanticExecutionGraphScheduler) complete(cell map[string]any, executionID string, token graphToken, completed GraphProviderOutcome, selected []map[string]any, canonicalDigest, realizedDigest string, sink *[]any, logicalOrder int) {
	execution := objectValue(cell["execution"])
	binding := s.bindings[textValue(execution["providerSlotId"])]
	inputDigest, _ := graphDigest(token.input)
	outcomeDigest, _ := graphDigest(completed.OutcomeValue)
	testimony := map[string]any{
		"testimonyType": "cell-execution-testimony.v1", "graphId": textValue(s.graph["graphId"]),
		"canonicalGraphDigest": canonicalDigest, "realizedGraphDigest": realizedDigest,
		"cellId": cell["cellId"], "cellAltitude": cell["altitude"], "cellExecutionId": executionID,
		"rootExecutionId": s.rootExecution, "parentCellExecutionId": nullIfEmpty(token.parent),
		"occurrenceId": executionID, "inputContractId": objectValue(cell["input"])["contractId"],
		"inputDigest": inputDigest, "executionAuthorityId": execution["authorityId"], "authorityDigest": execution["authorityDigest"],
		"outcomeContractId": objectValue(cell["outcome"])["contractId"], "outcomeDigest": outcomeDigest,
		"outcomeVariant": completed.OutcomeVariant, "disposition": completed.Disposition,
		"selectedEdgeIds": selectedEdgeIDs(selected), "logicalOrder": logicalOrder,
	}
	classifications := objectValue(objectValue(cell["outcome"])["variantClassifications"])
	classification := ""
	if declared, present := classifications[completed.OutcomeVariant].(string); present && (declared == "success" || declared == "failure") {
		classification = declared
		testimony["outcomeClassification"] = classification
	}
	semanticAddress := textValue(cell["semanticAddress"])
	if semanticAddress != "" {
		testimony["semanticAddress"] = semanticAddress
		testimony["display"] = displayEntry(entryStatus(classification, completed.Disposition), semanticAddress, "")
	}
	if evidence := providerEvidenceFor(cell, completed); evidence != nil {
		testimony["providerEvidence"] = evidence
	}
	if token.iterationID != "" {
		testimony["iterationId"] = token.iterationID
	}
	if binding != nil {
		testimony["providerProfileId"] = binding["providerProfileId"]
		testimony["providerProfileDigest"] = binding["providerProfileDigest"]
	}
	*sink = append(*sink, testimony)
}

func (s *SemanticExecutionGraphScheduler) result(disposition string, outcome any, outcomeVariant string, cellTestimony, edgeTestimony []any) map[string]any {
	return map[string]any{
		"disposition": disposition, "outcome": outcome, "outcomeVariant": outcomeVariant,
		"cellTestimony": cellTestimony, "edgeTestimony": edgeTestimony,
		"observedPathDigest": observedPathDigest(cellTestimony, edgeTestimony),
	}
}

func observedPathDigest(cells, edges []any) string {
	sortedCells := append([]any{}, cells...)
	sort.SliceStable(sortedCells, func(i, j int) bool {
		return intValue(objectValue(sortedCells[i])["logicalOrder"]) < intValue(objectValue(sortedCells[j])["logicalOrder"])
	})
	pathCells := []any{}
	for _, raw := range sortedCells {
		item := objectValue(raw)
		pathCells = append(pathCells, map[string]any{
			"cellId": item["cellId"], "occurrenceId": item["occurrenceId"], "iterationId": item["iterationId"],
			"outcomeVariant": item["outcomeVariant"], "disposition": item["disposition"],
		})
	}
	sortedEdges := append([]any{}, edges...)
	sort.SliceStable(sortedEdges, func(i, j int) bool {
		return intValue(objectValue(sortedEdges[i])["logicalOrder"]) < intValue(objectValue(sortedEdges[j])["logicalOrder"])
	})
	pathEdges := []any{}
	for _, raw := range sortedEdges {
		item := objectValue(raw)
		pathEdges = append(pathEdges, map[string]any{
			"edgeId": item["edgeId"], "iterationId": item["iterationId"], "admissionDisposition": item["admissionDisposition"],
		})
	}
	digest, _ := graphDigest(map[string]any{"cells": pathCells, "edges": pathEdges})
	return digest
}

func providerOutcome(value any, cell map[string]any) GraphProviderOutcome {
	return GraphProviderOutcome{OutcomeValue: value, OutcomeVariant: variantOf(value, cell), Disposition: "completed"}
}

func providerEvidenceFor(cell map[string]any, completed GraphProviderOutcome) map[string]any {
	altitude := textValue(cell["altitude"])
	if altitude != "provider" && altitude != "physical" {
		return nil
	}
	value, ok := completed.OutcomeValue.(map[string]any)
	if !ok {
		return nil
	}
	evidence := map[string]any{}
	if reachedStage, ok := value["reachedStage"].(string); ok && providerEvidenceToken(reachedStage) {
		evidence["reachedStage"] = reachedStage
	}
	if count, ok := graphInteger(value["exchangeCount"]); ok && count >= 0 {
		evidence["exchangeCount"] = count
	}
	if disposition, ok := value["transportDisposition"].(string); ok && providerEvidenceToken(disposition) {
		evidence["transportDisposition"] = disposition
	}
	if verified, ok := value["redactionVerified"].(bool); ok {
		evidence["redactionVerified"] = verified
	}
	if status, ok := graphInteger(value["httpStatus"]); ok && status >= 0 {
		evidence["httpStatus"] = status
	}
	if len(evidence) == 0 {
		return nil
	}
	return evidence
}

func providerEvidenceToken(value string) bool {
	if value == "" {
		return false
	}
	first := value[0]
	if !(first >= 'A' && first <= 'Z') && !(first >= 'a' && first <= 'z') && !(first >= '0' && first <= '9') {
		return false
	}
	for index := 1; index < len(value); index++ {
		character := value[index]
		if (character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z') || (character >= '0' && character <= '9') {
			continue
		}
		switch character {
		case '.', '_', ':', '-':
			continue
		}
		return false
	}
	return true
}

func graphValueAtPath(value any, declaredPath string) any {
	var segments []string
	if strings.HasPrefix(declaredPath, "/") {
		for _, segment := range strings.Split(declaredPath[1:], "/") {
			segments = append(segments, strings.ReplaceAll(strings.ReplaceAll(segment, "~1", "/"), "~0", "~"))
		}
	} else {
		segments = strings.Split(declaredPath, ".")
	}
	current := value
	for _, segment := range segments {
		if segment == "" {
			continue
		}
		switch typed := current.(type) {
		case []any:
			index, err := strconv.Atoi(segment)
			if err != nil || index < 0 || index >= len(typed) {
				return nil
			}
			current = typed[index]
		case map[string]any:
			entry, exists := typed[segment]
			if !exists {
				return nil
			}
			current = entry
		default:
			return nil
		}
	}
	return current
}

func graphDigest(value any) (string, error) {
	encoded, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(encoded)
	return "sha256:" + hex.EncodeToString(digest[:]), nil
}

func objectSlice(value any) []map[string]any {
	values, _ := value.([]any)
	result := make([]map[string]any, 0, len(values))
	for _, item := range values {
		if object, ok := item.(map[string]any); ok {
			result = append(result, object)
		}
	}
	return result
}

func objectValue(value any) map[string]any {
	result, _ := value.(map[string]any)
	return result
}

func stringSlice(value any) []string {
	values, _ := value.([]any)
	result := make([]string, 0, len(values))
	for _, item := range values {
		result = append(result, textValue(item))
	}
	return result
}

func textValue(value any) string {
	result, _ := value.(string)
	return result
}

func intValue(value any) int {
	switch number := value.(type) {
	case float64:
		return int(number)
	case int:
		return number
	case int64:
		return int(number)
	default:
		return 0
	}
}

func nullIfEmpty(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func variantOf(value any, cell map[string]any) string {
	if boolean, ok := value.(bool); ok {
		return boolVariant(boolean)
	}
	variants := stringSlice(objectValue(cell["outcome"])["variants"])
	if text, ok := value.(string); ok {
		for _, variant := range variants {
			if variant == text {
				return text
			}
		}
	}
	if object, ok := value.(map[string]any); ok {
		for _, key := range []string{"outcomeVariant", "variant", "route", "disposition", "status", "kind"} {
			if result, ok := object[key].(string); ok {
				return result
			}
		}
	}
	if len(variants) == 1 {
		return variants[0]
	}
	return "SUCCESS"
}

func boolVariant(value bool) string {
	if value {
		return "TRUE"
	}
	return "FALSE"
}

func graphTruthy(value any) bool {
	switch typed := value.(type) {
	case nil:
		return false
	case bool:
		return typed
	case string:
		return typed != ""
	case float64:
		return typed != 0
	case int:
		return typed != 0
	case int64:
		return typed != 0
	default:
		return true
	}
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func selectedEdgeIDs(selected []map[string]any) []any {
	ids := make([]any, 0, len(selected))
	for _, edge := range selected {
		ids = append(ids, edge["edgeId"])
	}
	return ids
}

func appendText(base []string, item string) []string {
	result := make([]string, 0, len(base)+1)
	result = append(result, base...)
	result = append(result, item)
	return result
}

func appendAny(base []any, item any) []any {
	result := make([]any, 0, len(base)+1)
	result = append(result, base...)
	result = append(result, item)
	return result
}

func sortedText(values []string) []string {
	result := append([]string{}, values...)
	sort.SliceStable(result, func(i, j int) bool { return graphLocaleCompare(result[i], result[j]) < 0 })
	return result
}

func textSlice(source map[string]any) []string {
	keys := make([]string, 0, len(source))
	for key := range source {
		keys = append(keys, key)
	}
	return keys
}

func sortedObject(source map[string]any) map[string]any {
	result := map[string]any{}
	for _, key := range sortedText(textSlice(source)) {
		result[key] = source[key]
	}
	return result
}
