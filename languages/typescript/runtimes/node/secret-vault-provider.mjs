import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createGovernedEffectContext, effectNow, expandEnvironmentReferences } from "./native-mechanic-primitives.mjs";
import { processCredentials } from "../../src/kernel/bootstrap/released-credentials.mjs";

const VAULT_FORMAT_VERSION = "sda-secret-vault.v1";
const MASTER_KEY_BYTES = 32;
const NONCE_BYTES = 12;
const INJECTED_KEY_HANDLE_REALIZATION = "injected-key-handle";
const UNAVAILABLE_REALIZATION = "unavailable";

function vaultFilePath(locator) {
  if (typeof locator !== "string" || locator.length === 0) throw new Error("CREDENTIAL_VAULT_LOCATOR_REQUIRED");
  const resolved = expandEnvironmentReferences(locator);
  return /\.json$/iu.test(resolved) ? path.resolve(resolved) : path.resolve(resolved, "vault.json");
}

// The declared store locator stays exactly as declared in the canonical graph.
// The host's boot configuration maps a declared locator to the host path where
// its ciphertext lives; the mapping rides the effect context and is applied
// here, at realization, before the locator is expanded and used.
function vaultStoreLocator(configuration, effectContext) {
  const declared = typeof configuration?.storeLocator === "string" && configuration.storeLocator.length > 0
    ? configuration.storeLocator : configuration?.vaultLocator;
  const bindings = effectContext?.vaultLocatorBindings;
  return typeof declared === "string" && bindings !== null && typeof bindings === "object"
    && Object.hasOwn(bindings, declared) ? bindings[declared] : declared;
}

function readVault(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) ||
      typeof parsed.vaultId !== "string" || parsed.vaultId.length === 0 ||
      parsed.entries === null || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)) {
    throw new Error("CREDENTIAL_VAULT_FILE_INVALID");
  }
  return parsed;
}

function writeVault(filePath, vault) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(vault, null, 2));
  fs.renameSync(temporary, filePath);
}

function normalizeKeyHandle(handle) {
  if (!handle || typeof handle !== "object" || Array.isArray(handle) || handle.sealed === true) return null;
  const keyBytes = Buffer.isBuffer(handle.keyBytes) ? handle.keyBytes
    : handle.keyBytes instanceof Uint8Array ? Buffer.from(handle.keyBytes) : null;
  if (!keyBytes || keyBytes.length !== MASTER_KEY_BYTES) return null;
  if (typeof handle.vaultId !== "string" || handle.vaultId.length === 0) return null;
  return {
    keyBytes,
    vaultId: handle.vaultId,
    keyVersion: Number.isInteger(handle.keyVersion) && handle.keyVersion > 0 ? handle.keyVersion : 1
  };
}

function realizationIdOf(realization) {
  return typeof realization?.realizationId === "string" && realization.realizationId.length > 0
    ? realization.realizationId
    : UNAVAILABLE_REALIZATION;
}

function releaseVaultKey(effectContext, configuration) {
  const realization = effectContext?.credentialStoreRealization;
  if (realization !== undefined && realization !== null) {
    const realizationId = realizationIdOf(realization);
    if (typeof realization.releaseKeyHandle !== "function") return { handle: null, realization: realizationId };
    let released = null;
    try {
      released = realization.releaseKeyHandle({ storeLocator: vaultStoreLocator(configuration, effectContext) });
    } catch {
      released = null;
    }
    if (!released || released.sealed === true) return { handle: null, realization: realizationId };
    return { handle: normalizeKeyHandle(released), realization: realizationId };
  }
  const injected = effectContext?.secretVaultKeyHandle;
  return {
    handle: normalizeKeyHandle(injected),
    realization: typeof injected?.realization === "string" && injected.realization.length > 0
      ? injected.realization
      : INJECTED_KEY_HANDLE_REALIZATION
  };
}

function entryAdditionalData(referenceName, keyVersion, vaultId) {
  return Buffer.from(JSON.stringify({ keyVersion, referenceName, vaultId }), "utf8");
}

function unwrapVaultPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("CREDENTIAL_VAULT_REQUEST_REQUIRED");
  if (input.contractId !== undefined && input.payload && typeof input.payload === "object" && !Array.isArray(input.payload)) {
    return input.payload;
  }
  return input;
}

