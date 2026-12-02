package platform

import (
	"sort"
	"unicode/utf16"
)

func NormalizeGraph(graph map[string]any) map[string]any {
	normalized := graphCopyObject(graph)

	authority := graphCopyObject(objectValue(graph["authority"]))
	authority["sourceRefs"] = graphSortTextValues(objectValue(graph["authority"])["sourceRefs"])
	normalized["authority"] = authority

	cells := []any{}
	for _, cell := range objectSlice(graph["cells"]) {
		next := graphCopyObject(cell)
		next["sourcePointers"] = graphSortTextValues(cell["sourcePointers"])
		next["sourceAuthorityDigests"] = graphSortTextValues(cell["sourceAuthorityDigests"])
		outcome := objectValue(cell["outcome"])
		if variants, present := outcome["variants"]; present && variants != nil {
			normalizedOutcome := graphCopyObject(outcome)
			normalizedOutcome["variants"] = graphSortTextValues(variants)
			next["outcome"] = normalizedOutcome
		}
		cells = append(cells, next)
	}
	graphSortBy(cells, "cellId")
	normalized["cells"] = cells

	edges := []any{}
	for _, edge := range objectSlice(graph["edges"]) {
		next := graphCopyObject(edge)
		next["sourcePointers"] = graphSortTextValues(edge["sourcePointers"])
		edges = append(edges, next)
	}
	graphSortBy(edges, "edgeId")
	normalized["edges"] = edges

	decompositions := []any{}
	for _, item := range objectSlice(graph["decompositions"]) {
		next := graphCopyObject(item)
		next["entryCellIds"] = graphSortTextValues(item["entryCellIds"])
		next["exitCellIds"] = graphSortTextValues(item["exitCellIds"])
		decompositions = append(decompositions, next)
	}
	graphSortBy(decompositions, "parentCellId")
	normalized["decompositions"] = decompositions

	edgeGroups := []any{}
	for _, group := range objectSlice(graph["edgeGroups"]) {
		next := graphCopyObject(group)
		next["edgeIds"] = graphSortTextValues(group["edgeIds"])
		if required, present := group["requiredSlotIds"]; present && required != nil {
			next["requiredSlotIds"] = graphSortTextValues(required)
		}
		edgeGroups = append(edgeGroups, next)
	}
	graphSortBy(edgeGroups, "groupId")
	normalized["edgeGroups"] = edgeGroups

	recurrenceAuthorities := []any{}
	for _, item := range objectSlice(graph["recurrenceAuthorities"]) {
		recurrenceAuthorities = append(recurrenceAuthorities, graphCopyObject(item))
	}
	graphSortBy(recurrenceAuthorities, "recurrenceAuthorityId")
	normalized["recurrenceAuthorities"] = recurrenceAuthorities

	requiredProviderSlots := []any{}
	for _, slot := range objectSlice(graph["requiredProviderSlots"]) {
		next := graphCopyObject(slot)
		next["profileConstraints"] = graphSortTextValues(slot["profileConstraints"])
		requiredProviderSlots = append(requiredProviderSlots, next)
	}
	graphSortBy(requiredProviderSlots, "slotId")
	normalized["requiredProviderSlots"] = requiredProviderSlots

	return normalized
}

func CanonicalGraphDigest(graph map[string]any) (string, error) {
	return graphDigest(NormalizeGraph(graph))
}

func NormalizeOverlay(overlay map[string]any) map[string]any {
	normalized := graphCopyObject(overlay)

	providerBindings := []any{}
	for _, item := range objectSlice(overlay["providerBindings"]) {
		providerBindings = append(providerBindings, graphCopyObject(item))
	}
	graphSortBy(providerBindings, "slotId")
	normalized["providerBindings"] = providerBindings

	physicalCells := []any{}
	for _, item := range objectSlice(overlay["physicalCells"]) {
		physicalCells = append(physicalCells, graphCopyObject(item))
	}
	graphSortBy(physicalCells, "cellId")
	normalized["physicalCells"] = physicalCells

	physicalEdges := []any{}
	for _, item := range objectSlice(overlay["physicalEdges"]) {
		physicalEdges = append(physicalEdges, graphCopyObject(item))
	}
	graphSortBy(physicalEdges, "edgeId")
	normalized["physicalEdges"] = physicalEdges

	return normalized
}

