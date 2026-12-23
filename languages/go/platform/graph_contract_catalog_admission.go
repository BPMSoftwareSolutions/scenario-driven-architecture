package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"
)

const semanticValueContractID = "semantic-value.v1"

var errUnsupportedSchemaMechanic = errors.New("MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics")

var contractSupportedKeywords = map[string]bool{
	"$schema": true, "$id": true, "title": true, "description": true,
	"default": true, "examples": true, "$comment": true, "$defs": true,
	"$anchor": true, "$dynamicAnchor": true, "$vocabulary": true,
	"format": true, "contentEncoding": true, "contentMediaType": true,
	"contentSchema": true, "deprecated": true, "readOnly": true, "writeOnly": true,
	"type": true, "const": true, "enum": true, "minLength": true, "maxLength": true,
	"pattern": true, "minimum": true, "maximum": true, "minItems": true,
	"maxItems": true, "uniqueItems": true, "items": true, "contains": true,
	"required": true, "properties": true, "additionalProperties": true,
	"allOf": true, "anyOf": true, "oneOf": true, "not": true, "if": true,
	"then": true, "else": true, "$ref": true,
}

// GraphContractAdmission is the graph-host contract admission seam.
type GraphContractAdmission interface {
	Admits(contractID string, value any) (bool, error)
}

// SemanticContractCatalogAdmission validates values against a compiled plan's
// contract catalog, resolving aliases and cross-document references and
// supplying the platform semantic-value.v1 carrier schema when absent.
type SemanticContractCatalogAdmission struct {
	schemas   map[string]any
	documents map[string]any
}

// NewSemanticContractCatalogAdmission builds an admission from a contract catalog.
func NewSemanticContractCatalogAdmission(contractCatalog any) (*SemanticContractCatalogAdmission, error) {
	contracts := hostField(contractCatalog, "contracts")
	if hostObjectMap(contracts) == nil {
		return nil, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.")
	}
	admission := &SemanticContractCatalogAdmission{
		schemas:   map[string]any{},
		documents: map[string]any{},
	}
	for _, candidate := range contractCatalogEntries(contracts) {
		contractID := candidate.id
		if hostObjectMap(candidate.value) == nil {
			return nil, fmt.Errorf("CONTRACT_AUTHORITY_INVALID: '%s'.", contractID)
		}
		schemaRaw := hostField(candidate.value, "schema")
		if hostObjectMap(schemaRaw) == nil {
			return nil, fmt.Errorf("CONTRACT_AUTHORITY_INVALID: '%s'.", contractID)
		}
		if err := contractVerifyDigest(candidate.value, schemaRaw, contractID); err != nil {
			return nil, err
		}
		schema := contractNormalize(schemaRaw)
		admission.schemas[contractID] = schema
		for _, aliasRaw := range []any{
			hostField(candidate.value, "schemaRef"),
			hostField(candidate.value, "schemaId"),
			hostField(schemaRaw, "$id"),
		} {
			alias, ok := aliasRaw.(string)
			if !ok || alias == "" {
				continue
			}
			if _, present := admission.documents[alias]; !present {
				admission.documents[alias] = schema
			}
			if name := contractFileName(alias); name != "" {
				if _, present := admission.documents[name]; !present {
					admission.documents[name] = schema
				}
			}
		}
	}
	if _, present := admission.schemas[semanticValueContractID]; !present {
		admission.schemas[semanticValueContractID] = contractNormalize(hostSemanticValueSchema())
	}
	return admission, nil
}

// Admits reports whether value satisfies the named contract. An unknown
// contract is a missing platform capability; a value mismatch is not an error.
func (a *SemanticContractCatalogAdmission) Admits(contractID string, value any) (bool, error) {
	schema, present := a.schemas[contractID]
	if !present {
		return false, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: schema '%s' is unavailable.", contractID)
	}
	admitted, err := a.matchesSchema(schema, contractNormalize(value), schema, nil)
	if err != nil {
		if errors.Is(err, errUnsupportedSchemaMechanic) {
			return false, nil
		}
		return false, err
	}
	return admitted, nil
}

