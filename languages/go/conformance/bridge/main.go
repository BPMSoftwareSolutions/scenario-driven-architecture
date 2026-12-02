// Command bridge is the go target's conformance bridge: a resolver body. It
// reads conformance-bridge-request.v1 lines on stdin, resolves each operation
// from the target's conformance bindings, invokes it, and answers
// conformance-bridge-answer.v1 lines on stdout. It holds no comparison, no
// schema knowledge, no suite and no operation identity.
//
// Go cannot load a function by name at run time, so the functions a binding may
// name are registered in exports, keyed "<providerModule>.<providerExport>", as
// the go mechanic registry does. Registration names a function and nothing
// more: which operation it serves and how it is called are the bindings' data,
// and every call, including a method of a created instance, is made generically
// by reflection.
package main

import (
	"bufio"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"reflect"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

var exports = map[string]any{
	"platform.TransformInScope":                     platform.TransformInScope,
	"platform.NewTransformationProgram":             platform.NewTransformationProgram,
	"platform.LoadTransformationProgram":            platform.LoadTransformationProgram,
	"platform.BuildSemanticExecutionGraphOverlay":   platform.BuildSemanticExecutionGraphOverlay,
	"platform.GraphDispatchPolicy.Admit":            platform.GraphDispatchPolicy{}.Admit,
	"platform.CompileSemanticExecutionGraph":        platform.CompileSemanticExecutionGraph,
	"platform.ExecuteSemanticExecutionGraphPlan":    platform.ExecuteSemanticExecutionGraphPlan,
	"platform.ExecuteSemanticExecutionGraphThrough": platform.ExecuteSemanticExecutionGraphThrough,
}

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

type argument struct {
	From     string           `json:"from"`
	Path     *string          `json:"path"`
	Literal  json.RawMessage  `json:"literal"`
	Encoding string           `json:"encoding"`
	Call     *nestedCall      `json:"call"`
	Stub     *stubDeclaration `json:"stub"`
}

type initialize struct {
	Member    string     `json:"member"`
	Arguments []argument `json:"arguments"`
}

type operation struct {
	ProviderProfileID    string      `json:"providerProfileId"`
	EffectClassification string      `json:"effectClassification"`
	ProviderModule       string      `json:"providerModule"`
	ProviderExport       string      `json:"providerExport"`
	Factory              bool        `json:"factory"`
	Construct            bool        `json:"construct"`
	Initialize           *initialize `json:"initialize"`
	Invoke               string      `json:"invoke"`
	Result               string      `json:"result"`
	Arguments            *[]argument `json:"arguments"`
	FactoryArguments     *[]argument `json:"factoryArguments"`
}

type fault struct{ code, message string }

func (f *fault) Error() string { return f.message }

// stubRefusal is a declared stub collaborator's refusal; Code is the message's leading code.
type stubRefusal struct {
	Code    string
	message string
}

func (r *stubRefusal) Error() string { return r.message }

var stubCode = regexp.MustCompile(`^[A-Z][A-Z0-9_]*`)

func refusalOf(message string) *stubRefusal {
	return &stubRefusal{Code: stubCode.FindString(message), message: message}
}

// stub is a declared stub collaborator: it answers from its table and records every call.
type stub struct {
	id      string
	answers []any
	members bool
	calls   []any
}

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
	state := &bridgeState{operations: operations, instances: map[string]reflect.Value{}, instanceStubs: map[string][]*stub{}}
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
	// The stubs that live as long as an instance (declared in its factory or initialize arguments).
	instanceStubs map[string][]*stub
}

func report(requestID int64, kind, code, message string) map[string]any {
	return map[string]any{"requestId": requestID, kind: map[string]any{"code": code, "message": message}}
}

// withCalls adds the calls the step's stubs received while it was answered; nothing when it has none.
func withCalls(answer map[string]any, stubs []*stub) map[string]any {
	if len(stubs) == 0 {
		return answer
	}
	calls := map[string]any{}
	for _, declared := range stubs {
		if len(declared.calls) == 0 {
			continue
		}
		received, _ := calls[declared.id].([]any)
		calls[declared.id] = append(received, declared.calls...)
		declared.calls = nil
	}
	answer["calls"] = calls
	return answer
}

