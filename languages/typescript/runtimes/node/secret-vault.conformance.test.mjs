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
import { applyCredential, invokeSecretVault, storeSecret } from "./secret-vault-provider.mjs";
import {
  adaptNativeKeystoreModule,
  createWindowsCredentialStoreRealization,
  WINDOWS_CREDENTIAL_STORE_REALIZATION_ID
} from "./windows-credential-store-provider.mjs";

const ENDPOINT_DIGEST = `sha256:${"a".repeat(64)}`;
const SENTINEL = "vault-conformance-sentinel-never-disclosed";
const REFERENCE_NAME = "TEST_VAULT_CREDENTIAL";
const REQUESTING_CAPABILITY_ID = "execute-governed-model-invocation";
const EFFECT_SCOPE = "governed-model-invocation";
const RULE_ID = "test-vault-header-key.v1";
const HEADER_NAME = "x-test-api-key";
const FIXED_NOW = () => new Date("2026-09-16T00:00:00.000Z");
const ROOT_CONTEXT = Object.freeze({ rootExecutionId: "secret-vault-conformance.execution" });

function createInMemoryRealization(options = {}) {
  const vaultId = options.vaultId ?? `vault-${crypto.randomUUID()}`;
  const keyBytes = options.keyBytes ?? crypto.randomBytes(32);
  let releases = 0;
  return {
    realizationId: options.realizationId ?? "in-memory-keystore-stub",
    releaseKeyHandle() {
      releases += 1;
      return { vaultId, keyVersion: 1, keyBytes };
    },
    releaseCount: () => releases
  };
}

function createFakeKeystore() {
  return {
    keystoreId: "test-fake-keystore",
    wrap: (bytes) => Buffer.from([...bytes].map((byte) => byte ^ 0xa5)),
    unwrap: (bytes) => Buffer.from([...bytes].map((byte) => byte ^ 0xa5))
  };
}

test("the native keystore adapter accepts module and namespace shapes with DPAPI CurrentUser scope", () => {
  const calls = [];
  const topLevel = adaptNativeKeystoreModule({
    protectData: (bytes, entropy, scope) => { calls.push(["wrap", entropy, scope]); return bytes; },
    unprotectData: (bytes, entropy, scope) => { calls.push(["unwrap", entropy, scope]); return bytes; }
  }, "win-dpapi");
  assert.equal(topLevel.keystoreId, "dpapi-native:win-dpapi");
  const input = Buffer.from("adapter-probe");
  assert.deepEqual(topLevel.wrap(input), input);
  assert.deepEqual(topLevel.unwrap(input), input);
  assert.deepEqual(calls, [["wrap", null, "CurrentUser"], ["unwrap", null, "CurrentUser"]]);
  const namespaced = adaptNativeKeystoreModule({
    Dpapi: { protectData: (bytes) => bytes, unprotectData: (bytes) => bytes }
  }, "@primno/dpapi");
  assert.equal(namespaced.keystoreId, "dpapi-native:@primno/dpapi");
  const defaulted = adaptNativeKeystoreModule({
    default: { protectData: (bytes) => bytes, unprotectData: (bytes) => bytes }
  }, "node-dpapi");
  assert.equal(defaulted.keystoreId, "dpapi-native:node-dpapi");
  assert.equal(adaptNativeKeystoreModule({}, "node-dpapi"), null);
});

function makeVault(effectContextOverrides = {}) {
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "sda-credential-vault-"));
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
    storeLocator: vaultDir,
    allowedReferenceNames: [REFERENCE_NAME],
    maximumSecretBytes: 512
  };
  const applyConfiguration = {
    operation: "apply",
    storeLocator: vaultDir,
    allowedReferenceNames: [REFERENCE_NAME],
    maximumSecretBytes: 512,
    referencePolicy
  };
  const injectedHandle = effectContextOverrides.credentialStoreRealization === undefined
    ? { secretVaultKeyHandle: handle }
    : {};
  const effectContext = createGovernedEffectContext({ ...injectedHandle, ...effectContextOverrides });
  return { vaultDir, vaultId, handle, referencePolicy, storeConfiguration, applyConfiguration, effectContext };
}

