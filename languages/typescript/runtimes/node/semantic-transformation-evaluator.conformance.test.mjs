import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { evaluateExpression } from "./semantic-transformation-evaluator.mjs";

test("the transformation authority schema admits every implemented record operation added after the original enum", () => {
  const schema = JSON.parse(fs.readFileSync(new URL(
    "../../../../kernel/schemas/semantic-transformation-authority.schema.json",
    import.meta.url
  ), "utf8"));
  const admitted = new Set(schema.$defs.expression.properties.op.enum);

  assert.deepEqual(
    ["object-values", "canonicalize", "try-parse-json"].filter((operation) => !admitted.has(operation)),
    []
  );
});

test("canonicalize realizes the declared recursive sorted-key semantic mechanic", () => {
  const input = {
    z: { beta: 2, alpha: 1 },
    a: [{ delta: 4, charlie: 3 }]
  };

  const outcome = evaluateExpression({
    op: "canonicalize",
    value: { op: "path", from: "input", path: "" }
  }, { input });

  assert.deepEqual(outcome, {
    a: [{ charlie: 3, delta: 4 }],
    z: { alpha: 1, beta: 2 }
  });
  assert.deepEqual(input, {
    z: { beta: 2, alpha: 1 },
    a: [{ delta: 4, charlie: 3 }]
  });
});

test("canonicalize composes with JSON serialization and SHA-256 deterministically", () => {
  const digest = (input) => evaluateExpression({
    op: "sha256",
    value: {
      op: "json-stringify",
      value: {
        op: "canonicalize",
        value: { op: "path", from: "input", path: "" }
      }
    }
  }, { input });

  assert.equal(digest({ beta: 2, alpha: 1 }), digest({ alpha: 1, beta: 2 }));
  assert.match(digest({ beta: 2, alpha: 1 }), /^[a-f0-9]{64}$/);
});

test("trim and lower-case realize admitted locale-independent query normalization", () => {
  const schema = JSON.parse(fs.readFileSync(new URL(
    "../../../../kernel/schemas/semantic-transformation-authority.schema.json",
    import.meta.url
  ), "utf8"));
  const mechanicAuthority = JSON.parse(fs.readFileSync(new URL(
    "../../../../kernel/semantic-authority/consumer/semantic-value-mechanics.authority.v1.json",
    import.meta.url
  ), "utf8"));
  const authorityPayload = Object.fromEntries(
    Object.entries(mechanicAuthority).filter(([key]) => key !== "authorityDigest")
  );
  const canonicalize = (value) => Array.isArray(value)
    ? value.map(canonicalize)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]))
      : value;
  const observedAuthorityDigest = `sha256:${crypto.createHash("sha256")
    .update(JSON.stringify(canonicalize(authorityPayload)))
    .digest("hex")}`;
  assert.equal(mechanicAuthority.authorityDigest, observedAuthorityDigest);
  const admittedMechanics = new Set(mechanicAuthority.mechanics.map((mechanic) => mechanic.mechanicId));
  assert.deepEqual(
    ["trim", "lower-case"].filter((operation) => !schema.$defs.expression.properties.op.enum.includes(operation)),
    []
  );
  assert.deepEqual(
    ["trim", "lower-case"].filter((operation) => !admittedMechanics.has(operation)),
    []
  );
  const outcome = evaluateExpression({
    op: "lower-case",
    value: {
      op: "trim",
      value: { op: "path", from: "input", path: "query" }
    }
  }, { input: { query: "  MIXED-Case  " } });

  assert.equal(outcome, "mixed-case");
});
