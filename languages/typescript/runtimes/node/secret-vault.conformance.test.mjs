import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { GraphTokenScheduler, canonicalGraphDigest, sha256 } from "@sda/semantic-execution-graph-resolver";
import {
  bindExternalCredentialReference,
  createGovernedEffectContext,
  createNodeMechanicRegistry
} from "./node-mechanic-registry-loader.mjs";
import { createPlatformEffectProvider } from "./semantic-execution-graph-effect-provider.mjs";
import { resolveSecret, storeSecret } from "./secret-vault-provider.mjs";

const ENDPOINT_DIGEST = `sha256:${"a".repeat(64)}`;
const SENTINEL = "vault-conformance-sentinel-never-disclosed";
const REFERENCE_NAME = "TEST_VAULT_CREDENTIAL";
const REQUESTING_CAPABILITY_ID = "execute-governed-model-invocation";
const EFFECT_SCOPE = "governed-model-invocation";
const RULE_ID = "test-vault-header-key.v1";
const HEADER_NAME = "x-test-api-key";
const ROOT_CONTEXT = Object.freeze({ rootExecutionId: "secret-vault-conformance.execution" });

function makeVault(effectContextOverrides = {}) {
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "sda-secret-vault-"));
  const vaultId = `vault-${crypto.randomUUID()}`;
  const handle = { keyBytes: crypto.randomBytes(32), vaultId };
  const referencePolicy = [{
    referenceName: REFERENCE_NAME,
    requestingCapabilityIds: [REQUESTING_CAPABILITY_ID],
    endpointAuthorityDigests: [ENDPOINT_DIGEST],
    effectScopes: [EFFECT_SCOPE],
    lifetimeMilliseconds: 60000,
    injectionRule: { id: RULE_ID, headerName: HEADER_NAME }
  }];
  const storeConfiguration = {
    operation: "store",
    vaultLocator: vaultDir,
    allowedReferenceNames: [REFERENCE_NAME],
    maximumSecretBytes: 512
  };
  const resolveConfiguration = {
    operation: "resolve",
    vaultLocator: vaultDir,
    allowedReferenceNames: [REFERENCE_NAME],
    maximumSecretBytes: 512,
    referencePolicy
  };
  const effectContext = createGovernedEffectContext({ secretVaultKeyHandle: handle, ...effectContextOverrides });
  return { vaultDir, vaultId, handle, referencePolicy, storeConfiguration, resolveConfiguration, effectContext };
}

function resolveRequest(overrides = {}) {
  return {
    credentialReference: REFERENCE_NAME,
    invocationIdentity: "invocation-vault-1",
    requestingCapabilityId: REQUESTING_CAPABILITY_ID,
    endpointAuthorityDigest: ENDPOINT_DIGEST,
    effectScope: EFFECT_SCOPE,
    ...overrides
  };
}

function credentialBindingRequest(overrides = {}) {
  return {
    contractId: "bind-external-credential-reference-input.v1",
    payload: resolveRequest(overrides)
  };
}

