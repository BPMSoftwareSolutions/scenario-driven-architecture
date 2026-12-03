// Command bridge is the go target's conformance bridge: a resolver body. It
// reads conformance-bridge-request.v1 lines on stdin, resolves each operation
// from the target's conformance bindings, invokes it, and answers
// conformance-bridge-answer.v1 lines on stdout. It holds no comparison, no
// schema knowledge, no suite and no operation identity.
//
// Go cannot load a function by name at run time, so the functions a binding may
// name are registered in exports, keyed "<providerModule>.<providerExport>", as
// the go mechanic registry does. Registration names a function (or a constant,
// which a binding reads) and nothing more: which operation it serves and how it
// is called are the bindings' data, and every call, including a method of a
// created instance, is made generically by reflection. The standard-library
// functions registered beside the kernel's let suites exercise the bridge
// protocol where no kernel entry takes the collaborator yet.
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

var exports = map[string]any{
	"platform.TransformInScope":                              platform.TransformInScope,
	"platform.NewTransformationProgram":                      platform.NewTransformationProgram,
	"platform.LoadTransformationProgram":                     platform.LoadTransformationProgram,
	"platform.CompileSemanticExecutionGraph":                 platform.CompileSemanticExecutionGraph,
	"platform.ExecuteScenario":                               platform.ExecuteScenario,
	"platform.ExecuteGeneratedScenario":                      platform.ExecuteGeneratedScenario,
	"io.Copy":                                                io.Copy,
	"os.ReadFile":                                            os.ReadFile,
	"regexp.MustCompile":                                     regexp.MustCompile,
	"strings.FieldsFunc":                                     strings.FieldsFunc,
	"strings.Map":                                            strings.Map,
	"platform.BuildSemanticExecutionGraphOverlay":            platform.BuildSemanticExecutionGraphOverlay,
	"platform.GraphDispatchPolicy.Admit":                     platform.GraphDispatchPolicy{}.Admit,
	"platform.ExecuteSemanticExecutionGraphPlan":             platform.ExecuteSemanticExecutionGraphPlan,
	"platform.ExecuteSemanticExecutionGraphThrough":          platform.ExecuteSemanticExecutionGraphThrough,
	"platform.NewSemanticExecutionGraphSchedulerWithOptions": platform.NewSemanticExecutionGraphSchedulerWithOptions,
	"platform.NewGraphConsumerHost":                          platform.NewGraphConsumerHost,
	"bytes.NewBufferString":                                  bytes.NewBufferString,
	"math.Pi":                                                math.Pi,
	"platform.CreateMechanicProvider":                        platform.CreateMechanicProvider,
	"platform.NewSemanticContractCatalogAdmission":           platform.NewSemanticContractCatalogAdmission,
	"platform.LoadMemoryScenarioDocument":                    platform.LoadMemoryScenarioDocument,
	"platform.SettlementOutcomeEnvelope":                     platform.SettlementOutcomeEnvelope,
}

var root = os.Getenv("SDA_CONFORMANCE_ROOT")

// A gated step opens the next declared gate once it has been idle this long; a
// hold waits at most holdBound, and an abandoned call gets abandonWait to unwind.
const (
	quietInterval = 100 * time.Millisecond
	pollInterval  = 5 * time.Millisecond
	abandonWait   = 5 * time.Second
	holdBound     = 30 * time.Second
)

type nestedCall struct {
	ProviderModule string     `json:"providerModule"`
	ProviderExport string     `json:"providerExport"`
	Arguments      []argument `json:"arguments"`
}

type stubDeclaration struct {
	ID      string                     `json:"id"`
	Answers json.RawMessage            `json:"answers"`
	Members map[string]json.RawMessage `json:"members"`
}

type observerDeclaration struct {
	ID      string   `json:"id"`
	Members []string `json:"members"`
}

type streamDeclaration struct {
	In  json.RawMessage `json:"in"`
	Out string          `json:"out"`
}

type clockDeclaration struct {
	ID       string          `json:"id"`
	Instants json.RawMessage `json:"instants"`
	At       json.RawMessage `json:"at"`
	Step     json.RawMessage `json:"step"`
	Reads    string          `json:"reads"`
}

// selection names a member of the step's input or of the vector's configuration.
type selection struct {
	From string  `json:"from"`
	Path *string `json:"path"`
}

// typedDeclaration is a typed value declared as data: it becomes the native value of the
// parameter's own type through its JSON form, a member the value omits taking its zero value.
type typedDeclaration struct {
	value any
}

type argument struct {
	Declared     *selection                  `json:"declared"`
	Typed        *selection                  `json:"typed"`
	From         string                      `json:"from"`
	Path         *string                     `json:"path"`
	Literal      json.RawMessage             `json:"literal"`
	Encoding     string                      `json:"encoding"`
	Call         *nestedCall                 `json:"call"`
	Stub         *stubDeclaration            `json:"stub"`
	Stubs        map[string]*stubDeclaration `json:"stubs"`
	Object       map[string]argument         `json:"object"`
	Observer     *observerDeclaration        `json:"observer"`
	Stream       *streamDeclaration          `json:"stream"`
	Clock        *clockDeclaration           `json:"clock"`
	Cancellation json.RawMessage             `json:"cancellation"`
}

type initialize struct {
	Member    string     `json:"member"`
	Arguments []argument `json:"arguments"`
}

// memberDeclaration is a member a suite step names with invoke: the native
// member, what it is called on, and its arguments.
type memberDeclaration struct {
	ProviderModule string      `json:"providerModule"`
	ProviderExport string      `json:"providerExport"`
	Member         string      `json:"member"`
	Target         *argument   `json:"target"`
	Arguments      *[]argument `json:"arguments"`
}

type operation struct {
	ProviderProfileID    string                       `json:"providerProfileId"`
	EffectClassification string                       `json:"effectClassification"`
	ProviderModule       string                       `json:"providerModule"`
	ProviderExport       string                       `json:"providerExport"`
	Factory              bool                         `json:"factory"`
	Construct            bool                         `json:"construct"`
	Initialize           *initialize                  `json:"initialize"`
	Invoke               string                       `json:"invoke"`
	Members              map[string]memberDeclaration `json:"members"`
	Result               string                       `json:"result"`
	Arguments            *[]argument                  `json:"arguments"`
	FactoryArguments     *[]argument                  `json:"factoryArguments"`
}

type fault struct{ code, message string }

func (f *fault) Error() string { return f.message }

// stubRefusal is a declared stub collaborator's refusal; Code is the message's
// leading code, and Details and ExitCode what an object refusal declares.
type stubRefusal struct {
	Code     string
	Details  any
	ExitCode *int
	message  string
}

func (r *stubRefusal) Error() string { return r.message }

// collaboratorPanic carries a collaborator's refusal out of a function that has
// no error result, as a stubRefusal panic does.
type collaboratorPanic struct{ err error }

var stubCode = regexp.MustCompile(`^[A-Z][A-Z0-9_]*`)

func refusalOf(message string) *stubRefusal {
	return &stubRefusal{Code: stubCode.FindString(message), message: message}
}

// declaredRefusal is an answer's refusal: its message, or {message, details?, exitCode?}.
func declaredRefusal(declared any) *stubRefusal {
	object, ok := declared.(map[string]any)
	if !ok {
		message, _ := declared.(string)
		return refusalOf(message)
	}
	message, _ := object["message"].(string)
	refusal := refusalOf(message)
	if details, ok := object["details"]; ok {
		refusal.Details = generic(details)
	}
	if code, ok := object["exitCode"].(float64); ok {
		exit := int(code)
		refusal.ExitCode = &exit
	}
	return refusal
}

