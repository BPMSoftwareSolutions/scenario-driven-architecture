package platform

import (
	"fmt"
	"regexp"
	"sort"
)

var graphControlKeys = map[string]bool{"op": true, "as": true, "path": true, "separator": true, "template": true}

var graphCollectionOperators = map[string]bool{"map": true, "flat-map": true, "filter": true, "find": true, "some": true, "every": true}

var graphPointerPattern = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

var graphPointerTrim = regexp.MustCompile(`^\.+|\.+$`)

type transformationFragment struct {
	entryCellIDs          []any
	exitCellIDs           []any
	cells                 []any
	edges                 []any
	edgeGroups            []any
	recurrenceAuthorities []any
	requiredProviderSlots []any
}

type graphExpressionChild struct {
	key  string
	node map[string]any
}

type graphEdgeOptions struct {
	selectsVariant        string
	groupID               string
	recurrenceAuthorityID string
}

type SemanticTransformationGraphCompiler struct{}

func (c SemanticTransformationGraphCompiler) Compile(transformationID string, root map[string]any, parentCellID, authorityDigest string, maximumCollectionIterations int, scopeID string) (transformationFragment, error) {
	return c.compileNode(transformationID, root, parentCellID, "expression", authorityDigest, maximumCollectionIterations, scopeID)
}

func (c SemanticTransformationGraphCompiler) compileNode(transformationID string, node map[string]any, parentCellID, pointer, authorityDigest string, maximumCollectionIterations int, scopeID string) (transformationFragment, error) {
	op := textValue(node["op"])
	safePointer := safeGraphPointer(pointer)
	cellID := "cell:mechanic:" + scopeID + ":" + safePointer
	if op == "if" {
		return c.compileIf(transformationID, node, parentCellID, pointer, cellID, authorityDigest, maximumCollectionIterations, scopeID)
	}
	result := transformationFragment{exitCellIDs: []any{cellID}}
	children := []transformationFragment{}
	for _, child := range childExpressions(node) {
		compiled, err := c.compileNode(transformationID, child.node, parentCellID, pointer+"/"+child.key, authorityDigest, maximumCollectionIterations, scopeID)
		if err != nil {
			return transformationFragment{}, err
		}
		children = append(children, compiled)
	}
	for _, child := range children {
		mergeTransformationFragment(&result, child)
	}
	providerSlotID := "slot:mechanic:" + scopeID + ":" + safePointer
	variants := []any{"VALUE"}
	if graphCollectionOperators[op] {
		variants = []any{"CONTINUE", "STOP"}
	}
	cardinality := "one"
	if len(children) > 1 {
		cardinality = "named-product"
	}
	nodeDigest, err := graphDigest(node)
	if err != nil {
		return transformationFragment{}, err
	}
	result.cells = append(result.cells, map[string]any{
		"cellId":          cellID,
		"semanticAddress": transformationID + "#/" + pointer,
		"altitude":        "mechanic",
		"parentCellId":    parentCellID,
		"input":           map[string]any{"portId": cellID + ":input", "contractId": "semantic-value.v1", "cardinality": cardinality},
		"execution": map[string]any{
			"kind":            "mechanic",
			"authorityId":     "mechanic:" + op + ".v1",
			"authorityDigest": nodeDigest,
			"protocolRef":     "cell-execution-protocol.v1",
			"providerSlotId":  providerSlotID,
			"configuration":   node,
		},
		"outcome":                map[string]any{"portId": cellID + ":outcome", "contractId": "semantic-value.v1", "variants": variants},
		"sourcePointers":         []any{"semantic-transformation.authority.json#/" + pointer},
		"sourceAuthorityDigests": []any{authorityDigest},
	})
	profileConstraints := []any{"target-neutral"}
	if !graphCollectionOperators[op] {
		profileConstraints = append(profileConstraints, "deterministic")
	}
	result.requiredProviderSlots = append(result.requiredProviderSlots, map[string]any{
		"slotId": providerSlotID, "cellId": cellID, "mechanicId": op, "profileConstraints": profileConstraints,
	})
	if len(children) == 0 {
		result.entryCellIDs = []any{cellID}
	} else {
		result.entryCellIDs = append([]any{}, children[0].entryCellIDs...)
		for index := 0; index < len(children)-1; index++ {
			result.edges = append(result.edges, transformationEdge(
				fmt.Sprintf("%s:dependency:%d", cellID, index+1), "sequence",
				textValue(children[index].exitCellIDs[0]), textValue(children[index+1].entryCellIDs[0]),
				authorityDigest, pointer, graphEdgeOptions{}))
		}
		result.edges = append(result.edges, transformationEdge(
			cellID+":dependency:result", "sequence",
			textValue(children[len(children)-1].exitCellIDs[0]), cellID,
			authorityDigest, pointer, graphEdgeOptions{}))
	}
	if graphCollectionOperators[op] {
		recurrenceAuthorityID := "recurrence:" + scopeID + ":" + safePointer
		groupID := "group:" + recurrenceAuthorityID
		recur := transformationEdge(cellID+":recur", "recurrence", cellID, cellID, authorityDigest, pointer, graphEdgeOptions{selectsVariant: "CONTINUE", groupID: groupID, recurrenceAuthorityID: recurrenceAuthorityID})
		result.edges = append(result.edges, recur)
		result.edgeGroups = append(result.edgeGroups, map[string]any{"groupId": groupID, "kind": "recurrence", "edgeIds": []any{textValue(recur["edgeId"])}, "policy": "bounded"})
		recurrenceDigest, err := graphDigest(map[string]any{
			"transformationId": transformationID, "scopeId": scopeID, "pointer": pointer,
			"maximumCollectionIterations": maximumCollectionIterations,
		})
		if err != nil {
			return transformationFragment{}, err
		}
		result.recurrenceAuthorities = append(result.recurrenceAuthorities, map[string]any{
			"recurrenceAuthorityId": recurrenceAuthorityID,
			"continuationVariant":   "CONTINUE",
			"stopVariant":           "STOP",
			"maximumIterations":     maximumCollectionIterations,
			"cancellationPolicy":    "immediate",
			"authorityDigest":       recurrenceDigest,
		})
	}
	return result, nil
}

