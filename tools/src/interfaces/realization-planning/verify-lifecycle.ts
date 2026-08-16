import fs from "node:fs";
import path from "node:path";
import {
  FunctionContractAdmission,
  type ContractPredicate
} from "../../adapters/contracts/function-contract-admission.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import {
  isRealizationLifecycleContractEvidence,
  isRealizationLifecycleFixture,
  type RealizationLifecycleContractEvidence
} from "../../capabilities/realization-planning/verify-realization-lifecycle-contracts/model.js";
import { VerifyRealizationLifecycleContractsObligation } from "../../capabilities/realization-planning/verify-realization-lifecycle-contracts/obligation.js";
import { VerifyRealizationLifecycleContractsProvider } from "../../capabilities/realization-planning/verify-realization-lifecycle-contracts/provider.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import { loadBoundProvider } from "../../host/load-provider.js";
import type { RealizationLifecycleFixture } from "../../model/realization-lifecycle.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";

export interface RealizationLifecycleVerificationRun {
  readonly closure: ScenarioClosure<RealizationLifecycleContractEvidence>;
  readonly observations: readonly unknown[];
}

function loadScenario(repositoryRoot: string): ScenarioV2 {
  const capability = JSON.parse(fs.readFileSync(path.join(
    repositoryRoot,
    "capabilities",
    "sda-tooling",
    "realization-planning",
    "capability.json"
  ), "utf8")) as { readonly scenarios?: readonly ScenarioV2[] };
  const scenario = capability.scenarios?.find((candidate) =>
    candidate.scenarioId === "verify-realization-lifecycle-contracts");
  if (!scenario) throw new Error("Tooling capability authority does not declare verify-realization-lifecycle-contracts.");
  return scenario;
}

export async function verifyRealizationLifecycle(options: {
  readonly repositoryRoot: string;
  readonly fixture: RealizationLifecycleFixture;
  readonly executionId?: string;
}): Promise<RealizationLifecycleVerificationRun> {
  const contracts = new FunctionContractAdmission(new Map<string, ContractPredicate>([
    ["realization-lifecycle-fixture.v1", isRealizationLifecycleFixture],
    ["realization-lifecycle-contract-evidence.v1", isRealizationLifecycleContractEvidence]
  ]));
  const observer = new InMemoryExecutionObserver();
  const host = new ToolCapabilityHost(
    new NodeScenarioKernelRunner(options.repositoryRoot),
    contracts,
    observer
  );
  const closure = await host.executeScenario({
    scenario: loadScenario(options.repositoryRoot),
    input: options.fixture,
    provider: await loadBoundProvider(options.repositoryRoot, "realization-planning", new VerifyRealizationLifecycleContractsProvider()),
    obligation: new VerifyRealizationLifecycleContractsObligation(),
    executionId: options.executionId ?? `realization-lifecycle-${options.fixture.lineage.realizationId}`
  });
  return { closure, observations: observer.observations };
}
