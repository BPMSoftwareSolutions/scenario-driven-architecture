import fs from "node:fs";
import path from "node:path";
import type { ExecutionVectorExpectation } from "./fixture.js";
import { expectationsExecutionDirectory } from "./repository-paths.js";

let catalog: Map<string, ExecutionVectorExpectation> | undefined;

function load(): Map<string, ExecutionVectorExpectation> {
  const result = new Map<string, ExecutionVectorExpectation>();
  for (const file of fs.readdirSync(expectationsExecutionDirectory)) {
    if (!file.endsWith(".json")) continue;
    const fullPath = path.join(expectationsExecutionDirectory, file);
    const expectation = JSON.parse(fs.readFileSync(fullPath, "utf8")) as ExecutionVectorExpectation;
    result.set(expectation.expectationId, expectation);
  }
  return result;
}

/**
 * Loads every conformance/expectations/execution/*.json once, keyed by
 * expectationId — the "then" half a fixture's expectationId resolves
 * through, kept independent of the fixture's own file.
 */
export function resolveExpectation(expectationId: string): ExecutionVectorExpectation {
  if (!catalog) {
    catalog = load();
  }
  const expectation = catalog.get(expectationId);
  if (!expectation) {
    throw new Error(
      `No expectation found for expectationId '${expectationId}' under ${expectationsExecutionDirectory}.`
    );
  }
  return expectation;
}