// clockState is a declared clock: its instants or at plus step, its readings so
// far and what stubs advanced it by, in milliseconds.
type clockState struct {
	instants []any
	at       any
	step     float64
	reads    string
	readings int
	advanced float64
}

// collaborator is a declared stub, observer, captured out stream or clock of a step or an instance.
type collaborator struct {
	kind     string
	id       string
	answers  []any
	members  bool
	count    int
	received []any
	text     *string
	written  *bytes.Buffer
	taken    int
	clock    *clockState
	// A map of stubs by key: each value becomes a function of the map's value type.
	stubs map[string]*collaborator
	// An options bag: its members' values, set on the fields of the parameter's struct type.
	fields map[string]any
}

// gateState is the gates of the step being answered.
type gateState struct {
	open      map[string]bool
	waiters   map[string][]chan struct{}
	held      []string
	order     []string
	last      time.Time
	abandoned bool
}

// The bridge's shared state, guarded by mu: every stub call, observer emission
// and gate opening since the last answer (sequence), the gates of the gated
// step, a fault a collaborator raised inside the provider, the cancellation
// tokens waiting for a gate, the native results steps kept, and the step being
// answered (its request, operation and own collaborators).
var (
	mu            sync.Mutex
	sequence      []string
	gates         *gateState
	stepFault     *fault
	gateListeners = map[string][]func(){}
	keptValues    = map[string]map[string]any{}
	// createdInstances is the vectors' created instances, for an argument from instance.
	createdInstances map[string]reflect.Value
	current          struct {
		request       any
		owner         operation
		collaborators *[]*collaborator
		lasting       []*collaborator
	}
)

var leadingCode = regexp.MustCompile(`^([A-Z][A-Z0-9_]*[A-Z0-9])(?:[^a-z]|$)`)

func main() {
	data, err := os.ReadFile(os.Getenv("SDA_CONFORMANCE_BINDINGS"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	var bindings struct {
		Operations []operation `json:"operations"`
	}
	if err := json.Unmarshal(data, &bindings); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	operations := map[string]operation{}
	for _, declared := range bindings.Operations {
		operations[declared.ProviderProfileID] = declared
	}
	state := &bridgeState{operations: operations, instances: map[string]reflect.Value{}, instanceCollaborators: map[string][]*collaborator{}}
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 1024*1024), 256*1024*1024)
	writer := bufio.NewWriter(os.Stdout)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.TrimSpace(line) == "" {
			continue
		}
		encoded, err := json.Marshal(state.answer(line))
		if err != nil {
			encoded, _ = json.Marshal(report(1, "fault", "VALUE_NOT_JSON", err.Error()))
		}
		writer.Write(encoded)
		writer.WriteByte('\n')
		writer.Flush()
	}
}

type bridgeState struct {
	operations map[string]operation
	instances  map[string]reflect.Value
	// The collaborators that live as long as an instance (declared in its factory or initialize arguments).
	instanceCollaborators map[string][]*collaborator
}

func report(requestID int64, kind, code, message string) map[string]any {
	return map[string]any{"requestId": requestID, kind: map[string]any{"code": code, "message": message}}
}

// refusalReport is a refusal: its code and message, and the details and exit
// code it carries in exported fields Details and ExitCode.
func refusalReport(requestID int64, err error) map[string]any {
	detail := map[string]any{"code": codeOf(err), "message": err.Error()}
	target := reflect.ValueOf(err)
	for target.IsValid() && (target.Kind() == reflect.Pointer || target.Kind() == reflect.Interface) && !target.IsNil() {
		target = target.Elem()
	}
	if target.IsValid() && target.Kind() == reflect.Struct {
		if details := target.FieldByName("Details"); details.IsValid() && details.CanInterface() && !nilish(details) {
			detail["details"] = generic(details.Interface())
		}
		if exit := target.FieldByName("ExitCode"); exit.IsValid() {
			for exit.Kind() == reflect.Pointer && !exit.IsNil() {
				exit = exit.Elem()
			}
			if exit.Kind() >= reflect.Int && exit.Kind() <= reflect.Int64 {
				detail["exitCode"] = exit.Int()
			}
		}
	}
	return map[string]any{"requestId": requestID, "refusal": detail}
}

func nilish(value reflect.Value) bool {
	switch value.Kind() {
	case reflect.Pointer, reflect.Interface, reflect.Map, reflect.Slice, reflect.Func, reflect.Chan:
		return value.IsNil()
	}
	return false
}

// drained adds what the step's collaborators received while it was answered: calls of
// its stubs, emissions of its observers, the order of both, and the text of its out
// streams; nothing for a kind the step does not have.
func drained(answer map[string]any, collaborators []*collaborator) map[string]any {
	mu.Lock()
	defer mu.Unlock()
	order := append([]string{}, sequence...)
	sequence = nil
	received := func(kind string) map[string]any {
		var byID map[string]any
		for _, declared := range collaborators {
			if declared.kind != kind {
				continue
			}
			if byID == nil {
				byID = map[string]any{}
			}
			if len(declared.received) == 0 {
				continue
			}
			list, _ := byID[declared.id].([]any)
			byID[declared.id] = append(list, declared.received...)
			declared.received = nil
		}
		return byID
	}
	calls := received("stub")
	observed := received("observer")
	if calls != nil {
		answer["calls"] = calls
	}
	if observed != nil {
		answer["observed"] = observed
	}
	if calls != nil || observed != nil {
		answer["sequence"] = order
	}
	var texts map[string]any
	for _, declared := range collaborators {
		if declared.kind != "stream" {
			continue
		}
		if texts == nil {
			texts = map[string]any{}
		}
		if declared.written == nil {
			continue
		}
		text := declared.written.String()
		if len(text) > declared.taken {
			before, _ := texts[declared.id].(string)
			texts[declared.id] = before + text[declared.taken:]
			declared.taken = len(text)
		}
	}
	if texts != nil {
		answer["streams"] = texts
	}
	return answer
}

func (state *bridgeState) answer(line string) map[string]any {
	createdInstances = state.instances
	request, err := platform.DecodeJSON([]byte(line))
	if err != nil {
		return report(1, "fault", "REQUEST_NOT_JSON", err.Error())
	}
	number, _ := platform.DecodedField(request, "requestId").(float64)
	requestID := int64(number)
	if release, ok := platform.DecodedField(request, "release").(string); ok {
		mu.Lock()
		delete(state.instances, release)
		delete(state.instanceCollaborators, release)
		delete(keptValues, release)
		mu.Unlock()
		return map[string]any{"requestId": requestID, "released": true}
	}
	instance, _ := platform.DecodedField(request, "instance").(string)
	operationID, _ := platform.DecodedField(request, "operation").(string)
	collaborators := []*collaborator{}
	mu.Lock()
	stepFault = nil
	current.request = request
	current.owner = state.operations[operationID]
	current.collaborators = &collaborators
	mu.Unlock()
	var value any
	if order, gated := gatesOf(request); gated {
		value, err = state.gated(request, order, &collaborators)
	} else {
		value, err = state.invoke(request, &collaborators)
	}
	mu.Lock()
	every := append(append([]*collaborator{}, state.instanceCollaborators[instance]...), collaborators...)
	inside := stepFault
	mu.Unlock()
	faulted := func(code, message string) map[string]any {
		mu.Lock()
		sequence = nil
		mu.Unlock()
		return report(requestID, "fault", code, message)
	}
	if inside != nil {
		return faulted(inside.code, inside.message)
	}
	var declared *fault
	if errors.As(err, &declared) {
		return faulted(declared.code, declared.message)
	}
	if err != nil {
		return drained(refusalReport(requestID, err), every)
	}
	keep, kept := platform.DecodedField(request, "keep").(string)
	if kept {
		mu.Lock()
		if keptValues[instance] == nil {
			keptValues[instance] = map[string]any{}
		}
		keptValues[instance][keep] = value
		mu.Unlock()
	}
	value, err = decoded(state.operations[operationID], value)
	if errors.As(err, &declared) {
		return faulted(declared.code, declared.message)
	}
	if kept {
		value = keptForm(value)
	} else {
		value = jsonForm(value)
		if _, err := json.Marshal(value); err != nil {
			return faulted("VALUE_NOT_JSON", err.Error())
		}
	}
	return drained(map[string]any{"requestId": requestID, "value": value}, every)
}

