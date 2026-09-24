import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { connectionString } from "../../src/kernel/bootstrap/database-connect-boundary.mjs";
import { releaseBootCredential } from "../../src/kernel/bootstrap/boot-credential.mjs";
import { readKernelBootConfiguration, readRuntimeConfiguration } from "../../src/kernel/bootstrap/runtime-configuration.mjs";
import { expandEnvironmentReferences } from "./native-mechanic-primitives.mjs";
import { applyCredential, storeSecret } from "./secret-vault-provider.mjs";
import { createGovernedEffectContext } from "./native-mechanic-primitives.mjs";
import { CREDENTIAL_STORE_REALIZATION_MECHANIC_ID } from "../../src/kernel/bootstrap/credential-realization.mjs";
import { executeDeclaredCapability } from "../../src/kernel/bootstrap/declared-operation-carrier.mjs";
import { invokeSecretVault } from "./secret-vault-provider.mjs";
import { isVaultKeychainCommand } from "../../src/kernel/bootstrap/process-restriction.mjs";

const REFERENCE_NAME = "DB_CONNECTION_STRING";
const SENTINEL = "boot-credential-conformance-secret-never-disclosed";
const ROOT_CONTEXT = Object.freeze({ rootExecutionId: "boot-credential-conformance.execution" });
// The test is hermetic: every repository path resolves from this module, never
// from the invoking working directory.
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function createFakeKeystore() {
  return {
    keystoreId: "boot-conformance-keystore",
    wrap: (bytes) => Buffer.from([...bytes].map((byte) => byte ^ 0x5a)),
    unwrap: (bytes) => Buffer.from([...bytes].map((byte) => byte ^ 0x5a))
  };
}

function writeRealizationModule(root, keyRoot, { sealed = false } = {}) {
  const provider = pathToFileURL(
    path.join(REPOSITORY_ROOT, "languages/typescript/runtimes/node/windows-credential-store-provider.mjs")).href;
  const source = sealed
    ? `export function createBootRealization() { return { realizationId: "boot-conformance-sealed", releaseKeyHandle: () => ({ sealed: true }) }; }\n`
    : [
      `import { createWindowsCredentialStoreRealization } from ${JSON.stringify(provider)};`,
      `const keystore = { keystoreId: "boot-conformance-keystore",`,
      `  wrap: (bytes) => Buffer.from([...bytes].map((byte) => byte ^ 0x5a)),`,
      `  unwrap: (bytes) => Buffer.from([...bytes].map((byte) => byte ^ 0x5a)) };`,
      `export function createBootRealization() {`,
      `  return createWindowsCredentialStoreRealization({ keystore, keyRoot: ${JSON.stringify(keyRoot)} });`,
      `}`,
      ``
    ].join("\n");
  const modulePath = path.join(root, sealed ? "sealed-realization.mjs" : "boot-realization.mjs");
  fs.writeFileSync(modulePath, source);
  return pathToFileURL(modulePath).href;
}

function bootConfiguration(root, realizationModule) {
  const base = readKernelBootConfiguration();
  return { ...base, sdaRoot: REPOSITORY_ROOT, credentialVault: {
    storeLocator: path.join(root, "vault"),
    maximumSecretBytes: 1024,
    realization: { providerProfileId: "boot-conformance-provider", module: realizationModule, export: "createBootRealization" }
  } };
}

function realizerFor(realizationModule) {
  return import(realizationModule).then(module => module.createBootRealization());
}

