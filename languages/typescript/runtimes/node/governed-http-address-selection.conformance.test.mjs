import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import net from "node:net";
import {
  bindExternalCredentialReference,
  createGovernedEffectContext,
  observeGovernedHttpExchange
} from "./node-mechanic-registry-loader.mjs";

const ENDPOINT_DIGEST = `sha256:${"a".repeat(64)}`;
const RULE_ID = "address-selection-rule.v1";
const SECRET = "address-selection-secret-never-testimony";
const ROOT_CONTEXT = Object.freeze({ rootExecutionId: "address-selection.execution" });
const REACHING_BOUND_MILLISECONDS = 1500;

function credentialConfiguration() {
  return {
    credentialAuthorities: [{
      referenceName: "TEST_ADDRESS_SELECTION_KEY",
      source: "environment",
      requestingCapabilityIds: ["execute-address-selection"],
      endpointAuthorityDigests: [ENDPOINT_DIGEST],
      effectScopes: ["address-selection"],
      lifetimeMilliseconds: 60000,
      injectionRule: { id: RULE_ID, headerName: "x-address-selection-key" }
    }]
  };
}

function bindingRequest() {
  return {
    contractId: "bind-external-credential-reference-input.v1",
    payload: {
      credentialReference: "TEST_ADDRESS_SELECTION_KEY",
      invocationIdentity: "address-selection.invocation",
      requestingCapabilityId: "execute-address-selection",
      endpointAuthorityDigest: ENDPOINT_DIGEST,
      effectScope: "address-selection"
    }
  };
}

function proofContext() {
  return createGovernedEffectContext({
    credentialReader(referenceName) {
      return referenceName === "TEST_ADDRESS_SELECTION_KEY" ? SECRET : undefined;
    },
    randomId: () => "address-selection",
    allowLoopbackHttpForConformance: true
  });
}

function httpConfiguration(baseUrl) {
  return {
    endpointAuthorities: [{
      endpointAuthorityDigest: ENDPOINT_DIGEST,
      urlPrefixes: [`${baseUrl}/`],
      methods: ["GET"],
      allowedRequestHeaders: [],
      allowedResponseHeaders: []
    }],
    credentialInjectionRules: [{ id: RULE_ID, headerName: "x-address-selection-key" }]
  };
}

function exchangeRequest(baseUrl, binding) {
  return {
    contractId: "observe-governed-http-exchange-input.v1",
    payload: {
      exchangeKind: "success",
      invocationIdentity: "address-selection.invocation",
      effectIdentity: "address-selection.effect",
      endpointAuthorityDigest: ENDPOINT_DIGEST,
      requestUrl: `${baseUrl}/exchange`,
      method: "GET",
      safeHeaders: {},
      requestBodyText: "",
      opaqueCredentialBinding: {
        bindingId: binding.opaqueBindingId,
        credentialInjectionRuleId: binding.credentialInjectionRuleId
      },
      credentialInjectionRuleId: binding.credentialInjectionRuleId,
      timeoutMilliseconds: 5000,
      maxResponseBytes: 4096,
      allowedResponseHeaders: [],
      lineageId: "address-selection-proof"
    }
  };
}

// The governed exchange runs on the runtime's fetch (bundled undici), whose
// connector is net.connect. This test resolves `localhost` to a dead IPv6
// loopback address followed by the live IPv4 listener and models the resolver
// faithfully: an all-address query sees both addresses, a single-address query
// sees only the first. The exchange must therefore race the addresses and
// reach the accepting one; a serial or single-address transport stalls on the
// dead family and never completes.
test("the governed exchange races resolved addresses and reaches the accepting one without waiting out the dead family", async (t) => {
  assert.equal(
    net.getDefaultAutoSelectFamily(),
    true,
    "the governed exchange transport relies on the runtime's happy-eyeballs default"
  );
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "text/plain");
    response.end("ok");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const baseUrl = `http://localhost:${server.address().port}`;

  const realLookup = dns.lookup;
  t.mock.method(dns, "lookup", (hostname, options, callback) => {
    if (typeof options === "function") { callback = options; options = {}; }
    if (hostname !== "localhost") return realLookup(hostname, options, callback);
    const addresses = [
      { address: "::1", family: 6 },
      { address: "127.0.0.1", family: 4 }
    ];
    if (options.all) return process.nextTick(callback, null, addresses);
    return process.nextTick(callback, null, addresses[0].address, addresses[0].family);
  });

  const effectContext = proofContext();
  const binding = await bindExternalCredentialReference(
    credentialConfiguration(), bindingRequest(), ROOT_CONTEXT, effectContext
  );
  assert.equal(binding.disposition, "BOUND");
  const evidence = await observeGovernedHttpExchange(
    httpConfiguration(baseUrl), exchangeRequest(baseUrl, binding), ROOT_CONTEXT, effectContext
  );

  assert.equal(evidence.disposition, "completed");
  assert.equal(evidence.httpStatus, 200);
  assert.equal(evidence.exchangeCount, 1);
  assert.ok(
    evidence.timing.durationMilliseconds < REACHING_BOUND_MILLISECONDS,
    `the exchange took ${evidence.timing.durationMilliseconds}ms to reach the accepting address`
  );
  assert.equal(JSON.stringify(evidence).includes(SECRET), false);
});
