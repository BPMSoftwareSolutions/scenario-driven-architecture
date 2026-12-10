package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
)

// dispatchToken is the graph-v2 activation identity. A broadcast activation
// key is shared by every leg of one declared broadcast activation and by its
// downstream tokens, so join settlements never mix separate activations of the
// same static group. Only the direct leg token carries the admitted dispatch
// authority and its declared branch ordinal, and decomposition entry tokens
// inherit both so a decomposed leg stays one admitted unit.
type dispatchToken struct {
	cellID                 string
	input                  any
	parentExecutionID      string
	resumeExecutionID      string
	iterationID            string
	returnIterationIDs     []string
	decompositionInputs    []any
	enteringInput          any
	returnSourceCellID     string
	broadcastActivationKey string
	dispatchAuthorityID    string
	branchOrdinal          int
	activationOrder        int64
	// providerActivationKey is the provider activation whose declared port
	// input this physical cell consumes; it replaces graph-v1's static-cell
	// lookup.
	providerActivationKey string
	// enteringInputRecorded tells a recorded JSON null enteringInput apart from
	// none (conformance/suites/consumer-graph-execution.v1.json).
	enteringInputRecorded bool
}

// dispatchPrepared is everything before the provider call, resolved once by
// the coordinator. An immediate outcome (fold, junction, descent, rejection)
// commits without ever holding an effect permit; a provider start becomes an
// owned goroutine.
type dispatchPrepared struct {
	cell        map[string]any
	executionID string
	profile     string
	input       any
	provider    GraphProvider
	context     GraphExecutionContext
	immediate   *GraphProviderOutcome
}

type dispatchPending struct {
	prepared      dispatchPrepared
	token         dispatchToken
	authorityID   string
	startSequence int
}

// graphCompletion is the single worker-to-coordinator record. Workers send
// completions; they never mutate graph state.
type graphCompletion struct {
	start   dispatchPending
	outcome GraphProviderOutcome
}

// dispatchInvocation is per-invocation graph-v2 state. Port input, broadcast
// ordinals and join settlements are keyed by activation identity, never by a
// static cell id, so repeated and nested activations cannot overwrite each
// other. Only the coordinator mutates this frame.
type dispatchInvocation struct {
	occurrences                   map[string]int
	portInputByProviderActivation map[string]any
	broadcastActivationOrdinals   map[string]int
	dispatchAuthorityByActivation map[string]string
	joinSettlementStates          map[string]map[string]any
	enqueuedJoinActivations       map[string]bool
	activeBranchScopes            map[string]int
	// heldBranchScopes are the branch scopes that currently hold a
	// maximumActiveBranches slot. A scope is acquired by the first admitted
	// start inside its leg and released only when that leg's settlement
	// contribution commits, so a decomposed leg keeps its slot across every
	// descendant token.
	heldBranchScopes    map[string]bool
	recurrenceCounts    map[string]int
	recurrenceLimits    map[string]int
	ready               []dispatchToken
	pending             []dispatchPending
	inFlight            []dispatchPending
	cellTestimony       []any
	edgeTestimony       []any
	logicalOrder        int
	nextActivationOrder int64
	startingSequence    int
	terminal            *GraphProviderOutcome
	canonicalDigest     string
	realizedDigest      string
}

func newDispatchInvocation() *dispatchInvocation {
	return &dispatchInvocation{
		occurrences:                   map[string]int{},
		portInputByProviderActivation: map[string]any{},
		broadcastActivationOrdinals:   map[string]int{},
		dispatchAuthorityByActivation: map[string]string{},
		joinSettlementStates:          map[string]map[string]any{},
		enqueuedJoinActivations:       map[string]bool{},
		activeBranchScopes:            map[string]int{},
		heldBranchScopes:              map[string]bool{},
		recurrenceCounts:              map[string]int{},
		recurrenceLimits:              map[string]int{},
	}
}

