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
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"reflect"
	"regexp"
	"strings"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

var exports = map[string]any{
	"platform.TransformInScope":              platform.TransformInScope,
	"platform.NewTransformationProgram":      platform.NewTransformationProgram,
	"platform.LoadTransformationProgram":     platform.LoadTransformationProgram,
	"platform.CompileSemanticExecutionGraph": platform.CompileSemanticExecutionGraph,
}

type argument struct {
	From     string          `json:"from"`
	Path     *string         `json:"path"`
	Literal  json.RawMessage `json:"literal"`
	Encoding string          `json:"encoding"`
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
	Arguments            *[]argument `json:"arguments"`
	FactoryArguments     *[]argument `json:"factoryArguments"`
}

type fault struct{ code, message string }

func (f *fault) Error() string { return f.message }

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
	instances := map[string]reflect.Value{}
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 1024*1024), 256*1024*1024)
	writer := bufio.NewWriter(os.Stdout)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.TrimSpace(line) == "" {
			continue
		}
		encoded, err := json.Marshal(answer(line, operations, instances))
		if err != nil {
			encoded, _ = json.Marshal(report(1, "fault", "VALUE_NOT_JSON", err.Error()))
		}
		writer.Write(encoded)
		writer.WriteByte('\n')
		writer.Flush()
	}
}

func report(requestID int64, kind, code, message string) map[string]any {
	return map[string]any{"requestId": requestID, kind: map[string]any{"code": code, "message": message}}
}

func answer(line string, operations map[string]operation, instances map[string]reflect.Value) map[string]any {
	request, err := platform.DecodeJSON([]byte(line))
	if err != nil {
		return report(1, "fault", "REQUEST_NOT_JSON", err.Error())
	}
	number, _ := platform.DecodedField(request, "requestId").(float64)
	requestID := int64(number)
	if release, ok := platform.DecodedField(request, "release").(string); ok {
		delete(instances, release)
		return map[string]any{"requestId": requestID, "released": true}
	}
	value, err := invoke(request, operations, instances)
	var declared *fault
	if errors.As(err, &declared) {
		return report(requestID, "fault", declared.code, declared.message)
	}
	if err != nil {
		return report(requestID, "refusal", codeOf(err), err.Error())
	}
	if _, err := json.Marshal(value); err != nil {
		return report(requestID, "fault", "VALUE_NOT_JSON", err.Error())
	}
	return map[string]any{"requestId": requestID, "value": value}
}

func invoke(request any, operations map[string]operation, instances map[string]reflect.Value) (any, error) {
	operationID, _ := platform.DecodedField(request, "operation").(string)
	declared, ok := operations[operationID]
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
		created, ok := instances[instance]
		if !ok {
			result, err := call(callable, argumentsOf(declared.FactoryArguments, request, "configuration"), operationID, pure)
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
				if _, err := call(member, argumentsOf(&specs, request, "configuration"), operationID, pure); err != nil {
					return nil, err
				}
			}
			instances[instance] = created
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
	return call(callable, argumentsOf(declared.Arguments, request, "input"), operationID, pure)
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

func argumentsOf(declared *[]argument, request any, fallback string) []any {
	specs := []argument{{From: fallback}}
	if declared != nil {
		specs = *declared
	}
	values := make([]any, 0, len(specs))
	for _, spec := range specs {
		var value any
		if spec.Literal != nil {
			value, _ = platform.DecodeJSON(spec.Literal)
		} else {
			value = platform.DecodedField(request, spec.From)
			if spec.Path != nil {
				for _, member := range strings.Split(*spec.Path, ".") {
					value = platform.DecodedField(value, member)
				}
			}
		}
		values = append(values, encoded(value, spec.Encoding))
	}
	return values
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

func callOnce(callable reflect.Value, arguments []any, operationID string) (any, error) {
	signature := callable.Type()
	if signature.NumIn() != len(arguments) {
		return nil, &fault{"PROVIDER_NOT_RESOLVED", fmt.Sprintf("%s: the export takes %d arguments, the binding declares %d", operationID, signature.NumIn(), len(arguments))}
	}
	converted := make([]reflect.Value, len(arguments))
	for index, value := range arguments {
		parameter := signature.In(index)
		switch {
		case value == nil:
			converted[index] = reflect.Zero(parameter)
		case reflect.TypeOf(value).AssignableTo(parameter):
			converted[index] = reflect.ValueOf(value)
		default:
			number, isNumber := value.(float64)
			if isNumber && parameter.Kind() >= reflect.Int && parameter.Kind() <= reflect.Int64 && number == math.Trunc(number) {
				converted[index] = reflect.ValueOf(int64(number)).Convert(parameter)
				continue
			}
			return nil, &fault{"ARGUMENT_NOT_CONVERTIBLE", fmt.Sprintf("%s: argument %d to %s", operationID, index, parameter)}
		}
	}
	results := callable.Call(converted)
	errorType := reflect.TypeOf((*error)(nil)).Elem()
	var value any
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
