package platform

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// Refusal carries the neutral code a declared ruling did not admit an operand.
// Declared marks the expression's own refuse operation, as against the
// evaluator's operand rulings (conformance/suites/value-graph-cell-outcome.v1.json).
type Refusal struct {
	Code     string
	Declared bool
}

func (r *Refusal) Error() string { return r.Code }

func refuse(code string) error { return &Refusal{Code: code} }

// jsonObject preserves JSON declaration order, which the object, format and
// json-stringify mechanics observe.
type jsonObject struct {
	order  []string
	fields map[string]any
}

func newJSONObject() *jsonObject { return &jsonObject{fields: map[string]any{}} }

func (o *jsonObject) set(key string, value any) {
	if o.fields == nil {
		o.fields = map[string]any{}
	}
	if _, exists := o.fields[key]; !exists {
		o.order = append(o.order, key)
	}
	o.fields[key] = value
}

func (o *jsonObject) get(key string) (any, bool) {
	if o == nil {
		return nil, false
	}
	value, exists := o.fields[key]
	return value, exists
}

func (o *jsonObject) length() int { return len(o.order) }

func (o *jsonObject) MarshalJSON() ([]byte, error) {
	var builder strings.Builder
	builder.WriteByte('{')
	for index, key := range o.order {
		if index > 0 {
			builder.WriteByte(',')
		}
		writeJSONString(&builder, key)
		builder.WriteByte(':')
		encoded, err := json.Marshal(o.fields[key])
		if err != nil {
			return nil, err
		}
		builder.Write(encoded)
	}
	builder.WriteByte('}')
	return []byte(builder.String()), nil
}

// DecodeJSON decodes JSON text preserving object declaration order.
func DecodeJSON(data []byte) (any, error) {
	return decodeJSONValue(json.NewDecoder(strings.NewReader(string(data))))
}

func decodeJSONValue(decoder *json.Decoder) (any, error) {
	token, err := decoder.Token()
	if err != nil {
		return nil, err
	}
	delimiter, isDelimiter := token.(json.Delim)
	if !isDelimiter {
		return token, nil
	}
	switch delimiter {
	case '{':
		object := newJSONObject()
		for decoder.More() {
			keyToken, err := decoder.Token()
			if err != nil {
				return nil, err
			}
			key, _ := keyToken.(string)
			value, err := decodeJSONValue(decoder)
			if err != nil {
				return nil, err
			}
			object.set(key, value)
		}
		if _, err := decoder.Token(); err != nil {
			return nil, err
		}
		return object, nil
	case '[':
		items := []any{}
		for decoder.More() {
			value, err := decodeJSONValue(decoder)
			if err != nil {
				return nil, err
			}
			items = append(items, value)
		}
		if _, err := decoder.Token(); err != nil {
			return nil, err
		}
		return items, nil
	}
	return token, nil
}

// DecodedField reads a named field from a decoded object, or nil.
func DecodedField(value any, key string) any {
	object, ok := value.(*jsonObject)
	if !ok {
		return nil
	}
	field, _ := object.get(key)
	return field
}

// TransformDecoded evaluates an already decoded expression with decoded input
// and root bindings, preserving object declaration order in the result.
func TransformDecoded(expression, input, root any) (any, error) {
	return transformValue(normalizeValue(expression), map[string]any{
		"input": normalizeValue(input),
		"root":  normalizeValue(root),
	})
}

// TransformInScope evaluates an already decoded expression in a decoded scope
// object whose every member is a named binding, as the other targets' engines
// do, preserving object declaration order in the result.
func TransformInScope(expression, scope any) (any, error) {
	bindings := map[string]any{}
	if object, ok := scope.(*jsonObject); ok {
		for _, key := range object.order {
			bindings[key] = normalizeValue(object.fields[key])
		}
	}
	return transformValue(normalizeValue(expression), bindings)
}

func transform(expression map[string]any, scope map[string]any) (any, error) {
	normalizedScope := make(map[string]any, len(scope))
	for key, value := range scope {
		normalizedScope[key] = normalizeValue(value)
	}
	result, err := transformValue(normalizeValue(expression), normalizedScope)
	if err != nil {
		return nil, err
	}
	return denormalizeValue(result), nil
}

func transformValue(expression any, scope map[string]any) (any, error) {
	execution, _ := scope[programStateKey].(*transformationExecution)
	if execution != nil {
		if err := execution.enter(); err != nil {
			return nil, err
		}
		defer func() { execution.depth-- }()
	}
	result, err := transformValueCore(expression, scope)
	if err == nil && execution != nil {
		err = execution.inspect(result)
	}
	return result, err
}