// executeConcurrentV2 is graph-v2's bounded concurrent dispatch. One owner
// loop serializes every graph mutation: it starts exactly the operations the
// shared plan-dispatch admits, awaits the next owned completion without
// awaiting any operation inline, commits it on the coordinator, enqueues its
// routed contribution and repeats. Worker goroutines never touch the ready
// queue, joins or testimony.
func (s *SemanticExecutionGraphScheduler) executeConcurrentV2(input any, suppliedRootExecutionID string) (map[string]any, error) {
	rootID := suppliedRootExecutionID
	if rootID == "" {
		rootID = s.options.RootExecutionID
	}
	if rootID == "" {
		rootID = "execution:" + textValue(s.graph["graphId"])
	}
	s.rootExecution = rootID
	s.rootInput = input
	canonicalDigest, err := CanonicalGraphDigest(s.graph)
	if err != nil {
		return nil, err
	}
	realizedDigest, err := RealizedGraphDigest(s.graph, s.overlay)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(s.context)
	defer cancel()
	invocation := newDispatchInvocation()
	invocation.canonicalDigest = canonicalDigest
	invocation.realizedDigest = realizedDigest
	invocation.ready = append(invocation.ready, dispatchToken{cellID: textValue(s.graph["rootCellId"]), input: input})
	for _, authority := range objectSlice(s.graph["recurrenceAuthorities"]) {
		authorityID := textValue(authority["recurrenceAuthorityId"])
		limit := intValue(authority["maximumIterations"])
		budgetContractID := textValue(authority["budgetContractId"])
		budgetValuePath := textValue(authority["budgetValuePath"])
		if budgetContractID != "" && budgetValuePath != "" {
			if !s.admit(budgetContractID, input, "input", textValue(s.graph["rootCellId"])) {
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
		invocation.recurrenceLimits[authorityID] = limit
	}
	authorities := objectSlice(s.graph["dispatchAuthorities"])
	admissions := dispatchAdmissionsByID(s.dispatchAdmission)
	effectCeiling := dispatchEffectCeiling(admissions, s.graph)
	deadlineAt := s.dispatchDeadline(s.graph)
	completions := make(chan graphCompletion)
	defer func() {
		// Cancellation and deadline stop new starts; this invocation still
		// joins/drains every started worker before returning, even on an
		// unexpected coordinator error.
		if len(invocation.inFlight) > 0 {
			cancel()
			s.drainDispatchCompletions(invocation, completions)
		}
	}()
	for len(invocation.ready) > 0 || len(invocation.pending) > 0 || len(invocation.inFlight) > 0 {
		cancelled := s.isCancelled()
		expired := s.monotonic() >= deadlineAt
		if cancelled || expired {
			cancel()
			// Queued and unprocessed tokens are dropped and no sibling
			// cancellation is requested; started operations settle below.
			invocation.ready = nil
			invocation.pending = nil
			if len(invocation.inFlight) == 0 {
				break
			}
			if err := s.awaitDispatchCompletion(invocation, rootID, completions); err != nil {
				return nil, err
			}
			continue
		}
		if len(invocation.ready) > 0 {
			token := invocation.ready[0]
			invocation.ready = invocation.ready[1:]
			if err := s.processDispatchToken(invocation, token, rootID, ctx, completions); err != nil {
				return nil, err
			}
			continue
		}
		if len(invocation.pending) > 0 {
			if err := s.startPlannedDispatchOperations(invocation, authorities, admissions, effectCeiling, completions); err != nil {
				return nil, err
			}
			// A queued leg can only progress when a started operation
			// settles, so ownership returns to the completion set.
			if len(invocation.inFlight) == 0 {
				continue
			}
			if err := s.awaitDispatchCompletion(invocation, rootID, completions); err != nil {
				return nil, err
			}
			continue
		}
		if err := s.awaitDispatchCompletion(invocation, rootID, completions); err != nil {
			return nil, err
		}
	}
	if s.isCancelled() {
		outcome := input
		if invocation.terminal != nil {
			outcome = invocation.terminal.OutcomeValue
		}
		return s.dispatchResult(invocation, "cancelled", outcome, "CANCELLED"), nil
	}
	if s.monotonic() >= deadlineAt {
		return nil, fmt.Errorf("GRAPH_DISPATCH_DEADLINE_EXPIRED")
	}
	if invocation.terminal == nil {
		return nil, fmt.Errorf("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME")
	}
	return s.dispatchResult(invocation, invocation.terminal.Disposition, invocation.terminal.OutcomeValue, invocation.terminal.OutcomeVariant), nil
}

// processDispatchToken resolves one ready token on the coordinator. Immediate
// work commits inline; a provider start becomes a pending operation for the
// next plan.
func (s *SemanticExecutionGraphScheduler) processDispatchToken(
	invocation *dispatchInvocation,
	token dispatchToken,
	rootID string,
	ctx context.Context,
	completions chan<- graphCompletion,
) error {
	cell := s.cells[token.cellID]
	if cell == nil {
		return fmt.Errorf("UNEXPECTED_CELL_EXECUTED: '%s'.", token.cellID)
	}
	occurrence := invocation.occurrences[token.cellID] + 1
	invocation.occurrences[token.cellID] = occurrence
	executionID := token.resumeExecutionID
	if executionID == "" {
		executionID = fmt.Sprintf("%s:%s:%d", rootID, token.cellID, occurrence)
	}
	if _, present := s.parentExecutionIDByExecutionID[executionID]; !present {
		s.parentExecutionIDByExecutionID[executionID] = token.parentExecutionID
	}
	if _, present := s.cellIDByExecutionID[executionID]; !present {
		s.cellIDByExecutionID[executionID] = token.cellID
	}
	if token.resumeExecutionID == "" && textValue(cell["altitude"]) == "scenario" {
		s.scenarioInputByExecutionID[executionID] = token.input
	}
	decomposition := s.decompositions[token.cellID]
	if decomposition != nil && token.resumeExecutionID == "" {
		if !s.admit(textValue(objectValue(cell["input"])["contractId"]), token.input, "input", token.cellID) {
			rejected := GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: "INPUT_REJECTED", Disposition: "rejected"}
			return s.commitDispatchCell(invocation, token, cell, executionID, rootID, rejected, "")
		}
		for _, entry := range sortedText(stringSlice(decomposition["entryCellIds"])) {
			invocation.ready = append(invocation.ready, dispatchToken{
				cellID:              entry,
				input:               token.input,
				parentExecutionID:   executionID,
				iterationID:         token.iterationID,
				returnIterationIDs:  appendText(token.returnIterationIDs, token.iterationID),
				decompositionInputs: appendAny(token.decompositionInputs, token.input),
				// The branch scope identity descends with the entry tokens so
				// the leg stays one admitted unit: its descendants are planned
				// under the same authority, activation and branch ordinal, and
				// only the leg's settlement releases the slot.
				broadcastActivationKey: token.broadcastActivationKey,
				dispatchAuthorityID:    token.dispatchAuthorityID,
				branchOrdinal:          token.branchOrdinal,
				activationOrder:        token.activationOrder,
			})
		}
		return nil
	}
	var prepared dispatchPrepared
	switch {
	case token.resumeExecutionID != "" && textValue(objectValue(cell["execution"])["authorityId"]) == "operation:sda-authority-transformation-port.v1":
		enteringInput := token.enteringInput
		if !token.enteringInputRecorded {
			enteringInput = token.input
		}
		var err error
		prepared, err = s.prepareDispatchCell(
			invocation, cell, enteringInput, enteringInput, executionID, rootID,
			s.scenarioRootInput(token.cellID, token.parentExecutionID), token.providerActivationKey, token.iterationID, ctx,
		)
		if err != nil {
			return err
		}
	case token.resumeExecutionID != "":
		var descentOutcome *GraphProviderOutcome
		if returnSource := s.cells[token.returnSourceCellID]; returnSource != nil && textValue(returnSource["altitude"]) == "physical" {
			if providerParent := s.cells[textValue(returnSource["parentCellId"])]; providerParent != nil && textValue(providerParent["altitude"]) == "provider" {
				if outcome, present := s.providerOutcomeByParentExecution[token.resumeExecutionID]; present {
					copy := outcome
					descentOutcome = &copy
				}
			}
		}
		if descentOutcome != nil {
			prepared = dispatchPrepared{cell: cell, executionID: executionID, input: token.input, immediate: descentOutcome}
		} else {
			completed := GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: variantOf(token.input, cell), Disposition: "completed"}
			prepared = dispatchPrepared{cell: cell, executionID: executionID, input: token.input, immediate: &completed}
		}
	case !s.admit(textValue(objectValue(cell["input"])["contractId"]), token.input, "input", token.cellID):
		rejected := GraphProviderOutcome{OutcomeValue: token.input, OutcomeVariant: "INPUT_REJECTED", Disposition: "rejected"}
		prepared = dispatchPrepared{cell: cell, executionID: executionID, input: token.input, immediate: &rejected}
	default:
		scenarioRoot := s.scenarioRootInput(token.cellID, token.parentExecutionID)
		if token.resumeExecutionID == "" && textValue(cell["altitude"]) == "scenario" {
			scenarioRoot = token.input
		}
		var decompositionInput any
		if len(token.decompositionInputs) > 0 {
			decompositionInput = token.decompositionInputs[len(token.decompositionInputs)-1]
		}
		var err error
		prepared, err = s.prepareDispatchCell(
			invocation, cell, token.input, decompositionInput, executionID, rootID, scenarioRoot, token.providerActivationKey, token.iterationID, ctx,
		)
		if err != nil {
			return err
		}
	}
	if prepared.immediate != nil {
		return s.commitDispatchCell(invocation, token, cell, executionID, rootID, *prepared.immediate, prepared.profile)
	}
	invocation.startingSequence++
	invocation.pending = append(invocation.pending, dispatchPending{
		prepared: prepared, token: token, authorityID: token.dispatchAuthorityID, startSequence: invocation.startingSequence,
	})
	return nil
}

