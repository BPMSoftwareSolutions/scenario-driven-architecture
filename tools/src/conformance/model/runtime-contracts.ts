import type { SourceFact } from "../../model/semantic-model.js";
import type { SchemaAdmissionResult } from "../../ports/conformance/schema-admission.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function isSourceFact<T>(
  value: unknown,
  valuePredicate: (candidate: unknown) => candidate is T
): value is SourceFact<T> {
  if (!isRecord(value)) return false;
  return isNonEmptyString(value["sourceRef"]) &&
    /^sha256:[0-9a-f]{64}$/.test(String(value["digest"])) &&
    isNonEmptyString(value["observedAt"]) &&
    valuePredicate(value["value"]);
}

export function isSchemaAdmissionResult(value: unknown): value is SchemaAdmissionResult {
  if (!isRecord(value) || typeof value["valid"] !== "boolean" || !Array.isArray(value["errors"])) {
    return false;
  }
  return value["errors"].every((error) =>
    isRecord(error) && typeof error["instancePath"] === "string" && isNonEmptyString(error["message"]));
}

export function isBooleanField(value: unknown, field: string): boolean {
  return isRecord(value) && typeof value[field] === "boolean";
}
