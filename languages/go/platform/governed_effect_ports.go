package platform

import (
	stdcontext "context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"syscall"
	"time"
)

// The two declared governed platform-effect capabilities.
const (
	ExternalCredentialReferenceBindingPort = "sda-external-credential-reference-binding-port.v1"
	GovernedHTTPExchangePort               = "sda-governed-http-exchange-port.v1"

	defaultCredentialLifetimeMilliseconds = 120000
)

var credentialHeaderNames = map[string]bool{
	"authorization":       true,
	"proxy-authorization": true,
	"x-api-key":           true,
	"x-goog-api-key":      true,
}

// GovernedEffectContext carries credential bindings minted and consumed within
// one graph execution. The reader, clock, identifier and network boundary are
// injectable so the ports are testable without a real environment or socket.
type GovernedEffectContext struct {
	CredentialBindings              map[string]map[string]any
	CredentialReader                func(string) string
	RandomID                        func() string
	Now                             func() time.Time
	AllowLoopbackHTTPForConformance bool
}

// CreateGovernedEffectContext builds an effect context, honoring any injectable
// overrides supplied by the caller.
func CreateGovernedEffectContext(overrides map[string]any) *GovernedEffectContext {
	effectContext := &GovernedEffectContext{
		CredentialBindings: map[string]map[string]any{},
		CredentialReader:   os.Getenv,
		RandomID:           newEffectRandomID,
		Now:                time.Now,
	}
	if overrides == nil {
		return effectContext
	}
	if reader, ok := overrides["credentialReader"].(func(string) string); ok && reader != nil {
		effectContext.CredentialReader = reader
	}
	if randomID, ok := overrides["randomId"].(func() string); ok && randomID != nil {
		effectContext.RandomID = randomID
	}
	if now, ok := overrides["now"].(func() time.Time); ok && now != nil {
		effectContext.Now = now
	}
	if allow, ok := overrides["allowLoopbackHttpForConformance"].(bool); ok {
		effectContext.AllowLoopbackHTTPForConformance = allow
	}
	switch bindings := overrides["credentialBindings"].(type) {
	case map[string]map[string]any:
		effectContext.CredentialBindings = bindings
	case map[string]any:
		for key, value := range bindings {
			if entry := hostObjectMap(value); entry != nil {
				effectContext.CredentialBindings[key] = entry
			}
		}
	}
	return effectContext
}

func newEffectRandomID() string {
	var value [16]byte
	if _, err := rand.Read(value[:]); err != nil {
		return time.Now().Format("20060102150405.000000000")
	}
	value[6] = (value[6] & 0x0f) | 0x40
	value[8] = (value[8] & 0x3f) | 0x80
	return hex.EncodeToString(value[0:4]) + "-" + hex.EncodeToString(value[4:6]) + "-" +
		hex.EncodeToString(value[6:8]) + "-" + hex.EncodeToString(value[8:10]) + "-" +
		hex.EncodeToString(value[10:16])
}