func RealizedGraphDigest(graph map[string]any, overlay map[string]any) (string, error) {
	canonical, err := CanonicalGraphDigest(graph)
	if err != nil {
		return "", err
	}
	return graphDigest(map[string]any{"canonicalGraphDigest": canonical, "overlay": NormalizeOverlay(overlay)})
}

func graphCopyObject(source map[string]any) map[string]any {
	result := make(map[string]any, len(source))
	for key, value := range source {
		result[key] = value
	}
	return result
}

// String-array members (source pointers and digests, outcome variants, entry
// and exit ids, edge ids, slot ids, profile constraints, source refs) take
// UTF-16 code-unit (ordinal) order in every language; only graph entities take
// the collation order (conformance/suites/semantic-execution-graph-compile.v1.json).
func graphSortTextValues(value any) []any {
	values := stringSlice(value)
	sort.SliceStable(values, func(i, j int) bool {
		return graphOrdinalCompare(values[i], values[j]) < 0
	})
	result := make([]any, 0, len(values))
	for _, item := range values {
		result = append(result, item)
	}
	return result
}

func graphOrdinalCompare(left, right string) int {
	leftUnits := utf16.Encode([]rune(left))
	rightUnits := utf16.Encode([]rune(right))
	for index := 0; index < len(leftUnits) && index < len(rightUnits); index++ {
		if leftUnits[index] != rightUnits[index] {
			if leftUnits[index] < rightUnits[index] {
				return -1
			}
			return 1
		}
	}
	return len(leftUnits) - len(rightUnits)
}

func graphSortBy(values []any, key string) {
	sort.SliceStable(values, func(i, j int) bool {
		return graphLocaleCompare(textValue(objectValue(values[i])[key]), textValue(objectValue(values[j])[key])) < 0
	})
}

var graphPrimaryWeights = func() [256]int {
	var weights [256]int
	for index := range weights {
		weights[index] = 1 << 20
	}
	order := []byte(" _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz")
	for position, character := range order {
		weights[character] = position
	}
	for character := byte('A'); character <= 'Z'; character++ {
		weights[character] = weights[character-'A'+'a']
	}
	return weights
}()

var graphSecondaryWeights = func() [256]int {
	var weights [256]int
	for index := range weights {
		weights[index] = 1 << 20
	}
	order := []byte(" _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789")
	for position, character := range order {
		weights[character] = position
	}
	position := len(order)
	for character := byte('a'); character <= 'z'; character++ {
		weights[character] = position
		weights[character-32] = position + 1
		position += 2
	}
	return weights
}()

func graphLocaleCompare(left, right string) int {
	leftBytes := []byte(left)
	rightBytes := []byte(right)
	limit := len(leftBytes)
	if len(rightBytes) < limit {
		limit = len(rightBytes)
	}
	for index := 0; index < limit; index++ {
		leftWeight := graphPrimaryWeights[leftBytes[index]]
		rightWeight := graphPrimaryWeights[rightBytes[index]]
		if leftWeight != rightWeight {
			if leftWeight < rightWeight {
				return -1
			}
			return 1
		}
	}
	if len(leftBytes) != len(rightBytes) {
		if len(leftBytes) < len(rightBytes) {
			return -1
		}
		return 1
	}
	for index := 0; index < limit; index++ {
		leftWeight := graphSecondaryWeights[leftBytes[index]]
		rightWeight := graphSecondaryWeights[rightBytes[index]]
		if leftWeight != rightWeight {
			if leftWeight < rightWeight {
				return -1
			}
			return 1
		}
	}
	return 0
}