// gatesOf is the step's declared gate order; a step that declares gates (even none) is gated.
func gatesOf(request any) ([]string, bool) {
	declared, ok := platform.DecodedField(request, "gates").([]any)
	if !ok {
		return nil, false
	}
	order := make([]string, 0, len(declared))
	for _, gate := range declared {
		if name, ok := gate.(string); ok {
			order = append(order, name)
		}
	}
	return order, true
}

// keptForm is a kept result's answer: its JSON form, or {"$native": true} when it has none.
func keptForm(value any) any {
	if value != nil {
		if kind := reflect.TypeOf(value).Kind(); kind == reflect.Func || kind == reflect.Chan {
			return map[string]any{"$native": true}
		}
	}
	form := jsonForm(value)
	if _, err := json.Marshal(form); err != nil {
		return map[string]any{"$native": true}
	}
	return form
}

// ---- gates ----

// activity marks the gated step busy; mu is held.
func activity() {
	if gates != nil {
		gates.last = time.Now()
	}
}

// openGateLocked opens a gate of the step and cancels the tokens waiting for it; mu is held.
func openGateLocked(name string) {
	for _, fire := range gateListeners[name] {
		fire()
	}
	delete(gateListeners, name)
	if gates == nil || gates.open[name] {
		return
	}
	gates.open[name] = true
	sequence = append(sequence, "release:"+name)
	gates.last = time.Now()
	for _, waiter := range gates.waiters[name] {
		close(waiter)
	}
	delete(gates.waiters, name)
}

// faultInside records a collaborator's fault, which the step answers, and is the
// refusal the collaborator raises so the provider unwinds.
func faultInside(code, message string) *stubRefusal {
	mu.Lock()
	if stepFault == nil {
		stepFault = &fault{code, message}
	}
	mu.Unlock()
	return refusalOf(code + ": " + message)
}

// holdAt blocks the calling goroutine until the gate opens, at most holdBound.
func holdAt(name string) error {
	mu.Lock()
	step := gates
	if step == nil {
		mu.Unlock()
		return faultInside("GATE_NOT_DECLARED", "a call holds at '"+name+"' in a step that declares no gates")
	}
	if step.open[name] {
		mu.Unlock()
		return nil
	}
	waiter := make(chan struct{})
	step.waiters[name] = append(step.waiters[name], waiter)
	step.held = append(step.held, name)
	step.last = time.Now()
	mu.Unlock()
	timer := time.NewTimer(holdBound)
	defer timer.Stop()
	expired := false
	select {
	case <-waiter:
	case <-timer.C:
		expired = true
	}
	mu.Lock()
	for index, held := range step.held {
		if held == name {
			step.held = append(step.held[:index], step.held[index+1:]...)
			break
		}
	}
	step.last = time.Now()
	abandoned := step.abandoned
	mu.Unlock()
	if expired {
		return faultInside("GATE_NEVER_RELEASED", "'"+name+"' was held past the bridge's bound")
	}
	if abandoned {
		return refusalOf("GATE_NEVER_RELEASED: '" + name + "'")
	}
	return nil
}

type invocation struct {
	value any
	err   error
}

// gated runs a gated step: the call runs in its own goroutine while this one opens
// the declared gates in order, each once the step is idle (the call has not
// settled, a call is held, and nothing happened for the quiet interval). Idle
// with the order exhausted and a call still held, the step faults GATE_NEVER_RELEASED.
func (state *bridgeState) gated(request any, order []string, collaborators *[]*collaborator) (any, error) {
	step := &gateState{open: map[string]bool{}, waiters: map[string][]chan struct{}{}, order: order, last: time.Now()}
	mu.Lock()
	gates = step
	mu.Unlock()
	done := make(chan invocation, 1)
	go func() {
		defer func() {
			if recovered := recover(); recovered != nil {
				done <- invocation{err: &fault{"PROVIDER_PANICKED", fmt.Sprint(recovered)}}
			}
		}()
		value, err := state.invoke(request, collaborators)
		done <- invocation{value, err}
	}()
	settled := func(result invocation) (any, error) {
		mu.Lock()
		gates = nil
		mu.Unlock()
		return result.value, result.err
	}
	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()
	for {
		select {
		case result := <-done:
			return settled(result)
		case <-ticker.C:
		}
		mu.Lock()
		if len(step.held) == 0 || time.Since(step.last) < quietInterval {
			mu.Unlock()
			continue
		}
		for len(step.order) > 0 && step.open[step.order[0]] {
			step.order = step.order[1:]
		}
		if len(step.order) > 0 {
			next := step.order[0]
			step.order = step.order[1:]
			openGateLocked(next)
			mu.Unlock()
			continue
		}
		if stepFault == nil {
			held := []string{}
			seen := map[string]bool{}
			for _, name := range step.held {
				if !seen[name] {
					seen[name] = true
					held = append(held, "'"+name+"'")
				}
			}
			stepFault = &fault{"GATE_NEVER_RELEASED", "held at " + strings.Join(held, ", ")}
		}
		step.abandoned = true
		for _, waiters := range step.waiters {
			for _, waiter := range waiters {
				close(waiter)
			}
		}
		step.waiters = map[string][]chan struct{}{}
		mu.Unlock()
		select {
		case result := <-done:
			return settled(result)
		case <-time.After(abandonWait):
			// An abandoned call that never unwinds is left behind: the step answers its fault.
			return settled(invocation{})
		}
	}
}

// ---- clocks ----

var durationPart = regexp.MustCompile(`(\d+(?:\.\d+)?)([HMS])`)

// milliseconds is a declared duration: milliseconds, or ISO 8601 PT…H…M…S.
func milliseconds(duration any) float64 {
	switch typed := duration.(type) {
	case float64:
		return typed
	case string:
		total := 0.0
		for _, part := range durationPart.FindAllStringSubmatch(typed, -1) {
			amount, _ := strconv.ParseFloat(part[1], 64)
			total += amount * map[string]float64{"H": 3_600_000, "M": 60_000, "S": 1000}[part[2]]
		}
		return total
	}
	return 0
}

// instantMilliseconds is a declared instant: a number of milliseconds, or an RFC 3339 instant's milliseconds since the epoch.
func instantMilliseconds(instant any) float64 {
	switch typed := instant.(type) {
	case float64:
		return typed
	case string:
		parsed, err := time.Parse(time.RFC3339Nano, typed)
		if err == nil {
			return float64(parsed.UnixNano()) / 1e6
		}
	}
	return 0
}

func clockOf(declared *clockDeclaration, request any) (*collaborator, error) {
	state := &clockState{reads: declared.Reads}
	if declared.Instants != nil {
		var instants any
		if err := json.Unmarshal(declared.Instants, &instants); err != nil {
			return nil, &fault{"CLOCK_NOT_DECLARED", err.Error()}
		}
		if selected, ok := instants.(map[string]any); ok {
			from, _ := selected["from"].(string)
			var path *string
			if text, ok := selected["path"].(string); ok {
				path = &text
			}
			instants = generic(selectFrom(request, from, path))
		}
		list, ok := instants.([]any)
		if !ok || len(list) == 0 {
			return nil, &fault{"CLOCK_NOT_DECLARED", "its instants select no list"}
		}
		state.instants = list
	} else {
		if err := json.Unmarshal(declared.At, &state.at); err != nil {
			return nil, &fault{"CLOCK_NOT_DECLARED", err.Error()}
		}
		if declared.Step != nil {
			var step any
			json.Unmarshal(declared.Step, &step)
			state.step = milliseconds(step)
		}
	}
	id := declared.ID
	if id == "" {
		id = "clock"
	}
	return &collaborator{kind: "clock", id: id, clock: state}, nil
}