// prepareDispatchCell is everything before the provider call: fold, junction,
// binding resolution, declared port-input write and provider-input read. Port
// input is keyed by provider activation, never by a static cell id, so
// repeated and nested activations cannot overwrite each other.
func (s *SemanticExecutionGraphScheduler) prepareDispatchCell(
	invocation *dispatchInvocation,
	cell map[string]any,
	inputValue any,
	decompositionInput any,
	executionID, rootID string,
	scenarioRoot any,
	providerActivationKey string,
	iterationID string,
	ctx context.Context,
) (dispatchPrepared, error) {
	execution := objectValue(cell["execution"])
	if textValue(execution["authorityId"]) == "operation:for-each" {
		outcome, profile, err := s.executeFold(cell, inputValue, executionID, rootID, scenarioRoot)
		if err != nil {
			return dispatchPrepared{}, err
		}
		return dispatchPrepared{cell: cell, executionID: executionID, profile: profile, input: inputValue, immediate: &outcome}, nil
	}
	slot := textValue(execution["providerSlotId"])
	if slot == "" && textValue(execution["kind"]) == "junction" {
		variant := variantOf(inputValue, cell)
		if textValue(execution["authorityId"]) == "junction:boolean-selection.v1" {
			variant = boolVariant(graphTruthy(inputValue))
		}
		outcome := GraphProviderOutcome{OutcomeValue: inputValue, OutcomeVariant: variant, Disposition: "completed"}
		return dispatchPrepared{cell: cell, executionID: executionID, input: inputValue, immediate: &outcome}, nil
	}
	binding := s.bindings[slot]
	if textValue(cell["altitude"]) == "physical" {
		if observational, _ := execution["observational"].(bool); observational {
			if slot != "" && binding == nil {
				return dispatchPrepared{}, fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: '%s'.", slot)
			}
			outcome := GraphProviderOutcome{OutcomeValue: inputValue, OutcomeVariant: variantOf(inputValue, cell), Disposition: "completed"}
			return dispatchPrepared{cell: cell, executionID: executionID, input: inputValue, immediate: &outcome}, nil
		}
	}
	if binding == nil {
		return dispatchPrepared{}, fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: '%s'.", slot)
	}
	profile := textValue(binding["providerProfileId"])
	provider := s.providers[profile]
	if provider == nil {
		return dispatchPrepared{}, fmt.Errorf("PROVIDER_BINDING_DIVERGENCE: '%s'.", profile)
	}
	if textValue(cell["altitude"]) == "provider" {
		invocation.portInputByProviderActivation[executionID] = inputValue
	}
	providerInput := inputValue
	if textValue(cell["altitude"]) == "physical" && providerActivationKey != "" {
		if portInput, present := invocation.portInputByProviderActivation[providerActivationKey]; present {
			providerInput = portInput
		}
	}
	context := GraphExecutionContext{
		GraphID: textValue(s.graph["graphId"]), CellID: textValue(cell["cellId"]), CellExecutionID: executionID,
		RootExecutionID: rootID, RootInput: scenarioRoot, AuthorityID: textValue(execution["authorityId"]),
		ProviderProfile: profile, Configuration: objectValue(execution["configuration"]),
		PrimitiveProfile: textValue(execution["primitiveProfileId"]), CellAltitude: textValue(cell["altitude"]),
		EffectSink: s.effectSink, IterationID: iterationID,
		DecompositionInput: decompositionInput, Context: ctx,
	}
	return dispatchPrepared{cell: cell, executionID: executionID, profile: profile, input: providerInput, provider: provider, context: context}, nil
}

