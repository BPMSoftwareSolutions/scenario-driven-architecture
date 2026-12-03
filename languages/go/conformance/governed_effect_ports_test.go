package conformance

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

const governedSecret = "governed-test-secret-never-testimony"

var governedEndpointDigest = "sha256:" + strings.Repeat("a", 64)

func governedExecution(cellID string) platform.GraphExecutionContext {
	return platform.GraphExecutionContext{
		GraphID: "graph:governed-http-proof", CellID: cellID, CellExecutionID: "execution:" + cellID,
		RootExecutionID: "governed-http-proof.execution",
	}
}

func governedEffectContext(reader func(string) string, ids []string) *platform.GovernedEffectContext {
	sequence := 0
	return platform.CreateGovernedEffectContext(map[string]any{
		"credentialReader": reader,
		"randomId": func() string {
			index := sequence
			sequence++
			if index < len(ids) {
				return ids[index]
			}
			return fmt.Sprintf("sequence-%d", index)
		},
		"now":                             func() time.Time { return time.Unix(0, 0).UTC() },
		"allowLoopbackHttpForConformance": true,
	})
}

func governedCredentialConfiguration() map[string]any {
	return map[string]any{
		"credentialAuthorities": []any{
			map[string]any{
				"referenceName":            "TEST_GOVERNED_MODEL_KEY",
				"source":                   "environment",
				"requestingCapabilityIds":  []any{"execute-governed-model-invocation"},
				"endpointAuthorityDigests": []any{governedEndpointDigest},
				"effectScopes":             []any{"governed-model-invocation"},
				"lifetimeMilliseconds":     60000,
				"injectionRule":            map[string]any{"id": "test-header-key.v1", "headerName": "x-test-api-key"},
			},
		},
	}
}

func governedBindingRequest() map[string]any {
	return map[string]any{
		"contractId": "bind-external-credential-reference-input.v1",
		"payload": map[string]any{
			"credentialReference":     "TEST_GOVERNED_MODEL_KEY",
			"invocationIdentity":      "invocation-proof-1",
			"requestingCapabilityId":  "execute-governed-model-invocation",
			"endpointAuthorityDigest": governedEndpointDigest,
			"effectScope":             "governed-model-invocation",
		},
	}
}

func governedHTTPConfiguration(baseURL string) map[string]any {
	return map[string]any{
		"endpointAuthorities": []any{
			map[string]any{
				"endpointAuthorityDigest": governedEndpointDigest,
				"urlPrefixes":             []any{baseURL + "/"},
				"methods":                 []any{"POST"},
				"allowedRequestHeaders":   []any{"content-type"},
				"allowedResponseHeaders":  []any{"content-type", "x-request-id"},
			},
		},
		"credentialInjectionRules": []any{
			map[string]any{"id": "test-header-key.v1", "headerName": "x-test-api-key", "valuePrefix": "Bearer "},
		},
	}
}

func governedExchangeRequest(baseURL, bindingID, ruleID string, overrides map[string]any) map[string]any {
	payload := map[string]any{
		"exchangeKind":              "success",
		"invocationIdentity":        "invocation-proof-1",
		"endpointAuthorityDigest":   governedEndpointDigest,
		"requestUrl":                baseURL + "/ok",
		"method":                    "POST",
		"safeHeaders":               map[string]any{"content-type": "application/json"},
		"requestBodyText":           `{"prompt":"proof"}`,
		"opaqueCredentialBinding":   map[string]any{"bindingId": bindingID, "credentialInjectionRuleId": ruleID},
		"credentialInjectionRuleId": ruleID,
		"timeoutMilliseconds":       1000,
		"maxResponseBytes":          4096,
		"redirectPolicy":            "reject-all",
		"allowedResponseHeaders":    []any{"content-type", "x-request-id"},
		"lineageId":                 "local-server-proof",
	}
	for key, value := range overrides {
		payload[key] = value
	}
	return map[string]any{
		"contractId": "observe-governed-http-exchange-input.v1",
		"payload":    payload,
	}
}

