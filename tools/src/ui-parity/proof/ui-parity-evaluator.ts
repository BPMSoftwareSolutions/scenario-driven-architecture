import { canonicalDigest, canonicalJson } from "./canonical-ui-authority.js";
import type {
  UiAuthorityIdentity, UiDimension, UiExperienceCoverage, UiParityEvidence, UiParityGate, UiParityGateId,
  UiPresentationDimension, UiPresentationTestimony, UiTestimony, UiVectorCorpus, UiWiringConformance
} from "../model/ui-parity.js";

const DIMENSION_GATES: Readonly<Record<UiDimension, UiParityGateId>> = Object.freeze({
  information: "INFORMATION_PARITY",
  availability: "AVAILABILITY_PARITY",
  validation: "VALIDATION_PARITY",
  state: "STATE_PARITY",
  feedback: "FEEDBACK_PARITY",
  navigation: "NAVIGATION_PARITY",
  accessibility: "ACCESSIBILITY_PARITY"
});

const PRESENTATION_GATES: Readonly<Record<UiPresentationDimension, UiParityGateId>> = Object.freeze({
  hierarchy: "VISUAL_HIERARCHY_PARITY",
  grouping: "GROUPING_PARITY",
  "action-emphasis": "ACTION_EMPHASIS_PARITY",
  typography: "TYPOGRAPHY_PARITY",
  "spacing-density": "SPACING_DENSITY_PARITY",
  surface: "SURFACE_PARITY",
  "state-distinction": "STATE_DISTINCTION_PARITY",
  "responsive-adaptive": "RESPONSIVE_ADAPTIVE_PARITY",
  focus: "FOCUS_PARITY",
  media: "MEDIA_PARITY",
  motion: "MOTION_PARITY",
  "platform-adaptation": "PLATFORM_NATIVE_WPF"
});

function gate(disposition: UiParityGate["disposition"], findings: readonly string[] = []): UiParityGate {
  return Object.freeze({ disposition, findings: Object.freeze([...findings]) });
}

function dimensionValues(testimony: UiTestimony, dimension: UiDimension): unknown {
  return testimony.vectorResults.map((vector) => ({
    vectorId: vector.vectorId,
    steps: vector.steps.map((step) => ({
      stepId: step.stepId,
      values: step.observations[dimension]
    })).filter((step) => step.values.length > 0)
  }));
}

function actionValues(testimony: UiTestimony): unknown {
  return testimony.vectorResults.map((vector) => ({
    vectorId: vector.vectorId,
    disposition: vector.interactionDisposition,
    steps: vector.steps.filter((step) => step.semanticAction === "invoke-action").map((step) => ({
      stepId: step.stepId,
      target: step.target,
      disposition: step.interactionDisposition
    }))
  }));
}

function presentationValues(testimony: UiPresentationTestimony, dimension: UiPresentationDimension): unknown {
  return testimony.observations.filter((observation) => observation.dimension === dimension).map((observation) => ({
    target: observation.target,
    declaredIntent: observation.declaredIntent,
    disposition: observation.disposition
  }));
}

function compare(label: string, left: unknown, right: unknown): UiParityGate {
  return canonicalJson(left) === canonicalJson(right)
    ? gate("PASS")
    : gate("FAIL", [`${label} differs between WPF and React testimony.`]);
}

