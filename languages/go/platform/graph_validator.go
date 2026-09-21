package platform

import (
	"reflect"
	"sort"
	"strconv"
)

type GraphFinding struct {
	Code      string `json:"code"`
	SubjectID string `json:"subjectId"`
	Message   string `json:"message"`
}

type GraphAdmission struct {
	Disposition string         `json:"disposition"`
	Findings    []GraphFinding `json:"findings"`
}

type SemanticExecutionGraphValidator struct{}

func (SemanticExecutionGraphValidator) Validate(graph map[string]any, overlay map[string]any) GraphAdmission {
	findings := []GraphFinding{}
	cellByID := map[string]map[string]any{}
	for _, cell := range objectSlice(graph["cells"]) {
		cellByID[textValue(cell["cellId"])] = cell
	}
	edgeByID := map[string]map[string]any{}
	for _, edge := range objectSlice(graph["edges"]) {
		edgeByID[textValue(edge["edgeId"])] = edge
	}
	groupByID := map[string]map[string]any{}
	for _, group := range objectSlice(graph["edgeGroups"]) {
		groupByID[textValue(group["groupId"])] = group
	}
	recurrenceByID := map[string]map[string]any{}
	for _, item := range objectSlice(graph["recurrenceAuthorities"]) {
		recurrenceByID[textValue(item["recurrenceAuthorityId"])] = item
	}
	for _, id := range graphDuplicates(graphTextColumn(graph["cells"], "cellId")) {
		findings = append(findings, GraphFinding{"DUPLICATE_CELL_ID", id, "Cell identity is not unique."})
	}
	for _, id := range graphDuplicates(graphTextColumn(graph["edges"], "edgeId")) {
		findings = append(findings, GraphFinding{"DUPLICATE_EDGE_ID", id, "Edge identity is not unique."})
	}
	for _, id := range graphDuplicates(graphTextColumn(graph["edgeGroups"], "groupId")) {
		findings = append(findings, GraphFinding{"DUPLICATE_GROUP_ID", id, "Edge-group identity is not unique."})
	}
	for _, id := range graphDuplicates(graphTextColumn(graph["requiredProviderSlots"], "slotId")) {
		findings = append(findings, GraphFinding{"DUPLICATE_PROVIDER_SLOT_ID", id, "Provider-slot identity is not unique."})
	}
	for _, id := range graphDuplicates(graphTextColumn(graph["recurrenceAuthorities"], "recurrenceAuthorityId")) {
		findings = append(findings, GraphFinding{"DUPLICATE_RECURRENCE_AUTHORITY_ID", id, "Recurrence authority identity is not unique."})
	}
	if _, present := cellByID[textValue(graph["rootCellId"])]; !present {
		rootCellID := textValue(graph["rootCellId"])
		findings = append(findings, GraphFinding{"MISSING_ROOT_CELL", rootCellID, "The graph root does not resolve to a cell."})
	}
	for _, cell := range objectSlice(graph["cells"]) {
		cellID := textValue(cell["cellId"])
		if textValue(objectValue(cell["execution"])["protocolRef"]) != "cell-execution-protocol.v1" {
			findings = append(findings, GraphFinding{"MISSING_CELL_PROTOCOL", cellID, "Cell does not reference the universal protocol."})
		}
		if len(stringSlice(cell["sourcePointers"])) == 0 || len(stringSlice(cell["sourceAuthorityDigests"])) == 0 {
			findings = append(findings, GraphFinding{"MISSING_SOURCE_LINEAGE", cellID, "Cell source pointer and authority digest are required."})
		}
		parentCellID := textValue(cell["parentCellId"])
		if parentCellID != "" {
			if _, present := cellByID[parentCellID]; !present {
				findings = append(findings, GraphFinding{"MISSING_PARENT_CELL", cellID, "Parent '" + parentCellID + "' does not exist."})
			}
		}
		if textValue(cell["altitude"]) == "physical" && textValue(objectValue(cell["execution"])["primitiveProfileId"]) == "" {
			findings = append(findings, GraphFinding{"MISSING_PHYSICAL_PRIMITIVE_PROFILE", cellID, "Physical cells require a primitive profile."})
		}
		outgoing := 0
		for _, edge := range objectSlice(graph["edges"]) {
			kind := textValue(edge["kind"])
			if textValue(objectValue(edge["from"])["cellId"]) == cellID && kind != "return" && kind != "testimony" {
				outgoing++
			}
		}
		terminal, _ := cell["terminal"].(bool)
		if terminal && outgoing > 0 {
			findings = append(findings, GraphFinding{"TERMINAL_CELL_HAS_OUTGOING_EDGE", cellID, "Terminal cells cannot continue executable topology."})
		}
	}
	for _, edge := range objectSlice(graph["edges"]) {
		edgeID := textValue(edge["edgeId"])
		from := cellByID[textValue(objectValue(edge["from"])["cellId"])]
		to := cellByID[textValue(objectValue(edge["to"])["cellId"])]
		if from == nil || to == nil {
			findings = append(findings, GraphFinding{"ORPHAN_EDGE", edgeID, "One or both edge endpoints do not exist."})
			continue
		}
		kind := textValue(edge["kind"])
		if textValue(objectValue(from["outcome"])["portId"]) != textValue(objectValue(edge["from"])["portId"]) {
			findings = append(findings, GraphFinding{"EDGE_SOURCE_PORT_MISMATCH", edgeID, "Edge source is not the cell outcome port."})
		}
		if kind != "return" && textValue(objectValue(to["input"])["portId"]) != textValue(objectValue(edge["to"])["portId"]) {
			findings = append(findings, GraphFinding{"EDGE_DESTINATION_PORT_MISMATCH", edgeID, "Edge destination is not the cell input port."})
		}
		if kind == "return" && textValue(objectValue(to["outcome"])["portId"]) != textValue(objectValue(edge["to"])["portId"]) {
			findings = append(findings, GraphFinding{"RETURN_PORT_MISMATCH", edgeID, "Return edge must target the parent outcome port."})
		}
		if textValue(objectValue(from["outcome"])["contractId"]) != textValue(objectValue(to["input"])["contractId"]) && kind != "return" && textValue(edge["bindingAuthorityId"]) == "" {
			findings = append(findings, GraphFinding{"EDGE_CONTRACT_MISMATCH", edgeID, "Different endpoint contracts require binding authority."})
		}
		if groupID := textValue(edge["groupId"]); groupID != "" {
			if _, present := groupByID[groupID]; !present {
				findings = append(findings, GraphFinding{"MISSING_EDGE_GROUP", edgeID, "Group '" + groupID + "' does not exist."})
			}
		}
		if selectsVariant := textValue(edge["selectsVariant"]); selectsVariant != "" {
			if !graphContains(stringSlice(objectValue(from["outcome"])["variants"]), selectsVariant) {
				findings = append(findings, GraphFinding{"UNDECLARED_BRANCH_VARIANT", edgeID, "Edge selects '" + selectsVariant + "', which '" + textValue(from["cellId"]) + "' does not declare."})
			}
		}
		if kind == "recurrence" {
			authorityID := textValue(edge["recurrenceAuthorityId"])
			if authorityID == "" {
				findings = append(findings, GraphFinding{"UNDECLARED_RECURRENCE", edgeID, "Recurrence edge has no admitted bounded authority."})
			} else if authority, present := recurrenceByID[authorityID]; present {
				admittedVariants := stringSlice(authority["continuationVariants"])
				if len(admittedVariants) == 0 {
					admittedVariants = []string{textValue(authority["continuationVariant"])}
				}
				selectsVariant := textValue(edge["selectsVariant"])
				if selectsVariant == "" || !graphContains(admittedVariants, selectsVariant) {
					display := selectsVariant
					if display == "" {
						display = "<missing>"
					}
					findings = append(findings, GraphFinding{"RECURRENCE_CONTINUATION_VARIANT_MISMATCH", edgeID, "Recurrence edge variant '" + display + "' is not admitted by '" + authorityID + "'."})
				}
			} else {
				findings = append(findings, GraphFinding{"UNDECLARED_RECURRENCE", edgeID, "Recurrence edge has no admitted bounded authority."})
			}
		}
	}
	for _, authority := range objectSlice(graph["recurrenceAuthorities"]) {
		authorityID := textValue(authority["recurrenceAuthorityId"])
		maximum, isNumber := graphInteger(authority["maximumIterations"])
		if !isNumber || maximum < 1 {
			findings = append(findings, GraphFinding{"INVALID_RECURRENCE_BOUND", authorityID, "Recurrence maximumIterations must be a positive integer."})
		}
		if textValue(authority["budgetContractId"]) != "" && textValue(authority["budgetValuePath"]) == "" {
			findings = append(findings, GraphFinding{"RECURRENCE_BUDGET_VALUE_PATH_REQUIRED", authorityID, "An input-bound recurrence budget requires budgetValuePath."})
		}
		if textValue(authority["budgetValuePath"]) != "" && textValue(authority["budgetContractId"]) == "" {
			findings = append(findings, GraphFinding{"RECURRENCE_BUDGET_CONTRACT_REQUIRED", authorityID, "budgetValuePath requires budgetContractId."})
		}
		recurrenceEdges := []map[string]any{}
		for _, edge := range objectSlice(graph["edges"]) {
			if textValue(edge["kind"]) == "recurrence" && textValue(edge["recurrenceAuthorityId"]) == authorityID {
				recurrenceEdges = append(recurrenceEdges, edge)
			}
		}
		sourceVariants := []string{}
		for _, edge := range recurrenceEdges {
			if cell := cellByID[textValue(objectValue(edge["from"])["cellId"])]; cell != nil {
				sourceVariants = append(sourceVariants, stringSlice(objectValue(cell["outcome"])["variants"])...)
			}
		}
		if !graphContains(sourceVariants, textValue(authority["stopVariant"])) {
			findings = append(findings, GraphFinding{"RECURRENCE_STOP_VARIANT_UNDECLARED", authorityID, "No recurrence source declares stop variant '" + textValue(authority["stopVariant"]) + "'."})
		}
		if textValue(authority["cancellationPolicy"]) == "route-cancelled" {
			destinations := []string{}
			seenDestinations := map[string]bool{}
			for _, edge := range recurrenceEdges {
				destination := textValue(objectValue(edge["to"])["cellId"])
				if !seenDestinations[destination] {
					seenDestinations[destination] = true
					destinations = append(destinations, destination)
				}
			}
			for _, destinationID := range destinations {
				hasCancellation := false
				for _, edge := range objectSlice(graph["edges"]) {
					if textValue(objectValue(edge["from"])["cellId"]) == destinationID && textValue(edge["kind"]) == "cancellation" {
						hasCancellation = true
					}
				}
				if !hasCancellation {
					findings = append(findings, GraphFinding{"RECURRENCE_CANCELLATION_ROUTE_MISSING", destinationID, "Recurrence '" + authorityID + "' requires a cancellation edge at its iteration boundary."})
				}
			}
		}
	}
	for _, group := range objectSlice(graph["edgeGroups"]) {
		groupID := textValue(group["groupId"])
		for _, edgeID := range stringSlice(group["edgeIds"]) {
			if _, present := edgeByID[edgeID]; !present {
				findings = append(findings, GraphFinding{"MISSING_GROUP_EDGE", groupID, "Group edge '" + edgeID + "' does not exist."})
			}
		}
		members := []map[string]any{}
		for _, edgeID := range stringSlice(group["edgeIds"]) {
			if edge, present := edgeByID[edgeID]; present {
				members = append(members, edge)
			}
		}
		for _, edge := range members {
			// Graph-v2 declares success, failure and cancellation settlement
			// routes into the same named join group; graph-v1 keeps its strict
			// kind equality.
			settlementRoute := textValue(graph["graphType"]) == "sda-semantic-execution-graph.v2" && textValue(group["kind"]) == "join" &&
				(textValue(edge["kind"]) == "failure" || textValue(edge["kind"]) == "cancellation")
			if textValue(edge["groupId"]) != groupID || (textValue(edge["kind"]) != textValue(group["kind"]) && !settlementRoute) {
				findings = append(findings, GraphFinding{"EDGE_GROUP_MEMBERSHIP_MISMATCH", groupID, "Group members must name the group and topology kind."})
				break
			}
		}
		if textValue(group["kind"]) == "selection" {
			exhaustive, _ := group["exhaustive"].(bool)
			if !exhaustive {
				findings = append(findings, GraphFinding{"NON_EXHAUSTIVE_BRANCH_AUTHORITY", groupID, "Selection groups must be explicitly exhaustive."})
			}
			exclusive, _ := group["exclusive"].(bool)
			if !exclusive {
				findings = append(findings, GraphFinding{"NON_EXCLUSIVE_BRANCH_AUTHORITY", groupID, "Selection groups must be explicitly exclusive."})
			}
			variants := []string{}
			for _, edge := range members {
				if variant := textValue(edge["selectsVariant"]); variant != "" {
					variants = append(variants, variant)
				}
			}
			for _, variant := range graphDuplicates(variants) {
				findings = append(findings, GraphFinding{"DUPLICATE_BRANCH_VARIANT", groupID, "Variant '" + variant + "' is selected more than once."})
			}
			if defaultEdgeID := textValue(group["defaultEdgeId"]); defaultEdgeID != "" {
				if !graphContains(stringSlice(group["edgeIds"]), defaultEdgeID) {
					findings = append(findings, GraphFinding{"INVALID_DEFAULT_EDGE", groupID, "Default edge is not a group member."})
				}
			}
		}
		if textValue(group["kind"]) == "broadcast" && textValue(group["policy"]) != "all" {
			findings = append(findings, GraphFinding{"INVALID_BROADCAST_POLICY", groupID, "Broadcast requires the all policy."})
		}
		if textValue(group["kind"]) == "join" {
			produced := map[string]bool{}
			for _, edge := range members {
				if slotID := textValue(edge["joinSlotId"]); slotID != "" {
					produced[slotID] = true
				}
			}
			for _, slotID := range stringSlice(group["requiredSlotIds"]) {
				if !produced[slotID] {
					findings = append(findings, GraphFinding{"JOIN_INPUT_UNSATISFIED", groupID, "Required join slot '" + slotID + "' has no producer."})
				}
			}
		}
	}
	for _, edge := range undeclaredCycleEdges(graph) {
		findings = append(findings, GraphFinding{"UNDECLARED_RECURRENCE", textValue(edge["edgeId"]), "Cycle is reachable without traversing an admitted recurrence edge."})
	}
	if _, present := cellByID[textValue(graph["rootCellId"])]; present {
		reached := map[string]bool{}
		pending := []string{textValue(graph["rootCellId"])}
		for len(pending) > 0 {
			current := pending[0]
			pending = pending[1:]
			if reached[current] {
				continue
			}
			reached[current] = true
			for _, edge := range objectSlice(graph["edges"]) {
				if textValue(objectValue(edge["from"])["cellId"]) == current {
					pending = append(pending, textValue(objectValue(edge["to"])["cellId"]))
				}
			}
			for _, item := range objectSlice(graph["decompositions"]) {
				if textValue(item["parentCellId"]) == current {
					pending = append(pending, stringSlice(item["entryCellIds"])...)
				}
			}
		}
		for _, cell := range objectSlice(graph["cells"]) {
			if !reached[textValue(cell["cellId"])] {
				findings = append(findings, GraphFinding{"UNREACHABLE_CELL", textValue(cell["cellId"]), "Cell is not reachable from the graph root."})
			}
		}
	}
	for _, decomposition := range objectSlice(graph["decompositions"]) {
		parentCellID := textValue(decomposition["parentCellId"])
		if _, present := cellByID[parentCellID]; !present {
			findings = append(findings, GraphFinding{"MISSING_DECOMPOSITION_PARENT", parentCellID, "Decomposition parent does not exist."})
		}
		for _, id := range append(stringSlice(decomposition["entryCellIds"]), stringSlice(decomposition["exitCellIds"])...) {
			if _, present := cellByID[id]; !present {
				findings = append(findings, GraphFinding{"MISSING_DECOMPOSITION_CELL", id, "Decomposition entry or exit does not exist."})
			}
		}
		for _, id := range stringSlice(decomposition["exitCellIds"]) {
			hasReturn := false
			for _, edge := range objectSlice(graph["edges"]) {
				if textValue(edge["kind"]) == "return" && textValue(objectValue(edge["from"])["cellId"]) == id && textValue(objectValue(edge["to"])["cellId"]) == parentCellID {
					hasReturn = true
				}
			}
			if !hasReturn {
				findings = append(findings, GraphFinding{"MISSING_RETURN_PATH", id, "Every decomposition exit requires an explicit return edge."})
			}
		}
	}
	for _, slot := range objectSlice(graph["requiredProviderSlots"]) {
		cell := cellByID[textValue(slot["cellId"])]
		if cell == nil || textValue(objectValue(cell["execution"])["providerSlotId"]) != textValue(slot["slotId"]) {
			findings = append(findings, GraphFinding{"PROVIDER_SLOT_CELL_MISMATCH", textValue(slot["slotId"]), "Provider slot must resolve to the declaring cell."})
		}
		if overlay != nil {
			matches := 0
			for _, binding := range objectSlice(overlay["providerBindings"]) {
				if textValue(binding["slotId"]) == textValue(slot["slotId"]) && textValue(binding["cellId"]) == textValue(slot["cellId"]) && textValue(binding["mechanicId"]) == textValue(slot["mechanicId"]) {
					matches++
				}
			}
			if matches != 1 {
				findings = append(findings, GraphFinding{"PROVIDER_BINDING_DIVERGENCE", textValue(slot["slotId"]), "Expected exactly one provider binding, observed " + graphItoa(matches) + "."})
			}
		}
	}
	if overlay != nil {
		digest, err := CanonicalGraphDigest(graph)
		if err != nil {
			digest = ""
		}
		if textValue(overlay["graphId"]) != textValue(graph["graphId"]) || textValue(overlay["canonicalGraphDigest"]) != digest {
			findings = append(findings, GraphFinding{"CANONICAL_TOPOLOGY_DIVERGENCE", textValue(overlay["overlayId"]), "Overlay is not bound to these canonical graph bytes."})
		}
		canonicalIDs := map[string]bool{}
		for _, cell := range objectSlice(graph["cells"]) {
			canonicalIDs[textValue(cell["cellId"])] = true
		}
		for _, edge := range objectSlice(graph["edges"]) {
			canonicalIDs[textValue(edge["edgeId"])] = true
		}
		for _, cell := range objectSlice(overlay["physicalCells"]) {
			if canonicalIDs[textValue(cell["cellId"])] {
				findings = append(findings, GraphFinding{"OVERLAY_SEMANTIC_MUTATION", textValue(cell["cellId"]), "Overlay physical identities cannot replace canonical identities."})
			}
		}
		for _, edge := range objectSlice(overlay["physicalEdges"]) {
			if canonicalIDs[textValue(edge["edgeId"])] {
				findings = append(findings, GraphFinding{"OVERLAY_SEMANTIC_MUTATION", textValue(edge["edgeId"]), "Overlay physical identities cannot replace canonical identities."})
			}
		}
	}
	normalizedOnce := NormalizeGraph(graph)
	normalizedTwice := NormalizeGraph(normalizedOnce)
	if !reflect.DeepEqual(normalizedOnce, normalizedTwice) {
		findings = append(findings, GraphFinding{"NON_DETERMINISTIC_GRAPH_NORMALIZATION", textValue(graph["graphId"]), "Graph normalization is not idempotent."})
	}
	sort.SliceStable(findings, func(i, j int) bool {
		if findings[i].Code != findings[j].Code {
			return graphLocaleCompare(findings[i].Code, findings[j].Code) < 0
		}
		return graphLocaleCompare(findings[i].SubjectID, findings[j].SubjectID) < 0
	})
	disposition := "ADMITTED"
	if len(findings) > 0 {
		disposition = "REJECTED"
	}
	return GraphAdmission{Disposition: disposition, Findings: findings}
}