func transformValueCore(expression any, scope map[string]any) (any, error) {
	object, ok := expression.(*jsonObject)
	if !ok {
		return cloneValue(expression), nil
	}
	op, _ := object.get("op")
	operation, _ := op.(string)
	switch operation {
	case "document-select":
		execution, _ := scope[programStateKey].(*transformationExecution)
		if execution == nil {
			return nil, refuse("SEJ_PROGRAM_REQUIRED")
		}
		selections, err := transformValue(objectField(object, "selections"), scope)
		if err != nil {
			return nil, err
		}
		return execution.selectDocument(objectText(object, "document"), selections, objectField(object, "stripBom") == true)
	case "call":
		execution, _ := scope[programStateKey].(*transformationExecution)
		if execution == nil {
			return nil, refuse("SEJ_PROGRAM_REQUIRED")
		}
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		return execution.call(objectText(object, "target"), value)
	case "refuse":
		return nil, &Refusal{Code: objectText(object, "code"), Declared: true}
	case "type":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		switch value.(type) {
		case nil:
			return "null", nil
		case bool:
			return "boolean", nil
		case string:
			return "string", nil
		case []any:
			return "array", nil
		case *jsonObject:
			return "object", nil
		default:
			return "number", nil
		}
	case "lookup":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		path, err := transformValue(objectField(object, "path"), scope)
		if err != nil {
			return nil, err
		}
		text, ok := path.(string)
		if !ok {
			return nil, refuse("OPERAND_NOT_TEXT")
		}
		if text != "" {
			for _, part := range strings.Split(text, ".") {
				obj, ok := value.(*jsonObject)
				if !ok {
					return nil, nil
				}
				var exists bool
				value, exists = obj.get(part)
				if !exists {
					return nil, nil
				}
			}
		}
		return cloneValue(value), nil
	case "object-entries":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		obj, ok := value.(*jsonObject)
		if !ok {
			return nil, refuse("OPERAND_NOT_OBJECT")
		}
		keys := append([]string{}, obj.order...)
		sort.Slice(keys, func(i, j int) bool { return utf16Less(keys[i], keys[j]) })
		result := []any{}
		for _, key := range keys {
			entry := newJSONObject()
			entry.set("key", key)
			entry.set("value", cloneValue(obj.fields[key]))
			result = append(result, entry)
		}
		return result, nil
	case "object-from-entries":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		entries, ok := value.([]any)
		if !ok {
			return nil, refuse("OPERAND_NOT_ARRAY")
		}
		result := newJSONObject()
		for _, item := range entries {
			entry, ok := item.(*jsonObject)
			if !ok {
				return nil, refuse("OPERAND_NOT_ENTRY")
			}
			key, ok := objectField(entry, "key").(string)
			entryValue, present := entry.get("value")
			if !ok || !present {
				return nil, refuse("OPERAND_NOT_ENTRY")
			}
			if _, duplicate := result.get(key); duplicate {
				return nil, refuse("DUPLICATE_OBJECT_KEY")
			}
			result.set(key, cloneValue(entryValue))
		}
		return result, nil
	case "structural-equals":
		left, err := transformValue(objectField(object, "left"), scope)
		if err != nil {
			return nil, err
		}
		right, err := transformValue(objectField(object, "right"), scope)
		if err != nil {
			return nil, err
		}
		a, err := encodeJSONText(canonicalizePureValue(left))
		if err != nil {
			return nil, err
		}
		b, err := encodeJSONText(canonicalizePureValue(right))
		return a == b, err
	case "json-canonical":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		return encodeJSONText(canonicalizePureValue(value))
	case "matches":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		text, ok := value.(string)
		if !ok {
			return nil, refuse("OPERAND_NOT_TEXT")
		}
		return regexp.MatchString(objectText(object, "pattern"), text)
	case "literal":
		return cloneValue(objectField(object, "value")), nil
	case "path":
		from := objectText(object, "from")
		if from == "" {
			from = "input"
		}
		return valueAtPath(scope[from], objectText(object, "path")), nil
	case "object":
		fields := objectChild(object, "fields")
		result := newJSONObject()
		if fields != nil {
			for _, key := range fields.order {
				value, err := transformValue(fields.fields[key], scope)
				if err != nil {
					return nil, err
				}
				result.set(key, value)
			}
		}
		return result, nil
	case "array":
		items := objectList(object, "items")
		result := make([]any, 0, len(items))
		for _, item := range items {
			value, err := transformValue(item, scope)
			if err != nil {
				return nil, err
			}
			result = append(result, value)
		}
		return result, nil
	case "merge":
		return transformMerge(object, scope)
	case "map", "flat-map", "filter", "find", "some", "every":
		return transformCollection(operation, object, scope)
	case "includes":
		return transformIncludes(object, scope)
	case "intersects":
		return transformIntersects(object, scope)
	case "equals":
		return transformEquals(object, scope)
	case "length":
		return transformLength(object, scope)
	case "greater-than":
		return transformGreaterThan(object, scope)
	case "add", "subtract", "multiply", "divide", "modulo":
		return transformIntegerArithmetic(operation, object, scope)
	case "if":
		when, err := transformValue(objectField(object, "when"), scope)
		if err != nil {
			return nil, err
		}
		if truthy(when) {
			return transformValue(objectField(object, "then"), scope)
		}
		return transformValue(objectField(object, "else"), scope)
	case "unique":
		return transformUnique(object, scope)
	case "object-values":
		return transformObjectValues(object, scope)
	case "join":
		return transformJoin(object, scope)
	case "format":
		return transformFormat(object, scope)
	case "trim":
		text, err := evaluatedText(object, scope)
		if err != nil {
			return nil, err
		}
		return strings.TrimSpace(text), nil
	case "lower-case":
		text, err := evaluatedText(object, scope)
		if err != nil {
			return nil, err
		}
		return strings.ToLower(text), nil
	case "escape-html":
		text, err := evaluatedText(object, scope)
		if err != nil {
			return nil, err
		}
		return escapeHTML(text), nil
	case "sha256":
		text, err := evaluatedText(object, scope)
		if err != nil {
			return nil, err
		}
		digest := sha256.Sum256([]byte(text))
		return hex.EncodeToString(digest[:]), nil
	case "base64-decode-utf8":
		text, err := evaluatedText(object, scope)
		if err != nil {
			return nil, err
		}
		decoded, decodeErr := base64.StdEncoding.DecodeString(text)
		if decodeErr != nil {
			return nil, refuse("OPERAND_NOT_ADMITTED")
		}
		return string(decoded), nil
	case "json-stringify":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		return encodeJSONText(value)
	case "canonicalize":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		return canonicalizeValue(value), nil
	case "directed-graph-closure":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		return directedGraphClosure(value), nil
	case "parse-json":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		return parseJSON(value)
	case "try-parse-json":
		value, err := transformValue(objectField(object, "value"), scope)
		if err != nil {
			return nil, err
		}
		if objectField(object, "stripBom") == true {
			if text, ok := value.(string); ok {
				value = strings.TrimPrefix(text, "\uFEFF")
			}
		}
		if scope[programStateKey] != nil {
			if text, ok := value.(string); !ok || !json.Valid([]byte(text)) || !scalarJSONText(text) {
				result := newJSONObject()
				result.set("disposition", "NOT_PARSED")
				result.set("value", nil)
				return result, nil
			}
		}
		result := tryParseJSON(value).(*jsonObject)
		if state, ok := scope[programStateKey].(*transformationExecution); ok {
			if err := state.inspect(objectField(result, "value")); err != nil {
				if err.Error() != "SEJ_VALUE_REJECTED" {
					return nil, err
				}
				result.set("disposition", "NOT_PARSED")
				result.set("value", nil)
			}
		}
		return result, nil
	case "bind-path":
		return transformBindPath(object, scope)
	case "let":
		next := copyScope(scope)
		bindings := objectChild(object, "bindings")
		if bindings != nil {
			for _, name := range bindings.order {
				value, err := transformValue(bindings.fields[name], next)
				if err != nil {
					return nil, err
				}
				next[name] = value
			}
		}
		return transformValue(objectField(object, "value"), next)
	default:
		return nil, refuse("MISSING_SDA_PLATFORM_CAPABILITY")
	}
}

