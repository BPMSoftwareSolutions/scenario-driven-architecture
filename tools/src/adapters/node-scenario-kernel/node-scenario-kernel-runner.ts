import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ScenarioV2 } from "../../model/semantic-model.js";
import type {
  AtomicScenarioRunner,
  ContractAdmissionPort,
  ExecutionObservationPort,
  KernelExecution,
  ResponsibilityProvider
} from "../../ports/capability-ports.js";

interface KernelScenarioV1 {
  readonly scenarioId: string;
  readonly input: ScenarioV2["input"];
  readonly event: {
    readonly eventId: string;
    readonly executionAuthorityId: string;
    readonly executionAuthorityVersion?: string;
    readonly executionAuthorityDigest?: string;
  };
  readonly outcome: {
    readonly outcomeId: string;
    readonly contract: ScenarioV2["outcome"]["evidence"]["contract"];
    readonly terminal?: boolean;
  };
}

interface NodeKernelExecution {
  readonly executionId: string;
  readonly scenarioId: string;
  readonly outcome: unknown;
  readonly disposition: "completed" | "terminated" | "rejected" | "failed";
}

interface NodeKernelInstance {
  execute(scenario: KernelScenarioV1, options: {
    readonly executionId: string;
    readonly rootExecutionId: string;
    readonly input: unknown;
    readonly signal?: AbortSignal;
  }): Promise<NodeKernelExecution>;
}

interface NodeKernelModule {
  readonly ContractAdmissionException: new (message: string, options?: { cause?: unknown }) => Error;
  readonly ScenarioKernel: new (
    contracts: { admit(contract: unknown, value: unknown, signal?: AbortSignal): Promise<unknown> },
    authorityResolver: { resolve(event: KernelScenarioV1["event"], signal?: AbortSignal): Promise<unknown> },
    executor: { execute(authority: unknown, input: unknown, signal?: AbortSignal): Promise<unknown> },
    dispositions: { resolve(scenario: KernelScenarioV1, outcome: unknown): "completed" | "terminated" },
    observer: ExecutionObservationPort,
    clock: { now(): string }
  ) => NodeKernelInstance;
}

function toKernelScenario(scenario: ScenarioV2): KernelScenarioV1 {
  return {
    scenarioId: scenario.scenarioId,
    input: scenario.input,
    event: {
      eventId: scenario.event.eventId,
      executionAuthorityId: scenario.event.executionAuthorityId,
      ...(scenario.event.executionAuthorityVersion
        ? { executionAuthorityVersion: scenario.event.executionAuthorityVersion }
        : {}),
      ...(scenario.event.executionAuthorityDigest
        ? { executionAuthorityDigest: scenario.event.executionAuthorityDigest }
        : {})
    },
    outcome: {
      outcomeId: scenario.outcome.outcomeId,
      contract: scenario.outcome.evidence.contract,
      ...(scenario.outcome.terminal !== undefined ? { terminal: scenario.outcome.terminal } : {})
    }
  };
}

export class NodeScenarioKernelRunner implements AtomicScenarioRunner {
  constructor(
    private readonly repositoryRoot: string,
    private readonly clock: { now(): string } = { now: () => new Date().toISOString() }
  ) {}

  async run<TInput, TEvidence>(options: {
    readonly scenario: ScenarioV2;
    readonly input: TInput;
    readonly provider: ResponsibilityProvider<TInput, TEvidence>;
    readonly contracts: ContractAdmissionPort;
    readonly observer: ExecutionObservationPort;
    readonly executionId: string;
    readonly rootExecutionId: string;
    readonly signal?: AbortSignal;
  }): Promise<KernelExecution<TEvidence>> {
    const moduleUrl = pathToFileURL(path.join(
      this.repositoryRoot,
      "languages",
      "typescript",
      "dist",
      "src",
      "index.js"
    )).href;
    const kernelModule = await import(moduleUrl) as NodeKernelModule;
    const authority = {
      executionAuthorityId: options.scenario.event.executionAuthorityId,
      handler: options.provider
    };
    const kernel = new kernelModule.ScenarioKernel(
      {
        admit: async (contract, value) => {
          try {
            return await options.contracts.admit(contract as ScenarioV2["input"]["contract"], value);
          } catch (error) {
            throw new kernelModule.ContractAdmissionException(
              error instanceof Error ? error.message : "contract admission failed",
              { cause: error }
            );
          }
        }
      },
      { resolve: async () => authority },
      {
        execute: async (_resolved, input, signal) => options.provider.execute(input as TInput, signal)
      },
      { resolve: (scenario) => scenario.outcome.terminal ? "terminated" : "completed" },
      options.observer,
      this.clock
    );
    const execution = await kernel.execute(toKernelScenario(options.scenario), {
      executionId: options.executionId,
      rootExecutionId: options.rootExecutionId,
      input: options.input,
      ...(options.signal ? { signal: options.signal } : {})
    });
    return {
      executionId: execution.executionId,
      scenarioId: execution.scenarioId,
      outcome: execution.outcome as TEvidence | null,
      disposition: execution.disposition
    };
  }
}