// invokeDispatchProvider runs one owned operation. It is the only provider
// call in the concurrent path and never touches graph state; a refused cell
// becomes a failed outcome and the declared graph owns the failure edge.
func (s *SemanticExecutionGraphScheduler) invokeDispatchProvider(pending dispatchPending) (outcome GraphProviderOutcome) {
	defer func() {
		if recovered := recover(); recovered != nil {
			outcome = GraphProviderOutcome{
				OutcomeValue:   map[string]any{"code": "CELL_EXECUTION_FAILED", "message": fmt.Sprint(recovered)},
				OutcomeVariant: "FAILURE", Disposition: "failed",
			}
		}
	}()
	prepared := pending.prepared
	if prepared.provider == nil {
		return GraphProviderOutcome{}
	}
	raw, err := prepared.provider(prepared.input, prepared.context)
	if err != nil {
		return GraphProviderOutcome{
			OutcomeValue:   map[string]any{"code": "CELL_EXECUTION_FAILED", "message": err.Error()},
			OutcomeVariant: "FAILURE", Disposition: "failed",
		}
	}
	if raw.OutcomeVariant == "" {
		raw.OutcomeVariant = variantOf(raw.OutcomeValue, prepared.cell)
	}
	if raw.Disposition == "" {
		raw.Disposition = "completed"
	}
	return raw
}

// startPlannedDispatchOperations builds the eligible descriptors in each
// group's declared edge order and starts exactly what the shared
// plan-dispatch returns.
func (s *SemanticExecutionGraphScheduler) startPlannedDispatchOperations(
	invocation *dispatchInvocation,
	authorities []map[string]any,
	admissions map[string]map[string]any,
	effectCeiling int,
	completions chan<- graphCompletion,
) error {
	// A pending operation whose leg already holds its branch scope is a
	// descendant of a running leg: the slot is already charged, so it starts
	// directly under the invocation-wide effect ceiling and never competes
	// for another branch permit.
	for index := 0; index < len(invocation.pending) && len(invocation.inFlight) < effectCeiling; {
		pending := invocation.pending[index]
		scopeKey := dispatchBranchScopeKey(pending.token)
		if scopeKey == "" || !invocation.heldBranchScopes[scopeKey] {
			index++
			continue
		}
		invocation.pending = append(invocation.pending[:index], invocation.pending[index+1:]...)
		s.startDispatchPending(invocation, pending, completions)
	}
	for _, authority := range authorities {
		authorityID := textValue(authority["dispatchAuthorityId"])
		// One descriptor per leg that does not yet hold its scope: the leg's
		// first pending operation is its entry into the plan. The declared
		// order stays causal: activation order, then branch ordinal.
		byScope := map[string]dispatchPending{}
		scopeOrder := []string{}
		for _, item := range invocation.pending {
			if item.authorityID != authorityID {
				continue
			}
			scopeKey := dispatchBranchScopeKey(item.token)
			if scopeKey != "" && invocation.heldBranchScopes[scopeKey] {
				continue
			}
			key := scopeKey
			if key == "" {
				key = "occurrence:" + item.prepared.executionID
			}
			existing, present := byScope[key]
			if !present {
				scopeOrder = append(scopeOrder, key)
			}
			if !present || item.startSequence < existing.startSequence {
				byScope[key] = item
			}
		}
		if len(byScope) == 0 {
			continue
		}
		ready := make([]dispatchPending, 0, len(byScope))
		for _, key := range scopeOrder {
			ready = append(ready, byScope[key])
		}
		sort.SliceStable(ready, func(i, j int) bool {
			if ready[i].token.activationOrder != ready[j].token.activationOrder {
				return ready[i].token.activationOrder < ready[j].token.activationOrder
			}
			return ready[i].token.branchOrdinal < ready[j].token.branchOrdinal
		})
		descriptors := make([]any, 0, len(ready))
		for _, item := range ready {
			descriptors = append(descriptors, map[string]any{
				"branchId":     item.token.cellID,
				"activationId": item.token.broadcastActivationKey,
				"occurrenceId": item.prepared.executionID,
			})
		}
		activeCount := invocation.activeBranchScopes[authorityID]
		admitted := admissions[authorityID]
		if admitted == nil {
			return fmt.Errorf("GRAPH_DISPATCH_AUTHORITY_NOT_ADMITTED: '%s'.", authorityID)
		}
		plan, err := (GraphDispatchPolicy{}).Plan(
			authority, descriptors, activeCount, intValue(admitted["capacity"])-activeCount,
			effectCeiling-len(invocation.inFlight), false, false,
		)
		if err != nil {
			return err
		}
		byOccurrence := map[string]dispatchPending{}
		for _, item := range ready {
			byOccurrence[item.prepared.executionID] = item
		}
		for _, descriptor := range objectSlice(plan["start"]) {
			occurrenceID := textValue(descriptor["occurrenceId"])
			planned, present := byOccurrence[occurrenceID]
			if !present {
				return fmt.Errorf("GRAPH_DISPATCH_PLAN_DESCRIPTOR_DIVERGENCE: '%s'.", occurrenceID)
			}
			delete(byOccurrence, occurrenceID)
			if err := removeDispatchPending(invocation, planned); err != nil {
				return err
			}
			s.startDispatchPending(invocation, planned, completions)
		}
	}
	// Ordinary (non-broadcast) cells have no dispatch authority to plan
	// against; the invocation-wide admitted effect ceiling still bounds them.
	for index := 0; index < len(invocation.pending) && len(invocation.inFlight) < effectCeiling; {
		if invocation.pending[index].authorityID != "" {
			index++
			continue
		}
		pending := invocation.pending[index]
		invocation.pending = append(invocation.pending[:index], invocation.pending[index+1:]...)
		s.startDispatchPending(invocation, pending, completions)
	}
	return nil
}