// transformBindPath clones the carrier binding and binds the evaluated value at
// a dotted path, replacing any non-object intermediate with an object; the
// carrier itself is untouched (conformance/execution-graph/mechanics/bind-path.v1).
func transformBindPath(object *jsonObject, scope map[string]any) (any, error) {
	value, err := transformValue(objectField(object, "value"), scope)
	if err != nil {
		return nil, err
	}
	from := objectText(object, "from")
	if from == "" {
		from = "input"
	}
	carrier, ok := scope[from].(*jsonObject)
	if !ok {
		return nil, refuse("OPERAND_NOT_OBJECT")
	}
	path, ok := objectField(object, "path").(string)
	if !ok {
		return nil, refuse("OPERAND_NOT_TEXT")
	}
	segments := strings.Split(path, ".")
	for _, segment := range segments {
		if segment == "" {
			return nil, refuse("PATH_NOT_DECLARED")
		}
	}
	for _, segment := range segments {
		if segment == "__proto__" || segment == "prototype" || segment == "constructor" {
			return nil, refuse("PROTOTYPE_SEGMENT_REJECTED")
		}
	}
	result := cloneValue(carrier).(*jsonObject)
	current := result
	for _, segment := range segments[:len(segments)-1] {
		next, isObject := current.fields[segment].(*jsonObject)
		if !isObject {
			next = newJSONObject()
			current.set(segment, next)
		}
		current = next
	}
	current.set(segments[len(segments)-1], cloneValue(value))
	return result, nil
}

func transformMerge(object *jsonObject, scope map[string]any) (any, error) {
	values := objectList(object, "values")
	evaluated := make([]any, 0, len(values))
	for _, expression := range values {
		value, err := transformValue(expression, scope)
		if err != nil {
			return nil, err
		}
		evaluated = append(evaluated, value)
	}
	for _, value := range evaluated {
		if value == nil {
			continue
		}
		if _, ok := value.(*jsonObject); !ok {
			return nil, refuse("OPERAND_NOT_OBJECT")
		}
	}
	result := newJSONObject()
	for _, value := range evaluated {
		child, ok := value.(*jsonObject)
		if !ok {
			continue
		}
		for _, key := range child.order {
			result.set(key, child.fields[key])
		}
	}
	return result, nil
}

func transformCollection(operation string, object *jsonObject, scope map[string]any) (any, error) {
	source, err := transformValue(objectField(object, "from"), scope)
	if err != nil {
		return nil, err
	}
	items, ok := source.([]any)
	if !ok {
		return nil, refuse("OPERAND_NOT_ARRAY")
	}
	alias := objectText(object, "as")
	mapping := operation == "map" || operation == "flat-map"
	results := []any{}
	for index, item := range items {
		next := copyScope(scope)
		next[alias] = item
		next[alias+"Index"] = float64(index)
		if mapping {
			mapped, err := transformValue(objectField(object, "value"), next)
			if err != nil {
				return nil, err
			}
			if operation == "flat-map" {
				if list, ok := mapped.([]any); ok {
					results = append(results, list...)
					continue
				}
			}
			results = append(results, mapped)
			continue
		}
		predicate, err := transformValue(objectField(object, "where"), next)
		if err != nil {
			return nil, err
		}
		matched := truthy(predicate)
		switch operation {
		case "filter":
			if matched {
				results = append(results, item)
			}
		case "find":
			if matched {
				return item, nil
			}
		case "some":
			if matched {
				return true, nil
			}
		case "every":
			if !matched {
				return false, nil
			}
		}
	}
	switch operation {
	case "some":
		return false, nil
	case "every":
		return true, nil
	case "find":
		return nil, nil
	default:
		return results, nil
	}
}

func transformIncludes(object *jsonObject, scope map[string]any) (any, error) {
	container, err := transformValue(objectField(object, "in"), scope)
	if err != nil {
		return nil, err
	}
	target, err := transformValue(objectField(object, "value"), scope)
	if err != nil {
		return nil, err
	}
	switch typed := container.(type) {
	case string:
		text, ok := target.(string)
		if !ok {
			return nil, refuse("OPERAND_NOT_ADMITTED")
		}
		return strings.Contains(typed, text), nil
	case []any:
		for _, member := range typed {
			if strictEqual(member, target) {
				return true, nil
			}
		}
		return false, nil
	default:
		return nil, refuse("OPERAND_NOT_ADMITTED")
	}
}

func transformIntersects(object *jsonObject, scope map[string]any) (any, error) {
	left, err := transformValue(objectField(object, "left"), scope)
	if err != nil {
		return nil, err
	}
	right, err := transformValue(objectField(object, "right"), scope)
	if err != nil {
		return nil, err
	}
	leftItems, leftOK := left.([]any)
	rightItems, rightOK := right.([]any)
	if !leftOK || !rightOK {
		return nil, refuse("OPERAND_NOT_ARRAY")
	}
	for _, member := range leftItems {
		for _, target := range rightItems {
			if strictEqual(member, target) {
				return true, nil
			}
		}
	}
	return false, nil
}

func transformEquals(object *jsonObject, scope map[string]any) (any, error) {
	left, err := transformValue(objectField(object, "left"), scope)
	if err != nil {
		return nil, err
	}
	right, err := transformValue(objectField(object, "right"), scope)
	if err != nil {
		return nil, err
	}
	if !isPrimitive(left) || !isPrimitive(right) {
		return nil, refuse("OPERAND_NOT_PRIMITIVE")
	}
	return strictEqual(left, right), nil
}

func transformLength(object *jsonObject, scope map[string]any) (any, error) {
	value, err := transformValue(objectField(object, "value"), scope)
	if err != nil {
		return nil, err
	}
	switch typed := value.(type) {
	case string:
		return float64(utf8.RuneCountInString(typed)), nil
	case []any:
		return float64(len(typed)), nil
	default:
		return nil, refuse("OPERAND_NOT_MEASURABLE")
	}
}