func bindGovernedCredential(t *testing.T, effectContext *platform.GovernedEffectContext) map[string]any {
	t.Helper()
	evidence, err := platform.BindExternalCredentialReference(
		governedCredentialConfiguration(), governedBindingRequest(), governedExecution("cell:credential"), effectContext,
	)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(evidence, "disposition") != "BOUND" {
		t.Fatalf("binding disposition: %#v", platform.DecodedField(evidence, "disposition"))
	}
	bindingID, _ := platform.DecodedField(evidence, "opaqueBindingId").(string)
	return map[string]any{"bindingId": bindingID, "credentialInjectionRuleId": "test-header-key.v1"}
}

func TestGovernedCredentialBindingMintsOneUseBinding(t *testing.T) {
	reads := 0
	effectContext := governedEffectContext(func(reference string) string {
		reads++
		if reference == "TEST_GOVERNED_MODEL_KEY" {
			return governedSecret
		}
		return ""
	}, []string{"proof-1"})
	evidence, err := platform.BindExternalCredentialReference(
		governedCredentialConfiguration(), governedBindingRequest(), governedExecution("cell:credential"), effectContext,
	)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(evidence, "disposition") != "BOUND" {
		t.Fatalf("disposition: %#v", platform.DecodedField(evidence, "disposition"))
	}
	if platform.DecodedField(evidence, "credentialInjectionRuleId") != "test-header-key.v1" {
		t.Fatalf("rule id: %#v", platform.DecodedField(evidence, "credentialInjectionRuleId"))
	}
	bindingID, _ := platform.DecodedField(evidence, "opaqueBindingId").(string)
	if bindingID != "opaque-credential-binding:proof-1" {
		t.Fatalf("binding id: %#v", bindingID)
	}
	binding := effectContext.CredentialBindings[bindingID]
	if binding == nil {
		t.Fatal("binding was not minted into the effect context")
	}
	if binding["credential"] != governedSecret {
		t.Fatalf("credential: %#v", binding["credential"])
	}
	if reads != 1 {
		t.Fatalf("credential reads: %d", reads)
	}
	encoded, err := json.Marshal(evidence)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), governedSecret) {
		t.Fatal("evidence must not disclose the credential")
	}
}

