import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { NodeLanguageBindingRepository } from "../../adapters/workspace/node-language-binding-repository.js";
import { SystemClock } from "../../adapters/clock/system-clock.js";
import {
  FunctionContractAdmission,
  type ContractPredicate
} from "../../adapters/contracts/function-contract-admission.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import { LanguageObligationDeterminationObligation } from "../../capabilities/workspace-governance/determine-active-language-obligations/obligation.js";
import { LanguageObligationDeterminationProvider } from "../../capabilities/workspace-governance/determine-active-language-obligations/provider.js";
import {
  isLanguageObligationEvidence,
  isLanguageObligationInput,
  type LanguageObligationEvidence,
  type LanguageObligationInput
} from "../../capabilities/workspace-governance/determine-active-language-obligations/model.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";
import type { ResponsibilityProvider } from "../../ports/capability-ports.js";

export interface LanguageObligationDeterminationRun {
  readonly closure: ScenarioClosure<LanguageObligationEvidence>;
  readonly observations: readonly unknown[];
}

function loadScenario(repositoryRoot: string): ScenarioV2 {
  const capabilityPath = path.join(
    repositoryRoot,
    "capabilities",
    "sda-tooling",
    "workspace-governance",
    "capability.json"
  );
  const capability = JSON.parse(fs.readFileSync(capabilityPath, "utf8")) as {
    readonly scenarios?: readonly ScenarioV2[];
  };
  const scenario = capability.scenarios?.find((candidate) =>
    candidate.scenarioId === "determine-active-language-obligations");
  if (!scenario) throw new Error("Tooling capability authority does not declare determine-active-language-obligations.");
  return scenario;
}

async function loadProvider(repositoryRoot: string): Promise<ResponsibilityProvider<
  LanguageObligationInput,
  LanguageObligationEvidence
>> {
  const bindingPath = path.join(
    repositoryRoot,
    "capabilities",
    "sda-tooling",
    "workspace-governance",
    "provider-bindings.json"
  );
  const authority = JSON.parse(fs.readFileSync(bindingPath, "utf8")) as {
    readonly bindings?: readonly {
      readonly responsibilityId?: string;
      readonly implementationRef?: string;
      readonly protocol?: string;
    }[];
  };
  const binding = authority.bindings?.find((candidate) =>
    candidate.responsibilityId === "classify-binding-as-active-or-informational");
  if (!binding?.implementationRef) throw new Error("Language obligation provider binding is unavailable.");
  if (binding.protocol !== "projected-consumer-runtime-v2") {
    return new LanguageObligationDeterminationProvider();
  }
  const implementationPath = path.resolve(repositoryRoot, binding.implementationRef);
  if (!implementationPath.startsWith(`${path.resolve(repositoryRoot)}${path.sep}`)) {
    throw new Error("Projected language obligation provider escapes the repository.");
  }
  const projected = await import(pathToFileURL(implementationPath).href) as {
    readonly executeCapability?: (input: unknown) => Promise<{
      readonly disposition: string;
      readonly outcome: LanguageObligationEvidence;
    }>;
  };
  if (typeof projected.executeCapability !== "function") {
    throw new Error("Projected language obligation provider has no executeCapability export.");
  }
  return {
    responsibilityId: "classify-binding-as-active-or-informational",
    async execute(input) {
      const result = await projected.executeCapability!(structuredClone(input));
      if (result.disposition !== "terminated") {
        throw new Error(`Projected language obligation provider returned '${result.disposition}'.`);
      }
      return result.outcome;
    }
  };
}

export async function runLanguageObligationDetermination(options: {
  readonly repositoryRoot: string;
  readonly executionId?: string;
}): Promise<LanguageObligationDeterminationRun> {
  const scenario = loadScenario(options.repositoryRoot);
  const repository = new NodeLanguageBindingRepository(options.repositoryRoot, new SystemClock());
  const input = { bindingFiles: repository.load().bindingFiles };
  const contracts = new FunctionContractAdmission(new Map<string, ContractPredicate>([
    ["language-obligation-determination-input.v1", isLanguageObligationInput],
    ["language-obligation-determination-evidence.v1", isLanguageObligationEvidence]
  ]));
  const observer = new InMemoryExecutionObserver();
  const host = new ToolCapabilityHost(
    new NodeScenarioKernelRunner(options.repositoryRoot),
    contracts,
    observer
  );
  const executionId = options.executionId ?? "determine-active-language-obligations";
  const provider = await loadProvider(options.repositoryRoot);
  const closure = await host.executeScenario({
    scenario,
    input,
    provider,
    obligation: new LanguageObligationDeterminationObligation(),
    executionId
  });
  return { closure, observations: observer.observations };
}