// reading is the clock's next reading in milliseconds: the next instant (the last
// repeats), or at plus step per earlier reading, plus what stubs advanced it by.
func (declared *collaborator) reading() float64 {
	mu.Lock()
	clock := declared.clock
	reading := clock.readings
	clock.readings++
	advanced := clock.advanced
	mu.Unlock()
	if clock.instants != nil {
		index := reading
		if index >= len(clock.instants) {
			index = len(clock.instants) - 1
		}
		return instantMilliseconds(clock.instants[index]) + advanced
	}
	return instantMilliseconds(clock.at) + float64(reading)*clock.step + advanced
}

// first is the clock's first declared instant, which decides its default form.
func (clock *clockState) first() any {
	if clock.instants != nil {
		return clock.instants[0]
	}
	return clock.at
}

var (
	timeType     = reflect.TypeOf(time.Time{})
	durationType = reflect.TypeOf(time.Duration(0))
)

// clockFunc is the clock as a function of the parameter's func type, reading in
// the declared form, else the form its result type decides; a parameter that does
// not decide (any) takes func() float64 for numeric instants and func() string for text.
func clockFunc(declared *collaborator, parameter reflect.Type) (reflect.Value, bool) {
	signature := parameter
	if parameter.Kind() == reflect.Interface {
		switch {
		case declared.clock.reads == "instant":
			signature = reflect.TypeOf(func() time.Time { return time.Time{} })
		case declared.clock.reads == "text":
			signature = reflect.TypeOf(func() string { return "" })
		default:
			if _, numeric := declared.clock.first().(float64); numeric || declared.clock.reads != "" {
				signature = reflect.TypeOf(func() float64 { return 0 })
			} else {
				signature = reflect.TypeOf(func() string { return "" })
			}
		}
		if !signature.AssignableTo(parameter) {
			return reflect.Value{}, false
		}
	}
	if signature.Kind() != reflect.Func || signature.NumIn() != 0 || signature.NumOut() != 1 {
		return reflect.Value{}, false
	}
	out := signature.Out(0)
	form := declared.clock.reads
	switch {
	case out == timeType:
		form = "instant"
	case out == durationType:
		form = "duration"
	case out.Kind() == reflect.String:
		form = "text"
	case out.Kind() >= reflect.Int && out.Kind() <= reflect.Int64, out.Kind() == reflect.Float32, out.Kind() == reflect.Float64:
		if form == "" || form == "instant" || form == "text" {
			form = "milliseconds"
		}
	default:
		return reflect.Value{}, false
	}
	return reflect.MakeFunc(signature, func([]reflect.Value) []reflect.Value {
		now := declared.reading()
		result := reflect.New(out).Elem()
		switch form {
		case "instant":
			result.Set(reflect.ValueOf(time.Unix(0, int64(math.Round(now*1e6))).UTC()))
		case "text":
			result.SetString(time.Unix(0, int64(math.Round(now*1e6))).UTC().Format("2006-01-02T15:04:05.000Z"))
		case "duration":
			result.SetInt(int64(math.Round(now * 1e6)))
		default:
			number := now
			if form == "seconds" {
				number = now / 1000
			} else if form == "nanoseconds" || form == "timestamp" {
				number = now * 1e6
			}
			if out.Kind() == reflect.Float32 || out.Kind() == reflect.Float64 {
				result.SetFloat(number)
			} else {
				result.SetInt(int64(math.Round(number)))
			}
		}
		return []reflect.Value{result}
	}), true
}

// advanceClocks advances declared clocks of the step and its instance by id.
func advanceClocks(advance map[string]any) error {
	mu.Lock()
	every := append([]*collaborator{}, current.lasting...)
	if current.collaborators != nil {
		every = append(every, *current.collaborators...)
	}
	mu.Unlock()
	for id, by := range advance {
		var clock *collaborator
		for _, candidate := range every {
			if candidate.kind == "clock" && candidate.id == id {
				clock = candidate
			}
		}
		if clock == nil {
			return faultInside("CLOCK_NOT_DECLARED", "a stub advances the undeclared clock '"+id+"'")
		}
		mu.Lock()
		clock.clock.advanced += milliseconds(by)
		mu.Unlock()
	}
	return nil
}

// ---- cancellation ----

// cancellationOf is a context: already cancelled, never cancelled, or cancelled when a gate opens.
func cancellationOf(raw json.RawMessage) (context.Context, error) {
	var declared any
	if err := json.Unmarshal(raw, &declared); err != nil {
		return nil, &fault{"CANCELLATION_NOT_DECLARED", err.Error()}
	}
	switch typed := declared.(type) {
	case string:
		if typed == "cancelled" {
			cancelled, cancel := context.WithCancel(context.Background())
			cancel()
			return cancelled, nil
		}
		return context.Background(), nil
	case map[string]any:
		gate, _ := typed["gate"].(string)
		live, cancel := context.WithCancel(context.Background())
		mu.Lock()
		gateListeners[gate] = append(gateListeners[gate], cancel)
		mu.Unlock()
		return live, nil
	}
	return nil, &fault{"CANCELLATION_NOT_DECLARED", string(raw)}
}

func (state *bridgeState) invoke(request any, collaborators *[]*collaborator) (any, error) {
	operationID, _ := platform.DecodedField(request, "operation").(string)
	declared, ok := state.operations[operationID]
	if !ok {
		return nil, &fault{"OPERATION_NOT_BOUND", operationID}
	}
	if declared.Construct {
		return nil, &fault{"CONSTRUCT_NOT_EMBODIED", operationID + ": go has no constructors; bind the constructor function as a factory or a function"}
	}
	exported, ok := exports[declared.ProviderModule+"."+declared.ProviderExport]
	if !ok {
		return nil, &fault{"PROVIDER_NOT_RESOLVED", operationID + ": no registered export " + declared.ProviderModule + "." + declared.ProviderExport}
	}
	pure := declared.EffectClassification == "pure"
	callable := reflect.ValueOf(exported)
	if member, ok := platform.DecodedField(request, "invoke").(string); ok {
		return state.invokeMember(request, declared, callable, member, collaborators)
	}
	if declared.Factory {
		created, err := state.instanceOf(request, declared, callable)
		if err != nil {
			return nil, err
		}
		if declared.Invoke != "" {
			member, err := memberOf(created, declared.Invoke, operationID)
			if err != nil {
				return nil, err
			}
			callable = member
		} else if created.Kind() != reflect.Func {
			return nil, &fault{"FACTORY_RESULT_NOT_CALLABLE", operationID}
		} else {
			callable = created
		}
	}
	arguments, err := argumentsOf(declared.Arguments, request, "input", declared, collaborators)
	if err != nil {
		return nil, err
	}
	// A registered constant is read as its value.
	if callable.Kind() != reflect.Func {
		if len(arguments) > 0 {
			return nil, &fault{"MEMBER_NOT_CALLABLE", operationID + ": " + declared.ProviderExport}
		}
		return exported, nil
	}
	return call(callable, arguments, operationID, pure)
}

