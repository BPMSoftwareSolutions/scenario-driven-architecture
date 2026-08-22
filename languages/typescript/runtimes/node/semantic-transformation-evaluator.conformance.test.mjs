import assert from "node:assert/strict";
import test from "node:test";
import { evaluateExpression } from "./semantic-transformation-evaluator.mjs";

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
