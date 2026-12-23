package platform

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode/utf16"
	"unicode/utf8"
)

const programStateKey = "\x00sej-execution"

type operationShape struct {
	Required    []string `json:"required"`
	Optional    []string `json:"optional"`
	Expressions []string `json:"expressions"`
	Maps        []string `json:"maps"`
	Lists       []string `json:"lists"`
	Strings     []string `json:"strings"`
	Booleans    []string `json:"booleans"`
}
type transformationProfile struct {
	ProfileType string                    `json:"profileType"`
	ProfileID   string                    `json:"profileId"`
	Limits      map[string]int            `json:"limits"`
	Operations  map[string]operationShape `json:"operations"`
}

// TransformationProgram admits a closed pure profile and executes locally.
// No process, filesystem, database, or provider dispatch is exposed to authority.
type TransformationProgram struct {
	expressions    map[string]any
	documentInputs map[string][]string
	profile        transformationProfile
}

func LoadTransformationProgram(authority, profile []byte, authorityDigest, profileDigest string) (*TransformationProgram, error) {
	digest := func(data []byte) string { sum := sha256.Sum256(data); return "sha256:" + hex.EncodeToString(sum[:]) }
	if digest(authority) != authorityDigest || digest(profile) != profileDigest {
		return nil, refuse("SEJ_AUTHORITY_DIGEST_MISMATCH")
	}
	return NewTransformationProgram(authority, profile)
}

var (
	programContractOnce      sync.Once
	programContractAdmission *SemanticContractCatalogAdmission
	programContractErr       error
)

// programContract is the program contract, admitted by the kernel's own
// contract admission: its outer shape and its expressions are two contracts
// because each refuses with its own code.
func programContract() (*SemanticContractCatalogAdmission, error) {
	programContractOnce.Do(func() {
		programContractAdmission, programContractErr = loadProgramContract()
	})
	return programContractAdmission, programContractErr
}

func loadProgramContract() (*SemanticContractCatalogAdmission, error) {
	consumer, err := graphDispatchConsumerDirectory()
	if err != nil {
		return nil, err
	}
	schemas := filepath.Join(consumer, "..", "..", "schemas")
	read := func(name string) (any, error) {
		data, err := os.ReadFile(filepath.Join(schemas, name))
		if err != nil {
			return nil, err
		}
		return DecodeJSON(data)
	}
	primitives, err := read("semantic-primitives.schema.json")
	if err != nil {
		return nil, err
	}
	authority, err := read("semantic-transformation-authority.schema.json")
	if err != nil {
		return nil, err
	}
	authorityID, _ := DecodedField(authority, "$id").(string)
	definition := func(name string) any {
		return map[string]any{"schema": map[string]any{"$ref": authorityID + "#/$defs/" + name}}
	}
	return NewSemanticContractCatalogAdmission(map[string]any{"contracts": map[string]any{
		"primitives": map[string]any{"schema": primitives},
		"authority":  map[string]any{"schema": authority},
		"envelope":   definition("programEnvelope"),
		"expression": definition("programExpression"),
	}})
}

func exactObject(value any, required, optional []string) bool {
	obj, ok := value.(*jsonObject)
	if !ok {
		return false
	}
	for _, key := range required {
		if _, present := obj.get(key); !present {
			return false
		}
	}
	for _, key := range obj.order {
		if !containsString(required, key) && !containsString(optional, key) {
			return false
		}
	}
	return true
}