// BindExternalCredentialReference binds a one-use opaque external credential
// reference into the governed effect context and returns the binding evidence.
func BindExternalCredentialReference(configuration map[string]any, input any, execution GraphExecutionContext, effectContext *GovernedEffectContext) (any, error) {
	if effectContext == nil {
		effectContext = CreateGovernedEffectContext(nil)
	}
	if configuration == nil {
		configuration = map[string]any{}
	}
	payload, err := unwrapEffectPayload(input, "bind-external-credential-reference-input.v1")
	if err != nil {
		return nil, err
	}
	required := []string{"credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope"}
	for _, field := range required {
		if value, ok := payload[field].(string); !ok || value == "" {
			return credentialBindingEvidence(payload, execution, "CREDENTIAL_NOT_AVAILABLE", map[string]any{
				"detail": "required binding authority is absent",
			}), nil
		}
	}
	referenceName := textValue(payload["credentialReference"])
	var authority map[string]any
	for _, raw := range effectSlice(configuration["credentialAuthorities"]) {
		entry := hostObjectMap(raw)
		if entry != nil && textValue(entry["referenceName"]) == referenceName {
			authority = entry
			break
		}
	}
	if authority == nil {
		return credentialBindingEvidence(payload, execution, "UNAUTHORIZED_REFERENCE", nil), nil
	}
	if !effectContains(authority["requestingCapabilityIds"], textValue(payload["requestingCapabilityId"])) ||
		!effectContains(authority["endpointAuthorityDigests"], textValue(payload["endpointAuthorityDigest"])) ||
		!effectContains(authority["effectScopes"], textValue(payload["effectScope"])) {
		return credentialBindingEvidence(payload, execution, "IDENTITY_MISMATCH", nil), nil
	}
	injectionRule := hostObjectMap(authority["injectionRule"])
	if textValue(authority["source"]) != "environment" || injectionRule == nil ||
		textValue(injectionRule["id"]) == "" || textValue(injectionRule["headerName"]) == "" {
		return credentialBindingEvidence(payload, execution, "UNAUTHORIZED_REFERENCE", nil), nil
	}
	credential := effectContext.CredentialReader(referenceName)
	if credential == "" {
		return credentialBindingEvidence(payload, execution, "CREDENTIAL_NOT_AVAILABLE", nil), nil
	}
	opaqueBindingID := "opaque-credential-binding:" + effectContext.RandomID()
	lifetimeMilliseconds := int64(0)
	if declared, ok := wholeNumber(authority["lifetimeMilliseconds"]); ok && declared > 0 {
		lifetimeMilliseconds = declared
	} else {
		lifetimeMilliseconds = defaultCredentialLifetimeMilliseconds
	}
	createdAt := effectContext.Now().UnixMilli()
	effectContext.CredentialBindings[opaqueBindingID] = map[string]any{
		"credential":                credential,
		"invocationIdentity":        payload["invocationIdentity"],
		"requestingCapabilityId":    payload["requestingCapabilityId"],
		"endpointAuthorityDigest":   payload["endpointAuthorityDigest"],
		"effectScope":               payload["effectScope"],
		"credentialInjectionRuleId": textValue(injectionRule["id"]),
		"headerName":                strings.ToLower(textValue(injectionRule["headerName"])),
		"expiresAt":                 createdAt + lifetimeMilliseconds,
	}
	return credentialBindingEvidence(payload, execution, "BOUND", map[string]any{
		"opaqueBindingId":           opaqueBindingID,
		"credentialInjectionRuleId": textValue(injectionRule["id"]),
		"detail":                    "one-use external credential reference bound",
	}), nil
}

