import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

export function valueAt(source, dottedPath = "") {
  return dottedPath.split(".").filter(Boolean).reduce((value, segment) => value?.[segment], source);
}

export function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalizeValue(value[key])]));
  }
  return value;
}

export function canonicalDigest(value) {
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify(canonicalizeValue(value))).digest("hex")}`;
}

// A declared vault locator may reference a host path root (the default store
// locator is `%LOCALAPPDATA%\sfx\vault`). The known roots resolve through the
// OS API (node:os), not the process environment: the store locator is
// non-secret boot configuration, and where the ciphertext lives is not a
// process-environment authority. A declared `%NAME%` the host path table does
// not answer may name a host environment entry (non-secret boot configuration
// only); an unknown reference is left verbatim so the provider fails closed on
// an unresolvable locator rather than guessing a location. No credential is
// read here: a credential reference is never a path locator.
const HOST_PATH_REFERENCES = Object.freeze({
  LOCALAPPDATA: () => process.platform === "win32" ? path.join(os.homedir(), "AppData", "Local") : undefined,
  APPDATA: () => process.platform === "win32" ? path.join(os.homedir(), "AppData", "Roaming") : undefined,
  USERPROFILE: () => process.platform === "win32" ? os.homedir() : undefined,
  HOME: () => os.homedir(),
  TEMP: () => os.tmpdir(),
  TMP: () => os.tmpdir()
});

function hostPathReference(name) {
  const resolver = HOST_PATH_REFERENCES[String(name).toUpperCase()];
  const value = typeof resolver === "function" ? resolver() : undefined;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function resolvedHostReference(name) {
  const fromHostTable = hostPathReference(name);
  if (fromHostTable !== undefined) return fromHostTable;
  return typeof process.env[name] === "string" && process.env[name].length > 0 ? process.env[name] : undefined;
}

export function expandEnvironmentReferences(value) {
  const percent = String(value).replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (match, name) =>
    resolvedHostReference(name) ?? match);
  // A declared host locator may name a data root with a shell-style fallback
  // (`${XDG_DATA_HOME:-~/.local/share}` is the declared Linux vault locator).
  // The named root resolves through the host path table or the process
  // environment (non-secret boot configuration only); the fallback is used
  // when the root is absent, and an unknown reference without a fallback is
  // left verbatim so the provider fails closed rather than guessing.
  const expanded = percent.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (match, name, fallback) =>
    resolvedHostReference(name) ?? (fallback !== undefined ? fallback : match));
  // A declared host locator may name the profile home directly (`~/Library/...`
  // on macOS). The home root resolves through the OS API, never the environment.
  if (expanded === "~") return os.homedir();
  return /^~[\\/]/u.test(expanded) ? path.join(os.homedir(), expanded.slice(2)) : expanded;
}

export function createGovernedEffectContext(overrides = {}) {
  return {
    credentialBindings: new Map(),
    // There is no default credential reader: a credential never resolves from
    // the process environment by fallback. A host that admits the declared
    // environment source injects an explicit reader; the vault source resolves
    // through the credential-store realization.
    credentialReader: overrides.credentialReader,
    vaultCredentialReader: overrides.vaultCredentialReader,
    secretVaultKeyHandle: overrides.secretVaultKeyHandle,
    credentialStoreRealization: overrides.credentialStoreRealization,
    // Host locator bindings are non-secret boot configuration: they map a
    // declared vault locator to the host path where its ciphertext lives. They
    // ride the effect context so the vault provider applies the mapping at
    // realization; the canonical graph keeps the declared locator.
    vaultLocatorBindings: overrides.vaultLocatorBindings ?? {},
    randomId: overrides.randomId ?? (() => crypto.randomUUID()),
    now: overrides.now ?? (() => new Date()),
    fetch: overrides.fetch ?? globalThis.fetch,
    allowLoopbackHttpForConformance: overrides.allowLoopbackHttpForConformance === true
  };
}

export function effectNow(effectContext) {
  const value = effectContext.now();
  return value instanceof Date ? value : new Date(value);
}

export function bindValueAt(source, dottedPath, value) {
  const segments = dottedPath.split(".").filter(Boolean);
  if (segments.length === 0) throw new Error("PROJECTED_CAPABILITY_RESULT_PATH_MISSING");
  if (segments.some((segment) => ["__proto__", "prototype", "constructor"].includes(segment))) {
    throw new Error(`PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '${dottedPath}'`);
  }
  const result = structuredClone(source);
  let target = result;
  for (const segment of segments.slice(0, -1)) {
    const current = target[segment];
    if (current === undefined || current === null) target[segment] = {};
    else if (typeof current !== "object" || Array.isArray(current)) {
      throw new Error(`PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '${dottedPath}'`);
    }
    target = target[segment];
  }
  target[segments.at(-1)] = structuredClone(value);
  return result;
}