export class UiParityEvaluator {
  evaluate(input: {
    readonly identity: UiAuthorityIdentity;
    readonly vectors: UiVectorCorpus;
    readonly coverage: UiExperienceCoverage;
    readonly wpfTestimony: UiTestimony;
    readonly reactTestimony: UiTestimony;
    readonly wpfPresentation: UiPresentationTestimony;
    readonly reactPresentation: UiPresentationTestimony;
    readonly wpfWiring: UiWiringConformance;
    readonly reactWiring: UiWiringConformance;
  }): UiParityEvidence {
    const corpusDigest = canonicalDigest(input.vectors);
    const testimonies = [input.wpfTestimony, input.reactTestimony] as const;
    const authorityIdentity = testimonies.every((item) => item.authorityDigest === input.identity.authorityDigest) &&
      [input.wpfPresentation, input.reactPresentation].every((item) => item.authorityDigest === input.identity.authorityDigest);
    const vectorIdentity = testimonies.every((item) => item.vectorCorpusDigest === corpusDigest);
    const gates = {} as Record<UiParityGateId, UiParityGate>;
    gates.AUTHORITY_IDENTITY = authorityIdentity ? gate("PASS") : gate("FAIL", ["One or more embodiments executed a different UI authority digest."]);
    gates.VECTOR_CORPUS_IDENTITY = vectorIdentity ? gate("PASS") : gate("FAIL", ["One or more embodiments executed a different UI vector corpus digest."]);
    for (const [dimension, gateId] of Object.entries(DIMENSION_GATES) as readonly [UiDimension, UiParityGateId][]) {
      gates[gateId] = compare(dimension, dimensionValues(input.wpfTestimony, dimension), dimensionValues(input.reactTestimony, dimension));
    }
    gates.ACTION_PARITY = compare("action disposition", actionValues(input.wpfTestimony), actionValues(input.reactTestimony));
    const presentationProfileIdentity = input.wpfPresentation.presentationProfileDigest === input.reactPresentation.presentationProfileDigest;
    gates.PRESENTATION_PROFILE_IDENTITY = presentationProfileIdentity ? gate("PASS") : gate("FAIL", ["WPF and React executed different presentation profile digests."]);
    for (const [dimension, gateId] of Object.entries(PRESENTATION_GATES) as readonly [UiPresentationDimension, UiParityGateId][]) {
      if (dimension === "platform-adaptation") continue;
      gates[gateId] = compare(`${dimension} presentation intent`, presentationValues(input.wpfPresentation, dimension), presentationValues(input.reactPresentation, dimension));
    }
    gates.PLATFORM_NATIVE_WPF = input.wpfPresentation.platformNativeDisposition === "PASS" &&
      input.wpfPresentation.observations.every((observation) => observation.disposition === "OBSERVED")
      ? gate("PASS") : gate("FAIL", input.wpfPresentation.observations.filter((observation) => observation.disposition !== "OBSERVED")
        .map((observation) => `WPF did not realize ${observation.dimension}:${observation.target}.`));
    gates.PLATFORM_NATIVE_REACT = input.reactPresentation.platformNativeDisposition === "PASS" &&
      input.reactPresentation.observations.every((observation) => observation.disposition === "OBSERVED")
      ? gate("PASS") : gate("FAIL", input.reactPresentation.observations.filter((observation) => observation.disposition !== "OBSERVED")
        .map((observation) => `React did not realize ${observation.dimension}:${observation.target}.`));
    gates.FRAMEWORK_WIRING_WPF = input.wpfWiring.disposition === "PASS" ? gate("PASS") : gate("FAIL", [
      ...input.wpfWiring.unboundRequiredInteractions.map((item) => `WPF did not realize ${item.semanticKind}:${item.refId}.`),
      ...input.wpfWiring.inventedInteractions.map((item) => `WPF invented ${item.semanticKind}:${item.refId}.`)
    ]);
    gates.FRAMEWORK_WIRING_REACT = input.reactWiring.disposition === "PASS" ? gate("PASS") : gate("FAIL", [
      ...input.reactWiring.unboundRequiredInteractions.map((item) => `React did not realize ${item.semanticKind}:${item.refId}.`),
      ...input.reactWiring.inventedInteractions.map((item) => `React invented ${item.semanticKind}:${item.refId}.`)
    ]);
    gates.EXECUTABLE_ORIGIN_WPF = input.wpfTestimony.executableOrigin === "PROJECTED_ONLY" ? gate("PROJECTED_ONLY") : gate("FAIL", ["WPF executable origin was not PROJECTED_ONLY."]);
    gates.EXECUTABLE_ORIGIN_REACT = input.reactTestimony.executableOrigin === "PROJECTED_ONLY" ? gate("PROJECTED_ONLY") : gate("FAIL", ["React executable origin was not PROJECTED_ONLY."]);
    const expected = new Map(input.vectors.vectors.map((vector) => [vector.vectorId, vector.expectedDisposition]));
    const closures = testimonies.flatMap((testimony) => testimony.vectorResults.map((result) => ({
      target: testimony.embodimentTarget,
      vectorId: result.vectorId,
      expected: expected.get(result.vectorId),
      actual: result.interactionDisposition
    })));
    const closureFindings = closures.filter((item) => item.expected !== item.actual).map((item) =>
      `${item.target}:${item.vectorId} expected ${String(item.expected)} but observed ${item.actual}.`);
    const vectorIds = new Set(input.vectors.vectors.map((vector) => vector.vectorId));
    const coveredConditions = new Set(input.coverage.conditions.map((condition) => condition.conditionId));
    closureFindings.push(...input.identity.experienceConditionIds
      .filter((conditionId) => !coveredConditions.has(conditionId))
      .map((conditionId) => `Experience condition '${conditionId}' has no admitted UI vector coverage.`));
    closureFindings.push(...input.coverage.conditions
      .filter((condition) => !input.identity.experienceConditionIds.includes(condition.conditionId))
      .map((condition) => `Experience coverage references unknown condition '${condition.conditionId}'.`));
    closureFindings.push(...input.coverage.conditions.flatMap((condition) => condition.vectorIds
      .filter((vectorId) => !vectorIds.has(vectorId))
      .map((vectorId) => `Experience condition '${condition.conditionId}' references unknown vector '${vectorId}'.`)));
    const prerequisiteGateIds = Object.keys(gates) as UiParityGateId[];
    const prerequisitePass = prerequisiteGateIds.every((id) => gates[id].disposition !== "FAIL");
    gates.EXPERIENCE_PARITY = prerequisitePass && closureFindings.length === 0 ? gate("PASS") : gate("FAIL", closureFindings.length > 0 ? closureFindings : ["A required cross-apply gate failed."]);
    const experienceParity = gates.EXPERIENCE_PARITY.disposition === "PASS" ? "PASS" : "FAIL";
    return Object.freeze({
      parityEvidenceType: "consumer-ui-parity-evidence.v1",
      applicationId: input.identity.applicationId,
      targets: Object.freeze(["wpf", "react"] as const),
      authorityDigest: input.identity.authorityDigest,
      vectorCorpusDigest: corpusDigest,
      experienceCoverageDigest: canonicalDigest(input.coverage),
      presentationProfileDigest: input.wpfPresentation.presentationProfileDigest,
      gates: Object.freeze(gates),
      crossApplyDisposition: experienceParity === "PASS" ? "CROSS_APPLY_UI_CONFORMANT" : "CROSS_APPLY_UI_DIVERGENT",
      experienceParity
    });
  }
}