async function startScriptedServer() {
  const observations = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      observations.push({
        url: request.url,
        method: request.method,
        credential: request.headers[HEADER_NAME],
        body: Buffer.concat(chunks).toString("utf8")
      });
      response.setHeader("content-type", "application/json");
      response.setHeader("set-cookie", `credential=${SENTINEL}`);
      response.end(JSON.stringify({ accepted: true }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    observations,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  };
}

function httpConfiguration(baseUrl) {
  return {
    endpointAuthorities: [{
      endpointAuthorityDigest: ENDPOINT_DIGEST,
      urlPrefixes: [`${baseUrl}/`],
      methods: ["POST"],
      allowedRequestHeaders: ["content-type"],
      allowedResponseHeaders: ["content-type"]
    }],
    credentialInjectionRules: [{ id: RULE_ID, headerName: HEADER_NAME, valuePrefix: "Bearer " }]
  };
}

function exchangeRequest(baseUrl, binding) {
  return {
    exchangeKind: "success",
    invocationIdentity: "invocation-vault-1",
    effectIdentity: "effect-vault-1",
    endpointAuthorityDigest: ENDPOINT_DIGEST,
    requestUrl: `${baseUrl}/complete`,
    method: "POST",
    safeHeaders: { "content-type": "application/json" },
    requestBodyText: '{"prompt":"vault-proof"}',
    opaqueCredentialBinding: { bindingId: binding.opaqueBindingId, credentialInjectionRuleId: RULE_ID },
    credentialInjectionRuleId: RULE_ID,
    timeoutMilliseconds: 1000,
    maxResponseBytes: 4096,
    redirectPolicy: "reject-all",
    allowedResponseHeaders: ["content-type"],
    lineageId: "vault-local-proof"
  };
}

function vaultFile(env) {
  return path.join(env.vaultDir, "vault.json");
}

test("vault store encrypts at rest and returns only a non-disclosing receipt", async (t) => {
  const env = makeVault({ now: () => new Date("2026-09-16T00:00:00.000Z") });
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const receipt = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
  assert.deepEqual(receipt, {
    disposition: "CREDENTIAL_STORED",
    referenceName: REFERENCE_NAME,
    entryId: `vault-entry:${REFERENCE_NAME}`,
    storedAt: "2026-09-16T00:00:00.000Z",
    formatVersion: "sda-secret-vault.v1",
    nonDisclosureVerified: true
  });
  assert.equal(JSON.stringify(receipt).includes(SENTINEL), false);

  const vaultBytes = fs.readFileSync(vaultFile(env), "utf8");
  assert.equal(vaultBytes.includes(SENTINEL), false);
  assert.equal(vaultBytes.includes(env.handle.keyBytes.toString("base64")), false);
  const vault = JSON.parse(vaultBytes);
  const entry = vault.entries[REFERENCE_NAME];
  assert.deepEqual(Object.keys(entry).sort(), ["ciphertext", "createdAt", "keyVersion", "name", "nonce", "tag"]);
  assert.equal(Buffer.from(entry.nonce, "base64").length, 12);
  assert.equal(entry.keyVersion, 1);
  assert.equal(vault.vaultId, env.vaultId);
  assert.equal(vault.formatVersion, "sda-secret-vault.v1");
});

test("vault store enforces the allowed-name and maximum-byte policies", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const oversized = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: "x".repeat(513) }, ROOT_CONTEXT, env.effectContext);
  assert.equal(oversized.disposition, "CREDENTIAL_STORE_REJECTED");
  const unknownName = await storeSecret(env.storeConfiguration, { referenceName: "UNDECLARED_VAULT_NAME", secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
  assert.equal(unknownName.disposition, "CREDENTIAL_STORE_REJECTED");
  const missingSecret = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME }, ROOT_CONTEXT, env.effectContext);
  assert.equal(missingSecret.disposition, "CREDENTIAL_STORE_REJECTED");
  assert.equal(fs.existsSync(vaultFile(env)), false);
});

test("a sealed or unavailable key handle refuses with VAULT_SEALED and no fallback", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);

  const sealedContext = createGovernedEffectContext({ secretVaultKeyHandle: { sealed: true } });
  const sealedStore = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, sealedContext);
  assert.equal(sealedStore.disposition, "VAULT_SEALED");
  const sealedResolve = await resolveSecret(env.resolveConfiguration, resolveRequest(), ROOT_CONTEXT, sealedContext);
  assert.equal(sealedResolve.disposition, "VAULT_SEALED");
  assert.equal(sealedResolve.opaqueBindingId, "none");
  assert.equal(sealedContext.credentialBindings.size, 0);

  const absentContext = createGovernedEffectContext({});
  const absentResolve = await resolveSecret(env.resolveConfiguration, resolveRequest(), ROOT_CONTEXT, absentContext);
  assert.equal(absentResolve.disposition, "VAULT_SEALED");

  const unsealed = await resolveSecret(env.resolveConfiguration, resolveRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(unsealed.disposition, "CREDENTIAL_BOUND");
});

test("vault resolve rejects wrong identity, scope, digest, and reference", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);

  for (const overrides of [
    { effectScope: "other-effect-scope" },
    { endpointAuthorityDigest: `sha256:${"b".repeat(64)}` },
    { requestingCapabilityId: "other-capability" }
  ]) {
    const evidence = await resolveSecret(env.resolveConfiguration, resolveRequest(overrides), ROOT_CONTEXT, env.effectContext);
    assert.equal(evidence.disposition, "IDENTITY_MISMATCH");
    assert.equal(evidence.nonDisclosureVerified, true);
  }
  const unauthorized = await resolveSecret(env.resolveConfiguration, resolveRequest({ credentialReference: "UNDECLARED_REFERENCE" }), ROOT_CONTEXT, env.effectContext);
  assert.equal(unauthorized.disposition, "UNAUTHORIZED_REFERENCE");

  const absentName = "TEST_VAULT_ENTRY_MISSING";
  const configuration = {
    ...env.resolveConfiguration,
    allowedReferenceNames: [...env.resolveConfiguration.allowedReferenceNames, absentName],
    referencePolicy: [...env.referencePolicy, { ...env.referencePolicy[0], referenceName: absentName }]
  };
  const unavailable = await resolveSecret(configuration, resolveRequest({ credentialReference: absentName }), ROOT_CONTEXT, env.effectContext);
  assert.equal(unavailable.disposition, "CREDENTIAL_NOT_AVAILABLE");
  assert.equal(env.effectContext.credentialBindings.size, 0);
});