func NewTransformationProgram(authorityBytes, profileBytes []byte) (*TransformationProgram, error) {
	program := &TransformationProgram{expressions: map[string]any{}, documentInputs: map[string][]string{}}
	decoder := json.NewDecoder(bytes.NewReader(profileBytes))
	decoder.DisallowUnknownFields()
	if !json.Valid(profileBytes) || decoder.Decode(&program.profile) != nil {
		return nil, refuse("SEJ_PROFILE_REJECTED")
	}
	profile := program.profile
	ceilings := map[string]int{"steps": 200000, "depth": 64, "nodes": 20000, "stringLength": 262144, "documentBytes": 16777216}
	if profile.ProfileType != "semantic-transformation-profile.v1" || profile.ProfileID == "" || len(profile.Limits) != len(ceilings) || profile.Operations == nil {
		return nil, refuse("SEJ_PROFILE_REJECTED")
	}
	for key, ceiling := range ceilings {
		if profile.Limits[key] < 1 || profile.Limits[key] > ceiling {
			return nil, refuse("SEJ_PROFILE_REJECTED")
		}
	}
	supported := strings.Fields("literal path object array let if equals structural-equals greater-than add subtract multiply divide modulo includes lookup format join try-parse-json call refuse matches type length unique object-entries object-from-entries json-canonical map filter find some every document-select merge")
	for name, spec := range profile.Operations {
		if !containsString(supported, name) || spec.Required == nil {
			return nil, refuse("SEJ_PROFILE_REJECTED")
		}
	}
	if !json.Valid(authorityBytes) {
		return nil, refuse("SEJ_AUTHORITY_REJECTED")
	}
	authority, err := DecodeJSON(authorityBytes)
	if err != nil {
		return nil, refuse("SEJ_AUTHORITY_REJECTED")
	}
	if _, err := program.inspect(authority); err != nil {
		return nil, err
	}
	contract, err := programContract()
	if err != nil {
		return nil, err
	}
	if admitted, err := contract.Admits("envelope", authority); err != nil {
		return nil, err
	} else if !admitted {
		return nil, refuse("SEJ_AUTHORITY_REJECTED")
	}
	graph := map[string][]string{}
	order := []string{}
	for _, entry := range DecodedField(authority, "transformations").([]any) {
		id := DecodedField(entry, "id").(string)
		if _, duplicate := graph[id]; duplicate {
			return nil, refuse("SEJ_AUTHORITY_REJECTED")
		}
		for _, name := range objectList(entry.(*jsonObject), "documentInputs") {
			program.documentInputs[id] = append(program.documentInputs[id], name.(string))
		}
		program.expressions[id] = DecodedField(entry, "expression")
		graph[id] = nil
		order = append(order, id)
	}
	for _, id := range order {
		if admitted, err := contract.Admits("expression", program.expressions[id]); err != nil {
			return nil, err
		} else if !admitted {
			return nil, refuse("SEJ_EXPRESSION_REJECTED")
		}
	}
	// The contract has judged every operand. What is left is what it cannot
	// state: the profile's operators, the limits and the references.
	nodes := 0
	var admit func(any, *[]string, int) error
	admit = func(value any, refs *[]string, depth int) error {
		nodes++
		if nodes > profile.Limits["nodes"] || depth > profile.Limits["depth"] {
			return refuse("SEJ_LIMIT_EXCEEDED")
		}
		expression, _ := value.(*jsonObject)
		operation := objectText(expression, "op")
		spec, exists := profile.Operations[operation]
		if !exists {
			return refuse("SEJ_EXPRESSION_REJECTED")
		}
		for _, key := range spec.Expressions {
			if err := admit(objectField(expression, key), refs, depth+1); err != nil {
				return err
			}
		}
		for _, key := range spec.Maps {
			if children := objectChild(expression, key); children != nil {
				for _, name := range children.order {
					if err := admit(children.fields[name], refs, depth+1); err != nil {
						return err
					}
				}
			}
		}
		for _, key := range spec.Lists {
			for _, child := range objectList(expression, key) {
				if err := admit(child, refs, depth+1); err != nil {
					return err
				}
			}
		}
		if operation == "call" {
			*refs = append(*refs, objectText(expression, "target"))
		}
		if operation == "document-select" {
			declared := false
			for _, names := range program.documentInputs {
				declared = declared || containsString(names, objectText(expression, "document"))
			}
			if !declared {
				return refuse("SEJ_REFERENCE_REJECTED")
			}
		}
		if operation == "literal" {
			_, err := program.inspect(objectField(expression, "value"))
			return err
		}
		return nil
	}
	for _, id := range order {
		refs := []string{}
		if err := admit(program.expressions[id], &refs, 0); err != nil {
			return nil, err
		}
		graph[id] = refs
	}
	visited, active := map[string]bool{}, map[string]bool{}
	heights := map[string]int{}
	var visit func(string, int) error
	visit = func(id string, depth int) error {
		if depth > profile.Limits["depth"] {
			return refuse("SEJ_LIMIT_EXCEEDED")
		}
		refs, present := graph[id]
		if !present {
			return refuse("SEJ_REFERENCE_REJECTED")
		}
		if active[id] {
			return refuse("SEJ_REFERENCE_CYCLE")
		}
		if visited[id] {
			return nil
		}
		active[id] = true
		for _, next := range refs {
			if err := visit(next, depth+1); err != nil {
				return err
			}
		}
		delete(active, id)
		for _, next := range refs {
			heights[id] = max(heights[id], heights[next]+1)
		}
		if heights[id] > profile.Limits["depth"] {
			return refuse("SEJ_LIMIT_EXCEEDED")
		}
		visited[id] = true
		return nil
	}
	for _, id := range order {
		if err := visit(id, 0); err != nil {
			return nil, err
		}
	}
	return program, nil
}