// instanceOf is the vector's instance, created by the factory with its declared
// arguments (and initialized) before its first step.
func (state *bridgeState) instanceOf(request any, declared operation, factory reflect.Value) (reflect.Value, error) {
	operationID := declared.ProviderProfileID
	pure := declared.EffectClassification == "pure"
	instance, _ := platform.DecodedField(request, "instance").(string)
	mu.Lock()
	created, ok := state.instances[instance]
	mu.Unlock()
	if ok {
		return created, nil
	}
	if factory.Kind() != reflect.Func {
		return reflect.Value{}, &fault{"MEMBER_NOT_CALLABLE", operationID + ": " + declared.ProviderExport}
	}
	lasting := []*collaborator{}
	keepLasting := func() {
		mu.Lock()
		state.instanceCollaborators[instance] = lasting
		current.lasting = lasting
		mu.Unlock()
	}
	factoryArguments, err := argumentsOf(declared.FactoryArguments, request, "configuration", declared, &lasting)
	keepLasting()
	if err != nil {
		return reflect.Value{}, err
	}
	result, err := call(factory, factoryArguments, operationID, pure)
	if err != nil {
		return reflect.Value{}, err
	}
	created = reflect.ValueOf(result)
	if declared.Initialize != nil {
		member, err := memberOf(created, declared.Initialize.Member, operationID)
		if err != nil {
			return reflect.Value{}, err
		}
		specs := declared.Initialize.Arguments
		initializeArguments, err := argumentsOf(&specs, request, "configuration", declared, &lasting)
		keepLasting()
		if err != nil {
			return reflect.Value{}, err
		}
		if _, err := call(member, initializeArguments, operationID, pure); err != nil {
			return reflect.Value{}, err
		}
	}
	mu.Lock()
	state.instances[instance] = created
	mu.Unlock()
	return created, nil
}

// invokeMember calls the member a step names: the binding's declared member on its
// target (a kept value, typically) with its arguments, else the instance's member
// of that name with the operation's arguments. A member that is not callable (an
// exported field) is read.
func (state *bridgeState) invokeMember(request any, declared operation, factory reflect.Value, name string, collaborators *[]*collaborator) (any, error) {
	operationID := declared.ProviderProfileID
	pure := declared.EffectClassification == "pure"
	memberDeclared, isDeclared := declared.Members[name]
	if declared.Factory {
		if _, err := state.instanceOf(request, declared, factory); err != nil {
			return nil, err
		}
	}
	// A member naming another export calls it with the member's arguments: the vector's
	// own action, not the provider's, so the purity rule does not hold it.
	if isDeclared && memberDeclared.ProviderExport != "" {
		module := memberDeclared.ProviderModule
		if module == "" {
			module = declared.ProviderModule
		}
		other, ok := exports[module+"."+memberDeclared.ProviderExport]
		if !ok {
			return nil, &fault{"PROVIDER_NOT_RESOLVED", operationID + ": no registered export " + module + "." + memberDeclared.ProviderExport}
		}
		specs := []argument{}
		if memberDeclared.Arguments != nil {
			specs = *memberDeclared.Arguments
		}
		values, err := argumentsOf(&specs, request, "", declared, collaborators)
		if err != nil {
			return nil, err
		}
		if reflect.TypeOf(other).Kind() != reflect.Func {
			if len(values) > 0 {
				return nil, &fault{"MEMBER_NOT_CALLABLE", operationID + ": " + memberDeclared.ProviderExport}
			}
			return other, nil
		}
		return call(reflect.ValueOf(other), values, operationID, false)
	}
	var target reflect.Value
	switch {
	case isDeclared && memberDeclared.Target != nil:
		values, err := argumentsOf(&[]argument{*memberDeclared.Target}, request, "", declared, collaborators)
		if err != nil {
			return nil, err
		}
		if clock, isClock := values[0].(*collaborator); isClock && clock.kind == "clock" {
			native, ok := clockFunc(clock, reflect.TypeOf((*any)(nil)).Elem())
			if !ok {
				return nil, &fault{"ARGUMENT_NOT_CONVERTIBLE", operationID + ": clock " + clock.id + " as a target"}
			}
			target = native
		} else {
			target = reflect.ValueOf(values[0])
		}
	case declared.Factory:
		created, err := state.instanceOf(request, declared, factory)
		if err != nil {
			return nil, err
		}
		target = created
	default:
		return nil, &fault{"MEMBER_NO_TARGET", operationID + ": " + name + " names no target and the operation creates no instance"}
	}
	native := name
	specs := declared.Arguments
	if isDeclared {
		if memberDeclared.Member != "" {
			native = memberDeclared.Member
		}
		specs = memberDeclared.Arguments
		if specs == nil {
			specs = &[]argument{}
		}
	}
	arguments, err := argumentsOf(specs, request, "input", declared, collaborators)
	if err != nil {
		return nil, err
	}
	if method := methodOf(target, native); method.IsValid() {
		return call(method, arguments, operationID, pure)
	}
	if field := fieldOf(target, native); field.IsValid() {
		if len(arguments) > 0 {
			return nil, &fault{"MEMBER_NOT_CALLABLE", operationID + ": " + native}
		}
		return field.Interface(), nil
	}
	return nil, &fault{"MEMBER_NOT_CALLABLE", operationID + ": " + native}
}

// methodOf is a method of the value by name, exactly or with its first letter upper
// case, found on the value or, for an addressable copy, on its pointer.
func methodOf(value reflect.Value, name string) reflect.Value {
	for value.IsValid() && value.Kind() == reflect.Interface && !value.IsNil() {
		value = value.Elem()
	}
	if !value.IsValid() {
		return reflect.Value{}
	}
	for _, candidate := range []string{name, upperFirst(name)} {
		if method := value.MethodByName(candidate); method.IsValid() {
			return method
		}
		if value.Kind() != reflect.Pointer {
			pointer := reflect.New(value.Type())
			pointer.Elem().Set(value)
			if method := pointer.MethodByName(candidate); method.IsValid() {
				return method
			}
		}
	}
	return reflect.Value{}
}

// fieldOf is an exported struct field of the value (through pointers) by name.
func fieldOf(value reflect.Value, name string) reflect.Value {
	for value.IsValid() && (value.Kind() == reflect.Pointer || value.Kind() == reflect.Interface) && !value.IsNil() {
		value = value.Elem()
	}
	if !value.IsValid() || value.Kind() != reflect.Struct {
		return reflect.Value{}
	}
	for _, candidate := range []string{name, upperFirst(name)} {
		if field, ok := value.Type().FieldByName(candidate); ok && field.IsExported() {
			return value.FieldByIndex(field.Index)
		}
	}
	return reflect.Value{}
}

func upperFirst(name string) string {
	first, size := utf8.DecodeRuneInString(name)
	return string(unicode.ToUpper(first)) + name[size:]
}

// jsonForm applies the bridges' one rule where encoding/json would not: a regular
// expression crosses as its pattern. A struct crosses as its exported fields, which
// encoding/json already does; go has no enums, paths are strings.
func jsonForm(value any) any {
	switch typed := value.(type) {
	case *regexp.Regexp:
		return typed.String()
	case []any:
		forms := make([]any, len(typed))
		for index, item := range typed {
			forms[index] = jsonForm(item)
		}
		return forms
	}
	return value
}

// decoded turns a byte result into text when the operation declares a result decoding.
func decoded(declared operation, value any) (any, error) {
	if declared.Result == "" {
		return value, nil
	}
	bytes, ok := value.([]byte)
	if !ok {
		return nil, &fault{"RESULT_NOT_BYTES", declared.ProviderProfileID + " declares a " + declared.Result + " result"}
	}
	if declared.Result == "hex" {
		return hex.EncodeToString(bytes), nil
	}
	if !utf8.Valid(bytes) {
		return nil, &fault{"RESULT_NOT_UTF8", declared.ProviderProfileID + ": the result is not UTF-8"}
	}
	return string(bytes), nil
}

