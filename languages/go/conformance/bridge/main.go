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
// by reflection. The standard-library functions registered beside the kernel's
// let suites exercise the bridge protocol where no kernel entry takes the
// collaborator yet.
package main

import (
	"bufio"
	"bytes"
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
	"strings"
	"unicode/utf8"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

var exports = map[string]any{
	"platform.TransformInScope":                     platform.TransformInScope,
	"platform.NewTransformationProgram":             platform.NewTransformationProgram,
	"platform.LoadTransformationProgram":            platform.LoadTransformationProgram,
	"platform.CompileSemanticExecutionGraph":        platform.CompileSemanticExecutionGraph,
	"platform.ExecuteScenario":                      platform.ExecuteScenario,
	"platform.ExecuteGeneratedScenario":             platform.ExecuteGeneratedScenario,
	"io.Copy":                                       io.Copy,
	"os.ReadFile":                                   os.ReadFile,
	"regexp.MustCompile":                            regexp.MustCompile,
	"strings.FieldsFunc":                            strings.FieldsFunc,
	"strings.Map":                                   strings.Map,
	"platform.BuildSemanticExecutionGraphOverlay":   platform.BuildSemanticExecutionGraphOverlay,
	"platform.GraphDispatchPolicy.Admit":            platform.GraphDispatchPolicy{}.Admit,
	"platform.ExecuteSemanticExecutionGraphPlan":    platform.ExecuteSemanticExecutionGraphPlan,
	"platform.ExecuteSemanticExecutionGraphThrough": platform.ExecuteSemanticExecutionGraphThrough,
	"platform.ValueCellOutcome":                     platform.ValueCellOutcome,
	"platform.NewSemanticContractCatalogAdmission":  platform.NewSemanticContractCatalogAdmission,
	"platform.LoadMemoryScenarioDocument":           platform.LoadMemoryScenarioDocument,
	"platform.SettlementOutcomeEnvelope":            platform.SettlementOutcomeEnvelope,
}

var root = os.Getenv("SDA_CONFORMANCE_ROOT")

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

type argument struct {
	From     string               `json:"from"`
	Path     *string              `json:"path"`
	Literal  json.RawMessage      `json:"literal"`
	Encoding string               `json:"encoding"`
	Call     *nestedCall          `json:"call"`
	Stub     *stubDeclaration     `json:"stub"`
	Observer *observerDeclaration `json:"observer"`
	Stream   *streamDeclaration   `json:"stream"`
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

// collaborator is a declared stub, observer or captured out stream of a step or an instance.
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
}

// sequence is every stub call and observer emission, in order, since the last answer.
var sequence []string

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

// drained adds what the step's collaborators received while it was answered: calls of
// its stubs, emissions of its observers, the order of both, and the text of its out
// streams; nothing for a kind the step does not have.
func drained(answer map[string]any, collaborators []*collaborator) map[string]any {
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
	request, err := platform.DecodeJSON([]byte(line))
	if err != nil {
		return report(1, "fault", "REQUEST_NOT_JSON", err.Error())
	}
	number, _ := platform.DecodedField(request, "requestId").(float64)
	requestID := int64(number)
	if release, ok := platform.DecodedField(request, "release").(string); ok {
		delete(state.instances, release)
		delete(state.instanceCollaborators, release)
		return map[string]any{"requestId": requestID, "released": true}
	}
	collaborators := []*collaborator{}
	value, err := state.invoke(request, &collaborators)
	instance, _ := platform.DecodedField(request, "instance").(string)
	every := append(append([]*collaborator{}, state.instanceCollaborators[instance]...), collaborators...)
	var declared *fault
	if errors.As(err, &declared) {
		sequence = nil
		return report(requestID, "fault", declared.code, declared.message)
	}
	if err != nil {
		return drained(report(requestID, "refusal", codeOf(err), err.Error()), every)
	}
	value = jsonForm(value)
	if _, err := json.Marshal(value); err != nil {
		sequence = nil
		return report(requestID, "fault", "VALUE_NOT_JSON", err.Error())
	}
	return drained(map[string]any{"requestId": requestID, "value": value}, every)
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
	if declared.Factory {
		instance, _ := platform.DecodedField(request, "instance").(string)
		created, ok := state.instances[instance]
		if !ok {
			lasting := []*collaborator{}
			factoryArguments, err := argumentsOf(declared.FactoryArguments, request, "configuration", declared, &lasting)
			state.instanceCollaborators[instance] = lasting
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
				state.instanceCollaborators[instance] = lasting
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
	arguments, err := argumentsOf(declared.Arguments, request, "input", declared, collaborators)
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

func (declared *collaborator) respond(arguments []any) (any, error) {
	index := declared.count
	declared.count++
	declared.received = append(declared.received, arguments)
	sequence = append(sequence, declared.id)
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
	if refusal, ok := entry["refusal"].(string); ok {
		return nil, refusalOf(refusal)
	}
	return entry["value"], nil
}

// emit records an observer's emission: one argument as itself, any other number as the array of them.
func (declared *collaborator) emit(arguments []any) {
	if len(arguments) == 1 {
		declared.received = append(declared.received, arguments[0])
	} else {
		declared.received = append(declared.received, arguments)
	}
	sequence = append(sequence, declared.id)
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
		value, refusal := declared.respond(received)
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
// its func type, a reader of the declared text, or a writer whose text is captured.
func convertCollaborator(declared *collaborator, parameter reflect.Type, index int, operationID string) (reflect.Value, error) {
	notConvertible := &fault{"ARGUMENT_NOT_CONVERTIBLE", fmt.Sprintf("%s: %s %s as argument %d to %s", operationID, declared.kind, declared.id, index, parameter)}
	switch declared.kind {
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

func callOnce(callable reflect.Value, arguments []any, operationID string) (value any, err error) {
	signature := callable.Type()
	if signature.NumIn() != len(arguments) {
		return nil, &fault{"PROVIDER_NOT_RESOLVED", fmt.Sprintf("%s: the export takes %d arguments, the binding declares %d", operationID, signature.NumIn(), len(arguments))}
	}
	converted := make([]reflect.Value, len(arguments))
	for index, argument := range arguments {
		parameter := signature.In(index)
		if declared, isCollaborator := argument.(*collaborator); isCollaborator {
			native, err := convertCollaborator(declared, parameter, index, operationID)
			if err != nil {
				return nil, err
			}
			converted[index] = native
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
