import fs from "node:fs";
import path from "node:path";
import { NodeProjectionSourceRepository } from "../../adapters/projection/node-projection-source-repository.js";
import { SystemClock } from "../../adapters/clock/system-clock.js";
import {
  FunctionContractAdmission,
  type ContractPredicate
} from "../../adapters/contracts/function-contract-admission.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import { ReproduceTargetStructuralModelObligation } from "../../capabilities/structural-model-projection/reproduce-target-structural-model/obligation.js";
import { ReproduceTargetStructuralModelProvider } from "../../capabilities/structural-model-projection/reproduce-target-structural-model/provider.js";
import {
  isReproduceStructuralModelEvidence,
  isReproduceStructuralModelInput,
  type ReproduceStructuralModelEvidence
} from "../../capabilities/structural-model-projection/reproduce-target-structural-model/model.js";
import { DetermineProjectedShapeEquivalenceObligation } from "../../capabilities/structural-model-projection/determine-projected-shape-equivalence/obligation.js";
import { DetermineProjectedShapeEquivalenceProvider } from "../../capabilities/structural-model-projection/determine-projected-shape-equivalence/provider.js";
import {
  isDetermineShapeEquivalenceEvidence,
  isDetermineShapeEquivalenceInput,
  type DetermineShapeEquivalenceEvidence
} from "../../capabilities/structural-model-projection/determine-projected-shape-equivalence/model.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";

export interface StructuralModelProjectionRun {
  readonly reproduction: ScenarioClosure<ReproduceStructuralModelEvidence>;
  readonly equivalence: ScenarioClosure<DetermineShapeEquivalenceEvidence>;
}

function loadCapability(repositoryRoot: string): { readonly scenarios: readonly ScenarioV2[] } {
  const capabilityPath = path.join(
    repositoryRoot, "capabilities", "sda-tooling", "structural-model-projection", "capability.json"
  );
  return JSON.parse(fs.readFileSync(capabilityPath, "utf8")) as { readonly scenarios: readonly ScenarioV2[] };
}

function findScenario(scenarios: readonly ScenarioV2[], scenarioId: string): ScenarioV2 {
  const scenario = scenarios.find((candidate) => candidate.scenarioId === scenarioId);
  if (!scenario) throw new Error(`Tooling capability authority does not declare ${scenarioId}.`);
  return scenario;
}

function host(repositoryRoot: string): { readonly host: ToolCapabilityHost; readonly observer: InMemoryExecutionObserver } {
  const contracts = new FunctionContractAdmission(new Map<string, ContractPredicate>([
    ["reproduce-structural-model-input.v1", isReproduceStructuralModelInput],
    ["structural-projection-plan-evidence.v1", isReproduceStructuralModelEvidence],
    ["determine-shape-equivalence-input.v1", isDetermineShapeEquivalenceInput],
    ["projected-shape-evidence.v1", isDetermineShapeEquivalenceEvidence]
  ]));
  const observer = new InMemoryExecutionObserver();
  return {
    host: new ToolCapabilityHost(new NodeScenarioKernelRunner(repositoryRoot), contracts, observer),
    observer
  };
}

export async function runStructuralModelProjection(options: {
  readonly repositoryRoot: string;
  readonly executionId?: string;
}): Promise<StructuralModelProjectionRun> {
  const scenarios = loadCapability(options.repositoryRoot).scenarios;
  const repository = new NodeProjectionSourceRepository(options.repositoryRoot, new SystemClock());
  const { host: capabilityHost } = host(options.repositoryRoot);

  const reproductionExecutionId = options.executionId ?? "reproduce-target-structural-model";
  const reproduction = await capabilityHost.executeScenario({
    scenario: findScenario(scenarios, "reproduce-target-structural-model"),
    input: { schemas: repository.loadSchemas(), profile: repository.loadProfile() },
    provider: new ReproduceTargetStructuralModelProvider(),
    obligation: new ReproduceTargetStructuralModelObligation(),
    executionId: reproductionExecutionId
  });

  const equivalenceExecutionId = `${reproductionExecutionId}-equivalence`;
  const equivalence = await capabilityHost.executeScenario({
    scenario: findScenario(scenarios, "determine-projected-shape-equivalence"),
    input: {
      plan: reproduction.evidence ?? { outputDirectory: "", files: [] },
      admittedSource: repository.loadAdmittedSource()
    },
    provider: new DetermineProjectedShapeEquivalenceProvider(),
    obligation: new DetermineProjectedShapeEquivalenceObligation(),
    executionId: equivalenceExecutionId,
    rootExecutionId: reproductionExecutionId
  });

  return { reproduction, equivalence };
}
