import { createHash } from "node:crypto";
import type { ConsumerProjectionTarget, JsonRecord } from "../model/consumer-workspace-facts.js";

export interface ConsumerTargetExecutionFact {
  readonly fixtureId: string;
  readonly target: ConsumerProjectionTarget;
  readonly result: JsonRecord;
  readonly mechanicResolution: string;
  readonly executableOrigin: string;
}

export interface ConsumerProjectionEquivalenceEvidence extends JsonRecord {
  readonly equivalenceType: "consumer-projection-equivalence.v1";
  readonly workspaceId: string;
  readonly capabilityId: string;
  readonly canonicalTarget: ConsumerProjectionTarget;
  readonly targets: readonly ConsumerProjectionTarget[];
  readonly fixtures: readonly JsonRecord[];
  readonly disposition: "BEHAVIORALLY_EQUIVALENT" | "DIVERGENT";
}

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalize(record[key])]));
  }
  return value;
}

function encoded(value: unknown): string { return JSON.stringify(canonicalize(value)); }
function digest(value: unknown): string { return createHash("sha256").update(encoded(value)).digest("hex"); }

export class ProjectionEquivalenceObserver {
  observe(input: {
    readonly workspaceId: string;
    readonly capabilityId: string;
    readonly targets: readonly ConsumerProjectionTarget[];
    readonly executions: readonly ConsumerTargetExecutionFact[];
  }): ConsumerProjectionEquivalenceEvidence {
    const canonicalTarget = input.targets[0];
    if (!canonicalTarget || input.targets.length < 2) throw new Error("Equivalence observation requires at least two projection targets.");
    const fixtureIds = [...new Set(input.executions.map((fact) => fact.fixtureId))];
    const fixtures = fixtureIds.map((fixtureId): JsonRecord => {
      const facts = input.executions.filter((fact) => fact.fixtureId === fixtureId);
      const canonical = facts.find((fact) => fact.target === canonicalTarget);
      if (!canonical) throw new Error(`Fixture '${fixtureId}' has no canonical '${canonicalTarget}' execution.`);
      const canonicalOutcome = encoded(canonical.result.outcome);
      const canonicalExecutions = Array.isArray(canonical.result.executions) ? canonical.result.executions as readonly JsonRecord[] : [];
      const canonicalSequence = canonicalExecutions.map((execution) => execution.scenarioId);
      const targetProofs = input.targets.map((target) => {
        const fact = facts.find((candidate) => candidate.target === target);
        if (!fact) throw new Error(`Fixture '${fixtureId}' has no '${target}' execution.`);
        const executions = Array.isArray(fact.result.executions) ? fact.result.executions as readonly JsonRecord[] : [];
        const sequence = executions.map((execution) => execution.scenarioId);
        return {
          projectionTarget: target,
          outcomeSha256: digest(fact.result.outcome),
          scenarioSequence: sequence,
          runtimeDisposition: fact.result.disposition,
          mechanicResolution: fact.mechanicResolution,
          executableOrigin: fact.executableOrigin,
          outcomeEquivalent: encoded(fact.result.outcome) === canonicalOutcome,
          lineageEquivalent: encoded(sequence) === encoded(canonicalSequence)
        };
      });
      const equivalent = targetProofs.every((proof) => proof.outcomeEquivalent && proof.lineageEquivalent &&
        proof.mechanicResolution === "RESOLVED" && proof.executableOrigin === "PROJECTED_ONLY");
      return {
        fixtureId,
        canonicalOutcomeSha256: digest(canonical.result.outcome),
        targets: targetProofs,
        disposition: equivalent ? "EQUIVALENT" : "DIVERGENT"
      };
    });
    return Object.freeze({
      equivalenceType: "consumer-projection-equivalence.v1",
      workspaceId: input.workspaceId,
      capabilityId: input.capabilityId,
      canonicalTarget,
      targets: input.targets,
      fixtures,
      disposition: fixtures.every((fixture) => fixture.disposition === "EQUIVALENT") ? "BEHAVIORALLY_EQUIVALENT" : "DIVERGENT"
    });
  }
}
