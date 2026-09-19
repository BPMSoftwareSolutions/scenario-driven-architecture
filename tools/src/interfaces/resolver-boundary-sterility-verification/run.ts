import fs from "node:fs";
import path from "node:path";
import { SystemClock } from "../../adapters/clock/system-clock.js";
import { FunctionContractAdmission, type ContractPredicate } from "../../adapters/contracts/function-contract-admission.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import { NodeWorkspaceGovernanceRepository } from "../../adapters/workspace/node-workspace-governance-repository.js";
import {
  isResolverBoundarySterilityEvidence,
  isResolverBoundarySterilityInput,
  type ResolverBoundarySterilityEvidence
} from "../../capabilities/workspace-governance/verify-resolver-boundary-sterility/model.js";
import { ResolverBoundarySterilityObligation } from "../../capabilities/workspace-governance/verify-resolver-boundary-sterility/obligation.js";
import { ResolverBoundarySterilityProvider } from "../../capabilities/workspace-governance/verify-resolver-boundary-sterility/provider.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import { loadBoundProvider } from "../../host/load-provider.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";

export interface ResolverBoundarySterilityRun {
  readonly closure: ScenarioClosure<ResolverBoundarySterilityEvidence>;
  readonly observations: readonly unknown[];
}

function loadScenario(repositoryRoot: string): ScenarioV2 {
  const capability = JSON.parse(fs.readFileSync(path.join(
    repositoryRoot, "capabilities", "sda-tooling", "workspace-governance", "capability.json"
  ), "utf8")) as { readonly scenarios?: readonly ScenarioV2[] };
  const scenario = capability.scenarios?.find((candidate) => candidate.scenarioId === "verify-resolver-boundary-sterility");
  if (!scenario) throw new Error("Tooling capability authority does not declare verify-resolver-boundary-sterility.");
  return scenario;
}

export async function runResolverBoundarySterilityVerification(options: {
  readonly repositoryRoot: string;
  readonly executionId?: string;
}): Promise<ResolverBoundarySterilityRun> {
  const repository = new NodeWorkspaceGovernanceRepository(options.repositoryRoot, new SystemClock());
  const contracts = new FunctionContractAdmission(new Map<string, ContractPredicate>([
    ["resolver-boundary-sterility-input.v1", isResolverBoundarySterilityInput],
    ["resolver-boundary-sterility-evidence.v1", isResolverBoundarySterilityEvidence]
  ]));
  const observer = new InMemoryExecutionObserver();
  const host = new ToolCapabilityHost(new NodeScenarioKernelRunner(options.repositoryRoot), contracts, observer);
  const provider = await loadBoundProvider(
    options.repositoryRoot,
    "workspace-governance",
    new ResolverBoundarySterilityProvider()
  );
  const closure = await host.executeScenario({
    scenario: loadScenario(options.repositoryRoot),
    input: repository.loadResolverBoundarySterility(),
    provider,
    obligation: new ResolverBoundarySterilityObligation(),
    executionId: options.executionId ?? "verify-resolver-boundary-sterility"
  });
  return { closure, observations: observer.observations };
}
