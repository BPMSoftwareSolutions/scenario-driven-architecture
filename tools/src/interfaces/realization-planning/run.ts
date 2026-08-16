import fs from "node:fs";
import path from "node:path";
import {
  FunctionContractAdmission,
  type ContractPredicate
} from "../../adapters/contracts/function-contract-admission.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import { ConstructDeterministicRealizationPlanObligation } from "../../capabilities/realization-planning/construct-deterministic-realization-plan/obligation.js";
import {
  isConstructDeterministicRealizationPlanInput,
  isRealizationPlanCompilationEvidence,
  type ConstructDeterministicRealizationPlanInput,
  type RealizationPlanCompilationEvidence
} from "../../capabilities/realization-planning/construct-deterministic-realization-plan/model.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import { loadBoundProvider } from "../../host/load-provider.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";
import { createReferenceRealizationPlanProvider } from "./reference-providers.js";

export interface RealizationPlanningRun {
  readonly closure: ScenarioClosure<RealizationPlanCompilationEvidence>;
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
    candidate.scenarioId === "construct-deterministic-realization-plan");
  if (!scenario) {
    throw new Error("Tooling capability authority does not declare construct-deterministic-realization-plan.");
  }
  return scenario;
}

export async function runRealizationPlanning(options: {
  readonly repositoryRoot: string;
  readonly input: ConstructDeterministicRealizationPlanInput;
  readonly executionId?: string;
}): Promise<RealizationPlanningRun> {
  const contracts = new FunctionContractAdmission(new Map<string, ContractPredicate>([
    ["construct-deterministic-realization-plan-input.v1", isConstructDeterministicRealizationPlanInput],
    ["realization-plan-compilation-evidence.v1", isRealizationPlanCompilationEvidence]
  ]));
  const observer = new InMemoryExecutionObserver();
  const host = new ToolCapabilityHost(
    new NodeScenarioKernelRunner(options.repositoryRoot),
    contracts,
    observer
  );
  const closure = await host.executeScenario({
    scenario: loadScenario(options.repositoryRoot),
    input: options.input,
    provider: await loadBoundProvider(options.repositoryRoot, "realization-planning", createReferenceRealizationPlanProvider()),
    obligation: new ConstructDeterministicRealizationPlanObligation(),
    executionId: options.executionId ?? `realization-plan-${options.input.request.planId}`
  });
  return { closure, observations: observer.observations };
}