func transformGreaterThan(object *jsonObject, scope map[string]any) (any, error) {
	left, err := transformValue(objectField(object, "left"), scope)
	if err != nil {
		return nil, err
	}
	right, err := transformValue(objectField(object, "right"), scope)
	if err != nil {
		return nil, err
	}
	leftNumber, leftIsNumber := numberValue(left)
	rightNumber, rightIsNumber := numberValue(right)
	if leftIsNumber && rightIsNumber {
		return leftNumber > rightNumber, nil
	}
	leftText, leftIsText := left.(string)
	rightText, rightIsText := right.(string)
	if leftIsText && rightIsText {
		return leftText > rightText, nil
	}
	return nil, refuse("OPERAND_NOT_ORDERED")
}

const safeIntegerMax = 9007199254740991

func transformIntegerArithmetic(operation string, object *jsonObject, scope map[string]any) (any, error) {
	left, err := transformValue(objectField(object, "left"), scope)
	if err != nil {
		return nil, err
	}
	right, err := transformValue(objectField(object, "right"), scope)
	if err != nil {
		return nil, err
	}
	a, err := integerOperand(left)
	if err != nil {
		return nil, err
	}
	b, err := integerOperand(right)
	if err != nil {
		return nil, err
	}
	var result *big.Int
	switch operation {
	case "add":
		result = new(big.Int).Add(a, b)
	case "subtract":
		result = new(big.Int).Sub(a, b)
	case "multiply":
		result = new(big.Int).Mul(a, b)
	case "divide":
		if b.Sign() == 0 {
			return nil, refuse("DIVISION_BY_ZERO")
		}
		result = new(big.Int).Quo(a, b)
	case "modulo":
		if b.Sign() == 0 {
			return nil, refuse("MODULO_BY_ZERO")
		}
		result = new(big.Int).Rem(a, b)
	default:
		return nil, refuse("MISSING_SDA_PLATFORM_CAPABILITY")
	}
	if !result.IsInt64() || result.Int64() < -safeIntegerMax || result.Int64() > safeIntegerMax {
		return nil, refuse("INTEGER_OVERFLOW")
	}
	return float64(result.Int64()), nil
}

func integerOperand(value any) (*big.Int, error) {
	number, ok := numberValue(value)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) || number != math.Trunc(number) {
		return nil, refuse("OPERAND_NOT_INTEGER")
	}
	if math.Abs(number) > safeIntegerMax {
		return nil, refuse("OPERAND_NOT_SAFE_INTEGER")
	}
	return big.NewInt(int64(number)), nil
}

func transformUnique(object *jsonObject, scope map[string]any) (any, error) {
	value, err := transformValue(objectField(object, "value"), scope)
	if err != nil {
		return nil, err
	}
	items, ok := value.([]any)
	if !ok {
		return nil, refuse("OPERAND_NOT_PRIMITIVE")
	}
	result := []any{}
	for _, member := range items {
		if !isPrimitive(member) {
			return nil, refuse("OPERAND_NOT_PRIMITIVE")
		}
		duplicate := false
		for _, prior := range result {
			if strictEqual(prior, member) {
				duplicate = true
				break
			}
		}
		if !duplicate {
			result = append(result, member)
		}
	}
	return result, nil
}

func transformObjectValues(object *jsonObject, scope map[string]any) (any, error) {
	value, err := transformValue(objectField(object, "value"), scope)
	if err != nil {
		return nil, err
	}
	child, ok := value.(*jsonObject)
	if !ok {
		return nil, refuse("OPERAND_NOT_OBJECT")
	}
	keys := append([]string(nil), child.order...)
	sort.Strings(keys)
	result := make([]any, 0, len(keys))
	for _, key := range keys {
		result = append(result, child.fields[key])
	}
	return result, nil
}

func transformJoin(object *jsonObject, scope map[string]any) (any, error) {
	value, err := transformValue(objectField(object, "value"), scope)
	if err != nil {
		return nil, err
	}
	items, ok := value.([]any)
	if !ok {
		return nil, refuse("OPERAND_NOT_PRIMITIVE")
	}
	separator := objectText(object, "separator")
	rendered := make([]string, 0, len(items))
	for _, member := range items {
		switch typed := member.(type) {
		case nil:
			rendered = append(rendered, "")
		case bool:
			if typed {
				rendered = append(rendered, "true")
			} else {
				rendered = append(rendered, "false")
			}
		case string:
			rendered = append(rendered, typed)
		default:
			if number, ok := numberValue(member); ok {
				rendered = append(rendered, numberText(number))
			} else {
				return nil, refuse("OPERAND_NOT_PRIMITIVE")
			}
		}
	}
	if state, ok := scope[programStateKey].(*transformationExecution); ok {
		length := max(0, len(rendered)-1) * len(utf16.Encode([]rune(separator)))
		for _, text := range rendered {
			length += len(utf16.Encode([]rune(text)))
		}
		if err := state.text(length); err != nil {
			return nil, err
		}
	}
	return strings.Join(rendered, separator), nil
}

func transformFormat(object *jsonObject, scope map[string]any) (any, error) {
	template, _ := objectField(object, "template").(string)
	values := objectChild(object, "values")
	text := template
	if values != nil {
		for _, key := range values.order {
			value, err := transformValue(values.fields[key], scope)
			if err != nil {
				return nil, err
			}
			replacement, err := primitiveText(value)
			if err != nil {
				return nil, err
			}
			token := "{" + key + "}"
			if state, ok := scope[programStateKey].(*transformationExecution); ok {
				units := func(s string) int { return len(utf16.Encode([]rune(s))) }
				if err := state.text(units(text) + strings.Count(text, token)*(units(replacement)-units(token))); err != nil {
					return nil, err
				}
			}
			text = strings.ReplaceAll(text, token, replacement)
		}
	}
	return text, nil
}

func evaluatedText(object *jsonObject, scope map[string]any) (string, error) {
	value, err := transformValue(objectField(object, "value"), scope)
	if err != nil {
		return "", err
	}
	return coerceText(value)
}

func objectField(object *jsonObject, key string) any {
	value, _ := object.get(key)
	return value
}

func objectText(object *jsonObject, key string) string {
	value, _ := object.get(key)
	text, _ := value.(string)
	return text
}

func objectList(object *jsonObject, key string) []any {
	value, _ := object.get(key)
	items, _ := value.([]any)
	return items
}

