import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { expandEnvironmentReferences } from "./native-mechanic-primitives.mjs";

export const MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID = "macos-keychain-credential-store-provider";

const KEYCHAIN_SERVICE = "sfx-credential-vault";
const KEY_RECORD_FORMAT_VERSION = "sda-credential-vault-key.v1";
const MASTER_KEY_BYTES = 32;
const MASTER_KEY_VERSION = 1;
const SECURITY_BINARY = "/usr/bin/security";
const SECURITY_TIMEOUT_MILLISECONDS = 15000;
const SECURITY_MAX_BUFFER_BYTES = 4 * 1024 * 1024;

function runSecurity(args) {
  return execFileSync(SECURITY_BINARY, args, {
    encoding: "utf8",
    timeout: SECURITY_TIMEOUT_MILLISECONDS,
    maxBuffer: SECURITY_MAX_BUFFER_BYTES,
    windowsHide: true
  });
}

function storeKeychainSecret(reference, secretBase64) {
  runSecurity(["add-generic-password", "-U", "-a", reference, "-s", KEYCHAIN_SERVICE, "-w", secretBase64]);
}

function readKeychainSecret(reference) {
  return runSecurity(["find-generic-password", "-a", reference, "-s", KEYCHAIN_SERVICE, "-w"]).replace(/\r?\n$/u, "");
}

function deleteKeychainSecret(reference) {
  try {
    runSecurity(["delete-generic-password", "-a", reference, "-s", KEYCHAIN_SERVICE]);
  } catch (error) {
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    if (!/could not be found|errSecItemNotFound/iu.test(output)) throw error;
  }
}

// The macOS host keystore: the Keychain through its Security CLI. The item is
// a generic password under one stable service, addressed by the account
// reference derived from the store locator; the Keychain holds the key. A host
// without the Keychain yields no keystore and the realization stays sealed --
// there is no environment fallback for key material.
function createMacosKeystore(platform) {
  if (platform !== "darwin") return null;
  return {
    keystoreId: "keychain-security-cli",
    wrapFor(reference, keyBytes) {
      storeKeychainSecret(reference, Buffer.from(keyBytes).toString("base64"));
      return Buffer.from(reference, "utf8");
    },
    unwrapFor(reference) {
      return Buffer.from(readKeychainSecret(reference), "base64");
    },
    deleteFor(reference) {
      deleteKeychainSecret(reference);
    }
  };
}

// The key-record home is the OS profile location, resolved through the OS API
// (node:os), never the process environment. macOS uses the profile Library
// application-support root.
function defaultKeyRoot(platform) {
  if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "sfx", "credential-vault-keys");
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

export function createMacosKeychainCredentialStoreRealization(options = {}) {
  const platform = options.platform ?? process.platform;
  const keystore = options.keystore === undefined ? createMacosKeystore(platform) : options.keystore;
  const keyRoot = options.keyRoot ?? defaultKeyRoot(platform);
  return Object.freeze({
    realizationId: MACOS_KEYCHAIN_CREDENTIAL_STORE_REALIZATION_ID,
    releaseKeyHandle({ storeLocator } = {}) {
      return releaseKeyHandle(keystore, keyRoot, storeLocator);
    }
  });
}