func (p *TransformationProgram) inspect(value any) (int, error) {
	nodes := 0
	textUnits := 0
	var visit func(any, int) error
	visit = func(value any, depth int) error {
		nodes++
		if nodes > p.profile.Limits["nodes"] || depth > p.profile.Limits["depth"] {
			return refuse("SEJ_LIMIT_EXCEEDED")
		}
		if number, ok := numberValue(value); ok && (math.IsNaN(number) || math.IsInf(number, 0) || (number == math.Trunc(number) && math.Abs(number) > 9007199254740991)) {
			return refuse("SEJ_VALUE_REJECTED")
		}
		switch item := value.(type) {
		case string:
			if !utf8.ValidString(item) {
				return refuse("SEJ_VALUE_REJECTED")
			}
			textUnits += len(utf16.Encode([]rune(item)))
			if textUnits > p.profile.Limits["stringLength"] {
				return refuse("SEJ_LIMIT_EXCEEDED")
			}
		case *jsonObject:
			for _, key := range item.order {
				if err := visit(key, depth+1); err != nil {
					return err
				}
				if err := visit(item.fields[key], depth+1); err != nil {
					return err
				}
			}
		case []any:
			for _, child := range item {
				if err := visit(child, depth+1); err != nil {
					return err
				}
			}
		default:
			if !isPrimitive(value) {
				return refuse("SEJ_VALUE_REJECTED")
			}
		}
		return nil
	}
	err := visit(value, 0)
	return nodes, err
}

func (p *TransformationProgram) Execute(id string, input any) (any, error) {
	input = normalizeValue(input)
	documents := map[string]string{}
	byteCount := 0
	for _, name := range p.documentInputs[id] {
		source, ok := DecodedField(input, name).(string)
		if !ok {
			return nil, refuse("SEJ_DOCUMENT_REJECTED")
		}
		byteCount += len(source)
		if byteCount > p.profile.Limits["documentBytes"] {
			return nil, refuse("SEJ_DOCUMENT_LIMIT_EXCEEDED")
		}
		documents[name] = source
	}
	if len(documents) > 0 {
		values := newJSONObject()
		for _, key := range input.(*jsonObject).order {
			value := DecodedField(input, key)
			if _, bound := documents[key]; bound {
				value = nil
			}
			values.set(key, value)
		}
		input = values
	}
	if _, err := p.inspect(input); err != nil {
		return nil, err
	}
	state := &transformationExecution{program: p, documents: documents, parsed: map[documentKey]json.RawMessage{}}
	result, err := state.call(id, cloneValue(input))
	if err != nil {
		return nil, err
	}
	return denormalizeValue(result), nil
}

type transformationExecution struct {
	program      *TransformationProgram
	steps, depth int
	documents    map[string]string
	parsed       map[documentKey]json.RawMessage
}

type documentKey struct {
	name     string
	stripBom bool
}