func objectChild(object *jsonObject, key string) *jsonObject {
	value, _ := object.get(key)
	child, _ := value.(*jsonObject)
	return child
}

func copyScope(scope map[string]any) map[string]any {
	result := make(map[string]any, len(scope)+2)
	for key, value := range scope {
		result[key] = value
	}
	return result
}

func valueAtPath(source any, dottedPath string) any {
	if dottedPath == "" {
		return source
	}
	current := source
	for _, segment := range strings.Split(dottedPath, ".") {
		if segment == "" {
			continue
		}
		current = indexValue(current, segment)
		if current == nil {
			return nil
		}
	}
	return current
}

func indexValue(value any, segment string) any {
	switch typed := value.(type) {
	case *jsonObject:
		entry, _ := typed.get(segment)
		return entry
	case []any:
		index, err := strconv.Atoi(segment)
		if err != nil || index < 0 || index >= len(typed) {
			return nil
		}
		return typed[index]
	case string:
		index, err := strconv.Atoi(segment)
		runes := []rune(typed)
		if err != nil || index < 0 || index >= len(runes) {
			return nil
		}
		return string(runes[index])
	default:
		return nil
	}
}

func isPrimitive(value any) bool {
	switch value.(type) {
	case nil, bool, string:
		return true
	}
	_, ok := numberValue(value)
	return ok
}

func numberValue(value any) (float64, bool) {
	switch typed := value.(type) {
	case float64:
		return typed, true
	case float32:
		return float64(typed), true
	case int:
		return float64(typed), true
	case int32:
		return float64(typed), true
	case int64:
		return float64(typed), true
	case uint:
		return float64(typed), true
	case uint32:
		return float64(typed), true
	case uint64:
		return float64(typed), true
	default:
		return 0, false
	}
}

func numberText(number float64) string {
	encoded, _ := json.Marshal(number)
	return string(encoded)
}

func strictEqual(left, right any) bool {
	leftNumber, leftIsNumber := numberValue(left)
	rightNumber, rightIsNumber := numberValue(right)
	if leftIsNumber || rightIsNumber {
		return leftIsNumber && rightIsNumber && leftNumber == rightNumber
	}
	leftBool, leftIsBool := left.(bool)
	rightBool, rightIsBool := right.(bool)
	if leftIsBool || rightIsBool {
		return leftIsBool && rightIsBool && leftBool == rightBool
	}
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	leftText, leftIsText := left.(string)
	rightText, rightIsText := right.(string)
	if leftIsText && rightIsText {
		return leftText == rightText
	}
	return false
}

func truthy(value any) bool {
	switch typed := value.(type) {
	case nil:
		return false
	case bool:
		return typed
	case string:
		return typed != ""
	case []any:
		return len(typed) > 0
	case *jsonObject:
		return typed.length() > 0
	default:
		if number, ok := numberValue(value); ok {
			return number != 0
		}
		return true
	}
}

func primitiveText(value any) (string, error) {
	switch typed := value.(type) {
	case nil:
		return "null", nil
	case bool:
		if typed {
			return "true", nil
		}
		return "false", nil
	case string:
		return typed, nil
	default:
		if number, ok := numberValue(value); ok {
			return numberText(number), nil
		}
		return "", refuse("OPERAND_NOT_PRIMITIVE")
	}
}

func coerceText(value any) (string, error) {
	switch typed := value.(type) {
	case nil:
		return "null", nil
	case bool:
		if typed {
			return "true", nil
		}
		return "false", nil
	case string:
		return typed, nil
	case []any:
		parts := make([]string, 0, len(typed))
		for _, member := range typed {
			text, err := coerceText(member)
			if err != nil {
				return "", err
			}
			parts = append(parts, text)
		}
		return strings.Join(parts, ","), nil
	case *jsonObject:
		return "[object Object]", nil
	default:
		if number, ok := numberValue(value); ok {
			return numberText(number), nil
		}
		return "", refuse("OPERAND_NOT_PRIMITIVE")
	}
}

func escapeHTML(value string) string {
	value = strings.ReplaceAll(value, "&", "&amp;")
	value = strings.ReplaceAll(value, "<", "&lt;")
	value = strings.ReplaceAll(value, ">", "&gt;")
	value = strings.ReplaceAll(value, "\"", "&quot;")
	return strings.ReplaceAll(value, "'", "&#39;")
}

func parseJSON(value any) (any, error) {
	text, ok := value.(string)
	if value == nil || !ok {
		return nil, refuse("OPERAND_NOT_PRIMITIVE")
	}
	parsed, err := DecodeJSON([]byte(text))
	if err != nil {
		return nil, refuse("VALUE_NOT_PARSABLE")
	}
	return parsed, nil
}

func tryParseJSON(value any) any {
	result := newJSONObject()
	text, ok := value.(string)
	if value == nil || !ok {
		result.set("disposition", "NOT_PARSED")
		result.set("value", nil)
		return result
	}
	parsed, err := DecodeJSON([]byte(text))
	if err != nil {
		result.set("disposition", "NOT_PARSED")
		result.set("value", nil)
		return result
	}
	result.set("disposition", "PARSED")
	result.set("value", parsed)
	return result
}

func cloneValue(value any) any {
	switch typed := value.(type) {
	case *jsonObject:
		result := newJSONObject()
		for _, key := range typed.order {
			result.set(key, cloneValue(typed.fields[key]))
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = cloneValue(item)
		}
		return result
	default:
		return value
	}
}

func normalizeValue(value any) any {
	switch typed := value.(type) {
	case *jsonObject:
		return typed
	case map[string]any:
		result := newJSONObject()
		keys := make([]string, 0, len(typed))
		for key := range typed {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			result.set(key, normalizeValue(typed[key]))
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = normalizeValue(item)
		}
		return result
	default:
		return value
	}
}

func denormalizeValue(value any) any {
	switch typed := value.(type) {
	case *jsonObject:
		result := make(map[string]any, len(typed.order))
		for _, key := range typed.order {
			result[key] = denormalizeValue(typed.fields[key])
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = denormalizeValue(item)
		}
		return result
	default:
		return value
	}
}