func TestGovernedCredentialBindingRejectsIdentityMismatch(t *testing.T) {
	payload := governedBindingRequest()
	payload["payload"].(map[string]any)["requestingCapabilityId"] = "some-other-capability"
	evidence, err := platform.BindExternalCredentialReference(
		governedCredentialConfiguration(), payload, governedExecution("cell:credential"),
		governedEffectContext(func(string) string { return governedSecret }, []string{"proof-1"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(evidence, "disposition") != "IDENTITY_MISMATCH" {
		t.Fatalf("disposition: %#v", platform.DecodedField(evidence, "disposition"))
	}
}

func TestGovernedCredentialBindingRejectsUnauthorizedReference(t *testing.T) {
	reads := 0
	payload := governedBindingRequest()
	payload["payload"].(map[string]any)["credentialReference"] = "UNAUTHORIZED_KEY"
	evidence, err := platform.BindExternalCredentialReference(
		governedCredentialConfiguration(), payload, governedExecution("cell:credential"),
		governedEffectContext(func(string) string { reads++; return governedSecret }, []string{"proof-1"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(evidence, "disposition") != "UNAUTHORIZED_REFERENCE" {
		t.Fatalf("disposition: %#v", platform.DecodedField(evidence, "disposition"))
	}
	if reads != 0 {
		t.Fatalf("an unauthorized reference must not be read: %d", reads)
	}
}

func TestGovernedExchangeRejectsUnadmittedEndpointWithoutNetwork(t *testing.T) {
	payload := map[string]any{
		"requestUrl":              "https://example.invalid/api",
		"method":                  "GET",
		"endpointAuthorityDigest": governedEndpointDigest,
		"requestBodyText":         "",
		"timeoutMilliseconds":     1000,
		"maxResponseBytes":        1024,
		"safeHeaders":             map[string]any{},
		"allowedResponseHeaders":  []any{},
	}
	evidence, err := platform.ObserveGovernedHTTPExchange(
		map[string]any{"endpointAuthorities": []any{}}, payload, governedExecution("cell:exchange"),
		governedEffectContext(func(string) string { return governedSecret }, []string{"proof-1"}),
	)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(evidence, "disposition") != "rejected-endpoint" {
		t.Fatalf("disposition: %#v", platform.DecodedField(evidence, "disposition"))
	}
	if platform.DecodedField(evidence, "reachedStage") != "endpoint-admission" {
		t.Fatalf("reachedStage: %#v", platform.DecodedField(evidence, "reachedStage"))
	}
	if platform.DecodedField(evidence, "exchangeCount") != 0 {
		t.Fatalf("exchangeCount: %#v", platform.DecodedField(evidence, "exchangeCount"))
	}
}

func TestGovernedExchangePerformsOneBoundedLoopbackExchange(t *testing.T) {
	observations := []map[string]any{}
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		body, _ := io.ReadAll(request.Body)
		observations = append(observations, map[string]any{
			"path":       request.URL.Path,
			"credential": request.Header.Get("x-test-api-key"),
			"body":       string(body),
		})
		writer.Header().Set("content-type", "application/json")
		if request.URL.Path == "/large" {
			_, _ = writer.Write([]byte(strings.Repeat("x", 2048)))
			return
		}
		writer.Header().Set("x-request-id", "request-1")
		writer.Header().Set("set-cookie", "credential="+governedSecret)
		_, _ = writer.Write([]byte(`{"accepted":true}`))
	}))
	defer server.Close()

	effectContext := governedEffectContext(func(reference string) string {
		if reference == "TEST_GOVERNED_MODEL_KEY" {
			return governedSecret
		}
		return ""
	}, []string{"proof-1", "proof-2"})
	binding := bindGovernedCredential(t, effectContext)
	evidence, err := platform.ObserveGovernedHTTPExchange(
		governedHTTPConfiguration(server.URL),
		governedExchangeRequest(server.URL, binding["bindingId"].(string), "test-header-key.v1", nil),
		governedExecution("cell:exchange"), effectContext,
	)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(evidence, "disposition") != "completed" {
		t.Fatalf("disposition: %#v", platform.DecodedField(evidence, "disposition"))
	}
	if platform.DecodedField(evidence, "transportDisposition") != "completed" {
		t.Fatalf("transportDisposition: %#v", platform.DecodedField(evidence, "transportDisposition"))
	}
	if platform.DecodedField(evidence, "httpStatus") != 200 {
		t.Fatalf("httpStatus: %#v", platform.DecodedField(evidence, "httpStatus"))
	}
	if platform.DecodedField(evidence, "exchangeCount") != 1 {
		t.Fatalf("exchangeCount: %#v", platform.DecodedField(evidence, "exchangeCount"))
	}
	if len(observations) != 1 {
		t.Fatalf("observations: %#v", observations)
	}
	if observations[0]["credential"] != "Bearer "+governedSecret {
		t.Fatalf("injected credential: %#v", observations[0]["credential"])
	}
	if observations[0]["body"] != `{"prompt":"proof"}` {
		t.Fatalf("request body: %#v", observations[0]["body"])
	}
	retained := platform.DecodedField(evidence, "allowedResponseHeaders")
	if platform.DecodedField(retained, "content-type") == nil || platform.DecodedField(retained, "x-request-id") == nil {
		t.Fatalf("retained headers: %#v", retained)
	}
	if platform.DecodedField(retained, "set-cookie") != nil {
		t.Fatalf("disallowed header retained: %#v", retained)
	}
	responseBodyBytes, _ := platform.DecodedField(evidence, "responseBodyBytes").(string)
	decoded, err := base64.StdEncoding.DecodeString(responseBodyBytes)
	if err != nil {
		t.Fatal(err)
	}
	if string(decoded) != `{"accepted":true}` {
		t.Fatalf("response body: %q", string(decoded))
	}
	encoded, err := json.Marshal(evidence)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), governedSecret) {
		t.Fatal("evidence must not disclose the credential")
	}

	oversizedBinding := bindGovernedCredential(t, effectContext)
	oversized, err := platform.ObserveGovernedHTTPExchange(
		governedHTTPConfiguration(server.URL),
		governedExchangeRequest(server.URL, oversizedBinding["bindingId"].(string), "test-header-key.v1", map[string]any{
			"requestUrl": server.URL + "/large", "maxResponseBytes": 32, "exchangeKind": "oversized-response",
		}),
		governedExecution("cell:exchange"), effectContext,
	)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(oversized, "disposition") != "oversized-response-rejected" {
		t.Fatalf("oversized disposition: %#v", platform.DecodedField(oversized, "disposition"))
	}
	if platform.DecodedField(oversized, "transportDisposition") != "oversized" {
		t.Fatalf("oversized transportDisposition: %#v", platform.DecodedField(oversized, "transportDisposition"))
	}
	if platform.DecodedField(oversized, "responseBodyBytes") != nil {
		t.Fatalf("oversized response body: %#v", platform.DecodedField(oversized, "responseBodyBytes"))
	}
}

func TestGovernedExchangeConsumesOpaqueBindingOnce(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.Header().Set("content-type", "application/json")
		_, _ = writer.Write([]byte(`{"accepted":true}`))
	}))
	defer server.Close()

	effectContext := governedEffectContext(func(string) string { return governedSecret }, []string{"proof-1"})
	binding := bindGovernedCredential(t, effectContext)
	request := governedExchangeRequest(server.URL, binding["bindingId"].(string), "test-header-key.v1", nil)
	first, err := platform.ObserveGovernedHTTPExchange(governedHTTPConfiguration(server.URL), request, governedExecution("cell:exchange"), effectContext)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(first, "disposition") != "completed" {
		t.Fatalf("first disposition: %#v", platform.DecodedField(first, "disposition"))
	}
	replay, err := platform.ObserveGovernedHTTPExchange(governedHTTPConfiguration(server.URL), request, governedExecution("cell:exchange"), effectContext)
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(replay, "disposition") != "rejected-credential" {
		t.Fatalf("replay disposition: %#v", platform.DecodedField(replay, "disposition"))
	}
}

