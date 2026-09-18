import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { expandEnvironmentReferences } from "./native-mechanic-primitives.mjs";

export const LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID = "linux-secret-service-credential-store-provider";

// The shared Secret Service item scope every kernel's Linux realization writes
// and resolves: one login-collection item labelled `sfx-credential-vault` with
// the stable `service`/`key` attribute pair, where `key` is the key-record
// reference derived from the store locator. The item owns the key material; the
// key record carries only the reference, so one Linux vault key is one item
// whichever kernel realized it. `secret-tool` (libsecret) passes attributes
// through with a NULL schema, exactly as the C# and Python realizations do.
export const SECRET_SERVICE_COLLECTION = "default";
export const SECRET_SERVICE_ITEM_LABEL = "sfx-credential-vault";
export const SECRET_SERVICE_SERVICE_ATTRIBUTE = "service";
export const SECRET_SERVICE_KEY_ATTRIBUTE = "key";

const SECRET_TOOL_BINARY = "secret-tool";
const SECRET_TOOL_TIMEOUT_MILLISECONDS = 15000;
const SECRET_TOOL_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const KEY_RECORD_FORMAT_VERSION = "sda-credential-vault-key.v1";
const MASTER_KEY_BYTES = 32;
const MASTER_KEY_VERSION = 1;

export function secretServiceItemAttributes(reference) {
  return {
    [SECRET_SERVICE_SERVICE_ATTRIBUTE]: SECRET_SERVICE_ITEM_LABEL,
    [SECRET_SERVICE_KEY_ATTRIBUTE]: reference
  };
}

function runSecretTool(args, input) {
  return execFileSync(SECRET_TOOL_BINARY, args, {
    input,
    encoding: "utf8",
    timeout: SECRET_TOOL_TIMEOUT_MILLISECONDS,
    maxBuffer: SECRET_TOOL_MAX_BUFFER_BYTES,
    windowsHide: true
  });
}

function itemArguments(reference) {
  return [SECRET_SERVICE_SERVICE_ATTRIBUTE, SECRET_SERVICE_ITEM_LABEL, SECRET_SERVICE_KEY_ATTRIBUTE, reference];
}

function storeSecretServiceSecret(reference, secretBase64) {
  runSecretTool([
    "store",
    `--label=${SECRET_SERVICE_ITEM_LABEL}`,
    `--collection=${SECRET_SERVICE_COLLECTION}`,
    ...itemArguments(reference)
  ], secretBase64);
}

function readSecretServiceSecret(reference) {
  return runSecretTool(["lookup", ...itemArguments(reference)]).replace(/\r?\n$/u, "");
}

function deleteSecretServiceSecret(reference) {
  try {
    runSecretTool(["clear", ...itemArguments(reference)]);
  } catch {
    // Clearing an absent item reports a non-zero exit; delete stays idempotent.
  }
}

// The Linux host keystore: the Secret Service through its libsecret CLI. The
// item is a default-collection entry under one stable label and the shared
// service/key attributes; the Secret Service holds the key. A host without the
// Secret Service (no session bus, locked or absent keyring, no secret-tool)
// fails the call and the realization stays sealed -- there is no environment
// fallback for key material.
function createLinuxKeystore(platform) {
  if (platform !== "linux") return null;
  return {
    keystoreId: "secret-service-libsecret-cli",
    wrapFor(reference, keyBytes) {
      storeSecretServiceSecret(reference, Buffer.from(keyBytes).toString("base64"));
      return Buffer.from(reference, "utf8");
    },
    unwrapFor(reference) {
      return Buffer.from(readSecretServiceSecret(reference), "base64");
    },
    deleteFor(reference) {
      deleteSecretServiceSecret(reference);
    }
  };
}