func (c SemanticTransformationGraphCompiler) compileIf(transformationID string, node map[string]any, parentCellID, pointer, cellID, authorityDigest string, maximumCollectionIterations int, scopeID string) (transformationFragment, error) {
	when := asGraphExpression(node["when"])
	thenValue := asGraphExpression(node["then"])
	elseValue := asGraphExpression(node["else"])
	if when == nil || thenValue == nil || elseValue == nil {
		return transformationFragment{}, fmt.Errorf("TRANSFORMATION_IF_INCOMPLETE: '%s'.", pointer)
	}
	predicate, err := c.compileNode(transformationID, when, parentCellID, pointer+"/when", authorityDigest, maximumCollectionIterations, scopeID)
	if err != nil {
		return transformationFragment{}, err
	}
	selected, err := c.compileNode(transformationID, thenValue, parentCellID, pointer+"/then", authorityDigest, maximumCollectionIterations, scopeID)
	if err != nil {
		return transformationFragment{}, err
	}
	alternate, err := c.compileNode(transformationID, elseValue, parentCellID, pointer+"/else", authorityDigest, maximumCollectionIterations, scopeID)
	if err != nil {
		return transformationFragment{}, err
	}
	result := transformationFragment{entryCellIDs: append([]any{}, predicate.entryCellIDs...), exitCellIDs: []any{cellID}}
	mergeTransformationFragment(&result, predicate)
	mergeTransformationFragment(&result, selected)
	mergeTransformationFragment(&result, alternate)
	routerID := cellID + ":selection"
	whenDigest, err := graphDigest(when)
	if err != nil {
		return transformationFragment{}, err
	}
	nodeDigest, err := graphDigest(node)
	if err != nil {
		return transformationFragment{}, err
	}
	result.cells = append(result.cells, map[string]any{
		"cellId":                 routerID,
		"semanticAddress":        transformationID + "#/" + pointer + "/selection",
		"altitude":               "mechanic",
		"parentCellId":           parentCellID,
		"input":                  map[string]any{"portId": routerID + ":input", "contractId": "semantic-value.v1"},
		"execution":              map[string]any{"kind": "junction", "authorityId": "junction:boolean-selection.v1", "authorityDigest": whenDigest, "protocolRef": "cell-execution-protocol.v1"},
		"outcome":                map[string]any{"portId": routerID + ":outcome", "contractId": "semantic-value.v1", "variants": []any{"TRUE", "FALSE"}},
		"sourcePointers":         []any{"semantic-transformation.authority.json#/" + pointer + "/when"},
		"sourceAuthorityDigests": []any{authorityDigest},
	})
	resultSlotID := "slot:mechanic:" + scopeID + ":" + graphPointerPattern.ReplaceAllString(pointer, ".") + ":result"
	result.cells = append(result.cells, map[string]any{
		"cellId":                 cellID,
		"semanticAddress":        transformationID + "#/" + pointer,
		"altitude":               "mechanic",
		"parentCellId":           parentCellID,
		"input":                  map[string]any{"portId": cellID + ":input", "contractId": "semantic-value.v1"},
		"execution":              map[string]any{"kind": "mechanic", "authorityId": "mechanic:identity.v1", "authorityDigest": nodeDigest, "protocolRef": "cell-execution-protocol.v1", "providerSlotId": resultSlotID},
		"outcome":                map[string]any{"portId": cellID + ":outcome", "contractId": "semantic-value.v1", "variants": []any{"VALUE"}},
		"sourcePointers":         []any{"semantic-transformation.authority.json#/" + pointer},
		"sourceAuthorityDigests": []any{authorityDigest},
	})
	result.requiredProviderSlots = append(result.requiredProviderSlots, map[string]any{"slotId": resultSlotID, "cellId": cellID, "mechanicId": "identity", "profileConstraints": []any{"deterministic", "target-neutral"}})
	result.edges = append(result.edges, transformationEdge(routerID+":predicate", "sequence", textValue(predicate.exitCellIDs[0]), routerID, authorityDigest, pointer, graphEdgeOptions{}))
	groupID := "group:" + routerID
	trueEdge := transformationEdge(routerID+":true", "selection", routerID, textValue(selected.entryCellIDs[0]), authorityDigest, pointer, graphEdgeOptions{selectsVariant: "TRUE", groupID: groupID})
	falseEdge := transformationEdge(routerID+":false", "selection", routerID, textValue(alternate.entryCellIDs[0]), authorityDigest, pointer, graphEdgeOptions{selectsVariant: "FALSE", groupID: groupID})
	result.edges = append(result.edges, trueEdge, falseEdge)
	result.edgeGroups = append(result.edgeGroups, map[string]any{
		"groupId": groupID, "kind": "selection", "edgeIds": []any{textValue(trueEdge["edgeId"]), textValue(falseEdge["edgeId"])},
		"policy": "exactly-one", "exhaustive": true, "exclusive": true, "defaultEdgeId": textValue(falseEdge["edgeId"]),
	})
	result.edges = append(result.edges, transformationEdge(cellID+":then-result", "sequence", textValue(selected.exitCellIDs[0]), cellID, authorityDigest, pointer, graphEdgeOptions{}))
	result.edges = append(result.edges, transformationEdge(cellID+":else-result", "sequence", textValue(alternate.exitCellIDs[0]), cellID, authorityDigest, pointer, graphEdgeOptions{}))
	return result, nil
}