func TestPlatformEffectProviderResolvesBuiltInGovernedPort(t *testing.T) {
	provider := platform.CreatePlatformEffectProvider(nil)
	outcome, err := provider(map[string]any{"value": "graph-host-effect"}, platform.GraphExecutionContext{
		CellID: "cell:effect",
		Configuration: map[string]any{
			"kind": "invoke-port", "portId": "p",
			"binding": map[string]any{"platformCapabilityId": platform.GovernedHTTPExchangePort, "configuration": map[string]any{}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if platform.DecodedField(outcome.OutcomeValue, "contractId") != "governed-http-exchange-evidence.v1" {
		t.Fatalf("outcome: %#v", outcome.OutcomeValue)
	}
	if platform.DecodedField(outcome.OutcomeValue, "disposition") != "rejected-endpoint" {
		t.Fatalf("outcome: %#v", outcome.OutcomeValue)
	}
}

func TestGraphConsumerHostResolvesDeclaredGovernedEffectPortWithoutInjection(t *testing.T) {
	fixture, plan := loadGraphHostEffectFixture(t)
	host := platform.NewGraphConsumerHostWithRegistry(nil, nil, nil, referenceHostRegistry(t))
	result, err := host.ExecuteGraphPlan(
		map[string]any{"plan": plan},
		fixture["input"],
		map[string]any{"rootExecutionId": fixture["rootExecutionId"]},
	)
	if err != nil {
		t.Fatal(err)
	}
	if result["disposition"] != "terminated" {
		t.Fatalf("disposition: %#v", result["disposition"])
	}
	outcome := result["outcome"]
	if platform.DecodedField(outcome, "contractId") != "governed-http-exchange-evidence.v1" {
		t.Fatalf("outcome: %#v", outcome)
	}
	if platform.DecodedField(outcome, "disposition") != "rejected-endpoint" {
		t.Fatalf("outcome: %#v", outcome)
	}
}
