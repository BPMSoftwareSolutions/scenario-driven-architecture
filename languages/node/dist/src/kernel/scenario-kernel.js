import { ContractAdmissionException } from "../execution/index.js";
function isAbortError(error) {
    return error instanceof Error && error.name === "AbortError";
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
export class ScenarioKernel {
    contracts;
    authorityResolver;
    executor;
    dispositions;
    constructor(contracts, authorityResolver, executor, dispositions) {
        this.contracts = contracts;
        this.authorityResolver = authorityResolver;
        this.executor = executor;
        this.dispositions = dispositions;
    }
    async execute(scenario, options) {
        const { executionId, rootExecutionId, input, parentExecutionId = null, signal } = options;
        let admittedInput;
        try {
            // admit-input
            admittedInput = await this.contracts.admit(scenario.input.contract, input, signal);
        }
        catch (error) {
            if (isAbortError(error))
                throw error;
            if (error instanceof ContractAdmissionException) {
                return {
                    executionId,
                    scenarioId: scenario.scenarioId,
                    rootExecutionId,
                    parentExecutionId,
                    input,
                    event: scenario.event,
                    outcome: null,
                    disposition: "rejected"
                };
            }
            throw error;
        }
        // resolve-event-authority
        const authority = await this.authorityResolver.resolve(scenario.event, signal);
        let candidateOutcome;
        try {
            // execute-event-authority
            candidateOutcome = await this.executor.execute(authority, admittedInput, signal);
        }
        catch (error) {
            if (isAbortError(error))
                throw error;
            return {
                executionId,
                scenarioId: scenario.scenarioId,
                rootExecutionId,
                parentExecutionId,
                input: admittedInput,
                event: scenario.event,
                outcome: null,
                disposition: "failed"
            };
        }
        let admittedOutcome;
        try {
            // admit-outcome
            admittedOutcome = await this.contracts.admit(scenario.outcome.contract, candidateOutcome, signal);
        }
        catch (error) {
            if (isAbortError(error))
                throw error;
            if (error instanceof ContractAdmissionException) {
                return {
                    executionId,
                    scenarioId: scenario.scenarioId,
                    rootExecutionId,
                    parentExecutionId,
                    input: admittedInput,
                    event: scenario.event,
                    outcome: candidateOutcome,
                    disposition: "rejected"
                };
            }
            throw error;
        }
        // resolve-disposition
        const disposition = this.dispositions.resolve(scenario, admittedOutcome);
        return {
            executionId,
            scenarioId: scenario.scenarioId,
            rootExecutionId,
            parentExecutionId,
            input: admittedInput,
            event: scenario.event,
            outcome: admittedOutcome,
            disposition
        };
    }
}