function entryIdFor(referenceName) {
  return `vault-entry:${referenceName}`;
}

export async function storeSecret(configuration, input, context, suppliedEffectContext) {
  const effectContext = suppliedEffectContext ?? createGovernedEffectContext();
  const payload = unwrapVaultPayload(input);
  const referenceName = typeof payload.referenceName === "string" && payload.referenceName.length > 0
    ? payload.referenceName
    : "unavailable";
  const receipt = (disposition, values = {}) => ({
    disposition,
    referenceName,
    entryId: values.entryId ?? "none",
    storedAt: values.storedAt ?? null,
    formatVersion: VAULT_FORMAT_VERSION,
    nonDisclosureVerified: true
  });
  const released = releaseVaultKey(effectContext, configuration);
  if (!released.handle) return receipt("VAULT_SEALED");
  const handle = released.handle;
  const allowedReferenceNames = Array.isArray(configuration?.allowedReferenceNames) ? configuration.allowedReferenceNames : [];
  const maximumSecretBytes = configuration?.maximumSecretBytes;
  if (typeof payload.referenceName !== "string" || payload.referenceName.length === 0 ||
      typeof payload.secret !== "string" || payload.secret.length === 0) {
    return receipt("CREDENTIAL_STORE_REJECTED");
  }
  if (!allowedReferenceNames.includes(payload.referenceName)) return receipt("CREDENTIAL_STORE_REJECTED");
  const secretBytes = Buffer.from(payload.secret, "utf8");
  if (!Number.isInteger(maximumSecretBytes) || maximumSecretBytes < 1 || secretBytes.length > maximumSecretBytes) {
    return receipt("CREDENTIAL_STORE_REJECTED");
  }
  const filePath = vaultFilePath(vaultStoreLocator(configuration, effectContext));
  let vault;
  try {
    vault = readVault(filePath);
  } catch {
    return receipt("CREDENTIAL_STORE_REJECTED");
  }
  if (vault !== null && vault.vaultId !== handle.vaultId) return receipt("VAULT_SEALED");
  if (vault !== null && vault.formatVersion !== undefined && vault.formatVersion !== VAULT_FORMAT_VERSION) {
    return receipt("CREDENTIAL_STORE_REJECTED");
  }
  const vaultId = vault?.vaultId ?? handle.vaultId;
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", handle.keyBytes, nonce);
  cipher.setAAD(entryAdditionalData(payload.referenceName, handle.keyVersion, vaultId));
  const ciphertext = Buffer.concat([cipher.update(secretBytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  const storedAt = effectNow(effectContext).toISOString();
  const nextVault = {
    formatVersion: VAULT_FORMAT_VERSION,
    vaultId,
    entries: {
      ...(vault?.entries ?? {}),
      [payload.referenceName]: {
        name: payload.referenceName,
        keyVersion: handle.keyVersion,
        nonce: nonce.toString("base64"),
        ciphertext: ciphertext.toString("base64"),
        tag: tag.toString("base64"),
        createdAt: storedAt
      }
    }
  };
  try {
    writeVault(filePath, nextVault);
  } catch {
    return receipt("CREDENTIAL_STORE_REJECTED");
  }
  return receipt("CREDENTIAL_STORED", { entryId: entryIdFor(payload.referenceName), storedAt });
}

export async function applyCredential(configuration, input, context, suppliedEffectContext) {
  const effectContext = suppliedEffectContext ?? createGovernedEffectContext();
  const payload = unwrapVaultPayload(input);
  const released = releaseVaultKey(effectContext, configuration);
  const evidence = (disposition, values = {}) => ({
    disposition,
    opaqueBindingId: values.opaqueBindingId ?? "none",
    referenceName: typeof payload?.credentialReference === "string" && payload.credentialReference.length > 0
      ? payload.credentialReference
      : "unavailable",
    effectScope: typeof payload?.effectScope === "string" && payload.effectScope.length > 0
      ? payload.effectScope
      : "unavailable",
    expiresAt: values.expiresAt ?? null,
    nonDisclosureVerified: true,
    realization: released.realization
  });
  if (!released.handle) return evidence("VAULT_SEALED");
  const handle = released.handle;
  const required = ["credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope"];
  if (required.some((field) => typeof payload?.[field] !== "string" || payload[field].length === 0)) {
    return evidence("CREDENTIAL_NOT_AVAILABLE");
  }
  const policy = Array.isArray(configuration?.referencePolicy) ? configuration.referencePolicy : [];
  const allowedReferenceNames = Array.isArray(configuration?.allowedReferenceNames) ? configuration.allowedReferenceNames : [];
  const authority = policy.find((entry) => entry.referenceName === payload.credentialReference);
  if (!authority || !allowedReferenceNames.includes(payload.credentialReference)) return evidence("UNAUTHORIZED_REFERENCE");
  if (typeof authority.injectionRule?.id !== "string" || typeof authority.injectionRule?.headerName !== "string") {
    return evidence("UNAUTHORIZED_REFERENCE");
  }
  if (!(authority.requestingCapabilityIds ?? []).includes(payload.requestingCapabilityId) ||
      !(authority.endpointAuthorityDigests ?? []).includes(payload.endpointAuthorityDigest) ||
      !(authority.effectScopes ?? []).includes(payload.effectScope)) {
    return evidence("IDENTITY_MISMATCH");
  }
  let vault;
  try {
    vault = readVault(vaultFilePath(vaultStoreLocator(configuration, effectContext)));
  } catch {
    return evidence("CREDENTIAL_NOT_AVAILABLE");
  }
  if (vault === null) return evidence("CREDENTIAL_NOT_AVAILABLE");
  if (vault.vaultId !== handle.vaultId) return evidence("VAULT_SEALED");
  const entry = vault.entries[payload.credentialReference];
  if (!entry || entry.keyVersion !== handle.keyVersion) return evidence("CREDENTIAL_NOT_AVAILABLE");
  let credential;
  try {
    const nonce = Buffer.from(entry.nonce, "base64");
    if (nonce.length !== NONCE_BYTES) return evidence("CREDENTIAL_NOT_AVAILABLE");
    const decipher = crypto.createDecipheriv("aes-256-gcm", handle.keyBytes, nonce);
    decipher.setAAD(entryAdditionalData(payload.credentialReference, entry.keyVersion, vault.vaultId));
    decipher.setAuthTag(Buffer.from(entry.tag, "base64"));
    credential = Buffer.concat([
      decipher.update(Buffer.from(entry.ciphertext, "base64")),
      decipher.final()
    ]).toString("utf8");
  } catch {
    return evidence("CREDENTIAL_NOT_AVAILABLE");
  }
  if (credential.length === 0) return evidence("CREDENTIAL_NOT_AVAILABLE");
  // A credential the kernel's own boundary releases is never observed (C1).
  processCredentials.register(credential);
  const opaqueBindingId = `opaque-credential-binding:${effectContext.randomId()}`;
  const lifetimeMilliseconds = Number.isInteger(authority.lifetimeMilliseconds) && authority.lifetimeMilliseconds > 0
    ? authority.lifetimeMilliseconds
    : 120000;
  const expiresAt = effectNow(effectContext).getTime() + lifetimeMilliseconds;
  effectContext.credentialBindings.set(opaqueBindingId, {
    credential,
    invocationIdentity: payload.invocationIdentity,
    requestingCapabilityId: payload.requestingCapabilityId,
    endpointAuthorityDigest: payload.endpointAuthorityDigest,
    effectScope: payload.effectScope,
    credentialInjectionRuleId: authority.injectionRule.id,
    headerName: authority.injectionRule.headerName.toLowerCase(),
    expiresAt
  });
  return evidence("CREDENTIAL_BOUND", { opaqueBindingId, expiresAt: new Date(expiresAt).toISOString() });
}

export async function invokeSecretVault(configuration, input, context, suppliedEffectContext) {
  const operation = configuration?.operation;
  if (operation === "store") return storeSecret(configuration, input, context, suppliedEffectContext);
  if (operation === "apply") return applyCredential(configuration, input, context, suppliedEffectContext);
  throw new Error(`CREDENTIAL_VAULT_OPERATION_UNSUPPORTED: '${operation ?? "unavailable"}'`);
}