// A declared locator may reference a host environment root. Both the vault
// file path and the keystore key-record path must resolve the reference; a
// literal `%VAR%` directory must never be created.
test("a declared environment locator resolves in the vault store and keystore key paths", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-vault-locator-"));
  process.env.SDA_TEST_VAULT_ROOT = root;
  try {
    const locator = path.join("%SDA_TEST_VAULT_ROOT%", "sfx", "vault");
    const realization = createWindowsCredentialStoreRealization({
      keystore: createFakeKeystore(), keyRoot: path.join(root, "keys")
    });
    const effectContext = createGovernedEffectContext({ credentialStoreRealization: realization });
    const policy = {
      referenceName: REFERENCE_NAME,
      requestingCapabilityIds: [REQUESTING_CAPABILITY_ID],
      endpointAuthorityDigests: [ENDPOINT_DIGEST],
      effectScopes: [EFFECT_SCOPE],
      lifetimeMilliseconds: 60000,
      injectionRule: { id: RULE_ID, headerName: HEADER_NAME }
    };
    const stored = await storeSecret({
      operation: "store", storeLocator: locator, allowedReferenceNames: [REFERENCE_NAME], maximumSecretBytes: 512
    }, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, effectContext);
    assert.equal(stored.disposition, "CREDENTIAL_STORED");
    assert.equal(fs.existsSync(path.join(root, "sfx", "vault", "vault.json")), true);
    assert.equal(fs.existsSync(path.join(process.cwd(), "%SDA_TEST_VAULT_ROOT%")), false);
    assert.equal(fs.readdirSync(path.join(root, "keys")).length, 1, "the keystore key record resolves through the same reference");
    const applied = await applyCredential({
      operation: "apply", storeLocator: locator, allowedReferenceNames: [REFERENCE_NAME], referencePolicy: [policy]
    }, applyRequest(), ROOT_CONTEXT, effectContext);
    assert.equal(applied.disposition, "CREDENTIAL_BOUND");
    assert.equal(JSON.stringify(applied).includes(SENTINEL), false);
  } finally {
    delete process.env.SDA_TEST_VAULT_ROOT;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the node registry carries the host locator mapping through one effect context", async (t) => {
  const declared = "%SDA_NODE_MAPPED_VAULT%\\sfx\\vault";
  const hostDir = fs.mkdtempSync(path.join(os.tmpdir(), "sda-node-mapped-vault-"));
  t.after(() => fs.rmSync(hostDir, { recursive: true, force: true }));
  const env = makeVault({ vaultLocatorBindings: { [declared]: hostDir } });
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const registry = createNodeMechanicRegistry({
    bindingUrl: new URL("./secret-vault.conformance.test.mjs", import.meta.url),
    invokeBinding: async () => { throw new Error("nested invocation is not expected"); },
    nativeEffectContext: env.effectContext
  });
  const port = registry.eventPorts.get("sda-credential-vault-port.v1");
  const context = { ...ROOT_CONTEXT, executions: [], nestedExecutions: [] };
  const stored = await port({
    bindingId: "port:vault:store",
    configuration: { ...env.storeConfiguration, storeLocator: declared }
  }, { referenceName: REFERENCE_NAME, secret: SENTINEL }, context);
  assert.equal(stored.disposition, "CREDENTIAL_STORED");
  assert.equal(fs.existsSync(path.join(hostDir, "vault.json")), true);
  const bound = await port({
    bindingId: "port:vault:apply",
    configuration: { ...env.applyConfiguration, storeLocator: declared }
  }, applyRequest(), context);
  assert.equal(bound.disposition, "CREDENTIAL_BOUND");
});