func removeDispatchPending(invocation *dispatchInvocation, pending dispatchPending) error {
	for index, item := range invocation.pending {
		if item.prepared.executionID == pending.prepared.executionID && item.startSequence == pending.startSequence {
			invocation.pending = append(invocation.pending[:index], invocation.pending[index+1:]...)
			return nil
		}
	}
	return fmt.Errorf("GRAPH_DISPATCH_PENDING_DIVERGENCE: '%s'.", pending.prepared.executionID)
}

// startDispatchPending owns one goroutine and one completion send. The first
// start inside a leg admits and charges its branch scope; every later
// descendant start in the same leg rides the held slot.
func (s *SemanticExecutionGraphScheduler) startDispatchPending(invocation *dispatchInvocation, pending dispatchPending, completions chan<- graphCompletion) {
	scopeKey := dispatchBranchScopeKey(pending.token)
	if pending.authorityID != "" && scopeKey != "" && !invocation.heldBranchScopes[scopeKey] {
		invocation.heldBranchScopes[scopeKey] = true
		invocation.activeBranchScopes[pending.authorityID]++
	}
	invocation.inFlight = append(invocation.inFlight, pending)
	go func() {
		outcome := s.invokeDispatchProvider(pending)
		completions <- graphCompletion{start: pending, outcome: outcome}
	}()
}

// awaitDispatchCompletion receives one owned completion and commits it on the
// coordinator.
func (s *SemanticExecutionGraphScheduler) awaitDispatchCompletion(invocation *dispatchInvocation, rootID string, completions <-chan graphCompletion) error {
	completion := <-completions
	if err := removeDispatchInFlight(invocation, completion.start); err != nil {
		return err
	}
	pending := completion.start
	return s.commitDispatchCell(invocation, pending.token, pending.prepared.cell, pending.prepared.executionID, rootID, completion.outcome, pending.prepared.profile)
}

func removeDispatchInFlight(invocation *dispatchInvocation, started dispatchPending) error {
	for index, item := range invocation.inFlight {
		if item.prepared.executionID == started.prepared.executionID && item.startSequence == started.startSequence {
			invocation.inFlight = append(invocation.inFlight[:index], invocation.inFlight[index+1:]...)
			return nil
		}
	}
	return fmt.Errorf("GRAPH_DISPATCH_COMPLETION_DIVERGENCE: '%s'.", started.prepared.executionID)
}

// drainDispatchCompletions joins every started worker before the invocation
// returns. Completion sends stay consumable during cancellation and cleanup.
func (s *SemanticExecutionGraphScheduler) drainDispatchCompletions(invocation *dispatchInvocation, completions <-chan graphCompletion) {
	for len(invocation.inFlight) > 0 {
		completion := <-completions
		for index, item := range invocation.inFlight {
			if item.prepared.executionID == completion.start.prepared.executionID && item.startSequence == completion.start.startSequence {
				invocation.inFlight = append(invocation.inFlight[:index], invocation.inFlight[index+1:]...)
				break
			}
		}
	}
}

