import crypto from "node:crypto";

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(source).sort().map((key) => [key, canonicalize(source[key])]));
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function sha256(value: unknown): string {
  return `sha256:${crypto.createHash("sha256").update(canonicalJson(value)).digest("hex")}`;
}

export function digestDocument(value: unknown, excludedKeys: readonly string[] = []): string {
  if (value === null || typeof value !== "object" || Array.isArray(value) || excludedKeys.length === 0) return sha256(value);
  const excluded = new Set(excludedKeys);
  return sha256(Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => !excluded.has(key))));
}