// ObserveGovernedHTTPExchange performs one bounded governed HTTP exchange using
// a previously bound opaque credential and returns the exchange evidence.
func ObserveGovernedHTTPExchange(configuration map[string]any, input any, execution GraphExecutionContext, effectContext *GovernedEffectContext) (any, error) {
	if effectContext == nil {
		effectContext = CreateGovernedEffectContext(nil)
	}
	if configuration == nil {
		configuration = map[string]any{}
	}
	payload, err := unwrapEffectPayload(input, "observe-governed-http-exchange-input.v1")
	if err != nil {
		return nil, err
	}
	startedAt := effectContext.Now()

	requestURLText := textValue(payload["requestUrl"])
	parsed, parseErr := url.Parse(requestURLText)
	if parseErr != nil || parsed.Scheme == "" || parsed.Hostname() == "" {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "rejected-endpoint", "reachedStage": "endpoint-admission", "startedAt": startedAt,
		}), nil
	}
	loopbackConformance := effectContext.AllowLoopbackHTTPForConformance &&
		parsed.Scheme == "http" && isLoopbackHostname(parsed.Hostname())
	if parsed.Scheme != "https" && !loopbackConformance {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "rejected-endpoint", "reachedStage": "endpoint-admission", "startedAt": startedAt,
		}), nil
	}
	endpointAuthorityDigest := textValue(payload["endpointAuthorityDigest"])
	method := textValue(payload["method"])
	var endpoint map[string]any
	for _, raw := range effectSlice(configuration["endpointAuthorities"]) {
		entry := hostObjectMap(raw)
		if entry == nil || textValue(entry["endpointAuthorityDigest"]) != endpointAuthorityDigest {
			continue
		}
		prefixMatch := false
		for _, prefix := range effectSlice(entry["urlPrefixes"]) {
			if strings.HasPrefix(requestURLText, textValue(prefix)) {
				prefixMatch = true
				break
			}
		}
		if !prefixMatch || !effectContains(entry["methods"], method) {
			continue
		}
		endpoint = entry
		break
	}
	if endpoint == nil {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "rejected-endpoint", "reachedStage": "endpoint-admission", "startedAt": startedAt,
		}), nil
	}
	requestBodyText, bodyPresent := payload["requestBodyText"].(string)
	timeoutMilliseconds, timeoutPresent := wholeNumber(payload["timeoutMilliseconds"])
	maxResponseBytes, maxBytesPresent := wholeNumber(payload["maxResponseBytes"])
	if !bodyPresent || !timeoutPresent || timeoutMilliseconds < 1 || !maxBytesPresent || maxResponseBytes < 1 {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "transport-failed", "reachedStage": "request-admission", "startedAt": startedAt,
		}), nil
	}
	safeHeaders := hostObjectMap(payload["safeHeaders"])
	if safeHeaders == nil {
		safeHeaders = map[string]any{}
	}
	allowedRequestHeaders := lowerTextSet(effectSlice(endpoint["allowedRequestHeaders"]))
	for name, value := range safeHeaders {
		normalized := strings.ToLower(name)
		text, isText := value.(string)
		if !allowedRequestHeaders[normalized] || credentialHeaderNames[normalized] || !isText || strings.ContainsAny(text, "\r\n") {
			return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
				"disposition": "rejected-credential", "reachedStage": "request-header-admission", "startedAt": startedAt,
			}), nil
		}
	}
	allowedResponseHeaders := lowerTextSet(effectSlice(endpoint["allowedResponseHeaders"]))
	declaredResponseHeaders, declaredResponsePresent := payload["allowedResponseHeaders"].([]any)
	if !declaredResponsePresent {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "transport-failed", "reachedStage": "response-header-admission", "startedAt": startedAt,
		}), nil
	}
	for _, name := range declaredResponseHeaders {
		if !allowedResponseHeaders[strings.ToLower(textValue(name))] {
			return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
				"disposition": "transport-failed", "reachedStage": "response-header-admission", "startedAt": startedAt,
			}), nil
		}
	}
	ruleID := textValue(payload["credentialInjectionRuleId"])
	var rule map[string]any
	for _, raw := range effectSlice(configuration["credentialInjectionRules"]) {
		entry := hostObjectMap(raw)
		if entry != nil && textValue(entry["id"]) == ruleID {
			rule = entry
			break
		}
	}
	if rule != nil {
		if prefix, present := rule["valuePrefix"]; present {
			text, isText := prefix.(string)
			if !isText || strings.ContainsAny(text, "\r\n") {
				return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
					"disposition": "rejected-credential", "reachedStage": "credential-rule-admission", "startedAt": startedAt,
				}), nil
			}
		}
	}
	var binding map[string]any
	if rule != nil {
		binding = consumeCredentialBinding(effectContext, payload, rule)
	}
	if binding == nil {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "rejected-credential", "reachedStage": "credential-binding", "startedAt": startedAt,
		}), nil
	}
	requestBody := []byte(requestBodyText)
	requestBodyHash := sha256Bytes(requestBody)
	requestHeaders := map[string]string{}
	for name, value := range safeHeaders {
		requestHeaders[name] = textValue(value)
	}
	headerName := strings.ToLower(textValue(rule["headerName"]))
	requestHeaders[headerName] = textValue(rule["valuePrefix"]) + textValue(binding["credential"])

	timeout := time.Duration(timeoutMilliseconds) * time.Millisecond
	exchangeContext, cancel := stdcontext.WithTimeout(stdcontext.Background(), timeout)
	defer cancel()
	var bodyReader io.Reader
	if len(requestBody) > 0 {
		bodyReader = strings.NewReader(requestBodyText)
	}
	request, requestErr := http.NewRequestWithContext(exchangeContext, method, requestURLText, bodyReader)
	if requestErr != nil {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "transport-failed", "transportDisposition": "transmission-failed", "requestBodyHash": requestBodyHash,
			"reachedStage": "request-transmission", "exchangeCount": 1, "startedAt": startedAt,
		}), nil
	}
	for name, value := range requestHeaders {
		request.Header[name] = []string{value}
	}
	client := &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	response, exchangeErr := client.Do(request)
	if exchangeErr != nil {
		transportDisposition := transportDispositionFor(exchangeErr, "request-transmission")
		disposition := "transport-failed"
		switch transportDisposition {
		case "timed-out":
			disposition = "timed-out"
		case "cancelled":
			disposition = "cancelled"
		}
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": disposition, "transportDisposition": transportDisposition, "requestBodyHash": requestBodyHash,
			"reachedStage": "request-transmission", "exchangeCount": 1, "startedAt": startedAt,
		}), nil
	}
	defer response.Body.Close()
	raw, readErr := io.ReadAll(io.LimitReader(response.Body, maxResponseBytes+1))
	if readErr != nil {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "transport-failed", "transportDisposition": transportDispositionFor(readErr, "reading-response"),
			"requestBodyHash": requestBodyHash, "reachedStage": "reading-response", "exchangeCount": 1, "startedAt": startedAt,
		}), nil
	}
	if int64(len(raw)) > maxResponseBytes {
		return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
			"disposition": "oversized-response-rejected", "transportDisposition": "oversized",
			"httpStatus": response.StatusCode, "boundedBytes": maxResponseBytes, "requestBodyHash": requestBodyHash,
			"reachedStage": "response-bound", "exchangeCount": 1, "startedAt": startedAt,
		}), nil
	}
	responseBody := raw
	retainedHeaders := newJSONObject()
	for _, name := range declaredResponseHeaders {
		values := response.Header.Values(textValue(name))
		if len(values) > 0 {
			retainedHeaders.set(strings.ToLower(textValue(name)), strings.Join(values, ", "))
		}
	}
	status := response.StatusCode
	redirected := status >= 300 && status < 400
	disposition := "retained-non-success"
	if redirected {
		disposition = "transport-failed"
	} else if status >= 200 && status < 300 {
		disposition = "completed"
	}
	transportDisposition := "completed"
	reachedStage := "response-complete"
	if redirected {
		transportDisposition = "redirection-limited"
		reachedStage = "redirect-policy"
	}
	return httpExchangeEvidence(payload, execution, effectContext, map[string]any{
		"disposition": disposition, "transportDisposition": transportDisposition, "httpStatus": status,
		"allowedResponseHeaders": retainedHeaders, "boundedBytes": int64(len(responseBody)), "requestBodyHash": requestBodyHash,
		"responseBodyHash": sha256Bytes(responseBody), "responseBodyBytes": base64.StdEncoding.EncodeToString(responseBody),
		"reachedStage": reachedStage, "exchangeCount": 1, "startedAt": startedAt,
	}), nil
}