// commitDispatchCell is post-provider work for graph-v2, committed only on the
// coordinator: outcome admission, variant, testimony, edge selection/routing,
// join reduction and downstream enqueue.
func (s *SemanticExecutionGraphScheduler) commitDispatchCell(
	invocation *dispatchInvocation,
	token dispatchToken,
	cell map[string]any,
	executionID, rootID string,
	completed GraphProviderOutcome,
	profile string,
) error {
	if completed.OutcomeVariant == "" {
		completed.OutcomeVariant = variantOf(completed.OutcomeValue, cell)
	}
	if completed.Disposition == "" {
		completed.Disposition = "completed"
	}
	if !s.admit(textValue(objectValue(cell["outcome"])["contractId"]), completed.OutcomeValue, "outcome", token.cellID) && completed.Disposition == "completed" {
		completed = GraphProviderOutcome{OutcomeValue: completed.OutcomeValue, OutcomeVariant: "OUTCOME_REJECTED", Disposition: "rejected"}
	}
	if textValue(cell["altitude"]) == "provider" && token.parentExecutionID != "" {
		s.providerOutcomeByParentExecution[token.parentExecutionID] = completed
	}
	selected, err := s.selectEdges(token.cellID, completed.OutcomeVariant, completed.Disposition, invocation.recurrenceCounts, invocation.recurrenceLimits)
	if err != nil {
		return err
	}
	s.recordDispatchCellTestimony(invocation, token, cell, executionID, rootID, completed, selected, profile)
	if len(selected) == 0 {
		copy := completed
		invocation.terminal = &copy
		return nil
	}
	type broadcastActivation struct {
		key         string
		authorityID string
		order       int64
	}
	activations := map[string]broadcastActivation{}
	for _, edge := range selected {
		edgeIterationID := token.iterationID
		if textValue(edge["kind"]) == "recurrence" {
			edgeIterationID = fmt.Sprintf("iteration:%s:%d", textValue(edge["recurrenceAuthorityId"]), invocation.recurrenceCounts[textValue(edge["recurrenceAuthorityId"])])
		}
		if slotID := textValue(edge["joinSlotId"]); slotID != "" {
			if err := s.commitDispatchJoinEdge(invocation, token, edge, slotID, completed, executionID, edgeIterationID); err != nil {
				return err
			}
			continue
		}
		edgeInput := completed.OutcomeValue
		if bindingAuthorityID := textValue(edge["bindingAuthorityId"]); bindingAuthorityID != "" {
			if s.projectBinding == nil {
				return fmt.Errorf("UNDECLARED_EDGE_BINDING_MECHANIC: '%s'.", bindingAuthorityID)
			}
			projected, projectErr := s.projectBinding(bindingAuthorityID, completed.OutcomeValue, GraphBindingContext{
				Edge: edge, SourceCell: cell, TargetCell: s.cells[textValue(objectValue(edge["to"])["cellId"])],
				RootExecutionID: rootID, SourceCellExecutionID: executionID,
			})
			if projectErr != nil {
				return projectErr
			}
			edgeInput = projected
		}
		s.recordDispatchEdgeTestimony(invocation, edge, executionID, "admitted", edgeIterationID, completed.OutcomeValue)
		destination := textValue(objectValue(edge["to"])["cellId"])
		destinationCell := s.cells[destination]
		iterationID := token.iterationID
		if textValue(edge["kind"]) == "recurrence" {
			iterationID = fmt.Sprintf("iteration:%s:%d", textValue(edge["recurrenceAuthorityId"]), invocation.recurrenceCounts[textValue(edge["recurrenceAuthorityId"])])
		}
		returnIterations := token.returnIterationIDs
		decompositionInputs := token.decompositionInputs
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
		// Descendant tokens (sequence and return paths inside a leg) keep the
		// token's branch scope identity until the leg settles; a declared
		// broadcast edge mints the next activation's identity.
		broadcastActivationKey := token.broadcastActivationKey
		dispatchAuthorityID := token.dispatchAuthorityID
		branchOrdinal := token.branchOrdinal
		activationOrder := token.activationOrder
		if groupID := textValue(edge["groupId"]); groupID != "" && textValue(s.groups[groupID]["kind"]) == "broadcast" {
			activation, present := activations[groupID]
			if !present {
				group := s.groups[groupID]
				ordinal := invocation.broadcastActivationOrdinals[groupID]
				invocation.broadcastActivationOrdinals[groupID] = ordinal + 1
				authorityID := textValue(group["dispatchAuthorityId"])
				activation = broadcastActivation{
					key: fmt.Sprintf("%s#%d", groupID, ordinal), authorityID: authorityID, order: invocation.nextActivationOrder,
				}
				invocation.nextActivationOrder++
				invocation.dispatchAuthorityByActivation[activation.key] = authorityID
				activations[groupID] = activation
			}
			broadcastActivationKey = activation.key
			dispatchAuthorityID = activation.authorityID
			branchOrdinal, err = broadcastBranchOrdinal(s.groups[groupID], textValue(edge["edgeId"]))
			if err != nil {
				return err
			}
			activationOrder = activation.order
		}
		next := dispatchToken{
			cellID:                 destination,
			input:                  edgeInput,
			parentExecutionID:      token.parentExecutionID,
			iterationID:            destinationIterationID,
			returnIterationIDs:     destinationReturnIterations,
			decompositionInputs:    destinationDecompositionInputs,
			broadcastActivationKey: broadcastActivationKey,
			dispatchAuthorityID:    dispatchAuthorityID,
			branchOrdinal:          branchOrdinal,
			activationOrder:        activationOrder,
		}
		if textValue(edge["kind"]) == "return" {
			next.resumeExecutionID = token.parentExecutionID
			if next.resumeExecutionID == "" {
				next.resumeExecutionID = fmt.Sprintf("%s:%s:1", rootID, destination)
			}
			if len(decompositionInputs) > 0 {
				next.enteringInput = decompositionInputs[len(decompositionInputs)-1]
				next.enteringInputRecorded = true
			}
			next.returnSourceCellID = token.cellID
		}
		if textValue(cell["altitude"]) == "provider" && destinationCell != nil && textValue(destinationCell["altitude"]) == "physical" {
			next.providerActivationKey = executionID
		}
		invocation.ready = append(invocation.ready, next)
	}
	return nil
}

// SettlementOutcomePayloadByteBound bounds a settled leg's outcome in its join
// settlement: the outcome travels under the settling cell's declared outcome
// contract, so the declared join can project the legs' outcomes; over the bound
// (compact UTF-8 JSON) only the payload's canonical digest and byte length
// travel (conformance/suites/graph-settlement-outcome-envelope.v1.json).
const SettlementOutcomePayloadByteBound = 16 * 1024

// SettlementOutcomeEnvelope is the settlement outcome envelope of a cell and a
// provider result envelope ({outcomeValue}), as decoded JSON in either object
// representation of the platform.
func SettlementOutcomeEnvelope(cell any, outcome any) (map[string]any, error) {
	declared, _ := hostDeepCopy(cell).(map[string]any)
	result, _ := hostDeepCopy(outcome).(map[string]any)
	return settlementOutcomeEnvelopeOf(declared, result["outcomeValue"]), nil
}

func settlementOutcomeEnvelopeOf(cell map[string]any, payload any) map[string]any {
	contractID := objectValue(cell["outcome"])["contractId"]
	byteLength := 0
	if payload != nil {
		var encoded bytes.Buffer
		encoder := json.NewEncoder(&encoded)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(payload); err == nil {
			byteLength = len(bytes.TrimSuffix(encoded.Bytes(), []byte("\n")))
		}
	}
	if byteLength > SettlementOutcomePayloadByteBound {
		digest, _ := graphDigest(payload)
		return map[string]any{"contractId": contractID, "payloadRef": map[string]any{"digest": digest, "byteLength": byteLength}}
	}
	return map[string]any{"contractId": contractID, "payload": hostDeepCopy(payload)}
}

