import type { Scenario, ScenarioExecution } from "../contracts/index.js";
import type { ContractValidator, ExecutionAuthorityResolver, SemanticExecutor, DispositionResolver } from "../execution/index.js";
export interface ExecuteOptions {
    executionId: string;
    rootExecutionId: string;
    input: unknown;
    parentExecutionId?: string | null;
    signal?: AbortSignal;
}
/**
 * The canonical execution vector, mechanically:
 * admit-input -> resolve-event-authority -> execute-event-authority ->
 * admit-outcome -> resolve-disposition.
 * See kernel/contracts/execution/scenario-kernel-execution-vector.json.
 *
 * No domain routing, no provider logic, no child-scenario hardcoding —
 * every decision that isn't purely structural is delegated to one of the
 * four ports. The four disposition literals below ("completed",
 * "terminated", "rejected", "failed") are canonical kernel vocabulary from
 * scenario-execution.schema.json's own closed enum, not invented domain
 * authority — the same category as "narrowing"/"termination" on
 * ScenarioTransition.semanticProgress.
 *
 * An AbortSignal abort (surfaced as an Error named "AbortError", the same
 * convention Node's own signal-aware APIs use) is explicitly re-thrown
 * rather than mapped to "failed" — cancellation is not a semantic outcome
 * unless the kernel specification says it is.
 */
export declare class ScenarioKernel {
    private readonly contracts;
    private readonly authorityResolver;
    private readonly executor;
    private readonly dispositions;
    constructor(contracts: ContractValidator, authorityResolver: ExecutionAuthorityResolver, executor: SemanticExecutor, dispositions: DispositionResolver);
    execute(scenario: Scenario, options: ExecuteOptions): Promise<ScenarioExecution>;
}