func memberOf(instance reflect.Value, name, operationID string) (reflect.Value, error) {
	if !instance.IsValid() {
		return reflect.Value{}, &fault{"MEMBER_NOT_CALLABLE", operationID + ": " + name}
	}
	member := instance.MethodByName(name)
	if !member.IsValid() {
		return reflect.Value{}, &fault{"MEMBER_NOT_CALLABLE", operationID + ": " + name}
	}
	return member, nil
}

func selectFrom(request any, from string, path *string) any {
	value := platform.DecodedField(request, from)
	if path != nil {
		for _, member := range strings.Split(*path, ".") {
			value = platform.DecodedField(value, member)
		}
	}
	return value
}

// directoryPath is a fresh directory of the vector, or a file inside it: <name> or <name>/<relative path>.
func directoryPath(request any, declared string) (string, error) {
	segments := strings.Split(declared, "/")
	directory, ok := platform.DecodedField(platform.DecodedField(request, "directories"), segments[0]).(string)
	if !ok {
		return "", &fault{"DIRECTORY_NOT_DECLARED", segments[0]}
	}
	return filepath.Join(append([]string{directory}, segments[1:]...)...), nil
}

// generic is a value as plain decoded JSON (maps, slices, float64), for comparison and
// recording; a value without a JSON form (a function) is {"$native": true}.
func generic(value any) any {
	encoded, err := json.Marshal(jsonForm(value))
	if err != nil {
		return map[string]any{"$native": true}
	}
	var plain any
	json.Unmarshal(encoded, &plain)
	return plain
}

func argumentsOf(declared *[]argument, request any, fallback string, owner operation, collaborators *[]*collaborator) ([]any, error) {
	specs := []argument{{From: fallback}}
	if declared != nil {
		specs = *declared
	}
	values := make([]any, 0, len(specs))
	for _, spec := range specs {
		switch {
		case spec.Declared != nil:
			// A collaborator the suite declares as data: the selected member is itself an argument.
			encoded, err := json.Marshal(selectFrom(request, spec.Declared.From, spec.Declared.Path))
			if err != nil {
				return nil, err
			}
			var declaredArgument argument
			if err := json.Unmarshal(encoded, &declaredArgument); err != nil {
				return nil, &fault{"ARGUMENT_NOT_CONVERTIBLE", owner.ProviderProfileID + ": a declared argument is not an argument: " + err.Error()}
			}
			built, err := argumentsOf(&[]argument{declaredArgument}, request, "", owner, collaborators)
			if err != nil {
				return nil, err
			}
			values = append(values, built...)
			continue
		case spec.Typed != nil:
			values = append(values, typedDeclaration{value: selectFrom(request, spec.Typed.From, spec.Typed.Path)})
			continue
		case spec.Object != nil:
			bag := &collaborator{kind: "object", id: "object", fields: map[string]any{}}
			for member, declared := range spec.Object {
				built, err := argumentsOf(&[]argument{declared}, request, "", owner, collaborators)
				if err != nil {
					return nil, err
				}
				bag.fields[member] = built[0]
			}
			values = append(values, bag)
			continue
		case spec.Stubs != nil:
			byKey := &collaborator{kind: "stubs", id: "stubs", stubs: map[string]*collaborator{}}
			for key, declared := range spec.Stubs {
				declaredStub, err := stubOf(declared, request)
				if err != nil {
					return nil, err
				}
				*collaborators = append(*collaborators, declaredStub)
				byKey.stubs[key] = declaredStub
			}
			values = append(values, byKey)
			continue
		case spec.Stub != nil:
			declaredStub, err := stubOf(spec.Stub, request)
			if err != nil {
				return nil, err
			}
			*collaborators = append(*collaborators, declaredStub)
			values = append(values, declaredStub)
			continue
		case spec.Observer != nil:
			observer := &collaborator{kind: "observer", id: spec.Observer.ID, members: spec.Observer.Members != nil}
			*collaborators = append(*collaborators, observer)
			values = append(values, observer)
			continue
		case spec.Stream != nil:
			stream, err := streamOf(spec.Stream, request)
			if err != nil {
				return nil, err
			}
			if stream.text == nil {
				*collaborators = append(*collaborators, stream)
			}
			values = append(values, stream)
			continue
		case spec.Clock != nil:
			clock, err := clockOf(spec.Clock, request)
			if err != nil {
				return nil, err
			}
			*collaborators = append(*collaborators, clock)
			values = append(values, clock)
			continue
		case spec.Cancellation != nil:
			token, err := cancellationOf(spec.Cancellation)
			if err != nil {
				return nil, err
			}
			values = append(values, token)
			continue
		case spec.From == "kept" && spec.Path != nil:
			path := strings.Split(*spec.Path, ".")
			instance, _ := platform.DecodedField(request, "instance").(string)
			mu.Lock()
			value, ok := keptValues[instance][path[0]]
			mu.Unlock()
			if !ok {
				return nil, &fault{"KEPT_NOT_DECLARED", path[0]}
			}
			for _, member := range path[1:] {
				value = platform.DecodedField(value, member)
			}
			values = append(values, value)
			continue
		case spec.From == "instance":
			instance, _ := platform.DecodedField(request, "instance").(string)
			created, ok := createdInstances[instance]
			if !ok {
				return nil, &fault{"INSTANCE_NOT_CREATED", instance}
			}
			values = append(values, created.Interface())
			continue
		case spec.From == "directory" && spec.Path != nil:
			located, err := directoryPath(request, *spec.Path)
			if err != nil {
				return nil, err
			}
			values = append(values, located)
			continue
		case spec.Call != nil:
			// The native result of another export of the same language; its refusal is the step's.
			module := spec.Call.ProviderModule
			if module == "" {
				module = owner.ProviderModule
			}
			exported, ok := exports[module+"."+spec.Call.ProviderExport]
			if !ok {
				return nil, &fault{"PROVIDER_NOT_RESOLVED", owner.ProviderProfileID + ": no registered export " + module + "." + spec.Call.ProviderExport}
			}
			nestedSpecs := spec.Call.Arguments
			if nestedSpecs == nil {
				nestedSpecs = []argument{}
			}
			nested, err := argumentsOf(&nestedSpecs, request, "", owner, collaborators)
			if err != nil {
				return nil, err
			}
			value, err := call(reflect.ValueOf(exported), nested, owner.ProviderProfileID, false)
			if err != nil {
				return nil, err
			}
			values = append(values, value)
			continue
		}
		var value any
		if spec.Literal != nil {
			value, _ = platform.DecodeJSON(spec.Literal)
		} else {
			value = selectFrom(request, spec.From, spec.Path)
		}
		values = append(values, encoded(value, spec.Encoding))
	}
	return values, nil
}

func stubOf(declared *stubDeclaration, request any) (*collaborator, error) {
	if declared.Members != nil {
		return &collaborator{kind: "stub", id: declared.ID, members: true}, nil
	}
	var table any
	if err := json.Unmarshal(declared.Answers, &table); err != nil {
		return nil, &fault{"STUB_NOT_DECLARED", declared.ID + ": " + err.Error()}
	}
	if selected, ok := table.(map[string]any); ok {
		from, _ := selected["from"].(string)
		var path *string
		if text, ok := selected["path"].(string); ok {
			path = &text
		}
		table = generic(selectFrom(request, from, path))
	}
	answers, _ := table.([]any)
	return &collaborator{kind: "stub", id: declared.ID, answers: answers}, nil
}