func consumeCredentialBinding(effectContext *GovernedEffectContext, payload map[string]any, rule map[string]any) map[string]any {
	carrier := hostObjectMap(payload["opaqueCredentialBinding"])
	bindingID := textValue(carrier["bindingId"])
	if bindingID == "" {
		return nil
	}
	binding := effectContext.CredentialBindings[bindingID]
	if binding == nil {
		return nil
	}
	delete(effectContext.CredentialBindings, bindingID)
	expiresAt, _ := wholeNumber(binding["expiresAt"])
	ruleID := textValue(payload["credentialInjectionRuleId"])
	if expiresAt < effectContext.Now().UnixMilli() ||
		textValue(binding["invocationIdentity"]) != textValue(payload["invocationIdentity"]) ||
		textValue(binding["endpointAuthorityDigest"]) != textValue(payload["endpointAuthorityDigest"]) ||
		textValue(binding["credentialInjectionRuleId"]) != ruleID ||
		textValue(carrier["credentialInjectionRuleId"]) != ruleID ||
		textValue(binding["headerName"]) != strings.ToLower(textValue(rule["headerName"])) {
		return nil
	}
	return binding
}

func credentialBindingEvidence(payload map[string]any, execution GraphExecutionContext, disposition string, details map[string]any) *jsonObject {
	evidence := newJSONObject()
	evidence.set("contractId", "external-credential-binding-evidence.v1")
	evidence.set("disposition", disposition)
	evidence.set("opaqueBindingId", detailString(details, "opaqueBindingId", "none"))
	evidence.set("referenceName", payloadString(payload, "credentialReference", "unavailable"))
	evidence.set("invocationIdentity", payloadString(payload, "invocationIdentity", "unavailable"))
	evidence.set("requestingCapabilityId", payloadString(payload, "requestingCapabilityId", "unavailable"))
	evidence.set("endpointAuthorityDigest", payload["endpointAuthorityDigest"])
	evidence.set("credentialInjectionRuleId", detailString(details, "credentialInjectionRuleId", "none"))
	evidence.set("nonDisclosureVerified", true)
	evidence.set("detail", detailString(details, "detail", disposition))
	evidence.set("effectLineage", effectLineage(payload, execution))
	return evidence
}