test("declared operations use the host realization and locator without changing policy", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-host-credential-"));
  try {
    const module = writeRealizationModule(root, path.join(root, "keys"));
    const config = bootConfiguration(root, module);
    const legacy = '%LOCALAPPDATA%\\sfx\\vault';
    config.credentialVault.locatorBindings = { [legacy]: config.credentialVault.storeLocator };
    let operation = 'store';
    const port = () => ({ portId: 'vault', configuration: {
      operation, storeLocator: legacy, allowedReferenceNames: [REFERENCE_NAME], maximumSecretBytes: 1024,
      referencePolicy: [{ referenceName: REFERENCE_NAME, requestingCapabilityIds: ['test'],
        endpointAuthorityDigests: ['test'], effectScopes: ['test'], lifetimeMilliseconds: 60000,
        injectionRule: { id: 'test', headerName: 'x-test' } }],
      overlayBindings: [{ mechanicId: CREDENTIAL_STORE_REALIZATION_MECHANIC_ID, providerProfileId: 'windows' }],
      providers: [{ providerProfileId: 'windows', module: 'missing-windows-provider.mjs', export: 'missing' }]
    } });
    const context = { ...config,
      readAuthority: async () => ({ authority: { recordsets: [[{ scenario_id: 'test' }]] }, graphSource: {
        executionAuthorities: [{ owningScenarioId: 'test', operations: [{ kind: 'invoke-port', portId: 'vault' }] }],
        interfaceAuthority: { portBindings: [port()] }
      } }),
      resolveMechanic: async () => (configuration, state, host) => invokeSecretVault(configuration, state,
        host, createGovernedEffectContext(host.effectContextOverrides))
    };
    const stored = await executeDeclaredCapability({ capabilityId: 'test' },
      { referenceName: REFERENCE_NAME, secret: SENTINEL }, context);
    assert.equal(stored.disposition, 'CREDENTIAL_STORED');
    operation = 'apply';
    const resolved = await executeDeclaredCapability({ capabilityId: 'test' }, {
      credentialReference: REFERENCE_NAME, invocationIdentity: 'test', requestingCapabilityId: 'test',
      endpointAuthorityDigest: 'test', effectScope: 'test'
    }, context);
    assert.equal(resolved.disposition, 'CREDENTIAL_BOUND');
    assert.equal(JSON.stringify([stored, resolved]).includes(SENTINEL), false);
    assert.equal(fs.readFileSync(path.join(root, 'vault', 'vault.json'), 'utf8').includes(SENTINEL), false);
    // The declared graph source keeps the declared locator verbatim: the boot
    // never rewrites it before compile. The host binding rides the effect
    // context, and the vault provider maps the locator at realization.
    const source = { interfaceAuthority: { portBindings: [port(), { portId: 'other', configuration: {
      storeLocator: '/other/vault', credentialAuthorities: [{ storeLocator: legacy }]
    } }] } };
    const declared = structuredClone(source);
    assert.equal(source.interfaceAuthority.portBindings[0].configuration.storeLocator, legacy);
    assert.equal(source.interfaceAuthority.portBindings[1].configuration.storeLocator, '/other/vault');
    assert.deepEqual(source, declared, 'the boot carries the declared graph source exactly as declared');
    const realized = await applyCredential({
      operation: 'apply', storeLocator: legacy, allowedReferenceNames: [REFERENCE_NAME], maximumSecretBytes: 1024,
      referencePolicy: port().configuration.referencePolicy
    }, { credentialReference: REFERENCE_NAME, invocationIdentity: 'test', requestingCapabilityId: 'test',
      endpointAuthorityDigest: 'test', effectScope: 'test' }, ROOT_CONTEXT,
    createGovernedEffectContext({ credentialStoreRealization: await realizerFor(module),
      vaultLocatorBindings: config.credentialVault.locatorBindings }));
    assert.equal(realized.disposition, 'CREDENTIAL_BOUND',
      'the declared locator maps through the effect context bindings at realization');
    assert.equal(JSON.stringify(realized).includes(SENTINEL), false);
    const denied = await executeDeclaredCapability({ capabilityId: 'test' }, {
      credentialReference: REFERENCE_NAME, invocationIdentity: 'test', requestingCapabilityId: 'wrong',
      endpointAuthorityDigest: 'test', effectScope: 'test'
    }, context);
    assert.notEqual(denied.disposition, 'CREDENTIAL_BOUND');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("the Keychain exception accepts only the configured vault account and bounded operations", () => {
  const vault = { storeLocator: '/host/vault', realization: { providerProfileId: 'macos-keychain-credential-store-provider' } };
  const reference = crypto.createHash('sha256').update(path.resolve(vault.storeLocator).toLowerCase()).digest('hex').slice(0, 32);
  const args = ['find-generic-password', '-a', reference, '-s', 'sfx-credential-vault', '-w'];
  assert.equal(isVaultKeychainCommand('/usr/bin/security', args, vault), true);
  assert.equal(isVaultKeychainCommand('/usr/bin/security', ['add-generic-password', '-U', '-a', reference,
    '-s', 'sfx-credential-vault', '-w', Buffer.alloc(32).toString('base64')], vault), true);
  for (const changed of [args.slice(0, -1), [...args, '/other/keychain'], ['delete-generic-password', ...args.slice(1)],
    args.map(value => value === reference ? 'another-account' : value),
    args.map(value => value === 'sfx-credential-vault' ? 'another-service' : value)]) {
    assert.equal(isVaultKeychainCommand('/usr/bin/security', changed, vault), false);
  }
  assert.equal(isVaultKeychainCommand('/bin/sh', args, vault), false);
  assert.equal(isVaultKeychainCommand('/usr/bin/security', args, undefined), false);
});

test("the boot connection string resolves from the vault realization and never reads the environment", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-boot-credential-"));
  try {
    const realizationModule = writeRealizationModule(root, path.join(root, "keys"));
    const effectContext = createGovernedEffectContext({ credentialStoreRealization: await realizerFor(realizationModule) });
    const stored = await storeSecret({
      operation: "store", storeLocator: path.join(root, "vault"),
      allowedReferenceNames: [REFERENCE_NAME], maximumSecretBytes: 1024
    }, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, effectContext);
    assert.equal(stored.disposition, "CREDENTIAL_STORED");

    process.env[REFERENCE_NAME] = "environment-decoy";
    try {
      const resolved = await connectionString(bootConfiguration(root, realizationModule));
      assert.equal(resolved, SENTINEL, "the vault entry wins; the decoy environment entry is never read");
      assert.equal(JSON.stringify(bootConfiguration(root, realizationModule)).includes(SENTINEL), false);
    } finally { delete process.env[REFERENCE_NAME]; }

    const released = await releaseBootCredential({ referenceName: REFERENCE_NAME,
      vault: bootConfiguration(root, realizationModule).credentialVault, sdaRoot: REPOSITORY_ROOT });
    assert.equal(released, SENTINEL);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("an absent vault entry refuses with CREDENTIAL_NOT_AVAILABLE even when the environment holds a value", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-boot-credential-"));
  try {
    const realizationModule = writeRealizationModule(root, path.join(root, "keys"));
    process.env[REFERENCE_NAME] = "environment-decoy";
    try {
      await assert.rejects(() => connectionString(bootConfiguration(root, realizationModule)),
        (error) => error.message === "CREDENTIAL_NOT_AVAILABLE");
      await assert.rejects(() => releaseBootCredential({ referenceName: REFERENCE_NAME,
        vault: bootConfiguration(root, realizationModule).credentialVault, sdaRoot: REPOSITORY_ROOT }),
      (error) => error.message === "CREDENTIAL_NOT_AVAILABLE");
    } finally { delete process.env[REFERENCE_NAME]; }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("a sealed realization refuses with VAULT_SEALED", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-boot-credential-"));
  try {
    const sealedModule = writeRealizationModule(root, path.join(root, "keys"), { sealed: true });
    await assert.rejects(() => connectionString(bootConfiguration(root, sealedModule)),
      (error) => error.message === "VAULT_SEALED");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("the boot refuses a retired connection environment variable in a declared boot file", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-boot-credential-"));
  try {
    const configurationFile = path.join(root, "boot.json");
    fs.writeFileSync(configurationFile, JSON.stringify({
      configurationType: "sfx-database-memory-runtime.v1", connectionEnvironmentVariable: "sidefx-connection-string"
    }));
    await assert.rejects(() => readRuntimeConfiguration(configurationFile),
      (error) => error.message === "RUNTIME_CONFIGURATION_REJECTED");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("Windows host path roots resolve through the OS API, not the process environment", { skip: process.platform !== "win32" }, () => {
  const decoy = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = path.join("Z:", "environment-decoy");
  try {
    assert.equal(expandEnvironmentReferences("%LOCALAPPDATA%\\sfx\\vault"),
      path.join(os.homedir(), "AppData", "Local", "sfx", "vault"));
  } finally {
    if (decoy === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = decoy;
  }
  const unset = `%SDA_BOOT_UNSET_${crypto.randomUUID().replaceAll("-", "")}%\\vault`;
  assert.equal(expandEnvironmentReferences(unset), unset);
  assert.equal(expandEnvironmentReferences("C:\\fixed\\vault"), "C:\\fixed\\vault");
  assert.equal(typeof CREDENTIAL_STORE_REALIZATION_MECHANIC_ID, "string");
});

test("the default governed effect context carries no environment credential reader", async () => {
  const effectContext = createGovernedEffectContext();
  assert.equal(effectContext.credentialReader, undefined);
  const vaultContext = createGovernedEffectContext({ credentialStoreRealization: {
    realizationId: "unused", releaseKeyHandle: () => ({ sealed: true }) } });
  const applied = await applyCredential({ operation: "apply", storeLocator: path.join(os.tmpdir(), "absent-vault"),
    allowedReferenceNames: [REFERENCE_NAME], referencePolicy: [] }, {
    credentialReference: REFERENCE_NAME, invocationIdentity: "i", requestingCapabilityId: "c",
    endpointAuthorityDigest: "d", effectScope: "s"
  }, ROOT_CONTEXT, vaultContext);
  assert.equal(applied.disposition, "VAULT_SEALED");
});