func mergeTransformationFragment(target *transformationFragment, source transformationFragment) {
	target.cells = append(target.cells, source.cells...)
	target.edges = append(target.edges, source.edges...)
	target.edgeGroups = append(target.edgeGroups, source.edgeGroups...)
	target.recurrenceAuthorities = append(target.recurrenceAuthorities, source.recurrenceAuthorities...)
	target.requiredProviderSlots = append(target.requiredProviderSlots, source.requiredProviderSlots...)
}

func transformationEdge(edgeID, kind, fromCellID, toCellID, authorityDigest, pointer string, options graphEdgeOptions) map[string]any {
	edge := map[string]any{
		"edgeId":          edgeID,
		"kind":            kind,
		"from":            map[string]any{"cellId": fromCellID, "portId": fromCellID + ":outcome"},
		"to":              map[string]any{"cellId": toCellID, "portId": toCellID + ":input"},
		"edgeContractId":  "semantic-value.v1",
		"authorityDigest": authorityDigest,
		"sourcePointers":  []any{"semantic-transformation.authority.json#/" + pointer},
	}
	if options.selectsVariant != "" {
		edge["selectsVariant"] = options.selectsVariant
	}
	if options.groupID != "" {
		edge["groupId"] = options.groupID
	}
	if options.recurrenceAuthorityID != "" {
		edge["recurrenceAuthorityId"] = options.recurrenceAuthorityID
	}
	return edge
}

func childExpressions(node map[string]any) []graphExpressionChild {
	keys := make([]string, 0, len(node))
	for key := range node {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	children := []graphExpressionChild{}
	for _, key := range keys {
		if graphControlKeys[key] {
			continue
		}
		value := node[key]
		if direct := asGraphExpression(value); direct != nil {
			children = append(children, graphExpressionChild{key: key, node: direct})
			continue
		}
		switch typed := value.(type) {
		case []any:
			for index, item := range typed {
				if nested := asGraphExpression(item); nested != nil {
					children = append(children, graphExpressionChild{key: fmt.Sprintf("%s/%d", key, index), node: nested})
				}
			}
		case map[string]any:
			nestedKeys := make([]string, 0, len(typed))
			for nestedKey := range typed {
				nestedKeys = append(nestedKeys, nestedKey)
			}
			sort.Strings(nestedKeys)
			for _, nestedKey := range nestedKeys {
				if nested := asGraphExpression(typed[nestedKey]); nested != nil {
					children = append(children, graphExpressionChild{key: key + "/" + nestedKey, node: nested})
				}
			}
		}
	}
	return children
}

func asGraphExpression(value any) map[string]any {
	if value == nil {
		return nil
	}
	object, ok := value.(map[string]any)
	if !ok {
		return nil
	}
	if _, ok := object["op"].(string); !ok {
		return nil
	}
	return object
}

func safeGraphPointer(pointer string) string {
	return graphPointerTrim.ReplaceAllString(graphPointerPattern.ReplaceAllString(pointer, "."), "")
}
