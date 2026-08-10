import type { ScenarioClosure, ScenarioV2 } from "../model/semantic-model.js";
import type {
  AtomicScenarioRunner,
  ContractAdmissionPort,
  ExecutionObservationPort,
  ObligationEvaluator,
  ResponsibilityProvider
} from "../ports/capability-ports.js";

export class ToolCapabilityHost {
  constructor(
    private readonly runner: AtomicScenarioRunner,
    private readonly contracts: ContractAdmissionPort,
    private readonly observer: ExecutionObservationPort
  ) {}

  async executeScenario<TInput, TEvidence>(options: {
    readonly scenario: ScenarioV2;
    readonly input: TInput;
    readonly provider: ResponsibilityProvider<TInput, TEvidence>;
    readonly obligation: ObligationEvaluator<TEvidence>;
    readonly executionId: string;
    readonly rootExecutionId?: string;
    readonly signal?: AbortSignal;
  }): Promise<ScenarioClosure<TEvidence>> {
    if (options.scenario.event.responsibility.responsibilityId !== options.provider.responsibilityId) {
      throw new Error(
        `Provider '${options.provider.responsibilityId}' cannot execute responsibility ` +
        `'${options.scenario.event.responsibility.responsibilityId}'.`
      );
    }
    if (options.scenario.outcome.obligation.obligationId !== options.obligation.obligationId) {
      throw new Error(
        `Evaluator '${options.obligation.obligationId}' cannot close obligation ` +
        `'${options.scenario.outcome.obligation.obligationId}'.`
      );
    }

    const rootExecutionId = options.rootExecutionId ?? options.executionId;
    const execution = await this.runner.run({
      scenario: options.scenario,
      input: options.input,
      provider: options.provider,
      contracts: this.contracts,
      observer: this.observer,
      executionId: options.executionId,
      rootExecutionId,
      ...(options.signal ? { signal: options.signal } : {})
    });

    if (execution.disposition === "rejected" || execution.disposition === "failed" || execution.outcome === null) {
      return {
        scenarioId: options.scenario.scenarioId,
        executionId: execution.executionId,
        kernelDisposition: execution.disposition,
        evidence: execution.outcome,
        obligationDisposition: {
          kind: "NOT_OBSERVABLE",
          reasons: [{ reason: `kernel execution closed with '${execution.disposition}'` }]
        },
        experienceDisposition: "NOT_OBSERVABLE"
      };
    }

    const obligationDisposition = options.obligation.evaluate(execution.outcome);
    return {
      scenarioId: options.scenario.scenarioId,
      executionId: execution.executionId,
      kernelDisposition: execution.disposition,
      evidence: execution.outcome,
      obligationDisposition,
      experienceDisposition: obligationDisposition.kind === "SATISFIED"
        ? "REALIZED"
        : obligationDisposition.kind === "NOT_SATISFIED"
          ? "NOT_REALIZED"
          : "NOT_OBSERVABLE"
    };
  }
}