test("tampered ciphertext and relocated entries fail authentication", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const otherName = "TEST_VAULT_OTHER";
  const configuration = {
    ...env.storeConfiguration,
    allowedReferenceNames: [REFERENCE_NAME, otherName]
  };
  await storeSecret(configuration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
  await storeSecret(configuration, { referenceName: otherName, secret: "second-secret" }, ROOT_CONTEXT, env.effectContext);

  const vault = JSON.parse(fs.readFileSync(vaultFile(env), "utf8"));
  const tampered = Buffer.from(vault.entries[REFERENCE_NAME].ciphertext, "base64");
  tampered[0] ^= 0xff;
  vault.entries[REFERENCE_NAME].ciphertext = tampered.toString("base64");
  fs.writeFileSync(vaultFile(env), JSON.stringify(vault));
  const tamperedEvidence = await resolveSecret(env.resolveConfiguration, resolveRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(tamperedEvidence.disposition, "CREDENTIAL_NOT_AVAILABLE");
  assert.equal(JSON.stringify(tamperedEvidence).includes(SENTINEL), false);
  assert.equal(env.effectContext.credentialBindings.size, 0);

  const relocated = JSON.parse(fs.readFileSync(vaultFile(env), "utf8"));
  const swap = relocated.entries[REFERENCE_NAME];
  relocated.entries[REFERENCE_NAME] = relocated.entries[otherName];
  relocated.entries[otherName] = swap;
  fs.writeFileSync(vaultFile(env), JSON.stringify(relocated));
  const relocatedEvidence = await resolveSecret(env.resolveConfiguration, resolveRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(relocatedEvidence.disposition, "CREDENTIAL_NOT_AVAILABLE");
  assert.equal(env.effectContext.credentialBindings.size, 0);
});

test("the node registry dispatches the vault port through one shared effect context", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const registry = createNodeMechanicRegistry({
    bindingUrl: new URL("./secret-vault.conformance.test.mjs", import.meta.url),
    invokeBinding: async () => { throw new Error("nested invocation is not expected"); },
    nativeEffectContext: env.effectContext
  });
  const port = registry.eventPorts.get("sda-secret-vault-port.v1");
  assert.equal(typeof port, "function");
  const context = { ...ROOT_CONTEXT, executions: [], nestedExecutions: [] };
  const stored = await port({ bindingId: "port:vault:store", configuration: env.storeConfiguration }, { referenceName: REFERENCE_NAME, secret: SENTINEL }, context);
  assert.equal(stored.disposition, "CREDENTIAL_STORED");
  const bound = await port({ bindingId: "port:vault:resolve", configuration: env.resolveConfiguration }, resolveRequest(), context);
  assert.equal(bound.disposition, "CREDENTIAL_BOUND");
  assert.equal(env.effectContext.credentialBindings.size, 1);
  assert.equal(JSON.stringify([stored, bound]).includes(SENTINEL), false);
});

test("store, resolve, and exchange share the override context and disclose no sentinel", async (t) => {
  const scripted = await startScriptedServer();
  t.after(scripted.close);
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const provider = createPlatformEffectProvider({
    effectContextOverrides: {
      secretVaultKeyHandle: env.handle,
      allowLoopbackHttpForConformance: true
    }
  });
  const invokePort = (platformCapabilityId, configuration, payload, rootExecutionId = "vault-conformance.execution") =>
    provider(payload, {
      configuration: { binding: { platformCapabilityId, configuration } },
      authorityId: `operation:${platformCapabilityId}`,
      rootExecutionId
    });

  const stored = (await invokePort("sda-secret-vault-port.v1", env.storeConfiguration, {
    contractId: "store-credential-request.v1",
    payload: { referenceName: REFERENCE_NAME, secret: SENTINEL }
  })).outcomeValue;
  assert.equal(stored.disposition, "CREDENTIAL_STORED");

  const bound = (await invokePort("sda-secret-vault-port.v1", env.resolveConfiguration, credentialBindingRequest())).outcomeValue;
  assert.equal(bound.disposition, "CREDENTIAL_BOUND");
  assert.equal(bound.nonDisclosureVerified, true);

  const request = exchangeRequest(scripted.baseUrl, bound);
  const exchanged = (await invokePort("sda-governed-http-exchange-port.v1", httpConfiguration(scripted.baseUrl), request)).outcomeValue;
  assert.equal(exchanged.disposition, "completed");
  assert.equal(scripted.observations.length, 1);
  assert.equal(scripted.observations[0].credential, `Bearer ${SENTINEL}`);
  assert.equal(scripted.observations[0].body, '{"prompt":"vault-proof"}');
  assert.equal(exchanged.exchangeCount, 1);

  const replay = (await invokePort("sda-governed-http-exchange-port.v1", httpConfiguration(scripted.baseUrl), request)).outcomeValue;
  assert.equal(replay.disposition, "rejected-credential");
  assert.equal(scripted.observations.length, 1);

  for (const evidence of [stored, bound, exchanged, replay]) {
    assert.equal(JSON.stringify(evidence).includes(SENTINEL), false);
  }
  assert.equal(fs.readFileSync(vaultFile(env), "utf8").includes(SENTINEL), false);
});

test("provider-altitude testimony carries the vault-backed exchange without the sentinel", async (t) => {
  const scripted = await startScriptedServer();
  t.after(scripted.close);
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const provider = createPlatformEffectProvider({
    effectContextOverrides: {
      secretVaultKeyHandle: env.handle,
      allowLoopbackHttpForConformance: true
    }
  });
  const invokePort = (configuration, payload, rootExecutionId) =>
    provider(payload, {
      configuration: { binding: { platformCapabilityId: "sda-secret-vault-port.v1", configuration } },
      authorityId: "operation:sda-secret-vault-port.v1",
      rootExecutionId
    });
  await invokePort(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, "vault-testimony.execution");
  const bound = (await invokePort(env.resolveConfiguration, resolveRequest(), "vault-testimony.execution")).outcomeValue;
  assert.equal(bound.disposition, "CREDENTIAL_BOUND");

  const authorityDigest = `sha256:${"b".repeat(64)}`;
  const cell = {
    cellId: "cell:provider:vault-backed-exchange",
    semanticAddress: "secret-vault/provider/vault-backed-exchange",
    altitude: "provider",
    parentCellId: null,
    input: { portId: "cell:provider:vault-backed-exchange:input", contractId: "observe-governed-http-exchange-input.v1" },
    execution: {
      kind: "provider",
      authorityId: "operation:observe-governed-http-exchange.v1",
      authorityDigest,
      protocolRef: "cell-execution-protocol.v1",
      providerSlotId: "slot:vault-backed-exchange",
      configuration: {
        kind: "invoke-port",
        portId: "port:vault-backed-exchange",
        binding: {
          platformCapabilityId: "sda-governed-http-exchange-port.v1",
          configuration: httpConfiguration(scripted.baseUrl)
        }
      }
    },
    outcome: { portId: "cell:provider:vault-backed-exchange:outcome", contractId: "governed-http-exchange-evidence.v1", variants: ["SUCCESS"] },
    sourcePointers: ["secret-vault.conformance.test.mjs#provider-altitude"],
    sourceAuthorityDigests: [authorityDigest],
    terminal: true
  };
  const graph = {
    graphType: "sda-semantic-execution-graph.v1",
    graphId: "graph:vault-backed-exchange",
    graphVersion: "1.0.0",
    rootCellId: cell.cellId,
    authority: { capabilityId: "vault-backed-exchange", authorityDigest, sourceRefs: ["secret-vault.conformance.test.mjs"] },
    cells: [cell],
    edges: [],
    decompositions: [],
    edgeGroups: [],
    recurrenceAuthorities: [],
    requiredProviderSlots: [{
      slotId: "slot:vault-backed-exchange",
      cellId: cell.cellId,
      mechanicId: "sda-governed-http-exchange-port.v1",
      profileConstraints: ["profile-bound"]
    }]
  };
  const overlay = {
    overlayType: "execution-graph-realization-overlay.v1",
    overlayId: "overlay:graph:vault-backed-exchange:node",
    graphId: graph.graphId,
    canonicalGraphDigest: canonicalGraphDigest(graph),
    targetId: "node",
    providerBindings: [{
      slotId: "slot:vault-backed-exchange",
      cellId: cell.cellId,
      mechanicId: "sda-governed-http-exchange-port.v1",
      providerProfileId: "provider:vault-backed-exchange",
      providerProfileDigest: sha256({ cellId: cell.cellId }),
      implementationRef: "semantic-execution-graph-effect-provider.mjs"
    }],
    physicalCells: [],
    physicalEdges: []
  };
  const result = await new GraphTokenScheduler(graph, overlay, {
    providers: { "provider:vault-backed-exchange": provider }
  }).execute(exchangeRequest(scripted.baseUrl, bound));

  assert.equal(result.disposition, "completed");
  const testimony = result.cellTestimony.find((item) => item.cellId === cell.cellId);
  assert.deepEqual(testimony.providerEvidence, {
    reachedStage: "response-complete",
    exchangeCount: 1,
    transportDisposition: "completed",
    redactionVerified: true
  });
  const serialized = JSON.stringify(result.cellTestimony);
  assert.equal(serialized.includes(SENTINEL), false);
  assert.equal(JSON.stringify(result.outcome).includes(SENTINEL), false);
  assert.equal(scripted.observations[0].credential, `Bearer ${SENTINEL}`);
});

test("the credential port accepts vault sources through the injected vault-backed reader", async () => {
  const authority = {
    referenceName: REFERENCE_NAME,
    source: "vault",
    requestingCapabilityIds: [REQUESTING_CAPABILITY_ID],
    endpointAuthorityDigests: [ENDPOINT_DIGEST],
    effectScopes: [EFFECT_SCOPE],
    lifetimeMilliseconds: 60000,
    injectionRule: { id: RULE_ID, headerName: HEADER_NAME }
  };
  const configuration = { credentialAuthorities: [authority] };
  const vaultContext = createGovernedEffectContext({
    vaultCredentialReader: (referenceName) => referenceName === REFERENCE_NAME ? SENTINEL : undefined
  });
  const bound = await bindExternalCredentialReference(configuration, credentialBindingRequest(), ROOT_CONTEXT, vaultContext);
  assert.equal(bound.disposition, "BOUND");
  assert.equal(JSON.stringify(bound).includes(SENTINEL), false);
  assert.equal(vaultContext.credentialBindings.size, 1);

  const environmentContext = createGovernedEffectContext({
    credentialReader: (referenceName) => referenceName === REFERENCE_NAME ? SENTINEL : undefined
  });
  const environment = await bindExternalCredentialReference(
    { credentialAuthorities: [{ ...authority, source: "environment" }] },
    credentialBindingRequest(),
    ROOT_CONTEXT,
    environmentContext
  );
  assert.equal(environment.disposition, "BOUND");
  const refused = await bindExternalCredentialReference(
    { credentialAuthorities: [{ ...authority, source: "configuration-file" }] },
    credentialBindingRequest(),
    ROOT_CONTEXT,
    environmentContext
  );
  assert.equal(refused.disposition, "UNAUTHORIZED_REFERENCE");
});

test("the effect provider threads host overrides to the credential port without a declared configuration file", async () => {
  const provider = createPlatformEffectProvider({
    effectContextOverrides: {
      vaultCredentialReader: (referenceName) => referenceName === REFERENCE_NAME ? SENTINEL : undefined
    }
  });
  const authority = {
    referenceName: REFERENCE_NAME,
    source: "vault",
    requestingCapabilityIds: [REQUESTING_CAPABILITY_ID],
    endpointAuthorityDigests: [ENDPOINT_DIGEST],
    effectScopes: [EFFECT_SCOPE],
    injectionRule: { id: RULE_ID, headerName: HEADER_NAME }
  };
  const outcome = await provider(credentialBindingRequest(), {
    configuration: {
      binding: {
        platformCapabilityId: "sda-external-credential-reference-binding-port.v1",
        configuration: { credentialAuthorities: [authority] }
      }
    },
    authorityId: "operation:sda-external-credential-reference-binding-port.v1",
    rootExecutionId: "vault-override.execution"
  });
  assert.equal(outcome.outcomeValue.disposition, "BOUND");
  assert.equal(JSON.stringify(outcome).includes(SENTINEL), false);
});

test("the vault port is node-only and absent from the other language registries", () => {
  const root = new URL("../../../../", import.meta.url);
  const registryRef = "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json";
  const nodeRegistry = JSON.parse(fs.readFileSync(new URL(registryRef, root), "utf8"));
  const entries = nodeRegistry.eventPorts.filter((entry) => entry.platformCapabilityId === "sda-secret-vault-port.v1");
  assert.deepEqual(entries, [{
    platformCapabilityId: "sda-secret-vault-port.v1",
    kind: "direct",
    providerModule: "secret-vault-provider.mjs",
    providerExport: "invokeSecretVault",
    invocation: "effects"
  }]);
  for (const language of ["python", "csharp", "java", "go", "cpp"]) {
    const reference = `kernel/semantic-authority/consumer/${language}-mechanic-registry.authority.v1.json`;
    const registry = JSON.parse(fs.readFileSync(new URL(reference, root), "utf8"));
    assert.equal(JSON.stringify(registry).includes("sda-secret-vault-port.v1"), false, language);
  }
});
