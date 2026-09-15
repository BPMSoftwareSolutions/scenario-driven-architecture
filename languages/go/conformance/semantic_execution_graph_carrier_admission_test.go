package conformance

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func TestCarrierEntryAdmitsFromPlanCatalogForNativeContractAdmission(t *testing.T) {
	content, err := os.ReadFile(filepath.Join(repositoryRoot(t), "conformance", "execution-graph", "fixtures", "graph-host-effect.plan.v3.json"))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := platform.DecodeJSON(content)
	if err != nil {
		t.Fatal(err)
	}
	contractCatalog := platform.DecodedField(platform.DecodedField(decoded, "plan"), "contractCatalog")

	digest := "sha256:" + strings.Repeat("a", 64)
	admitCell := map[string]any{
		"cellId":          "cell:admit",
		"semanticAddress": "fixture/cell:admit",
		"altitude":        "mechanic",
		"parentCellId":    nil,
		"input": map[string]any{
			"portId":     "cell:admit:input",
			"contractId": "graph-host-effect-request.v1",
		},
		"execution": map[string]any{
			"kind":            "mechanic",
			"authorityId":     "operation:sda-schema-contract-admission.v1",
			"authorityDigest": digest,
			"protocolRef":     "cell-execution-protocol.v1",
			"providerSlotId":  "slot:cell:admit",
			"configuration": map[string]any{
				"kind":   "invoke-port",
				"portId": "admit",
				"binding": map[string]any{
					"platformCapabilityId": "sda-schema-contract-admission.v1",
					"configuration": map[string]any{
						"expression": map[string]any{
							"op":    "literal",
							"value": map[string]any{"admitted": true},
						},
					},
				},
			},
		},
		"outcome": map[string]any{
			"portId":     "cell:admit:outcome",
			"contractId": "semantic-value.v1",
			"variants":   []any{"SUCCESS"},
		},
		"sourcePointers":         []any{"fixture.json#/cell:admit"},
		"sourceAuthorityDigests": []any{digest},
		"terminal":               true,
	}
	graph := map[string]any{
		"graphType":    "sda-semantic-execution-graph.v1",
		"graphId":      "graph:native-admission",
		"graphVersion": "1.0.0",
		"rootCellId":   "cell:admit",
		"authority": map[string]any{
			"capabilityId":    "native-admission",
			"authorityDigest": digest,
			"sourceRefs":      []any{"fixture.json"},
		},
		"cells":                 []any{admitCell},
		"edges":                 []any{},
		"decompositions":        []any{},
		"edgeGroups":            []any{},
		"recurrenceAuthorities": []any{},
		"requiredProviderSlots": []any{
			map[string]any{
				"slotId":             "slot:cell:admit",
				"cellId":             "cell:admit",
				"mechanicId":         "sda-schema-contract-admission.v1",
				"profileConstraints": []any{"profile-bound"},
			},
		},
	}
	graphDigest, err := platform.CanonicalGraphDigest(graph)
	if err != nil {
		t.Fatal(err)
	}
	plan := map[string]any{
		"executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
		"target":                      "go",
		"canonicalGraph":              graph,
		"canonicalGraphDigest":        graphDigest,
		"contractCatalog":             contractCatalog,
	}
	configuration := map[string]any{"targetId": "go", "overlayBindings": []any{}}

	accepted, err := platform.ExecuteSemanticExecutionGraph(
		configuration,
		map[string]any{"plan": plan, "input": map[string]any{"value": "ok"}},
		nil,
	)
	if err != nil {
		t.Fatal(err)
	}
	if accepted["disposition"] != "completed" {
		t.Fatalf("accepted disposition: %#v", accepted["disposition"])
	}
	if !reflect.DeepEqual(accepted["outcome"], map[string]any{"admitted": true}) {
		t.Fatalf("accepted outcome: %#v", accepted["outcome"])
	}

	rejected, err := platform.ExecuteSemanticExecutionGraph(
		configuration,
		map[string]any{"plan": plan, "input": map[string]any{"value": 7}},
		nil,
	)
	if err != nil {
		t.Fatal(err)
	}
	if rejected["disposition"] != "rejected" {
		t.Fatalf("rejected disposition: %#v", rejected["disposition"])
	}
	if rejected["outcomeVariant"] != "INPUT_REJECTED" {
		t.Fatalf("rejected outcomeVariant: %#v", rejected["outcomeVariant"])
	}
}