// commitDispatchJoinEdge routes one terminal branch settlement through the
// shared reduce-completion entry; the adapter only supplies the fact and acts
// on the returned route.
func (s *SemanticExecutionGraphScheduler) commitDispatchJoinEdge(
	invocation *dispatchInvocation,
	token dispatchToken,
	edge map[string]any,
	slotID string,
	completed GraphProviderOutcome,
	executionID, iterationID string,
) error {
	joinGroupID := textValue(edge["groupId"])
	joinAuthority := s.groups[joinGroupID]
	if joinAuthority == nil {
		return fmt.Errorf("GRAPH_DISPATCH_JOIN_GROUP_MISSING: '%s'.", joinGroupID)
	}
	authorityID := token.dispatchAuthorityID
	if authorityID == "" && token.broadcastActivationKey != "" {
		authorityID = invocation.dispatchAuthorityByActivation[token.broadcastActivationKey]
	}
	if authorityID == "" {
		return fmt.Errorf("GRAPH_DISPATCH_JOIN_WITHOUT_AUTHORITY")
	}
	var dispatchAuthority map[string]any
	for _, candidate := range objectSlice(s.graph["dispatchAuthorities"]) {
		if textValue(candidate["dispatchAuthorityId"]) == authorityID {
			dispatchAuthority = candidate
			break
		}
	}
	if dispatchAuthority == nil {
		return fmt.Errorf("GRAPH_DISPATCH_AUTHORITY_NOT_ADMITTED: '%s'.", authorityID)
	}
	activationKey := token.broadcastActivationKey
	if activationKey == "" {
		activationKey = executionID
	}
	joinKey := joinGroupID + ":" + activationKey
	state := invocation.joinSettlementStates[joinKey]
	if state == nil {
		state = initialDispatchJoinState(joinAuthority)
	}
	completion := map[string]any{
		"occurrenceId": executionID, "branchId": slotID, "slotId": slotID,
		"disposition": completed.Disposition, "terminal": true, "afterCancellation": s.isCancelled(),
		"outcomeEnvelope": settlementOutcomeEnvelopeOf(s.cells[textValue(objectValue(edge["from"])["cellId"])], completed.OutcomeValue),
	}
	reduced, err := (GraphDispatchPolicy{}).Reduce(dispatchAuthority, joinAuthority, completion, state)
	if err != nil {
		return err
	}
	// The leg's settlement contribution has reached the convergence boundary,
	// so the leg releases its branch scope here. Link by the inherited branch
	// scope key (authority, activation, branch ordinal), never by cell id: a
	// decomposed leg's contributor is a descendant. The release is synchronous
	// inside this commit, so no new leg can be planned until the whole
	// contribution is recorded below.
	s.releaseDispatchBranchScope(invocation, token)
	if textValue(reduced["status"]) == "IGNORED" {
		return nil
	}
	reducedState, _ := reduced["state"].(map[string]any)
	invocation.joinSettlementStates[joinKey] = reducedState
	admission := "buffered"
	if textValue(reduced["status"]) == "SETTLED" {
		if join, ok := reduced["join"].(map[string]any); ok && textValue(join["status"]) == "ADMITTED" {
			admission = "admitted"
			// One join activation enqueues its declared join cell exactly
			// once, even when two settlements become complete in the same
			// reduction.
			if !invocation.enqueuedJoinActivations[joinKey] {
				invocation.enqueuedJoinActivations[joinKey] = true
				invocation.ready = append(invocation.ready, dispatchToken{
					cellID:                 textValue(join["joinCellId"]),
					input:                  join["settlements"],
					parentExecutionID:      token.parentExecutionID,
					iterationID:            token.iterationID,
					broadcastActivationKey: token.broadcastActivationKey,
				})
			}
		}
	}
	s.recordDispatchEdgeTestimony(invocation, edge, executionID, admission, iterationID, completed.OutcomeValue)
	return nil
}

func initialDispatchJoinState(joinAuthority map[string]any) map[string]any {
	settlements := map[string]any{}
	for _, slot := range stringSlice(joinAuthority["requiredSlotIds"]) {
		settlements[slot] = nil
	}
	return map[string]any{"settlements": settlements}
}

func broadcastBranchOrdinal(group map[string]any, edgeID string) (int, error) {
	for index, candidate := range stringSlice(group["edgeIds"]) {
		if candidate == edgeID {
			return index, nil
		}
	}
	return 0, fmt.Errorf("GRAPH_DISPATCH_BROADCAST_EDGE_UNDECLARED: '%s'.", edgeID)
}

// dispatchBranchScopeKey is the branch scope identity a token carries:
// authority, broadcast activation and declared branch ordinal.
func dispatchBranchScopeKey(token dispatchToken) string {
	if token.dispatchAuthorityID == "" {
		return ""
	}
	return fmt.Sprintf("%s|%s|%d", token.dispatchAuthorityID, token.broadcastActivationKey, token.branchOrdinal)
}

// releaseDispatchBranchScope releases the leg's slot once its settlement
// contribution has committed. Idempotent: duplicate settlements and
// already-released scopes commit nothing further.
func (s *SemanticExecutionGraphScheduler) releaseDispatchBranchScope(invocation *dispatchInvocation, token dispatchToken) {
	scopeKey := dispatchBranchScopeKey(token)
	if scopeKey == "" || !invocation.heldBranchScopes[scopeKey] {
		return
	}
	delete(invocation.heldBranchScopes, scopeKey)
	if token.dispatchAuthorityID != "" {
		invocation.activeBranchScopes[token.dispatchAuthorityID]--
	}
}

