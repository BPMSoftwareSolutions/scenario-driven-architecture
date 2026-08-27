import crypto from "node:crypto";
import { valueAt } from "./native-mechanic-primitives.mjs";

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

export function evaluateExpression(expression, scope) {
  if (expression === null || typeof expression !== "object" || Array.isArray(expression)) return expression;
  const evaluate = (value, nextScope = scope) => evaluateExpression(value, nextScope);
  switch (expression.op) {
    case "literal": return structuredClone(expression.value);
    case "path": return valueAt(scope[expression.from ?? "input"], expression.path);
    case "object": return Object.fromEntries(Object.entries(expression.fields).map(([key, value]) => [key, evaluate(value)]));
    case "array": return expression.items.map((item) => evaluate(item));
    case "merge": return Object.assign({}, ...expression.values.map((value) => evaluate(value)));
    case "map": return evaluate(expression.from).map((item, index) => evaluate(expression.value, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    }));
    case "flat-map": return evaluate(expression.from).flatMap((item, index) => evaluate(expression.value, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    }));
    case "filter": return evaluate(expression.from).filter((item, index) => Boolean(evaluate(expression.where, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    })));
    case "find": return evaluate(expression.from).find((item) => Boolean(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "some": return evaluate(expression.from).some((item) => Boolean(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "every": return evaluate(expression.from).every((item) => Boolean(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "includes": return evaluate(expression.in).includes(evaluate(expression.value));
    case "intersects": {
      const right = new Set(evaluate(expression.right));
      return evaluate(expression.left).some((value) => right.has(value));
    }
    case "equals": return evaluate(expression.left) === evaluate(expression.right);
    case "length": return evaluate(expression.value).length;
    case "greater-than": return evaluate(expression.left) > evaluate(expression.right);
    case "if": return evaluate(expression.when) ? evaluate(expression.then) : evaluate(expression.else);
    case "unique": return [...new Set(evaluate(expression.value))];
    case "object-values": {
      const value = evaluate(expression.value);
      return Object.keys(value).sort().map((key) => value[key]);
    }
    case "join": return evaluate(expression.value).join(expression.separator ?? "");
    case "format": return Object.entries(expression.values).reduce(
      (text, [key, value]) => text.replaceAll(`{${key}}`, String(evaluate(value))),
      expression.template
    );
    case "trim": return String(evaluate(expression.value)).trim();
    case "lower-case": return String(evaluate(expression.value)).toLowerCase();
    case "escape-html": return String(evaluate(expression.value))
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
    case "sha256": return crypto.createHash("sha256").update(String(evaluate(expression.value))).digest("hex");
    case "base64-decode-utf8": return Buffer.from(String(evaluate(expression.value)), "base64").toString("utf8");
    case "json-stringify": return JSON.stringify(evaluate(expression.value));
    case "canonicalize": return canonicalize(evaluate(expression.value));
    case "parse-json": return JSON.parse(evaluate(expression.value));
    case "try-parse-json": {
      try { return { disposition: "PARSED", value: JSON.parse(evaluate(expression.value)) }; }
      catch { return { disposition: "NOT_PARSED", value: null }; }
    }
    case "let": {
      let nextScope = { ...scope };
      for (const [name, value] of Object.entries(expression.bindings)) nextScope = { ...nextScope, [name]: evaluate(value, nextScope) };
      return evaluate(expression.value, nextScope);
    }
    default: throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '${expression.op}'`);
  }
}
