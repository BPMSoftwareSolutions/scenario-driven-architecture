import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ScenarioKernel, DispositionResolver } from "../../src/kernel/index.js";
import { FixtureDrivenContractValidator } from "./fixture-driven-contract-validator.js";
import { FixtureDrivenSemanticExecutor } from "./fixture-driven-semantic-executor.js";
import { PassthroughExecutionAuthorityResolver } from "./passthrough-execution-authority-resolver.js";
import { resolveExpectation } from "./expectation-catalog.js";
import { corpusExecutionDirectory } from "./repository-paths.js";
import type { AdmissionBehavior, ExecutionVectorFixture } from "./fixture.js";

/**
 * Runs every canonical fixture under conformance/corpus/execution/ through
 * the real ScenarioKernel and the real DispositionResolver — only the
 * three adapter-variable steps (admit-input, execute-event-authority,
 * admit-outcome) are test doubles, driven strictly by what each fixture
 * prescribes. This is the same shared corpus the C# embodiment consumes;
 * nothing here is Node-specific except the harness running it.
 */
const fixtureFiles = fs
  .readdirSync(corpusExecutionDirectory)
  .filter((file) => file.endsWith(".json"))
  .sort();

for (const file of fixtureFiles) {
  test(`fixture ${file} produces the expected disposition`, async () => {
    const fixturePath = path.join(corpusExecutionDirectory, file);
    const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as ExecutionVectorFixture;

    const expectation = resolveExpectation(fixture.expectationId);
    assert.equal(fixture.fixtureId, expectation.fixtureId);

    const admissionBehaviors: AdmissionBehavior[] = [fixture.admitInput];
    if (fixture.admitOutcome) {
      admissionBehaviors.push(fixture.admitOutcome);
    }

    const kernel = new ScenarioKernel(
      new FixtureDrivenContractValidator(admissionBehaviors),
      new PassthroughExecutionAuthorityResolver(),
      new FixtureDrivenSemanticExecutor(fixture.executeEventAuthority ?? { outcome: "succeed" }),
      new DispositionResolver()
    );

    const result = await kernel.execute(fixture.scenario, {
      executionId: `${fixture.fixtureId}.execution`,
      rootExecutionId: `${fixture.fixtureId}.execution`,
      input: fixture.input
    });

    assert.equal(result.disposition, expectation.expected.disposition);
  });
}