func (s *SemanticExecutionGraphScheduler) recordDispatchCellTestimony(
	invocation *dispatchInvocation,
	token dispatchToken,
	cell map[string]any,
	executionID, rootID string,
	completed GraphProviderOutcome,
	selected []map[string]any,
	profile string,
) {
	execution := objectValue(cell["execution"])
	inputDigest, _ := graphDigest(token.input)
	outcomeDigest, _ := graphDigest(completed.OutcomeValue)
	testimony := map[string]any{
		"testimonyType": "cell-execution-testimony.v1", "graphId": textValue(s.graph["graphId"]),
		"canonicalGraphDigest": invocation.canonicalDigest, "realizedGraphDigest": invocation.realizedDigest,
		"cellId": cell["cellId"], "cellAltitude": cell["altitude"], "cellExecutionId": executionID,
		"rootExecutionId": rootID, "parentCellExecutionId": nullIfEmpty(token.parentExecutionID),
		"occurrenceId": executionID, "inputContractId": objectValue(cell["input"])["contractId"],
		"inputDigest": inputDigest, "executionAuthorityId": execution["authorityId"], "authorityDigest": execution["authorityDigest"],
		"outcomeContractId": objectValue(cell["outcome"])["contractId"], "outcomeDigest": outcomeDigest,
		"outcomeVariant": completed.OutcomeVariant, "disposition": completed.Disposition,
		"selectedEdgeIds": selectedEdgeIDs(selected), "logicalOrder": invocation.logicalOrder,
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
	if binding := s.bindings[textValue(objectValue(cell["execution"])["providerSlotId"])]; binding != nil {
		// The binding of the cell's provider slot names its profile and digest,
		// as the graph-v1 loop and every target's testimony do.
		testimony["providerProfileId"] = binding["providerProfileId"]
		testimony["providerProfileDigest"] = binding["providerProfileDigest"]
	} else if profile != "" {
		testimony["providerProfileId"] = profile
	}
	invocation.cellTestimony = append(invocation.cellTestimony, testimony)
	invocation.logicalOrder++
	if s.options.OnTestimony != nil {
		s.options.OnTestimony(testimony)
	}
}

func (s *SemanticExecutionGraphScheduler) recordDispatchEdgeTestimony(
	invocation *dispatchInvocation,
	edge map[string]any,
	sourceExecutionID, admission, iterationID string,
	sourceOutcome any,
) {
	target := s.cells[textValue(objectValue(edge["to"])["cellId"])]
	sourceOutcomeDigest, _ := graphDigest(sourceOutcome)
	testimony := map[string]any{
		"testimonyType": "edge-execution-testimony.v1", "graphId": textValue(s.graph["graphId"]),
		"canonicalGraphDigest": invocation.canonicalDigest, "edgeId": edge["edgeId"], "edgeAuthorityDigest": edge["authorityDigest"],
		"sourceCellExecutionId": sourceExecutionID, "sourceOutcomeDigest": sourceOutcomeDigest,
		"destinationCellId": objectValue(edge["to"])["cellId"], "destinationPortId": objectValue(edge["to"])["portId"],
		"admissionDisposition": admission, "logicalOrder": invocation.logicalOrder,
	}
	targetSemanticAddress := textValue(target["semanticAddress"])
	if targetSemanticAddress != "" {
		testimony["semanticAddress"] = targetSemanticAddress
		testimony["display"] = displayEntry(admissionDisplayStatus(admission), targetSemanticAddress, admission)
	}
	if groupID := textValue(edge["groupId"]); groupID != "" {
		testimony["groupId"] = edge["groupId"]
	}
	if iterationID != "" {
		testimony["iterationId"] = iterationID
	}
	invocation.edgeTestimony = append(invocation.edgeTestimony, testimony)
	invocation.logicalOrder++
	if s.options.OnTestimony != nil {
		s.options.OnTestimony(testimony)
	}
}

func (s *SemanticExecutionGraphScheduler) dispatchResult(invocation *dispatchInvocation, disposition string, outcome any, variant string) map[string]any {
	return map[string]any{
		"disposition": disposition, "outcome": outcome, "outcomeVariant": variant,
		"cellTestimony": invocation.cellTestimony, "edgeTestimony": invocation.edgeTestimony,
		"observedPathDigest": observedPathDigest(invocation.cellTestimony, invocation.edgeTestimony),
	}
}

func (s *SemanticExecutionGraphScheduler) isCancelled() bool {
	return s.cancelled != nil && s.cancelled()
}

func dispatchAdmissionsByID(admission map[string]any) map[string]map[string]any {
	result := map[string]map[string]any{}
	for _, item := range objectSlice(admission["admissions"]) {
		result[textValue(item["dispatchAuthorityId"])] = item
	}
	return result
}

func dispatchEffectCeiling(admissions map[string]map[string]any, graph map[string]any) int {
	ceiling := 0
	for _, admitted := range admissions {
		permits := intValue(admitted["effectPermits"])
		if permits > 0 && (ceiling == 0 || permits < ceiling) {
			ceiling = permits
		}
	}
	if ceiling > 0 {
		return ceiling
	}
	if budget := objectValue(graph["executionBudget"]); budget != nil {
		if ceiling = intValue(budget["maximumInFlightEffects"]); ceiling > 0 {
			return ceiling
		}
	}
	return hostMaximumInFlightEffects
}

func (s *SemanticExecutionGraphScheduler) dispatchDeadline(graph map[string]any) float64 {
	if budget := objectValue(graph["executionBudget"]); budget != nil {
		if deadlineMs, present := graphInteger(budget["deadlineMs"]); present {
			return s.monotonic() + float64(deadlineMs)
		}
	}
	return math.Inf(1)
}