func (state *bridgeState) answer(line string) map[string]any {
	request, err := platform.DecodeJSON([]byte(line))
	if err != nil {
		return report(1, "fault", "REQUEST_NOT_JSON", err.Error())
	}
	number, _ := platform.DecodedField(request, "requestId").(float64)
	requestID := int64(number)
	if release, ok := platform.DecodedField(request, "release").(string); ok {
		delete(state.instances, release)
		delete(state.instanceStubs, release)
		return map[string]any{"requestId": requestID, "released": true}
	}
	stubs := []*stub{}
	value, err := state.invoke(request, &stubs)
	instance, _ := platform.DecodedField(request, "instance").(string)
	every := append(append([]*stub{}, state.instanceStubs[instance]...), stubs...)
	var declared *fault
	if errors.As(err, &declared) {
		return report(requestID, "fault", declared.code, declared.message)
	}
	if err != nil {
		return withCalls(report(requestID, "refusal", codeOf(err), err.Error()), every)
	}
	if _, err := json.Marshal(value); err != nil {
		return report(requestID, "fault", "VALUE_NOT_JSON", err.Error())
	}
	return withCalls(map[string]any{"requestId": requestID, "value": value}, every)
}

func (state *bridgeState) invoke(request any, stubs *[]*stub) (any, error) {
	operationID, _ := platform.DecodedField(request, "operation").(string)
	declared, ok := state.operations[operationID]
	if !ok {
		return nil, &fault{"OPERATION_NOT_BOUND", operationID}
	}
	if declared.Construct {
		return nil, &fault{"CONSTRUCT_NOT_EMBODIED", operationID + ": go has no constructors; bind the constructor function as a factory"}
	}
	exported, ok := exports[declared.ProviderModule+"."+declared.ProviderExport]
	if !ok {
		return nil, &fault{"PROVIDER_NOT_RESOLVED", operationID + ": no registered export " + declared.ProviderModule + "." + declared.ProviderExport}
	}
	pure := declared.EffectClassification == "pure"
	callable := reflect.ValueOf(exported)
	if declared.Factory {
		instance, _ := platform.DecodedField(request, "instance").(string)
		created, ok := state.instances[instance]
		if !ok {
			lasting := []*stub{}
			factoryArguments, err := argumentsOf(declared.FactoryArguments, request, "configuration", declared, &lasting)
			state.instanceStubs[instance] = lasting
			if err != nil {
				return nil, err
			}
			result, err := call(callable, factoryArguments, operationID, pure)
			if err != nil {
				return nil, err
			}
			created = reflect.ValueOf(result)
			if declared.Initialize != nil {
				member, err := memberOf(created, declared.Initialize.Member, operationID)
				if err != nil {
					return nil, err
				}
				specs := declared.Initialize.Arguments
				initializeArguments, err := argumentsOf(&specs, request, "configuration", declared, &lasting)
				state.instanceStubs[instance] = lasting
				if err != nil {
					return nil, err
				}
				if _, err := call(member, initializeArguments, operationID, pure); err != nil {
					return nil, err
				}
			}
			state.instances[instance] = created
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
	arguments, err := argumentsOf(declared.Arguments, request, "input", declared, stubs)
	if err != nil {
		return nil, err
	}
	value, err := call(callable, arguments, operationID, pure)
	if err != nil {
		return nil, err
	}
	return decoded(declared, value)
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

// generic is a value as plain decoded JSON (maps, slices, float64), for comparison and
// recording; a value without a JSON form (a function) is {"$native": true}.
func generic(value any) any {
	encoded, err := json.Marshal(value)
	if err != nil {
		return map[string]any{"$native": true}
	}
	var plain any
	json.Unmarshal(encoded, &plain)
	return plain
}

func argumentsOf(declared *[]argument, request any, fallback string, owner operation, stubs *[]*stub) ([]any, error) {
	specs := []argument{{From: fallback}}
	if declared != nil {
		specs = *declared
	}
	values := make([]any, 0, len(specs))
	for _, spec := range specs {
		if spec.Stub != nil {
			declaredStub, err := stubOf(spec.Stub, request)
			if err != nil {
				return nil, err
			}
			*stubs = append(*stubs, declaredStub)
			values = append(values, declaredStub)
			continue
		}
		if spec.Call != nil {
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
			nested, err := argumentsOf(&nestedSpecs, request, "", owner, stubs)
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

func stubOf(declared *stubDeclaration, request any) (*stub, error) {
	if declared.Members != nil {
		return &stub{id: declared.ID, members: true}, nil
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
	return &stub{id: declared.ID, answers: answers}, nil
}

func (declared *stub) respond(arguments []any) (any, error) {
	declared.calls = append(declared.calls, arguments)
	received := generic(arguments)
	var entry map[string]any
	for _, candidate := range declared.answers {
		answer, _ := candidate.(map[string]any)
		if match, ok := answer["match"]; ok && reflect.DeepEqual(match, received) {
			entry = answer
			break
		}
	}
	if entry == nil {
		for _, candidate := range declared.answers {
			if answer, _ := candidate.(map[string]any); answer != nil {
				if _, ok := answer["match"]; !ok {
					entry = answer
				}
			}
		}
	}
	if entry == nil {
		encoded, _ := json.Marshal(arguments)
		return nil, refusalOf("STUB_UNANSWERED: " + declared.id + " " + string(encoded))
	}
	if refusal, ok := entry["refusal"].(string); ok {
		return nil, refusalOf(refusal)
	}
	return entry["value"], nil
}

// stubFunc is a function of the parameter's func type: its error result carries a refusal,
// its other results the answer converted to their types.
func stubFunc(declared *stub, signature reflect.Type) reflect.Value {
	errorType := reflect.TypeOf((*error)(nil)).Elem()
	return reflect.MakeFunc(signature, func(arguments []reflect.Value) []reflect.Value {
		received := make([]any, len(arguments))
		for index, argument := range arguments {
			received[index] = generic(argument.Interface())
		}
		value, refusal := declared.respond(received)
		results := make([]reflect.Value, signature.NumOut())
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
			panic(refusal)
		}
		return results
	})
}

func typed(value any, out reflect.Type) (reflect.Value, error) {
	if value == nil {
		return reflect.Zero(out), nil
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

// A declared encoding turns the selected value into bytes.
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

func callOnce(callable reflect.Value, arguments []any, operationID string) (value any, err error) {
	signature := callable.Type()
	if signature.NumIn() != len(arguments) {
		return nil, &fault{"PROVIDER_NOT_RESOLVED", fmt.Sprintf("%s: the export takes %d arguments, the binding declares %d", operationID, signature.NumIn(), len(arguments))}
	}
	converted := make([]reflect.Value, len(arguments))
	for index, argument := range arguments {
		parameter := signature.In(index)
		if declared, isStub := argument.(*stub); isStub {
			if declared.members || parameter.Kind() != reflect.Func {
				return nil, &fault{"ARGUMENT_NOT_CONVERTIBLE", fmt.Sprintf("%s: stub %s as argument %d to %s", operationID, declared.id, index, parameter)}
			}
			converted[index] = stubFunc(declared, parameter)
			continue
		}
		switch {
		case argument == nil:
			converted[index] = reflect.Zero(parameter)
		case reflect.TypeOf(argument).AssignableTo(parameter):
			converted[index] = reflect.ValueOf(argument)
		default:
			number, isNumber := argument.(float64)
			if isNumber && parameter.Kind() >= reflect.Int && parameter.Kind() <= reflect.Int64 && number == math.Trunc(number) {
				converted[index] = reflect.ValueOf(int64(number)).Convert(parameter)
				continue
			}
			return nil, &fault{"ARGUMENT_NOT_CONVERTIBLE", fmt.Sprintf("%s: argument %d to %s", operationID, index, parameter)}
		}
	}
	// A stub's refusal from a function without an error result unwinds as a panic: it is the call's refusal.
	defer func() {
		if recovered := recover(); recovered != nil {
			refusal, ok := recovered.(*stubRefusal)
			if !ok {
				panic(recovered)
			}
			value, err = nil, refusal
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