func streamOf(declared *streamDeclaration, request any) (*collaborator, error) {
	if declared.In == nil {
		return &collaborator{kind: "stream", id: declared.Out}, nil
	}
	var in any
	if err := json.Unmarshal(declared.In, &in); err != nil {
		return nil, &fault{"STREAM_NOT_DECLARED", err.Error()}
	}
	if selected, ok := in.(map[string]any); ok {
		from, _ := selected["from"].(string)
		var path *string
		if text, ok := selected["path"].(string); ok {
			path = &text
		}
		in = selectFrom(request, from, path)
	}
	text, ok := in.(string)
	if !ok {
		encoded, _ := json.Marshal(in)
		text = string(encoded)
	}
	return &collaborator{kind: "stream", id: "in", text: &text}, nil
}

// entryFor records a stub call and selects the answer entry that answers it.
func (declared *collaborator) entryFor(arguments []any) (map[string]any, error) {
	mu.Lock()
	index := declared.count
	declared.count++
	declared.received = append(declared.received, arguments)
	sequence = append(sequence, declared.id)
	activity()
	mu.Unlock()
	received := generic(arguments)
	var byCallAndMatch, byCall, byMatch, unconditional map[string]any
	for _, candidate := range declared.answers {
		answer, _ := candidate.(map[string]any)
		if answer == nil {
			continue
		}
		match, hasMatch := answer["match"]
		matches := hasMatch && reflect.DeepEqual(match, received)
		position, hasCall := answer["call"].(float64)
		atCall := hasCall && int(position) == index
		if atCall && matches && byCallAndMatch == nil {
			byCallAndMatch = answer
		}
		if atCall && !hasMatch && byCall == nil {
			byCall = answer
		}
		if !hasCall && matches && byMatch == nil {
			byMatch = answer
		}
		if !hasCall && !hasMatch {
			unconditional = answer
		}
	}
	entry := byCallAndMatch
	for _, next := range []map[string]any{byCall, byMatch, unconditional} {
		if entry == nil {
			entry = next
		}
	}
	if entry == nil {
		encoded, _ := json.Marshal(arguments)
		return nil, refusalOf("STUB_UNANSWERED: " + declared.id + " " + string(encoded))
	}
	return entry, nil
}

// settle answers a recorded call: it waits at its hold, advances its clocks, opens
// its gates, then answers its value, its refusal, or what the native callable it
// names answers.
func (declared *collaborator) settle(entry map[string]any, native []reflect.Value) (any, error) {
	if hold, ok := entry["hold"].(string); ok {
		if err := holdAt(hold); err != nil {
			return nil, err
		}
	}
	if advance, ok := entry["advance"].(map[string]any); ok {
		if err := advanceClocks(advance); err != nil {
			return nil, err
		}
	}
	if release, ok := entry["release"].([]any); ok {
		mu.Lock()
		for _, gate := range release {
			if name, ok := gate.(string); ok {
				openGateLocked(name)
			}
		}
		mu.Unlock()
	}
	if _, ok := entry["invoke"]; ok {
		return declared.invokeArgument(entry, native)
	}
	if refusal, ok := entry["refusal"]; ok {
		return nil, declaredRefusal(refusal)
	}
	return entry["value"], nil
}

// invokeArgument calls back into a native callable the stub received (or a member
// of it) with the declared arguments; its result is the stub's answer.
func (declared *collaborator) invokeArgument(entry map[string]any, native []reflect.Value) (any, error) {
	position, _ := entry["invoke"].(float64)
	index := int(position)
	if index < 0 || index >= len(native) {
		return nil, faultInside("ARGUMENT_NOT_CALLABLE", fmt.Sprintf("%s invokes argument %d of %d", declared.id, index, len(native)))
	}
	target := native[index]
	var callable reflect.Value
	if member, ok := entry["member"].(string); ok {
		callable = methodOf(target, member)
	} else {
		callable = target
		for callable.IsValid() && callable.Kind() == reflect.Interface && !callable.IsNil() {
			callable = callable.Elem()
		}
	}
	if !callable.IsValid() || callable.Kind() != reflect.Func || callable.IsNil() {
		return nil, faultInside("ARGUMENT_NOT_CALLABLE", fmt.Sprintf("%s invokes argument %d, which is not callable", declared.id, index))
	}
	specs := []argument{}
	if declaredArguments, ok := entry["arguments"]; ok {
		encoded, _ := json.Marshal(declaredArguments)
		if err := json.Unmarshal(encoded, &specs); err != nil {
			return nil, faultInside("ARGUMENT_NOT_DECLARED", declared.id+": "+err.Error())
		}
	}
	mu.Lock()
	request, owner, collaborators := current.request, current.owner, current.collaborators
	mu.Unlock()
	if collaborators == nil {
		collaborators = &[]*collaborator{}
	}
	arguments, err := argumentsOf(&specs, request, "", owner, collaborators)
	if err != nil {
		return nil, err
	}
	return callOnce(callable, arguments, owner.ProviderProfileID)
}

// emit records an observer's emission: one argument as itself, any other number as the array of them.
func (declared *collaborator) emit(arguments []any) {
	mu.Lock()
	defer mu.Unlock()
	if len(arguments) == 1 {
		declared.received = append(declared.received, arguments[0])
	} else {
		declared.received = append(declared.received, arguments)
	}
	sequence = append(sequence, declared.id)
	activity()
}

// collaboratorFunc is a function of the parameter's func type: a stub's error result
// carries its refusal and its other results the answer converted to their types; an
// observer's results are their zero values.
func collaboratorFunc(declared *collaborator, signature reflect.Type) reflect.Value {
	errorType := reflect.TypeOf((*error)(nil)).Elem()
	return reflect.MakeFunc(signature, func(arguments []reflect.Value) []reflect.Value {
		received := make([]any, len(arguments))
		for index, argument := range arguments {
			received[index] = generic(argument.Interface())
		}
		results := make([]reflect.Value, signature.NumOut())
		if declared.kind == "observer" {
			declared.emit(received)
			for index := range results {
				results[index] = reflect.Zero(signature.Out(index))
			}
			return results
		}
		var value any
		entry, refusal := declared.entryFor(received)
		if refusal == nil {
			value, refusal = declared.settle(entry, arguments)
		}
		carried := false
		for index := range results {
			out := signature.Out(index)
			if out == errorType {
				failure := refusal
				results[index] = reflect.ValueOf(&failure).Elem()
				carried = true
				continue
			}
			converted, err := typed(value, out)
			if err != nil && refusal == nil {
				refusal = refusalOf("STUB_ANSWER_NOT_CONVERTIBLE: " + declared.id + ": " + err.Error())
			}
			results[index] = converted
		}
		if refusal != nil && !carried {
			if stub, ok := refusal.(*stubRefusal); ok {
				panic(stub)
			}
			panic(collaboratorPanic{refusal})
		}
		return results
	})
}

func typed(value any, out reflect.Type) (reflect.Value, error) {
	if value == nil {
		return reflect.Zero(out), nil
	}
	if reflect.TypeOf(value).AssignableTo(out) {
		holder := reflect.New(out).Elem()
		holder.Set(reflect.ValueOf(value))
		return holder, nil
	}
	if out.Kind() == reflect.Interface && reflect.TypeOf(value).Implements(out) {
		holder := reflect.New(out).Elem()
		holder.Set(reflect.ValueOf(value))
		return holder, nil
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return reflect.Zero(out), err
	}
	target := reflect.New(out)
	if err := json.Unmarshal(encoded, target.Interface()); err != nil {
		return reflect.Zero(out), err
	}
	return target.Elem(), nil
}