func canonicalizePureValue(value any) any {
	if number, ok := numberValue(value); ok && number == 0 {
		return float64(0)
	}
	switch typed := value.(type) {
	case *jsonObject:
		keys := append([]string(nil), typed.order...)
		sort.Slice(keys, func(i, j int) bool { return utf16Less(keys[i], keys[j]) })
		result := newJSONObject()
		for _, key := range keys {
			result.set(key, canonicalizePureValue(typed.fields[key]))
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = canonicalizePureValue(item)
		}
		return result
	default:
		return value
	}
}

func utf16Less(left, right string) bool {
	a, b := utf16.Encode([]rune(left)), utf16.Encode([]rune(right))
	for i := 0; i < len(a) && i < len(b); i++ {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return len(a) < len(b)
}

// encoding/json replaces isolated escaped surrogates; pure SEJ refuses them.
func scalarJSONText(text string) bool {
	for i := 0; i < len(text); i++ {
		if text[i] != '\\' {
			continue
		}
		i++
		if i >= len(text) || text[i] != 'u' {
			continue
		}
		if i+4 >= len(text) {
			return false
		}
		code, err := strconv.ParseUint(text[i+1:i+5], 16, 16)
		if err != nil {
			return false
		}
		i += 4
		if code >= 0xDC00 && code <= 0xDFFF {
			return false
		}
		if code >= 0xD800 && code <= 0xDBFF {
			if i+6 >= len(text) || text[i+1:i+3] != `\u` {
				return false
			}
			low, err := strconv.ParseUint(text[i+3:i+7], 16, 16)
			if err != nil || low < 0xDC00 || low > 0xDFFF {
				return false
			}
			i += 6
		}
	}
	return true
}

func canonicalizeValue(value any) any {
	switch typed := value.(type) {
	case *jsonObject:
		keys := append([]string(nil), typed.order...)
		sort.Strings(keys)
		result := newJSONObject()
		for _, key := range keys {
			result.set(key, canonicalizeValue(typed.fields[key]))
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = canonicalizeValue(item)
		}
		return result
	default:
		return value
	}
}

func encodeJSONText(value any) (string, error) {
	var builder strings.Builder
	if err := writeJSON(&builder, value); err != nil {
		return "", err
	}
	return builder.String(), nil
}

func writeJSON(builder *strings.Builder, value any) error {
	switch typed := value.(type) {
	case nil:
		builder.WriteString("null")
	case bool:
		if typed {
			builder.WriteString("true")
		} else {
			builder.WriteString("false")
		}
	case string:
		writeJSONString(builder, typed)
	case []any:
		builder.WriteByte('[')
		for index, item := range typed {
			if index > 0 {
				builder.WriteByte(',')
			}
			if err := writeJSON(builder, item); err != nil {
				return err
			}
		}
		builder.WriteByte(']')
	case *jsonObject:
		builder.WriteByte('{')
		for index, key := range typed.order {
			if index > 0 {
				builder.WriteByte(',')
			}
			writeJSONString(builder, key)
			builder.WriteByte(':')
			if err := writeJSON(builder, typed.fields[key]); err != nil {
				return err
			}
		}
		builder.WriteByte('}')
	case map[string]any:
		keys := make([]string, 0, len(typed))
		for key := range typed {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		builder.WriteByte('{')
		for index, key := range keys {
			if index > 0 {
				builder.WriteByte(',')
			}
			writeJSONString(builder, key)
			builder.WriteByte(':')
			if err := writeJSON(builder, typed[key]); err != nil {
				return err
			}
		}
		builder.WriteByte('}')
	default:
		if number, ok := numberValue(value); ok {
			builder.WriteString(numberText(number))
			return nil
		}
		return refuse("OPERAND_NOT_ADMITTED")
	}
	return nil
}

func writeJSONString(builder *strings.Builder, value string) {
	builder.WriteByte('"')
	for _, character := range value {
		switch character {
		case '"':
			builder.WriteString("\\\"")
		case '\\':
			builder.WriteString("\\\\")
		case '\n':
			builder.WriteString("\\n")
		case '\r':
			builder.WriteString("\\r")
		case '\t':
			builder.WriteString("\\t")
		case '\b':
			builder.WriteString("\\b")
		case '\f':
			builder.WriteString("\\f")
		default:
			if character < 0x20 {
				builder.WriteString(fmt.Sprintf("\\u%04x", character))
			} else {
				builder.WriteRune(character)
			}
		}
	}
	builder.WriteByte('"')
}

func stringifyValue(value any) string {
	switch typed := value.(type) {
	case nil:
		return "null"
	case string:
		return typed
	case bool:
		if typed {
			return "true"
		}
		return "false"
	default:
		if number, ok := numberValue(value); ok {
			return numberText(number)
		}
		return ""
	}
}

type graphClosureEdge struct {
	edgeID string
	from   string
	to     string
}

func directedGraphClosure(value any) any {
	graph, graphValid := value.(*jsonObject)
	if !graphValid {
		graph = newJSONObject()
	}
	declaredNodeIDs, _ := objectField(graph, "nodeIds").([]any)
	declaredEdges, _ := objectField(graph, "edges").([]any)
	declaredRootNodeIDs, _ := objectField(graph, "rootNodeIds").([]any)
	declaredTerminalNodeIDs, _ := objectField(graph, "terminalNodeIds").([]any)

	findings := []any{}
	findingKeys := map[string]bool{}
	addFinding := func(code, subject string) {
		key := code + "\x00" + subject
		if findingKeys[key] {
			return
		}
		findingKeys[key] = true
		finding := newJSONObject()
		finding.set("code", code)
		finding.set("subjectId", subject)
		findings = append(findings, finding)
	}

	if !graphValid {
		addFinding("GRAPH_INPUT_INVALID", "input")
	}
	if _, ok := objectField(graph, "nodeIds").([]any); !ok {
		addFinding("GRAPH_NODE_IDS_REQUIRED", "nodeIds")
	}
	if _, ok := objectField(graph, "edges").([]any); !ok {
		addFinding("GRAPH_EDGES_REQUIRED", "edges")
	}
	if _, ok := objectField(graph, "rootNodeIds").([]any); !ok {
		addFinding("GRAPH_ROOT_NODE_IDS_REQUIRED", "rootNodeIds")
	}
	if _, ok := objectField(graph, "terminalNodeIds").([]any); !ok {
		addFinding("GRAPH_TERMINAL_NODE_IDS_REQUIRED", "terminalNodeIds")
	}

	nodeCounts := map[string]int{}
	for _, raw := range declaredNodeIDs {
		nodeID, ok := raw.(string)
		if !ok || nodeID == "" {
			addFinding("GRAPH_NODE_ID_INVALID", stringifyValue(raw))
			continue
		}
		nodeCounts[nodeID]++
	}
	for nodeID, count := range nodeCounts {
		if count > 1 {
			addFinding("GRAPH_NODE_ID_DUPLICATE", nodeID)
		}
	}
	nodeIDs := make([]string, 0, len(nodeCounts))
	for nodeID := range nodeCounts {
		nodeIDs = append(nodeIDs, nodeID)
	}
	sort.Strings(nodeIDs)
	nodeSet := map[string]bool{}
	for _, nodeID := range nodeIDs {
		nodeSet[nodeID] = true
	}

	edgeCounts := map[string]int{}
	edges := []graphClosureEdge{}
	for _, raw := range declaredEdges {
		edge, ok := raw.(*jsonObject)
		if !ok {
			addFinding("GRAPH_EDGE_INVALID", "")
			continue
		}
		edgeIDValue, _ := edge.get("edgeId")
		fromValue, _ := edge.get("from")
		toValue, _ := edge.get("to")
		edgeID, edgeIDOK := edgeIDValue.(string)
		from, fromOK := fromValue.(string)
		to, toOK := toValue.(string)
		if !edgeIDOK || edgeID == "" || !fromOK || from == "" || !toOK || to == "" {
			addFinding("GRAPH_EDGE_INVALID", stringifyValue(edgeIDValue))
			continue
		}
		edgeCounts[edgeID]++
		edges = append(edges, graphClosureEdge{edgeID: edgeID, from: from, to: to})
	}
	for edgeID, count := range edgeCounts {
		if count > 1 {
			addFinding("GRAPH_EDGE_ID_DUPLICATE", edgeID)
		}
	}
	sort.Slice(edges, func(i, j int) bool {
		if edges[i].edgeID != edges[j].edgeID {
			return edges[i].edgeID < edges[j].edgeID
		}
		if edges[i].from != edges[j].from {
			return edges[i].from < edges[j].from
		}
		return edges[i].to < edges[j].to
	})
	for _, edge := range edges {
		if !nodeSet[edge.from] {
			addFinding("GRAPH_EDGE_SOURCE_UNRESOLVED", edge.edgeID)
		}
		if !nodeSet[edge.to] {
			addFinding("GRAPH_EDGE_TARGET_UNRESOLVED", edge.edgeID)
		}
	}

	normalizeDeclaredNodes := func(values []any, invalidCode, invalidIdentityCode string) []string {
		for _, raw := range values {
			nodeID, ok := raw.(string)
			if !ok || nodeID == "" {
				addFinding(invalidIdentityCode, stringifyValue(raw))
			}
		}
		seen := map[string]bool{}
		normalized := []string{}
		for _, raw := range values {
			nodeID, ok := raw.(string)
			if ok && nodeID != "" && !seen[nodeID] {
				seen[nodeID] = true
				normalized = append(normalized, nodeID)
			}
		}
		sort.Strings(normalized)
		for _, nodeID := range normalized {
			if !nodeSet[nodeID] {
				addFinding(invalidCode, nodeID)
			}
		}
		result := []string{}
		for _, nodeID := range normalized {
			if nodeSet[nodeID] {
				result = append(result, nodeID)
			}
		}
		return result
	}
	rootNodeIDs := normalizeDeclaredNodes(declaredRootNodeIDs, "GRAPH_ROOT_NODE_UNRESOLVED", "GRAPH_ROOT_NODE_ID_INVALID")
	terminalNodeIDs := normalizeDeclaredNodes(declaredTerminalNodeIDs, "GRAPH_TERMINAL_NODE_UNRESOLVED", "GRAPH_TERMINAL_NODE_ID_INVALID")
	terminalSet := map[string]bool{}
	for _, nodeID := range terminalNodeIDs {
		terminalSet[nodeID] = true
	}

	sort.Slice(findings, func(i, j int) bool {
		left := findings[i].(*jsonObject)
		right := findings[j].(*jsonObject)
		leftCode, _ := left.get("code")
		rightCode, _ := right.get("code")
		if leftCode != rightCode {
			return leftCode.(string) < rightCode.(string)
		}
		leftSubject, _ := left.get("subjectId")
		rightSubject, _ := right.get("subjectId")
		return leftSubject.(string) < rightSubject.(string)
	})

	edgeIDSet := map[string]bool{}
	for _, edge := range edges {
		edgeIDSet[edge.edgeID] = true
	}
	sortedEdgeIDs := make([]string, 0, len(edgeIDSet))
	for edgeID := range edgeIDSet {
		sortedEdgeIDs = append(sortedEdgeIDs, edgeID)
	}
	sort.Strings(sortedEdgeIDs)

	if len(findings) > 0 {
		result := newJSONObject()
		result.set("disposition", "REJECTED")
		result.set("nodeIds", nodeIDs)
		result.set("edgeIds", sortedEdgeIDs)
		result.set("rootNodeIds", rootNodeIDs)
		result.set("terminalNodeIds", terminalNodeIDs)
		result.set("reachableNodeIds", []any{})
		result.set("unreachableNodeIds", nodeIDs)
		result.set("traversalNodeIds", []any{})
		result.set("traversalEdgeIds", []any{})
		result.set("reachablePairs", []any{})
		result.set("terminalReachability", []any{})
		result.set("cycleComponents", []any{})
		result.set("cycleEdgeIds", []any{})
		result.set("fixedPointPasses", 0)
		result.set("findings", findings)
		return result
	}

	adjacency := map[string][]graphClosureEdge{}
	for _, nodeID := range nodeIDs {
		adjacency[nodeID] = []graphClosureEdge{}
	}
	for _, edge := range edges {
		adjacency[edge.from] = append(adjacency[edge.from], edge)
	}
	for nodeID := range adjacency {
		outgoing := adjacency[nodeID]
		sort.Slice(outgoing, func(i, j int) bool {
			if outgoing[i].to != outgoing[j].to {
				return outgoing[i].to < outgoing[j].to
			}
			return outgoing[i].edgeID < outgoing[j].edgeID
		})
	}

	type closureResult struct {
		reached []string
		passes  int
	}
	closureFrom := func(startNodeID string) closureResult {
		reached := map[string]bool{startNodeID: true}
		frontier := []string{startNodeID}
		passes := 0
		for len(frontier) > 0 {
			next := map[string]bool{}
			sort.Strings(frontier)
			for _, nodeID := range frontier {
				for _, edge := range adjacency[nodeID] {
					if !reached[edge.to] {
						reached[edge.to] = true
						next[edge.to] = true
					}
				}
			}
			frontier = frontier[:0]
			for nodeID := range next {
				frontier = append(frontier, nodeID)
			}
			passes++
		}
		list := make([]string, 0, len(reached))
		for nodeID := range reached {
			list = append(list, nodeID)
		}
		sort.Strings(list)
		return closureResult{reached: list, passes: passes}
	}
	closures := map[string]closureResult{}
	for _, nodeID := range nodeIDs {
		closures[nodeID] = closureFrom(nodeID)
	}

	reachablePairs := []any{}
	for _, from := range nodeIDs {
		for _, to := range closures[from].reached {
			pair := newJSONObject()
			pair.set("from", from)
			pair.set("to", to)
			reachablePairs = append(reachablePairs, pair)
		}
	}

	reachableNodeSet := map[string]bool{}
	for _, rootNodeID := range rootNodeIDs {
		for _, nodeID := range closures[rootNodeID].reached {
			reachableNodeSet[nodeID] = true
		}
	}
	reachableNodeIDs := make([]string, 0, len(reachableNodeSet))
	for nodeID := range reachableNodeSet {
		reachableNodeIDs = append(reachableNodeIDs, nodeID)
	}
	sort.Strings(reachableNodeIDs)
	unreachableNodeIDs := []string{}
	for _, nodeID := range nodeIDs {
		if !reachableNodeSet[nodeID] {
			unreachableNodeIDs = append(unreachableNodeIDs, nodeID)
		}
	}

	traversalNodeIDs := []string{}
	traversalEdgeIDs := []string{}
	traversedNodes := map[string]bool{}
	traversedEdges := map[string]bool{}
	frontier := append([]string(nil), rootNodeIDs...)
	for len(frontier) > 0 {
		nodeID := frontier[0]
		frontier = frontier[1:]
		if traversedNodes[nodeID] {
			continue
		}
		traversedNodes[nodeID] = true
		traversalNodeIDs = append(traversalNodeIDs, nodeID)
		for _, edge := range adjacency[nodeID] {
			if !traversedEdges[edge.edgeID] {
				traversedEdges[edge.edgeID] = true
				traversalEdgeIDs = append(traversalEdgeIDs, edge.edgeID)
			}
			if !traversedNodes[edge.to] {
				frontier = append(frontier, edge.to)
			}
		}
		sort.Strings(frontier)
	}

	terminalReachability := []any{}
	for _, nodeID := range nodeIDs {
		terminals := []any{}
		for _, reached := range closures[nodeID].reached {
			if terminalSet[reached] {
				terminals = append(terminals, reached)
			}
		}
		entry := newJSONObject()
		entry.set("nodeId", nodeID)
		entry.set("terminalNodeIds", terminals)
		terminalReachability = append(terminalReachability, entry)
	}

	assignedCycleNodes := map[string]bool{}
	cycleComponents := [][]string{}
	for _, nodeID := range nodeIDs {
		if assignedCycleNodes[nodeID] {
			continue
		}
		mutuallyReachable := []string{}
		for _, candidate := range nodeIDs {
			if containsString(closures[nodeID].reached, candidate) && containsString(closures[candidate].reached, nodeID) {
				mutuallyReachable = append(mutuallyReachable, candidate)
			}
		}
		hasSelfLoop := false
		for _, edge := range edges {
			if edge.from == nodeID && edge.to == nodeID {
				hasSelfLoop = true
				break
			}
		}
		if len(mutuallyReachable) > 1 || hasSelfLoop {
			for _, member := range mutuallyReachable {
				assignedCycleNodes[member] = true
			}
			cycleComponents = append(cycleComponents, mutuallyReachable)
		}
	}
	sort.Slice(cycleComponents, func(i, j int) bool {
		return strings.Join(cycleComponents[i], "\x00") < strings.Join(cycleComponents[j], "\x00")
	})
	cycleComponentByNode := map[string]int{}
	for index, component := range cycleComponents {
		for _, nodeID := range component {
			cycleComponentByNode[nodeID] = index
		}
	}
	cycleEdgeIDs := []string{}
	for _, edge := range edges {
		fromIndex, fromFound := cycleComponentByNode[edge.from]
		toIndex, toFound := cycleComponentByNode[edge.to]
		if fromFound && toFound && fromIndex == toIndex {
			cycleEdgeIDs = append(cycleEdgeIDs, edge.edgeID)
		}
	}
	sort.Strings(cycleEdgeIDs)

	fixedPointPasses := 0
	for _, nodeID := range nodeIDs {
		if closures[nodeID].passes > fixedPointPasses {
			fixedPointPasses = closures[nodeID].passes
		}
	}

	components := make([]any, 0, len(cycleComponents))
	for _, component := range cycleComponents {
		components = append(components, component)
	}

	result := newJSONObject()
	result.set("disposition", "CLOSED")
	result.set("nodeIds", nodeIDs)
	result.set("edgeIds", edgeIDsOf(edges))
	result.set("rootNodeIds", rootNodeIDs)
	result.set("terminalNodeIds", terminalNodeIDs)
	result.set("reachableNodeIds", reachableNodeIDs)
	result.set("unreachableNodeIds", unreachableNodeIDs)
	result.set("traversalNodeIds", traversalNodeIDs)
	result.set("traversalEdgeIds", traversalEdgeIDs)
	result.set("reachablePairs", reachablePairs)
	result.set("terminalReachability", terminalReachability)
	result.set("cycleComponents", components)
	result.set("cycleEdgeIds", cycleEdgeIDs)
	result.set("fixedPointPasses", fixedPointPasses)
	result.set("findings", []any{})
	return result
}

func edgeIDsOf(edges []graphClosureEdge) []string {
	result := make([]string, 0, len(edges))
	for _, edge := range edges {
		result = append(result, edge.edgeID)
	}
	return result
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
