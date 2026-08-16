import fs from "node:fs";
import path from "node:path";
import {
  FunctionContractAdmission,
  type ContractPredicate
} from "../../adapters/contracts/function-contract-admission.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import {
  isRegistryBackedRealizationPlanEvidence,
  isRegistryBackedRealizationPlanRequest,
  type RegistryBackedRealizationPlanEvidence,
  type RegistryBackedRealizationPlanRequest,
  type RealizationPlanningRegistries
} from "../../capabilities/realization-planning/resolve-registered-realization-plan/model.js";
import { ResolveRegisteredRealizationPlanObligation } from "../../capabilities/realization-planning/resolve-registered-realization-plan/obligation.js";
import type { ResolveRegisteredRealizationPlanProvider } from "../../capabilities/realization-planning/resolve-registered-realization-plan/provider.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import { loadBoundProvider } from "../../host/load-provider.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";
import { createReferenceRegisteredRealizationPlanProvider } from "./reference-providers.js";

export interface RegisteredRealizationPlanningRun {
  readonly closure: ScenarioClosure<RegistryBackedRealizationPlanEvidence>;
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
    candidate.scenarioId === "resolve-registered-realization-plan");
  if (!scenario) throw new Error("Tooling capability authority does not declare resolve-registered-realization-plan.");
  return scenario;
}

export async function runRegisteredRealizationPlanning(options: {
  readonly repositoryRoot: string;
  readonly request: RegistryBackedRealizationPlanRequest;
  readonly registries: RealizationPlanningRegistries;
  readonly provider?: ResolveRegisteredRealizationPlanProvider;
  readonly executionId?: string;
}): Promise<RegisteredRealizationPlanningRun> {
  const contracts = new FunctionContractAdmission(new Map<string, ContractPredicate>([
    ["registry-backed-realization-plan-request.v1", isRegistryBackedRealizationPlanRequest],
    ["registry-backed-realization-plan-evidence.v1", isRegistryBackedRealizationPlanEvidence]
  ]));
  const observer = new InMemoryExecutionObserver();
  const host = new ToolCapabilityHost(
    new NodeScenarioKernelRunner(options.repositoryRoot),
    contracts,
    observer
  );
  const closure = await host.executeScenario({
    scenario: loadScenario(options.repositoryRoot),
    input: options.request,
    provider: await loadBoundProvider(options.repositoryRoot, "realization-planning", options.provider ?? createReferenceRegisteredRealizationPlanProvider(options.registries)),
    obligation: new ResolveRegisteredRealizationPlanObligation(),
    executionId: options.executionId ?? `registered-realization-plan-${options.request.planId}`
  });
  return { closure, observations: observer.observations };
}