// Documents stay outside the value budget. Only explicit selections become values.
func (s *transformationExecution) selectDocument(name string, selections any, stripBom bool) (any, error) {
	source, present := s.documents[name]
	if !present {
		return nil, refuse("SEJ_DOCUMENT_REJECTED")
	}
	list, ok := selections.([]any)
	if !ok {
		return nil, refuse("SEJ_SELECTION_REJECTED")
	}
	keys := map[string]bool{}
	for _, item := range list {
		key, keyOK := DecodedField(item, "key").(string)
		_, pathOK := DecodedField(item, "path").(string)
		mode, _ := DecodedField(item, "mode").(string)
		if !exactObject(item, []string{"key", "path", "mode"}, nil) || !keyOK || !pathOK || (mode != "type" && mode != "value") || keys[key] {
			return nil, refuse("SEJ_SELECTION_REJECTED")
		}
		keys[key] = true
	}
	cacheKey := documentKey{name, stripBom}
	document, cached := s.parsed[cacheKey]
	if !cached {
		if stripBom {
			source = strings.TrimPrefix(source, "\uFEFF")
		}
		nesting, quoted, escaped := 0, false, false
		for _, ch := range source {
			if quoted {
				if escaped {
					escaped = false
				} else if ch == '\\' {
					escaped = true
				} else if ch == '"' {
					quoted = false
				}
			} else if ch == '"' {
				quoted = true
			} else if ch == '{' || ch == '[' {
				nesting++
				if nesting > s.program.profile.Limits["depth"] {
					return nil, refuse("SEJ_DOCUMENT_LIMIT_EXCEEDED")
				}
			} else if ch == '}' || ch == ']' {
				nesting--
			}
		}
		if json.Valid([]byte(source)) {
			document = json.RawMessage(strings.TrimSpace(source))
		}
		s.parsed[cacheKey] = document
	}
	if document == nil {
		return nil, nil
	}
	result := newJSONObject()
	for _, selection := range list {
		value := document
		path := DecodedField(selection, "path").(string)
		if path != "" {
			for _, segment := range strings.Split(path, ".") {
				value = documentField(value, segment)
			}
		}
		var selected any
		if DecodedField(selection, "mode") == "type" {
			selected = "null"
			if len(value) > 0 {
				switch value[0] {
				case '{':
					selected = "object"
				case '[':
					selected = "array"
				case '"':
					selected = "string"
				case 't', 'f':
					selected = "boolean"
				case 'n':
				default:
					selected = "number"
				}
			}
		} else if len(value) > 0 {
			if !scalarJSONText(string(value)) {
				return nil, refuse("SEJ_VALUE_REJECTED")
			}
			var err error
			selected, err = DecodeJSON(value)
			if err != nil {
				return nil, refuse("SEJ_VALUE_REJECTED")
			}
			if _, err = s.program.inspect(selected); err != nil {
				return nil, err
			}
		}
		result.set(DecodedField(selection, "key").(string), selected)
		if err := s.inspect(result); err != nil {
			return nil, err
		}
	}
	return result, nil
}

// Decode keys separately so encoding/json's replacement of invalid surrogate
// escapes cannot make an invalid source key alias a valid declared path.
func documentField(value json.RawMessage, name string) json.RawMessage {
	if len(value) == 0 || value[0] != '{' {
		return nil
	}
	decoder := json.NewDecoder(bytes.NewReader(value))
	if _, err := decoder.Token(); err != nil {
		return nil
	}
	var selected json.RawMessage
	for decoder.More() {
		start := decoder.InputOffset()
		key, err := decoder.Token()
		if err != nil {
			return nil
		}
		validKey := scalarJSONText(string(value[start:decoder.InputOffset()]))
		var child json.RawMessage
		if err := decoder.Decode(&child); err != nil {
			return nil
		}
		if key == name && validKey {
			selected = child
		}
	}
	return selected
}

func (s *transformationExecution) enter() error {
	s.steps++
	s.depth++
	if s.steps > s.program.profile.Limits["steps"] || s.depth > s.program.profile.Limits["depth"] {
		return refuse("SEJ_LIMIT_EXCEEDED")
	}
	return nil
}
func (s *transformationExecution) inspect(value any) error {
	count, err := s.program.inspect(value)
	if err != nil {
		return err
	}
	s.steps += count
	if s.steps > s.program.profile.Limits["steps"] {
		return refuse("SEJ_LIMIT_EXCEEDED")
	}
	return nil
}

func (s *transformationExecution) text(length int) error {
	if length > s.program.profile.Limits["stringLength"] {
		return refuse("SEJ_LIMIT_EXCEEDED")
	}
	return nil
}
func (s *transformationExecution) call(id string, input any) (any, error) {
	expression, present := s.program.expressions[id]
	if !present {
		return nil, refuse("SEJ_REFERENCE_REJECTED")
	}
	return transformValue(expression, map[string]any{"input": input, "root": input, programStateKey: s})
}
