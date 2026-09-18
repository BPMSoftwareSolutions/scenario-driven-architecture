import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID,
  SECRET_SERVICE_COLLECTION,
  SECRET_SERVICE_ITEM_LABEL,
  SECRET_SERVICE_KEY_ATTRIBUTE,
  SECRET_SERVICE_SERVICE_ATTRIBUTE,
  createLinuxSecretServiceCredentialStoreRealization,
  secretServiceItemAttributes
} from "./linux-secret-service-credential-store-provider.mjs";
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
const RULE_ID = "test-linux-vault-header-key.v1";
const HEADER_NAME = "x-test-api-key";
const SENTINEL = "linux-vault-conformance-sentinel-never-disclosed";
const ROOT_CONTEXT = Object.freeze({ rootExecutionId: "linux-secret-service-conformance.execution" });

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

function createBrokenKeystore() {
  return {
    keystoreId: "test-broken-secret-service-bus",
    wrapFor() {
      throw new Error("SECRET_SERVICE_UNAVAILABLE");
    },
    unwrapFor() {
      throw new Error("SECRET_SERVICE_UNAVAILABLE");
    },
    deleteFor() {
      throw new Error("SECRET_SERVICE_UNAVAILABLE");
    }
  };
}

function keyReference(locator) {
  return crypto.createHash("sha256").update(path.resolve(locator).toLowerCase()).digest("hex").slice(0, 32);
}

function makeVault(realization) {
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "sda-linux-credential-vault-"));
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

test("the linux realization is chosen by the boot declaration as data", async () => {
  const configuration = {
    overlayBindings: [{
      mechanicId: CREDENTIAL_STORE_REALIZATION_MECHANIC_ID,
      providerProfileId: LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID
    }],
    providers: [{
      providerProfileId: LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID,
      module: "languages/typescript/runtimes/node/linux-secret-service-credential-store-provider.mjs",
      export: "createLinuxSecretServiceCredentialStoreRealization"
    }]
  };
  const realization = await resolveCredentialStoreRealization(configuration, { sdaRoot: REPOSITORY_ROOT });
  assert.equal(realization.realizationId, LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(Object.isFrozen(realization), true);
  assert.equal(typeof realization.releaseKeyHandle, "function");
});

test("the linux realization owns reference-addressed key custody and fails closed when sealed", async (t) => {
  const keyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-linux-credential-vault-keys-"));
  t.after(() => fs.rmSync(keyRoot, { recursive: true, force: true }));
  const keystore = createReferenceKeystore();
  const realization = createLinuxSecretServiceCredentialStoreRealization({ keystore, keyRoot });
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
  assert.equal(applied.realization, LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(JSON.stringify(applied).includes(SENTINEL), false);

  const reopened = createLinuxSecretServiceCredentialStoreRealization({ keystore, keyRoot }).releaseKeyHandle({ storeLocator: env.vaultDir });
  assert.equal(reopened.sealed, undefined);
  assert.equal(reopened.vaultId.startsWith("vault-"), true);
  assert.equal(reopened.keyBytes.length, 32);

  const sealedRealization = createLinuxSecretServiceCredentialStoreRealization({ keystore: null, keyRoot });
  const sealedEnv = makeVault(sealedRealization);
  t.after(() => fs.rmSync(sealedEnv.vaultDir, { recursive: true, force: true }));
  const refused = await applyCredential(sealedEnv.applyConfiguration, applyRequest(), ROOT_CONTEXT, sealedEnv.effectContext);
  assert.equal(refused.disposition, "VAULT_SEALED");
  assert.equal(refused.realization, LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID);
  assert.equal(refused.opaqueBindingId, "none");
  assert.equal(refused.nonDisclosureVerified, true);
});

test("a broken secret service bus stays sealed and never falls back to the environment", async (t) => {
  const keyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-linux-credential-vault-keys-"));
  t.after(() => fs.rmSync(keyRoot, { recursive: true, force: true }));
  const realization = createLinuxSecretServiceCredentialStoreRealization({ keystore: createBrokenKeystore(), keyRoot });
  const handle = realization.releaseKeyHandle({ storeLocator: path.join(os.tmpdir(), "sda-linux-absent-vault") });
  assert.equal(handle.sealed, true);
  assert.equal(handle.rejectionCode, "VAULT_SEALED");

  const env = makeVault(realization);
  t.after(() => fs.rmSync(env.vaultDir, { recursive: true, force: true }));
  const decoy = process.env[REFERENCE_NAME];
  process.env[REFERENCE_NAME] = "environment-decoy-never-released";
  try {
    const refused = await applyCredential(env.applyConfiguration, applyRequest(), ROOT_CONTEXT, env.effectContext);
    assert.equal(refused.disposition, "VAULT_SEALED");
    assert.equal(refused.nonDisclosureVerified, true);
  } finally {
    if (decoy === undefined) delete process.env[REFERENCE_NAME];
    else process.env[REFERENCE_NAME] = decoy;
  }
});

test("the linux realization stays sealed on a host that is not linux", () => {
  for (const platform of ["win32", "darwin"]) {
    const realization = createLinuxSecretServiceCredentialStoreRealization({ platform });
    const sealed = realization.releaseKeyHandle({ storeLocator: path.join(os.tmpdir(), "absent-linux-vault") });
    assert.equal(sealed.sealed, true);
    assert.equal(sealed.rejectionCode, "VAULT_SEALED");
  }
});

test("all three kernels share one secret service item scope", () => {
  const reference = "0123456789abcdef0123456789abcdef";
  assert.equal(SECRET_SERVICE_COLLECTION, "default");
  assert.equal(SECRET_SERVICE_ITEM_LABEL, "sfx-credential-vault");
  assert.equal(SECRET_SERVICE_SERVICE_ATTRIBUTE, "service");
  assert.equal(SECRET_SERVICE_KEY_ATTRIBUTE, "key");
  assert.deepEqual(secretServiceItemAttributes(reference), {
    service: "sfx-credential-vault",
    key: reference
  });
});

test("the declared linux vault locator resolves the xdg data home reference", () => {
  const declared = "${XDG_DATA_HOME:-~/.local/share}/sfx/vault";
  const decoy = process.env.XDG_DATA_HOME;
  const normalize = value => value.replaceAll("\\", "/");
  try {
    process.env.XDG_DATA_HOME = path.join(os.tmpdir(), "sda-xdg-data-home");
    assert.equal(normalize(expandEnvironmentReferences(declared)),
      normalize(path.join(os.tmpdir(), "sda-xdg-data-home", "sfx", "vault")));
    delete process.env.XDG_DATA_HOME;
    assert.equal(normalize(expandEnvironmentReferences(declared)),
      normalize(path.join(os.homedir(), ".local", "share", "sfx", "vault")));
    assert.equal(expandEnvironmentReferences("${SDA_BOOT_UNSET_9F3C}/sfx/vault"),
      "${SDA_BOOT_UNSET_9F3C}/sfx/vault");
  } finally {
    if (decoy === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = decoy;
  }
});