// contractReference is a reference as one document states it: the same text in
// two documents is two references.
type contractReference struct {
	document uintptr
	text     string
}

// matchesSchema judges one value. seen holds the references already followed for
// this same value, so a contract that refers to itself ends; a nested value is
// another value and starts with none.
func (a *SemanticContractCatalogAdmission) matchesSchema(schema any, value any, root any, seen map[contractReference]bool) (bool, error) {
	fields, ok := schema.(map[string]any)
	if !ok {
		return false, errUnsupportedSchemaMechanic
	}
	for key := range fields {
		if !contractSupportedKeywords[key] {
			return false, errUnsupportedSchemaMechanic
		}
	}
	reference, referring := fields["$ref"].(string)
	visit := contractReference{document: reflect.ValueOf(root).Pointer(), text: reference}
	if referring && !seen[visit] {
		target, targetRoot, err := a.resolveSchemaReference(reference, root)
		if err != nil {
			return false, err
		}
		nextSeen := map[contractReference]bool{visit: true}
		for key := range seen {
			nextSeen[key] = true
		}
		matched, err := a.matchesSchema(target, value, targetRoot, nextSeen)
		if err != nil {
			return false, err
		}
		if !matched {
			return false, nil
		}
	}
	if constant, present := fields["const"]; present && !contractEqual(value, constant) {
		return false, nil
	}
	if enumValue, present := fields["enum"]; present {
		if candidates, ok := enumValue.([]any); ok && !contractContains(candidates, value) {
			return false, nil
		}
	}
	if allOf, present := fields["allOf"]; present {
		conjuncts, ok := allOf.([]any)
		if !ok {
			return false, nil
		}
		for _, conjunct := range conjuncts {
			child, ok := conjunct.(map[string]any)
			if !ok {
				return false, nil
			}
			matched, err := a.matchesSchema(child, value, root, seen)
			if err != nil {
				return false, err
			}
			if !matched {
				return false, nil
			}
		}
	}
	if anyOf, present := fields["anyOf"]; present {
		branches, ok := anyOf.([]any)
		if !ok {
			return false, nil
		}
		admitted := false
		for _, branch := range branches {
			child, ok := branch.(map[string]any)
			if !ok {
				continue
			}
			matched, err := a.matchesSchema(child, value, root, seen)
			if err != nil {
				return false, err
			}
			if matched {
				admitted = true
				break
			}
		}
		if !admitted {
			return false, nil
		}
	}
	if oneOf, present := fields["oneOf"]; present {
		branches, ok := oneOf.([]any)
		if !ok {
			return false, nil
		}
		matched := 0
		for _, branch := range branches {
			child, ok := branch.(map[string]any)
			if !ok {
				continue
			}
			admitted, err := a.matchesSchema(child, value, root, seen)
			if err != nil {
				return false, err
			}
			if admitted {
				matched++
			}
		}
		if matched != 1 {
			return false, nil
		}
	}
	if negated, present := fields["not"]; present {
		child, ok := negated.(map[string]any)
		if ok {
			matched, err := a.matchesSchema(child, value, root, seen)
			if err != nil {
				return false, err
			}
			if matched {
				return false, nil
			}
		}
	}
	if condition, present := fields["if"]; present {
		satisfied := false
		if child, ok := condition.(map[string]any); ok {
			matched, err := a.matchesSchema(child, value, root, seen)
			if err != nil {
				return false, err
			}
			satisfied = matched
		}
		branch := fields["else"]
		if satisfied {
			branch = fields["then"]
		}
		if child, ok := branch.(map[string]any); ok {
			matched, err := a.matchesSchema(child, value, root, seen)
			if err != nil {
				return false, err
			}
			if !matched {
				return false, nil
			}
		}
	}
	if expectedType, present := fields["type"]; present && expectedType != nil {
		admittedTypes, ok := expectedType.([]any)
		if !ok {
			admittedTypes = []any{expectedType}
		}
		admitted := false
		for _, candidate := range admittedTypes {
			if contractTypeMatches(fmt.Sprint(candidate), value) {
				admitted = true
				break
			}
		}
		if !admitted {
			return false, nil
		}
	}
	if text, ok := value.(string); ok {
		if minimumLength, present := fields["minLength"]; present {
			length, ok := contractInteger(minimumLength)
			if !ok || utf8.RuneCountInString(text) < length {
				return false, nil
			}
		}
		if maximumLength, present := fields["maxLength"]; present {
			length, ok := contractInteger(maximumLength)
			if !ok || utf8.RuneCountInString(text) > length {
				return false, nil
			}
		}
		if pattern, present := fields["pattern"]; present {
			expression, ok := pattern.(string)
			if !ok {
				return false, nil
			}
			matches, err := contractPattern(expression)
			if err != nil {
				return false, errUnsupportedSchemaMechanic
			}
			if !matches(text) {
				return false, nil
			}
		}
	}
	if number, ok := contractNumber(value); ok {
		if minimum, present := fields["minimum"]; present {
			bound, ok := contractNumber(minimum)
			if !ok || number < bound {
				return false, nil
			}
		}
		if maximum, present := fields["maximum"]; present {
			bound, ok := contractNumber(maximum)
			if !ok || number > bound {
				return false, nil
			}
		}
	}
	if items, ok := value.([]any); ok {
		if minimumItems, present := fields["minItems"]; present {
			bound, ok := contractInteger(minimumItems)
			if !ok || len(items) < bound {
				return false, nil
			}
		}
		if maximumItems, present := fields["maxItems"]; present {
			bound, ok := contractInteger(maximumItems)
			if !ok || len(items) > bound {
				return false, nil
			}
		}
		if unique, _ := fields["uniqueItems"].(bool); unique {
			for index := range items {
				for other := index + 1; other < len(items); other++ {
					if contractEqual(items[index], items[other]) {
						return false, nil
					}
				}
			}
		}
		if itemSchema, ok := fields["items"].(map[string]any); ok {
			for _, item := range items {
				matched, err := a.matchesSchema(itemSchema, item, root, nil)
				if err != nil {
					return false, err
				}
				if !matched {
					return false, nil
				}
			}
		}
		if containsSchema, ok := fields["contains"].(map[string]any); ok {
			found := false
			for _, item := range items {
				matched, err := a.matchesSchema(containsSchema, item, root, nil)
				if err != nil {
					return false, err
				}
				if matched {
					found = true
					break
				}
			}
			if !found {
				return false, nil
			}
		}
	}
	if object, ok := value.(map[string]any); ok {
		if required, present := fields["required"]; present {
			names, ok := required.([]any)
			if !ok {
				return false, nil
			}
			for _, name := range names {
				if _, found := object[fmt.Sprint(name)]; !found {
					return false, nil
				}
			}
		}
		properties := map[string]any{}
		if declared, present := fields["properties"]; present {
			declaredProperties, ok := declared.(map[string]any)
			if !ok {
				return false, nil
			}
			properties = declaredProperties
		}
		if additional, ok := fields["additionalProperties"].(bool); ok && !additional {
			for key := range object {
				if _, found := properties[key]; !found {
					return false, nil
				}
			}
		}
		if additional, ok := fields["additionalProperties"].(map[string]any); ok {
			for key, candidate := range object {
				if _, found := properties[key]; found {
					continue
				}
				matched, err := a.matchesSchema(additional, candidate, root, nil)
				if err != nil {
					return false, err
				}
				if !matched {
					return false, nil
				}
			}
		}
		for key, childSchema := range properties {
			candidate, found := object[key]
			if !found {
				continue
			}
			child, ok := childSchema.(map[string]any)
			if !ok {
				continue
			}
			matched, err := a.matchesSchema(child, candidate, root, nil)
			if err != nil {
				return false, err
			}
			if !matched {
				return false, nil
			}
		}
	}
	return true, nil
}