func graphTextColumn(value any, key string) []string {
	result := []string{}
	for _, item := range objectSlice(value) {
		result = append(result, textValue(item[key]))
	}
	return result
}

func graphDuplicates(values []string) []string {
	seen := map[string]bool{}
	found := map[string]bool{}
	for _, value := range values {
		if seen[value] {
			found[value] = true
		} else {
			seen[value] = true
		}
	}
	result := []string{}
	for value := range found {
		result = append(result, value)
	}
	sort.Strings(result)
	return result
}

func graphContains(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func graphInteger(value any) (int, bool) {
	switch number := value.(type) {
	case int:
		return number, true
	case float64:
		if number == float64(int(number)) {
			return int(number), true
		}
		return 0, false
	default:
		return 0, false
	}
}

func graphItoa(value int) string {
	return strconv.Itoa(value)
}

func undeclaredCycleEdges(graph map[string]any) []map[string]any {
	outgoing := map[string][]map[string]any{}
	for _, edge := range objectSlice(graph["edges"]) {
		kind := textValue(edge["kind"])
		if kind == "return" || kind == "testimony" || kind == "recurrence" {
			continue
		}
		from := textValue(objectValue(edge["from"])["cellId"])
		outgoing[from] = append(outgoing[from], edge)
	}
	reaches := func(start, target string) bool {
		pending := []string{start}
		visited := map[string]bool{}
		for len(pending) > 0 {
			current := pending[0]
			pending = pending[1:]
			if current == target {
				return true
			}
			if visited[current] {
				continue
			}
			visited[current] = true
			for _, edge := range outgoing[current] {
				pending = append(pending, textValue(objectValue(edge["to"])["cellId"]))
			}
		}
		return false
	}
	result := []map[string]any{}
	for _, edge := range objectSlice(graph["edges"]) {
		kind := textValue(edge["kind"])
		if kind == "recurrence" || kind == "return" || kind == "testimony" {
			continue
		}
		if reaches(textValue(objectValue(edge["to"])["cellId"]), textValue(objectValue(edge["from"])["cellId"])) {
			result = append(result, edge)
		}
	}
	return result
}
