import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMacosKeychainCredentialStoreRealization,
  MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID
} from "./macos-keychain-credential-store-provider.mjs";
import { applyCredential, storeSecret } from "./secret-vault-provider.mjs";
import { createGovernedEffectContext, expandEnvironmentReferences } from "./native-mechanic-primitives.mjs";
import {
  CREDENTIAL_STORE_REALIZATION_MECHANIC_ID,
  resolveCredentialStoreRealization
} from "../../src/kernel/bootstrap/credential-realization.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const REFERENCE_NAME = "TEST_VAULT_CREDENTIAL";
const ENDPOINT_DIGEST = `sha256:${"a".repeat(64)}`;
const REQUESTING_CAPABILITY_ID = "execute-governed-model-invocation";
const EFFECT_SCOPE = "governed-model-invocation";
const RULE_ID = "test-macos-vault-header-key.v1";
const HEADER_NAME = "x-test-api-key";
const SENTINEL = "macos-vault-conformance-sentinel-never-disclosed";
const ROOT_CONTEXT = Object.freeze({ rootExecutionId: "macos-keychain-conformance.execution" });

function createReferenceKeystore() {
  const items = new Map();
  return {
    keystoreId: "test-reference-keystore",
    items,
    wrapFor(reference, keyBytes) {
      items.set(reference, Buffer.from(keyBytes));
      return Buffer.from(reference, "utf8");
    },
    unwrapFor(reference) {
      return Buffer.from(items.get(reference));
    },
    deleteFor(reference) {
      items.delete(reference);
    }
  };
}

function keyReference(locator) {
  return crypto.createHash("sha256").update(path.resolve(locator).toLowerCase()).digest("hex").slice(0, 32);
}

function makeVault(realization) {
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "sda-macos-credential-vault-"));
  const referencePolicy = [{
    referenceName: REFERENCE_NAME,
    requestingCapabilityIds: [REQUESTING_CAPABILITY_ID],
    endpointAuthorityDigests: [ENDPOINT_DIGEST],
    effectScopes: [EFFECT_SCOPE],
    lifetimeMilliseconds: 60000,
    injectionRule: { id: RULE_ID, headerName: HEADER_NAME }
  }];
  return {
    vaultDir,
    storeConfiguration: {
      operation: "store", storeLocator: vaultDir,
      allowedReferenceNames: [REFERENCE_NAME], maximumSecretBytes: 512
    },
    applyConfiguration: {
      operation: "apply", storeLocator: vaultDir,
      allowedReferenceNames: [REFERENCE_NAME], maximumSecretBytes: 512,
      referencePolicy
    },
    effectContext: createGovernedEffectContext({ credentialStoreRealization: realization })
  };
}

function applyRequest() {
  return {
    credentialReference: REFERENCE_NAME,
    invocationIdentity: REQUESTING_CAPABILITY_ID,
    requestingCapabilityId: REQUESTING_CAPABILITY_ID,
    endpointAuthorityDigest: ENDPOINT_DIGEST,
    effectScope: EFFECT_SCOPE
  };
}

test("the macos realization is chosen by the boot declaration as data", async () => {
  const configuration = {
    overlayBindings: [{
      mechanicId: CREDENTIAL_STORE_REALIZATION_MECHANIC_ID,
      providerProfileId: MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID
    }],
    providers: [{
      providerProfileId: MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID,
      module: "languages/typescript/runtimes/node/macos-keychain-credential-store-provider.mjs",
      export: "createMacosKeychainCredentialStoreRealization"
    }]
  };
  const realization = await resolveCredentialStoreRealization(configuration, { sdaRoot: REPOSITORY_ROOT });
  assert.equal(realization.realizationId, MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(Object.isFrozen(realization), true);
  assert.equal(typeof realization.releaseKeyHandle, "function");
});

test("the macos realization owns reference-addressed key custody and fails closed when sealed", async (t) => {
  const keyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-macos-credential-vault-keys-"));
  t.after(() => fs.rmSync(keyRoot, { recursive: true, force: true }));
  const keystore = createReferenceKeystore();
  const realization = createMacosKeychainCredentialStoreRealization({ keystore, keyRoot });
  const env = makeVault(realization);
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));

  const stored = await storeSecret(env.storeConfiguration, { referenceName: REFERENCE_NAME, secret: SENTINEL }, ROOT_CONTEXT, env.effectContext);
  assert.equal(stored.disposition, "CREDENTIAL_STORED");
  assert.equal(JSON.stringify(stored).includes(SENTINEL), false);

  const reference = keyReference(env.vaultDir);
  assert.deepEqual([...keystore.items.keys()], [reference]);
  assert.equal(keystore.items.get(reference).length, 32);
  const keyRecord = path.join(keyRoot, `${reference}.json`);
  assert.equal(fs.existsSync(keyRecord), true);
  assert.equal(fs.readFileSync(keyRecord, "utf8").includes(keystore.items.get(reference).toString("hex")), false);
  assert.equal(fs.readFileSync(keyRecord, "utf8").includes(keystore.items.get(reference).toString("base64")), false);

  const applied = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
  assert.equal(applied.disposition, "CREDENTIAL_BOUND");
  assert.equal(applied.realization, MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(JSON.stringify(applied).includes(SENTINEL), false);

  const reopened = createMacosKeychainCredentialStoreRealization({ keystore, keyRoot }).releaseKeyHandle({ storeLocator: env.vaultDir });
  assert.equal(reopened.sealed, undefined);
  assert.equal(reopened.vaultId.startsWith("vault-"), true);
  assert.equal(reopened.keyBytes.length, 32);

  const sealedRealization = createMacosKeychainCredentialStoreRealization({ keystore: null, keyRoot });
  const sealedEnv = makeVault(sealedRealization);
  t.after(() => fs.rmSync(sealedEnv.vaultDir, { recursive: true, force: true }));
  const refused = await applyCredential(sealedEnv.applyConfiguration, applyRequest(), ROOT_CONTEXT, sealedEnv.effectContext);
  assert.equal(refused.disposition, "VAULT_SEALED");
  assert.equal(refused.realization, MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(refused.opaqueBindingId, "none");
  assert.equal(refused.nonDisclosureVerified, true);
});

test("the macos realization stays sealed on a host without the Keychain", () => {
  const nonMacos = createMacosKeychainCredentialStoreRealization({ platform: "win32" });
  const sealed = nonMacos.releaseKeyHandle({ storeLocator: path.join(os.tmpdir(), "absent-macos-vault") });
  assert.equal(sealed.sealed, true);
  assert.equal(sealed.rejectionCode, "VAULT_SEALED");
});

test("the declared macos vault locator resolves the home reference through the OS API", () => {
  assert.equal(expandEnvironmentReferences("~/Library/Application Support/sfx/vault"),
    path.join(os.homedir(), "Library", "Application Support", "sfx", "vault"));
  assert.equal(expandEnvironmentReferences("~"), os.homedir());
  assert.equal(expandEnvironmentReferences("C:\\fixed\\vault"), "C:\\fixed\\vault");
});
