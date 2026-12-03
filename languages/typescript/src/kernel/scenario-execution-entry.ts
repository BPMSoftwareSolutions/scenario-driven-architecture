import type { ContractReference, Scenario, ScenarioEvent } from "../contracts/index.js";
import {
  ContractAdmissionException,
  type ExecutionAuthority,
  type ExecutionStepObservation
} from "../execution/index.js";
import { DispositionResolver as GeneratedDispositionResolver } from "../generated-execution/disposition-resolver.js";
import { ScenarioKernel as GeneratedScenarioKernel } from "../generated-execution/scenario-kernel-execution.js";
import { DispositionResolver } from "./disposition-resolver.js";
import { ScenarioKernel } from "./scenario-kernel.js";

/**
 * The scenario kernel at a JSON boundary.
 *
 * executeScenario(scenario, options, admit, resolve, execute, observe?, clock?) runs the
 * canonical execution vector over a scenario declared as JSON and answers the
 * ScenarioExecution as JSON; executeGeneratedScenario does the same through the
 * projected kernel. The three adapter-variable ports are plain callables over
 * JSON values, so any host (or a declared stub) can serve them:
 *
 * - admit(contract, value) answers the admitted value. A refusal whose leading
 *   code is CONTRACT_ADMISSION_REJECTED is the contract's rejection; any other
 *   refusal is not an admission outcome and propagates.
 * - resolve(event) answers the execution authority: an object whose
 *   executionAuthorityId names it. The executor receives exactly that answer.
 * - execute(authority, admittedInput) answers the candidate outcome.
 *
 * A contract reference crosses as {contractId, schemaId?, version?, digest?}
 * and an event as {eventId, executionAuthorityId, executionAuthorityVersion?,
 * executionAuthorityDigest?}: the members the scenario declares, nothing else.
 */
export const ADMISSION_REJECTED = "CONTRACT_ADMISSION_REJECTED";

type Port = (...args: unknown[]) => unknown;

export interface ScenarioExecutionOptionsJson {
  executionId: string;
  rootExecutionId: string;
  parentExecutionId?: string | null;
  input?: unknown;
}

function present(members: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined && value !== null));
}

function contractJson(contract: ContractReference): Record<string, unknown> {
  return present({ contractId: contract.contractId, schemaId: contract.schemaId, version: contract.version, digest: contract.digest });
}

function eventJson(event: ScenarioEvent): Record<string, unknown> {
  return present({
    eventId: event.eventId,
    executionAuthorityId: event.executionAuthorityId,
    executionAuthorityVersion: event.executionAuthorityVersion,
    executionAuthorityDigest: event.executionAuthorityDigest
  });
}

function leadingCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code.length > 0) return code;
  return /^[A-Z][A-Z0-9_]*/.exec(error instanceof Error ? error.message : String(error))?.[0];
}

function ports(admit: Port, resolve: Port, execute: Port, observe?: Port) {
  return {
    async admit(contract: ContractReference, value: unknown): Promise<unknown> {
      try {
        return await admit(contractJson(contract), value);
      } catch (error) {
        if (leadingCode(error) === ADMISSION_REJECTED) {
          throw new ContractAdmissionException(error instanceof Error ? error.message : String(error), { cause: error });
        }
        throw error;
      }
    },
    async resolve(scenarioEvent: ScenarioEvent): Promise<ExecutionAuthority> {
      const authority = await resolve(eventJson(scenarioEvent));
      const identity = authority !== null && typeof authority === "object"
        ? (authority as { executionAuthorityId?: unknown }).executionAuthorityId
        : undefined;
      return { executionAuthorityId: String(identity), handler: authority };
    },
    async execute(authority: ExecutionAuthority, admittedInput: unknown): Promise<unknown> {
      return execute(authority.handler, admittedInput);
    },
    observe(observation: ExecutionStepObservation): void {
      if (typeof observe === "function") observe(observation);
    }
  };
}

// The clock a host supplies, answering an RFC 3339 instant; absent, the
// process's own wall clock is read (KV-006 debt).
const hostClock = (clock?: () => string) => ({ now: clock ?? (() => new Date().toISOString()) });

function executionJson(execution: {
  executionId: string;
  scenarioId: string;
  rootExecutionId: string;
  parentExecutionId?: string | null;
  input?: unknown;
  event: unknown;
  outcome?: unknown;
  disposition?: string | null;
}): Record<string, unknown> {
  return {
    executionId: execution.executionId,
    scenarioId: execution.scenarioId,
    rootExecutionId: execution.rootExecutionId,
    parentExecutionId: execution.parentExecutionId ?? null,
    input: execution.input ?? null,
    event: eventJson(execution.event as ScenarioEvent),
    outcome: execution.outcome ?? null,
    disposition: execution.disposition ?? null
  };
}

function optionsOf(options: ScenarioExecutionOptionsJson) {
  return {
    executionId: options.executionId,
    rootExecutionId: options.rootExecutionId,
    parentExecutionId: options.parentExecutionId ?? null,
    input: options.input ?? null
  };
}

export async function executeScenario(
  scenario: Scenario,
  options: ScenarioExecutionOptionsJson,
  admit: Port,
  resolve: Port,
  execute: Port,
  observe?: Port,
  clock?: () => string
): Promise<Record<string, unknown>> {
  const adapters = ports(admit, resolve, execute, observe);
  const kernel = new ScenarioKernel(adapters, adapters, adapters, new DispositionResolver(), adapters, hostClock(clock));
  return executionJson(await kernel.execute(scenario, optionsOf(options)));
}

export async function executeGeneratedScenario(
  scenario: Scenario,
  options: ScenarioExecutionOptionsJson,
  admit: Port,
  resolve: Port,
  execute: Port,
  observe?: Port,
  clock?: () => string
): Promise<Record<string, unknown>> {
  const adapters = ports(admit, resolve, execute, observe);
  const kernel = new GeneratedScenarioKernel(adapters, adapters, adapters, new GeneratedDispositionResolver(), adapters, hostClock(clock));
  return executionJson(await kernel.execute(scenario, optionsOf(options)));
}