// A declared encoding turns the selected value into bytes, or a repository path into an absolute one.
func encoded(value any, encoding string) any {
	switch encoding {
	case "utf-8":
		if text, ok := value.(string); ok {
			return []byte(text)
		}
		text, _ := json.Marshal(value)
		return text
	case "json-text":
		text, _ := json.Marshal(value)
		return text
	case "base64":
		text, _ := value.(string)
		bytes, _ := base64.StdEncoding.DecodeString(text)
		return bytes
	case "hex":
		text, _ := value.(string)
		bytes, _ := hex.DecodeString(text)
		return bytes
	case "path":
		text, _ := value.(string)
		return filepath.Join(root, filepath.FromSlash(text))
	}
	return value
}

// A provider declared pure may not change what it was given.
func call(callable reflect.Value, arguments []any, operationID string, pure bool) (any, error) {
	before := ""
	if pure {
		before = snapshot(arguments)
	}
	value, err := callOnce(callable, arguments, operationID)
	if err == nil && pure && snapshot(arguments) != before {
		return nil, &fault{"ARGUMENT_MUTATED", operationID + " is declared pure but changed its arguments"}
	}
	return value, err
}

func snapshot(arguments []any) string {
	encoded, err := json.Marshal(arguments)
	if err != nil {
		return fmt.Sprint(arguments)
	}
	return string(encoded)
}

// convertCollaborator turns a collaborator into what the parameter takes: a function of
// its func type, a clock reader, a reader of the declared text, or a writer whose text is captured.
func convertCollaborator(declared *collaborator, parameter reflect.Type, index int, operationID string) (reflect.Value, error) {
	notConvertible := &fault{"ARGUMENT_NOT_CONVERTIBLE", fmt.Sprintf("%s: %s %s as argument %d to %s", operationID, declared.kind, declared.id, index, parameter)}
	switch declared.kind {
	case "object":
		structType := parameter
		if parameter.Kind() == reflect.Pointer {
			structType = parameter.Elem()
		}
		if structType.Kind() != reflect.Struct {
			return reflect.Value{}, notConvertible
		}
		bag := reflect.New(structType).Elem()
		for member, value := range declared.fields {
			field := bag.FieldByName(upperFirst(member))
			if !field.IsValid() || !field.CanSet() {
				return reflect.Value{}, notConvertible
			}
			native, err := nativeFor(value, field.Type(), index, operationID)
			if err != nil {
				return reflect.Value{}, err
			}
			field.Set(native)
		}
		if parameter.Kind() == reflect.Pointer {
			return bag.Addr(), nil
		}
		return bag, nil
	case "stubs":
		if parameter.Kind() != reflect.Map || parameter.Key().Kind() != reflect.String || parameter.Elem().Kind() != reflect.Func {
			return reflect.Value{}, notConvertible
		}
		natives := reflect.MakeMapWithSize(parameter, len(declared.stubs))
		for key, stub := range declared.stubs {
			natives.SetMapIndex(reflect.ValueOf(key).Convert(parameter.Key()), collaboratorFunc(stub, parameter.Elem()))
		}
		return natives, nil
	case "clock":
		native, ok := clockFunc(declared, parameter)
		if !ok {
			return reflect.Value{}, notConvertible
		}
		return native, nil
	case "stream":
		if declared.text != nil {
			reader := strings.NewReader(*declared.text)
			if reflect.TypeOf(reader).AssignableTo(parameter) {
				return reflect.ValueOf(reader), nil
			}
			return reflect.Value{}, notConvertible
		}
		written := &bytes.Buffer{}
		if !reflect.TypeOf(written).AssignableTo(parameter) {
			return reflect.Value{}, notConvertible
		}
		declared.written = written
		declared.taken = 0
		return reflect.ValueOf(written), nil
	default:
		if declared.members || parameter.Kind() != reflect.Func {
			return reflect.Value{}, notConvertible
		}
		return collaboratorFunc(declared, parameter), nil
	}
}

// nativeFor is a declared argument in the form the parameter takes: a collaborator
// converted, a cancellation context as a func() bool where the parameter is one, a
// value assignable as it is, or a whole number as an integer.
func nativeFor(argument any, parameter reflect.Type, index int, operationID string) (reflect.Value, error) {
	if declared, isTyped := argument.(typedDeclaration); isTyped {
		// An interface parameter takes the plain decoded JSON (map[string]any, []any); a struct its members.
		if parameter.Kind() == reflect.Interface && parameter.NumMethod() == 0 {
			if plain := generic(declared.value); plain != nil {
				return reflect.ValueOf(plain), nil
			}
			return reflect.Zero(parameter), nil
		}
		if parameter.Kind() != reflect.Struct {
			return reflect.Value{}, &fault{"ARGUMENT_NOT_CONVERTIBLE", fmt.Sprintf("%s: typed argument %d to %s", operationID, index, parameter)}
		}
		return typed(generic(declared.value), parameter)
	}
	if declared, isCollaborator := argument.(*collaborator); isCollaborator {
		return convertCollaborator(declared, parameter, index, operationID)
	}
	if token, isContext := argument.(context.Context); isContext && parameter == reflect.TypeOf(func() bool { return false }) {
		return reflect.ValueOf(func() bool { return token.Err() != nil }), nil
	}
	switch {
	case argument == nil:
		return reflect.Zero(parameter), nil
	case reflect.TypeOf(argument).AssignableTo(parameter):
		return reflect.ValueOf(argument), nil
	}
	number, isNumber := argument.(float64)
	if isNumber && parameter.Kind() >= reflect.Int && parameter.Kind() <= reflect.Int64 && number == math.Trunc(number) {
		return reflect.ValueOf(int64(number)).Convert(parameter), nil
	}
	// A JSON object or array crosses into a map, slice or struct parameter through its JSON form.
	if kind := parameter.Kind(); kind == reflect.Map || kind == reflect.Slice || kind == reflect.Struct {
		if converted, err := typed(generic(argument), parameter); err == nil {
			return converted, nil
		}
	}
	return reflect.Value{}, &fault{"ARGUMENT_NOT_CONVERTIBLE", fmt.Sprintf("%s: argument %d to %s", operationID, index, parameter)}
}

func callOnce(callable reflect.Value, arguments []any, operationID string) (value any, err error) {
	signature := callable.Type()
	if signature.NumIn() != len(arguments) {
		return nil, &fault{"PROVIDER_NOT_RESOLVED", fmt.Sprintf("%s: the export takes %d arguments, the binding declares %d", operationID, signature.NumIn(), len(arguments))}
	}
	converted := make([]reflect.Value, len(arguments))
	for index, argument := range arguments {
		native, err := nativeFor(argument, signature.In(index), index, operationID)
		if err != nil {
			return nil, err
		}
		converted[index] = native
	}
	// A stub's refusal from a function without an error result unwinds as a panic: it is the call's refusal.
	defer func() {
		if recovered := recover(); recovered != nil {
			switch refusal := recovered.(type) {
			case *stubRefusal:
				value, err = nil, refusal
			case collaboratorPanic:
				value, err = nil, refusal.err
			default:
				panic(recovered)
			}
		}
	}()
	results := callable.Call(converted)
	errorType := reflect.TypeOf((*error)(nil)).Elem()
	for _, result := range results {
		if result.Type().Implements(errorType) && result.Type().Kind() == reflect.Interface {
			if !result.IsNil() {
				return nil, result.Interface().(error)
			}
			continue
		}
		value = result.Interface()
	}
	return value, nil
}

func codeOf(err error) string {
	target := reflect.ValueOf(err)
	for target.Kind() == reflect.Pointer || target.Kind() == reflect.Interface {
		target = target.Elem()
	}
	if target.Kind() == reflect.Struct {
		if code := target.FieldByName("Code"); code.IsValid() && code.Kind() == reflect.String && code.String() != "" {
			return code.String()
		}
	}
	if leading := leadingCode.FindStringSubmatch(err.Error()); leading != nil {
		return leading[1]
	}
	return reflect.TypeOf(err).String()
}