func (a *SemanticContractCatalogAdmission) resolveSchemaReference(reference string, root any) (any, any, error) {
	documentReference := reference
	fragment := ""
	if index := strings.Index(reference, "#"); index >= 0 {
		documentReference = reference[:index]
		fragment = reference[index+1:]
	}
	var document any
	if documentReference == "" {
		document = root
	} else if resolved, present := a.documents[documentReference]; present {
		document = resolved
	} else {
		return nil, nil, errUnsupportedSchemaMechanic
	}
	target := document
	for _, rawSegment := range strings.Split(fragment, "/") {
		if rawSegment == "" {
			continue
		}
		segment := strings.ReplaceAll(strings.ReplaceAll(rawSegment, "~1", "/"), "~0", "~")
		switch typed := target.(type) {
		case []any:
			index, err := strconv.Atoi(segment)
			if err != nil || index < 0 || index >= len(typed) {
				return nil, nil, errUnsupportedSchemaMechanic
			}
			target = typed[index]
		case map[string]any:
			target = typed[segment]
		default:
			return nil, nil, errUnsupportedSchemaMechanic
		}
		if target == nil {
			return nil, nil, errUnsupportedSchemaMechanic
		}
	}
	if _, ok := target.(map[string]any); !ok {
		return nil, nil, errUnsupportedSchemaMechanic
	}
	return target, document, nil
}

