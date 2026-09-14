package conformance

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func TestSemanticContractCatalogAdmissionSuppliesThePlatformSemanticValueContract(t *testing.T) {
	catalog := map[string]any{
		"contracts": map[string]any{
			"live-equity-price-request.v1": map[string]any{
				"schema": map[string]any{
					"type":     "object",
					"required": []any{"contractId"},
					"properties": map[string]any{
						"contractId": map[string]any{"const": "live-equity-price-request.v1"},
					},
				},
			},
		},
	}
	admission, err := platform.NewSemanticContractCatalogAdmission(catalog)
	if err != nil {
		t.Fatal(err)
	}
	admitted, err := admission.Admits("live-equity-price-request.v1", map[string]any{
		"contractId": "live-equity-price-request.v1",
	})
	if err != nil || !admitted {
		t.Fatalf("matching const: %v %v", admitted, err)
	}
	admitted, err = admission.Admits("live-equity-price-request.v1", map[string]any{
		"contractId": "other.v1",
	})
	if err != nil || admitted {
		t.Fatalf("non-matching const: %v %v", admitted, err)
	}
	admitted, err = admission.Admits("semantic-value.v1", map[string]any{"anything": float64(1)})
	if err != nil || !admitted {
		t.Fatalf("semantic-value carrier: %v %v", admitted, err)
	}
}

func TestSemanticContractCatalogAdmissionResolvesCrossDocumentRefs(t *testing.T) {
	catalog := map[string]any{
		"contracts": map[string]any{
			"common": map[string]any{
				"schemaRef": "sidefx-semantic-common.schema.json",
				"schemaId":  "https://schemas.example/sidefx-semantic-common.schema.json",
				"schema": map[string]any{
					"$id": "https://schemas.example/sidefx-semantic-common.schema.json",
					"$defs": map[string]any{
						"nonEmptyString": map[string]any{"type": "string", "minLength": float64(1)},
						"digest":         map[string]any{"type": "string", "pattern": "^sha256:[a-f0-9]{64}$"},
						"finding": map[string]any{
							"type":     "object",
							"required": []any{"code"},
							"properties": map[string]any{
								"code": map[string]any{"$ref": "#/$defs/nonEmptyString"},
							},
						},
					},
				},
			},
			"request.v1": map[string]any{
				"schemaRef": "request.v1.schema.json",
				"schemaId":  "https://schemas.example/request.v1.schema.json",
				"schema": map[string]any{
					"$id":                  "https://schemas.example/request.v1.schema.json",
					"type":                 "object",
					"additionalProperties": false,
					"required":             []any{"resolutionDigest"},
					"properties": map[string]any{
						"resolutionDigest": map[string]any{
							"$ref": "sidefx-semantic-common.schema.json#/$defs/digest",
						},
						"finding": map[string]any{
							"$ref": "https://schemas.example/sidefx-semantic-common.schema.json#/$defs/finding",
						},
					},
				},
			},
		},
	}
	admission, err := platform.NewSemanticContractCatalogAdmission(catalog)
	if err != nil {
		t.Fatal(err)
	}
	digest := "sha256:" + strings.Repeat("a", 64)
	admitted, err := admission.Admits("request.v1", map[string]any{"resolutionDigest": digest})
	if err != nil || !admitted {
		t.Fatalf("resolved ref: %v %v", admitted, err)
	}
	admitted, err = admission.Admits("request.v1", map[string]any{"resolutionDigest": "not-a-digest"})
	if err != nil || admitted {
		t.Fatalf("rejected ref value: %v %v", admitted, err)
	}
	admitted, err = admission.Admits("request.v1", map[string]any{})
	if err != nil || admitted {
		t.Fatalf("missing required: %v %v", admitted, err)
	}
	admitted, err = admission.Admits("request.v1", map[string]any{
		"resolutionDigest": digest,
		"finding":          map[string]any{"code": "X"},
	})
	if err != nil || !admitted {
		t.Fatalf("nested local ref: %v %v", admitted, err)
	}
	admitted, err = admission.Admits("request.v1", map[string]any{
		"resolutionDigest": digest,
		"finding":          map[string]any{"code": ""},
	})
	if err != nil || admitted {
		t.Fatalf("nested local ref rejection: %v %v", admitted, err)
	}
}

func TestSemanticContractCatalogAdmissionTreatsUnknownContractAsMissingCapability(t *testing.T) {
	admission, err := platform.NewSemanticContractCatalogAdmission(map[string]any{"contracts": map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := admission.Admits("unknown.v1", map[string]any{}); err == nil ||
		!strings.Contains(err.Error(), "MISSING_SDA_PLATFORM_CAPABILITY") {
		t.Fatalf("unknown contract: %v", err)
	}
	if _, err := platform.NewSemanticContractCatalogAdmission(map[string]any{}); err == nil ||
		!strings.Contains(err.Error(), "contract schema authority is absent") {
		t.Fatalf("absent authority: %v", err)
	}
}

func TestSemanticContractCatalogAdmissionVerifiesDeclaredDigests(t *testing.T) {
	schemaText := `{"type":"object","required":["value"],"additionalProperties":false,"properties":{"value":{"type":"string"}}}`
	sum := sha256.Sum256([]byte(schemaText))
	digest := hex.EncodeToString(sum[:])
	rawCatalog := `{"contracts":{"probe.v1":{"schemaId":"probe.v1","schemaDigest":"` + digest + `","schema":` + schemaText + `}}}`
	catalog, err := platform.DecodeJSON([]byte(rawCatalog))
	if err != nil {
		t.Fatal(err)
	}
	admission, err := platform.NewSemanticContractCatalogAdmission(catalog)
	if err != nil {
		t.Fatal(err)
	}
	admitted, err := admission.Admits("probe.v1", map[string]any{"value": "accepted"})
	if err != nil || !admitted {
		t.Fatalf("declared digest: %v %v", admitted, err)
	}
	corrupt := strings.Replace(rawCatalog, digest, strings.Repeat("0", 64), 1)
	catalog, err = platform.DecodeJSON([]byte(corrupt))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := platform.NewSemanticContractCatalogAdmission(catalog); err == nil ||
		!strings.Contains(err.Error(), "CONTRACT_AUTHORITY_DIGEST_MISMATCH") {
		t.Fatalf("digest mismatch: %v", err)
	}
}