// The key-record home is the OS profile data location: Linux uses the XDG data
// home root (host path configuration, never a credential), falling back to the
// profile `~/.local/share` root through the OS API.
function defaultKeyRoot(platform) {
  if (platform === "linux") {
    const dataHome = process.env.XDG_DATA_HOME;
    const base = typeof dataHome === "string" && dataHome.length > 0
      ? dataHome : path.join(os.homedir(), ".local", "share");
    return path.join(base, "sfx", "credential-vault-keys");
  }
  return path.join(os.homedir(), "sfx", "credential-vault-keys");
}

function keyReference(storeLocator) {
  if (typeof storeLocator !== "string" || storeLocator.length === 0) throw new Error("CREDENTIAL_VAULT_LOCATOR_REQUIRED");
  const normalized = path.resolve(expandEnvironmentReferences(storeLocator)).toLowerCase();
  return crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

function writeKeyRecord(filePath, record) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, filePath);
}

function wrapKey(keystore, reference, keyBytes) {
  return typeof keystore.wrapFor === "function" ? keystore.wrapFor(reference, keyBytes) : keystore.wrap(keyBytes);
}

function unwrapKey(keystore, reference, wrappedBytes) {
  return typeof keystore.unwrapFor === "function" ? keystore.unwrapFor(reference, wrappedBytes) : keystore.unwrap(wrappedBytes);
}

function releaseKeyHandle(keystore, keyRoot, storeLocator) {
  if (!keystore) return { sealed: true, rejectionCode: "VAULT_SEALED" };
  try {
    const reference = keyReference(storeLocator);
    const recordPath = path.join(path.resolve(keyRoot), `${reference}.json`);
    if (fs.existsSync(recordPath)) {
      const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
      if (record === null || typeof record !== "object" || Array.isArray(record) ||
          record.formatVersion !== KEY_RECORD_FORMAT_VERSION ||
          typeof record.vaultId !== "string" || record.vaultId.length === 0 ||
          !Number.isInteger(record.keyVersion) || record.keyVersion < 1 ||
          typeof record.wrappedKey !== "string" || record.wrappedKey.length === 0) {
        return { sealed: true, rejectionCode: "VAULT_SEALED" };
      }
      const keyBytes = unwrapKey(keystore, reference, Buffer.from(record.wrappedKey, "base64"));
      if (!Buffer.isBuffer(keyBytes) || keyBytes.length !== MASTER_KEY_BYTES) {
        return { sealed: true, rejectionCode: "VAULT_SEALED" };
      }
      return { vaultId: record.vaultId, keyVersion: record.keyVersion, keyBytes };
    }
    const keyBytes = crypto.randomBytes(MASTER_KEY_BYTES);
    const wrapped = wrapKey(keystore, reference, keyBytes);
    if (!Buffer.isBuffer(wrapped) || wrapped.length === 0) return { sealed: true, rejectionCode: "VAULT_SEALED" };
    const record = {
      formatVersion: KEY_RECORD_FORMAT_VERSION,
      vaultId: `vault-${crypto.randomUUID()}`,
      keyVersion: MASTER_KEY_VERSION,
      wrappedKey: wrapped.toString("base64"),
      createdAt: new Date().toISOString()
    };
    writeKeyRecord(recordPath, record);
    return { vaultId: record.vaultId, keyVersion: record.keyVersion, keyBytes };
  } catch {
    return { sealed: true, rejectionCode: "VAULT_SEALED" };
  }
}

export function createLinuxSecretServiceCredentialStoreRealization(options = {}) {
  const platform = options.platform ?? process.platform;
  const keystore = options.keystore === undefined ? createLinuxKeystore(platform) : options.keystore;
  const keyRoot = options.keyRoot ?? defaultKeyRoot(platform);
  return Object.freeze({
    realizationId: LINUX_SECRET_SERVICE_CREDENTIAL_STORE_REALIZATION_ID,
    releaseKeyHandle({ storeLocator } = {}) {
      return releaseKeyHandle(keystore, keyRoot, storeLocator);
    }
  });
}