type contractCatalogCandidate struct {
	id    string
	value any
}

func contractCatalogEntries(contracts any) []contractCatalogCandidate {
	switch typed := contracts.(type) {
	case *jsonObject:
		entries := make([]contractCatalogCandidate, 0, typed.length())
		for _, key := range typed.order {
			entries = append(entries, contractCatalogCandidate{id: key, value: typed.fields[key]})
		}
		return entries
	case map[string]any:
		keys := make([]string, 0, len(typed))
		for key := range typed {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		entries := make([]contractCatalogCandidate, 0, len(keys))
		for _, key := range keys {
			entries = append(entries, contractCatalogCandidate{id: key, value: typed[key]})
		}
		return entries
	default:
		return nil
	}
}

func contractVerifyDigest(entry any, schema any, contractID string) error {
	declared, _ := hostField(entry, "schemaDigest").(string)
	if declared == "" {
		return nil
	}
	encoded, err := json.Marshal(schema)
	if err != nil {
		return err
	}
	digest := sha256.Sum256(encoded)
	observed := hex.EncodeToString(digest[:])
	if !strings.EqualFold(observed, strings.TrimPrefix(declared, "sha256:")) {
		subject, _ := hostField(entry, "schemaId").(string)
		if subject == "" {
			subject = contractID
		}
		return fmt.Errorf("CONTRACT_AUTHORITY_DIGEST_MISMATCH: '%s'", subject)
	}
	return nil
}

func contractNormalize(value any) any {
	switch typed := value.(type) {
	case *jsonObject:
		result := make(map[string]any, typed.length())
		for _, key := range typed.order {
			result[key] = contractNormalize(typed.fields[key])
		}
		return result
	case map[string]any:
		result := make(map[string]any, len(typed))
		for key, item := range typed {
			result[key] = contractNormalize(item)
		}
		return result
	case []any:
		result := make([]any, len(typed))
		for index, item := range typed {
			result[index] = contractNormalize(item)
		}
		return result
	default:
		return value
	}
}

// contractPattern compiles a schema pattern, an ECMA-262 regular expression.
// Go's RE2 has no lookaround, so the JSON Schema idiom of lookaheads at the
// start of an anchored pattern, ^(?!X)(?=Y)rest, is evaluated as RE2 parts:
// each lookahead body matched at the start of the text, then ^rest. Any other
// construct RE2 cannot compile cannot be judged and fails closed.
func contractPattern(expression string) (func(string) bool, error) {
	compiled, err := regexp.Compile(expression)
	if err == nil {
		return compiled.MatchString, nil
	}
	if !strings.HasPrefix(expression, "^") {
		return nil, err
	}
	type lookahead struct {
		negative bool
		body     *regexp.Regexp
	}
	lookaheads := []lookahead{}
	rest := expression[1:]
	for strings.HasPrefix(rest, "(?!") || strings.HasPrefix(rest, "(?=") {
		end := contractPatternGroupEnd(rest)
		if end < 0 {
			return nil, err
		}
		body, bodyErr := regexp.Compile("^(?:" + rest[3:end] + ")")
		if bodyErr != nil {
			return nil, bodyErr
		}
		lookaheads = append(lookaheads, lookahead{negative: rest[2] == '!', body: body})
		rest = rest[end+1:]
	}
	if len(lookaheads) == 0 || contractPatternHasTopLevelAlternation(rest) {
		return nil, err
	}
	remainder, err := regexp.Compile("^(?:" + rest + ")")
	if err != nil {
		return nil, err
	}
	return func(text string) bool {
		for _, condition := range lookaheads {
			if condition.body.MatchString(text) == condition.negative {
				return false
			}
		}
		return remainder.MatchString(text)
	}, nil
}

// contractPatternGroupEnd is the index of the parenthesis closing the group
// that opens pattern, skipping escapes and character classes; -1 if none.
func contractPatternGroupEnd(pattern string) int {
	depth := 0
	inClass := false
	for index := 0; index < len(pattern); index++ {
		switch character := pattern[index]; {
		case character == '\\':
			index++
		case inClass:
			if character == ']' {
				inClass = false
			}
		case character == '[':
			inClass = true
		case character == '(':
			depth++
		case character == ')':
			depth--
			if depth == 0 {
				return index
			}
		}
	}
	return -1
}

// contractPatternHasTopLevelAlternation reports a | outside every group and
// class, where the leading lookaheads would bind to the first alternative only.
func contractPatternHasTopLevelAlternation(pattern string) bool {
	depth := 0
	inClass := false
	for index := 0; index < len(pattern); index++ {
		switch character := pattern[index]; {
		case character == '\\':
			index++
		case inClass:
			if character == ']' {
				inClass = false
			}
		case character == '[':
			inClass = true
		case character == '(':
			depth++
		case character == ')':
			depth--
		case character == '|' && depth == 0:
			return true
		}
	}
	return false
}

func contractFileName(reference string) string {
	if index := strings.LastIndex(reference, "/"); index >= 0 {
		return reference[index+1:]
	}
	return reference
}

func contractContains(candidates []any, value any) bool {
	for _, candidate := range candidates {
		if contractEqual(value, candidate) {
			return true
		}
	}
	return false
}

func contractEqual(left any, right any) bool {
	if leftNumber, ok := contractNumber(left); ok {
		rightNumber, ok := contractNumber(right)
		return ok && leftNumber == rightNumber
	}
	switch typed := left.(type) {
	case nil:
		return right == nil
	case bool:
		other, ok := right.(bool)
		return ok && typed == other
	case string:
		other, ok := right.(string)
		return ok && typed == other
	case []any:
		other, ok := right.([]any)
		if !ok || len(typed) != len(other) {
			return false
		}
		for index := range typed {
			if !contractEqual(typed[index], other[index]) {
				return false
			}
		}
		return true
	case map[string]any:
		other, ok := right.(map[string]any)
		if !ok || len(typed) != len(other) {
			return false
		}
		for key, item := range typed {
			otherItem, found := other[key]
			if !found || !contractEqual(item, otherItem) {
				return false
			}
		}
		return true
	default:
		return false
	}
}

func contractTypeMatches(name string, value any) bool {
	switch name {
	case "object":
		_, ok := value.(map[string]any)
		return ok
	case "array":
		_, ok := value.([]any)
		return ok
	case "string":
		_, ok := value.(string)
		return ok
	case "integer":
		number, ok := contractNumber(value)
		return ok && number == math.Trunc(number)
	case "number":
		_, ok := contractNumber(value)
		return ok
	case "boolean":
		_, ok := value.(bool)
		return ok
	case "null":
		return value == nil
	default:
		return false
	}
}

func contractNumber(value any) (float64, bool) {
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

func contractInteger(value any) (int, bool) {
	number, ok := contractNumber(value)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) || number != math.Trunc(number) {
		return 0, false
	}
	return int(number), true
}