test("the host locator mapping is shared by store and apply", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-vault-locator-map-"));
  try {
    const declared = "%SDA_DECLARED_VAULT%\\sfx\\vault";
    const hostDir = path.join(root, "host", "sfx", "vault");
    const realization = createInMemoryRealization();
    const effectContext = createGovernedEffectContext({
      credentialStoreRealization: realization,
      vaultLocatorBindings: { [declared]: hostDir }
    });
    const policy = {
      referenceName: REFERENCE_NAME,
      requestingCapabilityIds: [REQUESTING_CAPABILITY_ID],
      endpointAuthorityDigests: [ENDPOINT_DIGEST],
      effectScopes: [EFFECT_SCOPE],
      lifetimeMilliseconds: 60000,
      injectionRule: { id: RULE_ID, headerName: HEADER_NAME }
    };
    const stored = await storeSecret({
      operation: "store", storeLocator: declared, allowedReferenceNames: [REFERENCE_NAME], maximumSecretBytes: 512
    }, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, effectContext);
    assert.equal(stored.disposition, "CREDENTIAL_STORED");
    assert.equal(fs.existsSync(path.join(hostDir, "vault.json")), true);
    assert.equal(fs.existsSync(path.resolve(process.cwd(), declared, "vault.json")), false);
    const applied = await applyCredential({
      operation: "apply", storeLocator: declared, allowedReferenceNames: [REFERENCE_NAME], referencePolicy: [policy]
    }, applyRequest(), ROOT_CONTEXT, effectContext);
    assert.equal(applied.disposition, "CREDENTIAL_BOUND");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function applyRequest(overrides = {}) {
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
    payload: applyRequest(overrides)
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
  const env = makeVault({ now: FIXED_NOW, randomId: () => "vault-conformance-id" });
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

test("a sealed, absent, or non-releasing realization refuses with VAULT_SEALED and no fallback", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);

  const sealedContext = createGovernedEffectContext({ secretVaultKeyHandle: { sealed: true } });
  const sealedStore = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, sealedContext);
  assert.equal(sealedStore.disposition, "VAULT_SEALED");
  const sealedApply = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, sealedContext);
  assert.equal(sealedApply.disposition, "VAULT_SEALED");
  assert.equal(sealedApply.opaqueBindingId, "none");
  assert.equal(sealedApply.realization, "injected-key-handle");
  assert.equal(sealedContext.credentialBindings.size, 0);

  const absentContext = createGovernedEffectContext({});
  const absentApply = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, absentContext);
  assert.equal(absentApply.disposition, "VAULT_SEALED");

  const sealedRealizationContext = createGovernedEffectContext({
    credentialStoreRealization: { realizationId: "sealed-keystore-stub", releaseKeyHandle: () => ({ sealed: true }) }
  });
  const sealedRealization = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, sealedRealizationContext);
  assert.equal(sealedRealization.disposition, "VAULT_SEALED");
  assert.equal(sealedRealization.realization, "sealed-keystore-stub");

  const noFallbackContext = createGovernedEffectContext({
    credentialStoreRealization: { realizationId: "sealed-keystore-stub", releaseKeyHandle: () => ({ sealed: true }) },
    secretVaultKeyHandle: env.handle
  });
  const noFallback = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, noFallbackContext);
  assert.equal(noFallback.disposition, "VAULT_SEALED");

  const nonReleasingContext = createGovernedEffectContext({
    credentialStoreRealization: { realizationId: "non-releasing-stub" }
  });
  const nonReleasing = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, nonReleasingContext);
  assert.equal(nonReleasing.disposition, "VAULT_SEALED");
  assert.equal(nonReleasing.realization, "non-releasing-stub");

  const foreignVaultContext = createGovernedEffectContext({ credentialStoreRealization: createInMemoryRealization() });
  const foreignVault = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, foreignVaultContext);
  assert.equal(foreignVault.disposition, "VAULT_SEALED");

  const unsealed = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(unsealed.disposition, "CREDENTIAL_BOUND");
});

test("vault apply rejects wrong identity, scope, digest, and reference", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);

  for (const overrides of [
    { effectScope: "other-effect-scope" },
    { endpointAuthorityDigest: `sha256:${"b".repeat(64)}` },
    { requestingCapabilityId: "other-capability" }
  ]) {
    const evidence = await applyCredential(env.applyConfiguration, applyRequest(overrides), ROOT_CONTEXT, env.effectContext);
    assert.equal(evidence.disposition, "IDENTITY_MISMATCH");
    assert.equal(evidence.nonDisclosureVerified, true);
    assert.equal(evidence.realization, "injected-key-handle");
  }
  const unauthorized = await applyCredential(env.applyConfiguration, applyRequest({ credentialReference: "UNDECLARED_REFERENCE" }), ROOT_CONTEXT, env.effectContext);
  assert.equal(unauthorized.disposition, "UNAUTHORIZED_REFERENCE");

  const absentName = "TEST_VAULT_ENTRY_MISSING";
  const configuration = {
    ...env.applyConfiguration,
    allowedReferenceNames: [...env.applyConfiguration.allowedReferenceNames, absentName],
    referencePolicy: [...env.referencePolicy, { ...env.referencePolicy[0], referenceName: absentName }]
  };
  const unavailable = await applyCredential(configuration, applyRequest({ credentialReference: absentName }), ROOT_CONTEXT, env.effectContext);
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
  const tamperedEvidence = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(tamperedEvidence.disposition, "CREDENTIAL_NOT_AVAILABLE");
  assert.equal(JSON.stringify(tamperedEvidence).includes(SENTINEL), false);
  assert.equal(env.effectContext.credentialBindings.size, 0);

  const relocated = JSON.parse(fs.readFileSync(vaultFile(env), "utf8"));
  const swap = relocated.entries[REFERENCE_NAME];
  relocated.entries[REFERENCE_NAME] = relocated.entries[otherName];
  relocated.entries[otherName] = swap;
  fs.writeFileSync(vaultFile(env), JSON.stringify(relocated));
  const relocatedEvidence = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(relocatedEvidence.disposition, "CREDENTIAL_NOT_AVAILABLE");
  assert.equal(env.effectContext.credentialBindings.size, 0);
});

