import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { expandEnvironmentReferences } from "./native-mechanic-primitives.mjs";

export const WINDOWS_CREDENTIAL_STORE_REALIZATION_ID = "windows-credential-store-provider";

const KEY_RECORD_FORMAT_VERSION = "sda-credential-vault-key.v1";
const MASTER_KEY_BYTES = 32;
const MASTER_KEY_VERSION = 1;
const POWERSHELL_TIMEOUT_MILLISECONDS = 15000;
const POWERSHELL_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const NATIVE_KEYSTORE_MODULES = ["win-dpapi", "@primno/dpapi", "node-dpapi"];

const PROTECT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Security",
  "$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())",
  "$wrapped = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($wrapped))"
].join("; ");

const UNPROTECT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Security",
  "$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())",
  "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($plain))"
].join("; ");

function invokePowerShell(script, inputBase64) {
  const output = execFileSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    script
  ], {
    input: inputBase64,
    encoding: "utf8",
    timeout: POWERSHELL_TIMEOUT_MILLISECONDS,
    maxBuffer: POWERSHELL_MAX_BUFFER_BYTES,
    windowsHide: true
  });
  return output.replace(/^\uFEFF/u, "").trim();
}

function protectWithPowerShell(keyBytes) {
  return Buffer.from(invokePowerShell(PROTECT_SCRIPT, Buffer.from(keyBytes).toString("base64")), "base64");
}

function unprotectWithPowerShell(wrappedBytes) {
  return Buffer.from(invokePowerShell(UNPROTECT_SCRIPT, Buffer.from(wrappedBytes).toString("base64")), "base64");
}

export function adaptNativeKeystoreModule(module, moduleName) {
  const namespace = module?.Dpapi ?? module?.default ?? module;
  const wrap = namespace?.protectData ?? namespace?.ProtectData;
  const unwrap = namespace?.unprotectData ?? namespace?.UnprotectData;
  if (typeof wrap !== "function" || typeof unwrap !== "function") return null;
  return {
    keystoreId: `dpapi-native:${moduleName}`,
    wrap: (keyBytes) => Buffer.from(wrap(keyBytes, null, "CurrentUser")),
    unwrap: (wrappedBytes) => Buffer.from(unwrap(wrappedBytes, null, "CurrentUser"))
  };
}

function loadNativeKeystore() {
  const require = createRequire(import.meta.url);
  for (const moduleName of NATIVE_KEYSTORE_MODULES) {
    try {
      const keystore = adaptNativeKeystoreModule(require(moduleName), moduleName);
      if (keystore !== null) return keystore;
    } catch {
      continue;
    }
  }
  return null;
}

function createWindowsKeystore() {
  const native = loadNativeKeystore();
  if (native !== null) return native;
  if (process.platform !== "win32") return null;
  return {
    keystoreId: "dpapi-powershell",
    wrap: (keyBytes) => protectWithPowerShell(keyBytes),
    unwrap: (wrappedBytes) => unprotectWithPowerShell(wrappedBytes)
  };
}

// The key-record home is the OS profile location, resolved through the OS API
// (node:os), never the process environment: a wrapped key is key custody, and
// its location is not a process-environment authority. Windows uses the local
// application data root; other hosts use the home root.
function defaultKeyRoot() {
  const base = process.platform === "win32" ? path.join(os.homedir(), "AppData", "Local") : os.homedir();
  return path.join(base, "sfx", "credential-vault-keys");
}

function keyRecordPath(storeLocator, keyRoot) {
  if (typeof storeLocator !== "string" || storeLocator.length === 0) throw new Error("CREDENTIAL_VAULT_LOCATOR_REQUIRED");
  const normalized = path.resolve(expandEnvironmentReferences(storeLocator)).toLowerCase();
  const keyId = crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 32);
  return path.join(path.resolve(keyRoot), `${keyId}.json`);
}

function writeKeyRecord(filePath, record) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, filePath);
}

function releaseKeyHandle(keystore, keyRoot, storeLocator) {
  if (!keystore) return { sealed: true, rejectionCode: "VAULT_SEALED" };
  try {
    const recordPath = keyRecordPath(storeLocator, keyRoot);
    if (fs.existsSync(recordPath)) {
      const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
      if (record === null || typeof record !== "object" || Array.isArray(record) ||
          record.formatVersion !== KEY_RECORD_FORMAT_VERSION ||
          typeof record.vaultId !== "string" || record.vaultId.length === 0 ||
          !Number.isInteger(record.keyVersion) || record.keyVersion < 1 ||
          typeof record.wrappedKey !== "string" || record.wrappedKey.length === 0) {
        return { sealed: true, rejectionCode: "VAULT_SEALED" };
      }
      const keyBytes = keystore.unwrap(Buffer.from(record.wrappedKey, "base64"));
      if (!Buffer.isBuffer(keyBytes) || keyBytes.length !== MASTER_KEY_BYTES) {
        return { sealed: true, rejectionCode: "VAULT_SEALED" };
      }
      return { vaultId: record.vaultId, keyVersion: record.keyVersion, keyBytes };
    }
    const keyBytes = crypto.randomBytes(MASTER_KEY_BYTES);
    const wrapped = keystore.wrap(keyBytes);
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

export function createWindowsCredentialStoreRealization(options = {}) {
  const keystore = options.keystore === undefined ? createWindowsKeystore() : options.keystore;
  const keyRoot = options.keyRoot ?? defaultKeyRoot();
  return Object.freeze({
    realizationId: WINDOWS_CREDENTIAL_STORE_REALIZATION_ID,
    releaseKeyHandle({ storeLocator } = {}) {
      return releaseKeyHandle(keystore, keyRoot, storeLocator);
    }
  });
}
