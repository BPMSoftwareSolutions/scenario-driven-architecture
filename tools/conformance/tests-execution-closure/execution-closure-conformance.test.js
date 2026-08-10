"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { OBSERVATION_PATH } = require("../observes-execution-closure");

/**
 * Lives in its own tests-execution-closure/ directory, not tools/
 * conformance/tests/ — the same isolation choice tools/projection/tests-
 * execution-vector/ makes and for the same reason: `npm run test:kernel`
 * globs tools/conformance/tests/ directly, and this test depends on
 * observes-execution-closure.js having already run (it actually builds
 * and executes each language's real kernel via its real toolchain, which
 * is too slow/heavy to redo on every default test:kernel invocation). Run
 * via `npm run test:execution-closure`, which records the observation
 * first.
 */
test("node's execution telemetry closes for every shared execution fixture", () => {
  assert.ok(fs.existsSync(OBSERVATION_PATH), "no observation recorded yet — run observes-execution-closure.js first");
  const observation = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const node = observation.results.node;

  assert.equal(node.ran, true, node.reason);
  assert.ok(node.fixtures.length > 0, "expected at least one execution fixture to have been observed");
  for (const fixture of node.fixtures) {
    assert.equal(fixture.conforming, true, `fixture '${fixture.fixtureId}' failed execution closure: ${fixture.reason}`);
  }
  assert.equal(node.conforming, true);
});

test("csharp's execution telemetry closes for every shared execution fixture", (t) => {
  assert.ok(fs.existsSync(OBSERVATION_PATH), "no observation recorded yet — run observes-execution-closure.js first");
  const observation = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const csharp = observation.results.csharp;

  if (csharp.disposition === "NOT_OBSERVABLE") return t.skip(csharp.reason);
  assert.equal(csharp.ran, true, csharp.reason);
  assert.equal(csharp.conforming, true, `dotnet test exited non-zero (exitCode=${csharp.exitCode})`);
});

test("python's execution telemetry closes for every shared execution fixture", (t) => {
  assert.ok(fs.existsSync(OBSERVATION_PATH), "no observation recorded yet — run observes-execution-closure.js first");
  const observation = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const python = observation.results.python;

  if (python.disposition === "NOT_OBSERVABLE") return t.skip(python.reason);
  assert.equal(python.ran, true, python.reason);
  assert.equal(python.conforming, true, `pytest exited non-zero (exitCode=${python.exitCode})`);
});

test("java's execution telemetry closes for every shared execution fixture", (t) => {
  assert.ok(fs.existsSync(OBSERVATION_PATH), "no observation recorded yet — run observes-execution-closure.js first");
  const observation = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const java = observation.results.java;

  if (java.disposition === "NOT_OBSERVABLE") return t.skip(java.reason);
  assert.equal(java.ran, true, java.reason);
  assert.equal(java.conforming, true, `Java conformance suite exited non-zero (exitCode=${java.exitCode})`);
});

test("go's execution telemetry closes for every shared execution fixture", (t) => {
  assert.ok(fs.existsSync(OBSERVATION_PATH), "no observation recorded yet — run observes-execution-closure.js first");
  const observation = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const go = observation.results.go;

  if (go.disposition === "NOT_OBSERVABLE") return t.skip(go.reason);
  assert.equal(go.ran, true, go.reason);
  assert.equal(go.conforming, true, `go test exited non-zero (exitCode=${go.exitCode})`);
});
