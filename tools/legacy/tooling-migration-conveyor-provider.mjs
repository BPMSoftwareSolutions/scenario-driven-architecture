// Frozen legacy oracle for the tooling-migration conveyor self-hosting cycle.
// It is retained for equivalence evidence only after the provider binding is promoted.

function classify(candidate) {
  if (candidate.protocol === "projected-consumer-runtime-v2") return "PROMOTED";
  if (!candidate.featureExists) return "FEATURE_REQUIRED";
  if (!candidate.workspaceExists) return "WORKSPACE_REQUIRED";
  return "CANDIDATE_READY";
}

export function legacyToolingMigrationDecision(input) {
  if (input.decisionType === "CLASSIFY_INVENTORY") {
    const entries = input.candidates.map((candidate) => ({
      capabilityId: candidate.capabilityId,
      groupId: candidate.groupId,
      responsibilityId: candidate.responsibilityId,
      providerId: candidate.providerId,
      protocol: candidate.protocol,
      featureRef: candidate.featureRef,
      workspaceRef: candidate.workspaceRef,
      state: classify(candidate)
    }));
    return {
      decisionType: input.decisionType,
      inventory: {
        inventoryType: "tooling-projection-migration-inventory.v1",
        entries,
        summary: Object.fromEntries([
          "FEATURE_REQUIRED", "WORKSPACE_REQUIRED", "CANDIDATE_READY", "PROMOTED"
        ].map((state) => [state, entries.filter((entry) => entry.state === state).length]))
      }
    };
  }
  if (input.decisionType === "PLAN_BINDING_REPLACEMENT") {
    return {
      decisionType: input.decisionType,
      replacementDocument: {
        ...input.bindingDocument,
        bindings: input.bindingDocument.bindings.map((binding) =>
          binding.responsibilityId === input.capability.responsibilityId
            ? { ...binding, ...input.capability.replacement }
            : binding)
      }
    };
  }
  if (input.decisionType === "EVALUATE_GATE") {
    const admitted = input.gateExitCode === 0;
    return {
      decisionType: input.decisionType,
      promotionDisposition: admitted ? "PROMOTED" : "ROLLED_BACK",
      bindingAction: admitted ? "KEEP_REPLACEMENT" : "RESTORE_ORIGINAL"
    };
  }
  if (input.decisionType === "DETERMINE_EVIDENCE_DISPOSITION") {
    return {
      decisionType: input.decisionType,
      evidenceDisposition: !input.verificationPassed
        ? "REJECTED"
        : !input.promote
          ? "VERIFIED"
          : input.gateExitCode === 0 ? "PROMOTED" : "REJECTED"
    };
  }
  if (input.decisionType === "FINALIZE_RUN") {
    return {
      decisionType: input.decisionType,
      runDisposition: input.runResults.some((result) => result.disposition === "REJECTED")
        ? "COMPLETED_WITH_REJECTIONS"
        : "COMPLETED",
      continueIndependentCandidates: true
    };
  }
  throw new Error(`Unknown tooling migration decision '${input.decisionType}'.`);
}

export class LegacyToolingMigrationConveyorProvider {
  async execute(input) {
    return legacyToolingMigrationDecision(input);
  }
}

export class LegacyToolingMigrationConveyorObligation {
  evaluate(evidence) {
    return evidence && typeof evidence.decisionType === "string"
      ? { kind: "SATISFIED", evidence }
      : { kind: "NOT_SATISFIED", evidence };
  }
}