test("the node registry dispatches the credential vault port through one shared effect context", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const registry = createNodeMechanicRegistry({
    bindingUrl: new URL("./secret-vault.conformance.test.mjs", import.meta.url),
    invokeBinding: async () => { throw new Error("nested invocation is not expected"); },
    nativeEffectContext: env.effectContext
  });
  const port = registry.eventPorts.get("sda-credential-vault-port.v1");
  assert.equal(typeof port, "function");
  const context = { ...ROOT_CONTEXT, executions: [], nestedExecutions: [] };
  const stored = await port({ bindingId: "port:vault:store", configuration: env.storeConfiguration }, { referenceName: REFERENCE_NAME, secret: SENTINEL }, context);
  assert.equal(stored.disposition, "CREDENTIAL_STORED");
  const bound = await port({ bindingId: "port:vault:apply", configuration: env.applyConfiguration }, applyRequest(), context);
  assert.equal(bound.disposition, "CREDENTIAL_BOUND");
  assert.equal(bound.realization, "injected-key-handle");
  assert.equal(env.effectContext.credentialBindings.size, 1);
  assert.equal(JSON.stringify([stored, bound]).includes(SENTINEL), false);
});

test("store, apply, and exchange share the override context and disclose no sentinel", async (t) => {
  const scripted = await startScriptedServer();
  t.after(scripted.close);
  const realization = createInMemoryRealization();
  const env = makeVault({ credentialStoreRealization: realization });
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const provider = createPlatformEffectProvider({
    effectContextOverrides: {
      credentialStoreRealization: realization,
      allowLoopbackHttpForConformance: true
    }
  });
  const invokePort = (platformCapabilityId, configuration, payload, rootExecutionId = "vault-conformance.execution") =>
    provider(payload, {
      configuration: { binding: { platformCapabilityId, configuration } },
      authorityId: `operation:${platformCapabilityId}`,
      rootExecutionId
    });

  const stored = (await invokePort("sda-credential-vault-port.v1", env.storeConfiguration, {
    contractId: "store-credential-request.v1",
    payload: { referenceName: REFERENCE_NAME, secret: SENTINEL }
  })).outcomeValue;
  assert.equal(stored.disposition, "CREDENTIAL_STORED");

  const bound = (await invokePort("sda-credential-vault-port.v1", env.applyConfiguration, credentialBindingRequest())).outcomeValue;
  assert.equal(bound.disposition, "CREDENTIAL_BOUND");
  assert.equal(bound.nonDisclosureVerified, true);
  assert.equal(bound.realization, "in-memory-keystore-stub");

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
  const realization = createInMemoryRealization();
  const env = makeVault({ credentialStoreRealization: realization });
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const provider = createPlatformEffectProvider({
    effectContextOverrides: {
      credentialStoreRealization: realization,
      allowLoopbackHttpForConformance: true
    }
  });
  const invokePort = (configuration, payload, rootExecutionId) =>
    provider(payload, {
      configuration: { binding: { platformCapabilityId: "sda-credential-vault-port.v1", configuration } },
      authorityId: "operation:sda-credential-vault-port.v1",
      rootExecutionId
    });
  await invokePort(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, "vault-testimony.execution");
  const bound = (await invokePort(env.applyConfiguration, applyRequest(), "vault-testimony.execution")).outcomeValue;
  assert.equal(bound.disposition, "CREDENTIAL_BOUND");

  const authorityDigest = `sha256:${"b".repeat(64)}`;
  const cell = {
    cellId: "cell:provider:vault-backed-exchange",
    semanticAddress: "credential-vault/provider/vault-backed-exchange",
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
    redactionVerified: true,
    httpStatus: 200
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

test("the credential port applies vault references through the credential vault port realization", async (t) => {
  const realization = createInMemoryRealization();
  const env = makeVault({
    credentialStoreRealization: realization,
    now: FIXED_NOW,
    randomId: () => "vault-port-delegation"
  });
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
  const authority = {
    referenceName: REFERENCE_NAME,
    source: "vault",
    storeLocator: env.vaultDir,
    requestingCapabilityIds: [REQUESTING_CAPABILITY_ID],
    endpointAuthorityDigests: [ENDPOINT_DIGEST],
    effectScopes: [EFFECT_SCOPE],
    lifetimeMilliseconds: 60000,
    injectionRule: { id: RULE_ID, headerName: HEADER_NAME }
  };
  const configuration = { credentialAuthorities: [authority] };
  const bound = await bindExternalCredentialReference(configuration, credentialBindingRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(bound.disposition, "BOUND");
  assert.match(bound.opaqueBindingId, /^opaque-credential-binding:vault-port-delegation$/);
  assert.equal(bound.credentialInjectionRuleId, RULE_ID);
  assert.equal(env.effectContext.credentialBindings.size, 1);
  assert.equal(JSON.stringify(bound).includes(SENTINEL), false);
  assert.equal(realization.releaseCount(), 2);

  const sealedContext = createGovernedEffectContext({ secretVaultKeyHandle: { sealed: true } });
  const sealed = await bindExternalCredentialReference(configuration, credentialBindingRequest(), ROOT_CONTEXT, sealedContext);
  assert.equal(sealed.disposition, "CREDENTIAL_NOT_AVAILABLE");
  assert.equal(sealedContext.credentialBindings.size, 0);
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

test("apply replaces resolve as the only vault operation and no reveal is exposed", async (t) => {
  const env = makeVault();
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  await assert.rejects(
    invokeSecretVault({ ...env.applyConfiguration, operation: "resolve" }, applyRequest(), ROOT_CONTEXT, env.effectContext),
    /CREDENTIAL_VAULT_OPERATION_UNSUPPORTED/u
  );
  await assert.rejects(
    invokeSecretVault({ ...env.applyConfiguration, operation: "reveal" }, applyRequest(), ROOT_CONTEXT, env.effectContext),
    /CREDENTIAL_VAULT_OPERATION_UNSUPPORTED/u
  );
  await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
  const applied = await invokeSecretVault(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(applied.disposition, "CREDENTIAL_BOUND");
  assert.equal(applied.realization, "injected-key-handle");
  assert.equal(Object.hasOwn(applied, "secret"), false);
  assert.equal(Object.hasOwn(applied, "credential"), false);
  assert.equal(JSON.stringify(applied).includes(SENTINEL), false);
});

test("swapping the realization leaves the port contract and registry entry unchanged", async (t) => {
  const registryRef = new URL("../../../../kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json", import.meta.url);
  const registryBytes = fs.readFileSync(registryRef);
  const registry = JSON.parse(registryBytes.toString("utf8"));
  const entry = registry.eventPorts.find((item) => item.platformCapabilityId === "sda-credential-vault-port.v1");
  assert.deepEqual(entry, {
    platformCapabilityId: "sda-credential-vault-port.v1",
    kind: "direct",
    providerModule: "secret-vault-provider.mjs",
    providerExport: "invokeSecretVault",
    invocation: "effects"
  });

  const keyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-credential-vault-keys-"));
  t.after(() => fs.rmSync(keyRoot, { recursive: true, force: true }));
  const realizations = [
    createInMemoryRealization({ realizationId: "in-memory-keystore-stub-a" }),
    createWindowsCredentialStoreRealization({ keystore: createFakeKeystore(), keyRoot })
  ];
  const runs = [];
  for (const realization of realizations) {
    const env = makeVault({
      credentialStoreRealization: realization,
      now: FIXED_NOW,
      randomId: () => "realization-swap"
    });
    t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
    const stored = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
    const applied = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
    runs.push({ stored, applied });
  }
  assert.deepEqual(runs[0].stored, runs[1].stored);
  assert.equal(runs[0].applied.disposition, "CREDENTIAL_BOUND");
  assert.equal(runs[1].applied.disposition, "CREDENTIAL_BOUND");
  const { realization: firstRealization, ...firstEvidence } = runs[0].applied;
  const { realization: secondRealization, ...secondEvidence } = runs[1].applied;
  assert.equal(firstRealization, "in-memory-keystore-stub-a");
  assert.equal(secondRealization, WINDOWS_CREDENTIAL_STORE_REALIZATION_ID);
  assert.deepEqual(firstEvidence, secondEvidence);
  assert.equal(fs.readFileSync(registryRef).equals(registryBytes), true);
});

test("the windows realization owns key custody and fails closed without a keystore", async (t) => {
  const keyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-credential-vault-keys-"));
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "sda-credential-vault-"));
  t.after(() => fs.rmSync(keyRoot, { recursive: true, force: true }));
  t.after(() => fs.rmSync(vaultDir, { recursive: true, force: true }));
  const keystore = createFakeKeystore();
  const first = createWindowsCredentialStoreRealization({ keystore, keyRoot });
  const released = first.releaseKeyHandle({ storeLocator: vaultDir });
  assert.equal(released.sealed, undefined);
  assert.equal(released.keyBytes.length, 32);
  assert.match(released.vaultId, /^vault-/u);
  const reopened = createWindowsCredentialStoreRealization({ keystore, keyRoot }).releaseKeyHandle({ storeLocator: vaultDir });
  assert.equal(reopened.vaultId, released.vaultId);
  assert.deepEqual(Buffer.from(reopened.keyBytes), Buffer.from(released.keyBytes));
  const keyRecords = fs.readdirSync(keyRoot);
  assert.equal(keyRecords.length, 1);
  const keyRecordText = fs.readFileSync(path.join(keyRoot, keyRecords[0]), "utf8");
  assert.equal(keyRecordText.includes(released.keyBytes.toString("base64")), false);
  assert.equal(keyRecordText.includes(released.keyBytes.toString("hex")), false);

  const env = makeVault({ credentialStoreRealization: first });
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const stored = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
  assert.equal(stored.disposition, "CREDENTIAL_STORED");
  const applied = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(applied.disposition, "CREDENTIAL_BOUND");
  assert.equal(applied.realization, WINDOWS_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(fs.readdirSync(env.vaultDir).join(","), "vault.json");
  assert.equal(fs.readFileSync(vaultFile(env), "utf8").includes(SENTINEL), false);

  const sealedRealization = createWindowsCredentialStoreRealization({ keystore: null, keyRoot });
  const sealedEnv = makeVault({ credentialStoreRealization: sealedRealization });
  t.after(() => fs.rmSync(sealedEnv.vaultDir, { recursive: true, force: true }));
  const refused = await applyCredential(sealedEnv.applyConfiguration, applyRequest(), ROOT_CONTEXT, sealedEnv.effectContext);
  assert.equal(refused.disposition, "VAULT_SEALED");
  assert.equal(refused.realization, WINDOWS_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(refused.opaqueBindingId, "none");
  assert.equal(refused.nonDisclosureVerified, true);
});

test("the credential vault port is node-only and absent from the other language registries", () => {
  const root = new URL("../../../../", import.meta.url);
  const registryRef = "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json";
  const nodeRegistry = JSON.parse(fs.readFileSync(new URL(registryRef, root), "utf8"));
  const entries = nodeRegistry.eventPorts.filter((entry) => entry.platformCapabilityId === "sda-credential-vault-port.v1");
  assert.deepEqual(entries, [{
    platformCapabilityId: "sda-credential-vault-port.v1",
    kind: "direct",
    providerModule: "secret-vault-provider.mjs",
    providerExport: "invokeSecretVault",
    invocation: "effects"
  }]);
  for (const language of ["python", "csharp", "java", "go", "cpp"]) {
    const reference = `kernel/semantic-authority/consumer/${language}-mechanic-registry.authority.v1.json`;
    const registry = JSON.parse(fs.readFileSync(new URL(reference, root), "utf8"));
    assert.equal(JSON.stringify(registry).includes("sda-credential-vault-port.v1"), false, language);
  }
});
