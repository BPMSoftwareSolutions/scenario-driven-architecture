import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ScenarioKernel } from "../../src/generated-execution/scenario-kernel-execution.js";
import { DispositionResolver } from "../../src/generated-execution/disposition-resolver.js";
import { FixtureDrivenContractValidator } from "../conformance/fixture-driven-contract-validator.js";
import { FixtureDrivenSemanticExecutor } from "../conformance/fixture-driven-semantic-executor.js";
import { PassthroughExecutionAuthorityResolver } from "../conformance/passthrough-execution-authority-resolver.js";
import { InMemoryExecutionObserver } from "../conformance/in-memory-execution-observer.js";
import { resolveExpectation } from "../conformance/expectation-catalog.js";
import { corpusExecutionDirectory } from "../conformance/repository-paths.js";
import type { AdmissionBehavior, ExecutionVectorFixture } from "../conformance/fixture.js";

/**
 * Runs the exact same shared fixtures used to prove the hand-written
 * kernel (test/conformance/execution-vector.test.ts) through the
 * PROJECTED kernel instead — tools/projection/projects-node-execution-
 * vector.js's output. The existing fixture-driven test doubles are reused
 * completely unmodified: TypeScript's structural typing means a class
 * satisfying the hand-written ContractValidator/SemanticExecutor/
 * ExecutionAuthorityResolver/ExecutionObserver interfaces also satisfies
 * the generated ones, as long as the shapes genuinely match — which is
 * itself a small additional confirmation that the generated port shapes
 * are correct, not just that the kernel body compiles.
 *
 * Lives in test/projection/, not test/conformance/, specifically so
 * `npm test` (which globs dist/test/conformance/ only — see
 * package.json) never picks this up. Projection conformance is a
 * separate, non-admission-gating proof plane — see
 * tools/projection/observes-execution-vector-projection.js.
 */
const fixtureFiles = fs
  .readdirSync(corpusExecutionDirectory)
  .filter((file) => file.endsWith(".json"))
  .sort();

for (const file of fixtureFiles) {
  test(`generated kernel: fixture ${file} produces the expected disposition`, async () => {
    const fixturePath = path.join(corpusExecutionDirectory, file);
    const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as ExecutionVectorFixture;

    const expectation = resolveExpectation(fixture.expectationId);
    assert.equal(fixture.fixtureId, expectation.fixtureId);

    const admissionBehaviors: AdmissionBehavior[] = [fixture.admitInput];
    if (fixture.admitOutcome) {
      admissionBehaviors.push(fixture.admitOutcome);
    }

    const observer = new InMemoryExecutionObserver();
    const kernel = new ScenarioKernel(
      new FixtureDrivenContractValidator(admissionBehaviors),
      new PassthroughExecutionAuthorityResolver(),
      new FixtureDrivenSemanticExecutor(fixture.executeEventAuthority ?? { outcome: "succeed" }),
      new DispositionResolver(),
      observer
    );

    const executionId = `${fixture.fixtureId}.execution`;
    const result = await kernel.execute(fixture.scenario, {
      executionId,
      rootExecutionId: executionId,
      input: fixture.input
    });

    assert.equal(result.disposition, expectation.expected.disposition);
    assert.ok(
      observer.observations.length > 0,
      "the generated kernel must emit execution-vector observations just like the hand-written one"
    );
  });
}
