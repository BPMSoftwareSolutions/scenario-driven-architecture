import type { JsonRecord } from "../model/consumer-workspace-facts.js";

export interface ConsumerAssertion extends JsonRecord {
  readonly path: string;
  readonly operator: "equals" | "contains" | "not-contains";
  readonly value: unknown;
}

export function valueAt(source: unknown, dottedPath: string): unknown {
  return dottedPath.split(".").filter(Boolean).reduce<unknown>((value, segment) => {
    if (Array.isArray(value) && /^\d+$/.test(segment)) return value[Number(segment)];
    return value && typeof value === "object" ? (value as Readonly<Record<string, unknown>>)[segment] : undefined;
  }, source);
}

export function satisfies(actual: unknown, assertion: Pick<ConsumerAssertion, "operator" | "value">): boolean {
  if (assertion.operator === "equals") return JSON.stringify(actual) === JSON.stringify(assertion.value);
  if (assertion.operator === "contains") return Array.isArray(actual)
    ? actual.includes(assertion.value)
    : typeof actual === "string" && typeof assertion.value === "string" && actual.includes(assertion.value);
  if (assertion.operator === "not-contains") return !satisfies(actual, { operator: "contains", value: assertion.value });
  return false;
}
