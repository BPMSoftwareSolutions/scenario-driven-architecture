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

test("host path roots resolve through the OS API, not the process environment", () => {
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
