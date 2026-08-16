import crypto from "node:crypto";

function pathAt(value, dottedPath) {
  if (!dottedPath) return value;
  return dottedPath.split(".").reduce((current, segment) => current == null ? undefined : current[segment], value);
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  return value;
}

function configured(context) {
  return context.configuration ?? {};
}

export const deterministicSemanticValueProvider = async (input, context) => {
  const authority = context.configuration?.binding?.configuration?.expression ?? configured(context);
  const op = String(authority.op ?? "identity");
  if (op === "identity") return { outcomeValue: input, outcomeVariant: "VALUE" };
  if (op === "literal") return { outcomeValue: authority.value ?? null, outcomeVariant: "VALUE" };
  if (op === "path") return { outcomeValue: pathAt(input, String(authority.path ?? "")) ?? null, outcomeVariant: "VALUE" };
  if (op === "equals") return { outcomeValue: input?.left === input?.right, outcomeVariant: input?.left === input?.right ? "TRUE" : "FALSE" };
  if (op === "greater-than") return { outcomeValue: Number(input?.left) > Number(input?.right), outcomeVariant: Number(input?.left) > Number(input?.right) ? "TRUE" : "FALSE" };
  if (op === "length") return { outcomeValue: input?.length ?? 0, outcomeVariant: "VALUE" };
  if (op === "json-stringify") return { outcomeValue: JSON.stringify(input), outcomeVariant: "VALUE" };
  if (op === "parse-json") return { outcomeValue: JSON.parse(String(input)), outcomeVariant: "VALUE" };
  if (op === "sha256") return { outcomeValue: crypto.createHash("sha256").update(typeof input === "string" ? input : JSON.stringify(canonicalize(input))).digest("hex"), outcomeVariant: "VALUE" };
  if (op === "canonicalize") return { outcomeValue: canonicalize(input), outcomeVariant: "VALUE" };
  if (op === "array") return { outcomeValue: Array.isArray(input) ? input : Object.values(input ?? {}), outcomeVariant: "VALUE" };
  if (op === "object") return { outcomeValue: input ?? {}, outcomeVariant: "VALUE" };
  if (op === "merge") return { outcomeValue: Object.assign({}, ...(Array.isArray(input) ? input : Object.values(input ?? {}))), outcomeVariant: "VALUE" };
  if (["map", "flat-map", "filter", "find", "some", "every"].includes(op)) {
    const state = input && typeof input === "object" && !Array.isArray(input) ? input : { items: Array.isArray(input) ? input : [], index: 0, values: [] };
    const done = Number(state.index ?? 0) >= (state.items?.length ?? 0);
    return { outcomeValue: state, outcomeVariant: done ? "STOP" : "CONTINUE" };
  }
  throw new Error(`UNDECLARED_EXECUTION_MECHANIC: '${op}'.`);
};

export function createNodeGraphProviderRegistry(profileIds) {
  return Object.freeze(Object.fromEntries(profileIds.map((profileId) => [profileId, deterministicSemanticValueProvider])));
}