func httpExchangeEvidence(payload map[string]any, execution GraphExecutionContext, effectContext *GovernedEffectContext, values map[string]any) *jsonObject {
	startedAt := effectNowValue(effectContext, values, "startedAt")
	completedAt := effectNowValue(effectContext, values, "completedAt")
	evidence := newJSONObject()
	evidence.set("contractId", "governed-http-exchange-evidence.v1")
	evidence.set("disposition", valueString(values, "disposition", "transport-failed"))
	evidence.set("exchangeKind", payloadString(payload, "exchangeKind", "transport-failure"))
	evidence.set("transportDisposition", valueString(values, "transportDisposition", "denied"))
	evidence.set("httpStatus", valueInt(values, "httpStatus"))
	evidence.set("allowedResponseHeaders", valueAny(values, "allowedResponseHeaders", newJSONObject()))
	evidence.set("boundedBytes", valueInt64(values, "boundedBytes"))
	evidence.set("requestBodyHash", valueAny(values, "requestBodyHash", nil))
	evidence.set("responseBodyHash", valueAny(values, "responseBodyHash", nil))
	evidence.set("responseBodyBytes", valueAny(values, "responseBodyBytes", nil))
	evidence.set("reachedStage", valueString(values, "reachedStage", "admission"))
	evidence.set("exchangeCount", valueInt(values, "exchangeCount"))
	timing := newJSONObject()
	timing.set("startedAt", startedAt.UTC().Format(time.RFC3339Nano))
	timing.set("completedAt", completedAt.UTC().Format(time.RFC3339Nano))
	duration := completedAt.Sub(startedAt).Milliseconds()
	if duration < 0 {
		duration = 0
	}
	timing.set("durationMilliseconds", duration)
	evidence.set("timing", timing)
	evidence.set("redactionVerified", true)
	evidence.set("lineageId", payloadString(payload, "lineageId", "unavailable"))
	evidence.set("effectLineage", effectLineage(payload, execution))
	return evidence
}

func unwrapEffectPayload(input any, contractID string) (map[string]any, error) {
	payload := hostObjectMap(input)
	if payload == nil {
		return nil, errors.New(effectErrorCode(contractID) + "_REQUEST_REQUIRED")
	}
	if textValue(payload["contractId"]) == contractID {
		nested := hostObjectMap(payload["payload"])
		if nested == nil {
			return nil, errors.New(effectErrorCode(contractID) + "_PAYLOAD_REQUIRED")
		}
		return nested, nil
	}
	return payload, nil
}

func effectErrorCode(contractID string) string {
	return strings.ToUpper(strings.ReplaceAll(contractID, "-", "_"))
}

func effectLineage(payload map[string]any, execution GraphExecutionContext) []any {
	lineage := []any{}
	if declared, ok := payload["effectLineage"].([]any); ok {
		lineage = append(lineage, declared...)
	}
	rootExecutionID := execution.RootExecutionID
	if rootExecutionID == "" {
		rootExecutionID = "platform-effect.execution"
	}
	return append(lineage, rootExecutionID)
}

func sha256Bytes(value []byte) string {
	digest := sha256.Sum256(value)
	return "sha256:" + hex.EncodeToString(digest[:])
}

func transportDispositionFor(err error, reachedStage string) string {
	if err == nil {
		return "transmission-failed"
	}
	var netError net.Error
	if errors.As(err, &netError) && netError.Timeout() {
		return "timed-out"
	}
	if errors.Is(err, stdcontext.DeadlineExceeded) {
		return "timed-out"
	}
	if errors.Is(err, stdcontext.Canceled) {
		return "cancelled"
	}
	var dnsError *net.DNSError
	if errors.As(err, &dnsError) {
		return "dns-failed"
	}
	var certificateError *tls.CertificateVerificationError
	if errors.As(err, &certificateError) {
		return "tls-failed"
	}
	var recordError tls.RecordHeaderError
	if errors.As(err, &recordError) {
		return "tls-failed"
	}
	var unknownAuthorityError x509.UnknownAuthorityError
	if errors.As(err, &unknownAuthorityError) {
		return "tls-failed"
	}
	var hostnameError x509.HostnameError
	if errors.As(err, &hostnameError) {
		return "tls-failed"
	}
	var invalidError x509.CertificateInvalidError
	if errors.As(err, &invalidError) {
		return "tls-failed"
	}
	if errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, syscall.ECONNRESET) ||
		errors.Is(err, syscall.EHOSTUNREACH) || errors.Is(err, syscall.ENETUNREACH) ||
		errors.Is(err, syscall.EPIPE) || errors.Is(err, syscall.ECONNABORTED) {
		return "connect-failed"
	}
	if reachedStage == "reading-response" {
		return "read-failed"
	}
	return "transmission-failed"
}

func isLoopbackHostname(hostname string) bool {
	switch strings.ToLower(hostname) {
	case "127.0.0.1", "localhost", "::1":
		return true
	default:
		return false
	}
}

func wholeNumber(value any) (int64, bool) {
	switch number := value.(type) {
	case int:
		return int64(number), true
	case int64:
		return number, true
	case float64:
		if math.IsNaN(number) || math.IsInf(number, 0) {
			return 0, false
		}
		if number != math.Trunc(number) {
			return 0, false
		}
		return int64(number), true
	default:
		return 0, false
	}
}

func effectSlice(value any) []any {
	items, _ := value.([]any)
	return items
}

func effectContains(value any, target string) bool {
	for _, item := range effectSlice(value) {
		if textValue(item) == target {
			return true
		}
	}
	return false
}

func lowerTextSet(value any) map[string]bool {
	result := map[string]bool{}
	for _, item := range effectSlice(value) {
		result[strings.ToLower(textValue(item))] = true
	}
	return result
}

func payloadString(payload map[string]any, key, fallback string) string {
	if value, present := payload[key]; present {
		if text, ok := value.(string); ok {
			return text
		}
	}
	return fallback
}

func detailString(details map[string]any, key, fallback string) string {
	if details == nil {
		return fallback
	}
	if value, present := details[key]; present {
		if text, ok := value.(string); ok {
			return text
		}
	}
	return fallback
}

func valueString(values map[string]any, key, fallback string) string {
	if value, present := values[key]; present {
		if text, ok := value.(string); ok {
			return text
		}
	}
	return fallback
}

func valueAny(values map[string]any, key string, fallback any) any {
	if value, present := values[key]; present {
		return value
	}
	return fallback
}

func valueInt(values map[string]any, key string) int {
	if value, present := values[key]; present {
		if number, ok := wholeNumber(value); ok {
			return int(number)
		}
	}
	return 0
}

func valueInt64(values map[string]any, key string) int64 {
	if value, present := values[key]; present {
		if number, ok := wholeNumber(value); ok {
			return number
		}
	}
	return 0
}

func effectNowValue(effectContext *GovernedEffectContext, values map[string]any, key string) time.Time {
	if value, present := values[key]; present {
		if moment, ok := value.(time.Time); ok {
			return moment
		}
	}
	return effectContext.Now()
}

var governedEffectPorts = map[string]func(map[string]any, any, GraphExecutionContext, *GovernedEffectContext) (any, error){
	ExternalCredentialReferenceBindingPort: BindExternalCredentialReference,
	GovernedHTTPExchangePort:               ObserveGovernedHTTPExchange,
}

// IsGovernedEffectPort reports whether an id is one of the built-in governed
// platform-effect capabilities.
func IsGovernedEffectPort(mechanicID string) bool {
	_, present := governedEffectPorts[mechanicID]
	return present
}

func governedEffectContextFromHost(host map[string]any) *GovernedEffectContext {
	if host != nil {
		if effectContext, ok := host["effectContext"].(*GovernedEffectContext); ok && effectContext != nil {
			return effectContext
		}
	}
	return CreateGovernedEffectContext(nil)
}
