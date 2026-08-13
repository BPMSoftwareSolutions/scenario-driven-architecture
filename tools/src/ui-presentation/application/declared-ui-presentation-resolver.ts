import { createHash } from "node:crypto";

type Digest = `sha256:${string}`;

export interface DeclaredLineageOrigin {
  readonly originType: "SCENARIO_OBLIGATION" | "PROMISED_EXPERIENCE" | "INFORMATION" | "RELATIONSHIP" | "INTERACTION" | "FEEDBACK" | "ACCESSIBILITY" | "ADAPTATION" | "PRESENTATION_PROFILE";
  readonly originRef: string;
  readonly authorityDigest: Digest;
}

export interface DeclaredSemanticElement {
  readonly elementId: string;
  readonly semanticKind: "INFORMATION" | "ACTION" | "INPUT" | "NAVIGATION" | "FEEDBACK" | "REGION";
  readonly semanticRole: "PRIMARY" | "SUPPORTING" | "LEADING" | "PERSISTENT" | "ON_DEMAND" | "GROUP" | "STATUS" | "DOCUMENT" | "NAVIGATION";
  readonly content?: Readonly<{ literal: string } | { readModelRef: string }>;
  readonly informationRefs: readonly string[];
  readonly interactionRefs: readonly string[];
  readonly feedbackRefs: readonly string[];
  readonly stateRefs: readonly string[];
  readonly eventRefs: readonly string[];
  readonly accessibilityObligations: readonly Readonly<{ obligationRef: string; kind: "NAME" | "DESCRIPTION" | "FOCUS_ORDER" | "LIVE_FEEDBACK" | "OPERABLE_ACTION" | "RELATIONSHIP" }>[];
  readonly lineage: readonly DeclaredLineageOrigin[];
}

export interface DeclaredRelationship {
  readonly relationshipId: string;
  readonly kind: "CONTAINS" | "FOLLOWS" | "GROUPED" | "RELATED_TO" | "CONTINUITY" | "NAVIGATION" | "INDEPENDENTLY_NAVIGABLE";
  readonly sourceElementId: string;
  readonly targetElementId: string;
  readonly lineage: readonly DeclaredLineageOrigin[];
}

export interface DeclaredAdaptationIntent {
  readonly adaptationId: string;
  readonly contextRef: string;
  readonly allowedChangeKinds: readonly ("ORDER" | "VISIBILITY" | "GROUPING" | "DENSITY" | "NAVIGATION" | "CONTENT_PRIORITY")[];
  readonly invariantRefs: readonly string[];
}

export interface DeclaredUiAuthority {
  readonly authorityType: "declared-ui-authority.v1";
  readonly authorityId: string;
  readonly authorityDigest: Digest;
  readonly promisedExperiences: readonly Readonly<{
    experienceRef: string;
    presentationRequirement: "OBSERVABLE_OR_OPERABLE" | "NO_OBSERVABLE_PRESENTATION";
  }>[];
  readonly elements: readonly DeclaredSemanticElement[];
  readonly relationships: readonly DeclaredRelationship[];
  readonly adaptationIntents: readonly DeclaredAdaptationIntent[];
  readonly presentationProfileRefs: readonly string[];
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort()
      .map((key) => [key, canonicalize((value as Record<string, unknown>)[key])]));
  }
  return value;
}

export function semanticPresentationDigest(value: object): Digest {
  const digestable = { ...(value as Record<string, unknown>) };
  delete digestable["canonicalDigest"];
  return `sha256:${createHash("sha256").update(JSON.stringify(canonicalize(digestable))).digest("hex")}`;
}

function sortStrings(values: readonly string[]): string[] {
  return [...values].sort((left, right) => left.localeCompare(right));
}

function normalizeLineage(values: readonly DeclaredLineageOrigin[]): DeclaredLineageOrigin[] {
  return [...values].sort((left, right) =>
    `${left.originType}:${left.originRef}:${left.authorityDigest}`.localeCompare(`${right.originType}:${right.originRef}:${right.authorityDigest}`));
}

function normalizeElement(element: DeclaredSemanticElement): DeclaredSemanticElement {
  const normalized = {
    elementId: element.elementId,
    semanticKind: element.semanticKind,
    semanticRole: element.semanticRole,
    informationRefs: sortStrings(element.informationRefs),
    interactionRefs: sortStrings(element.interactionRefs),
    feedbackRefs: sortStrings(element.feedbackRefs),
    stateRefs: sortStrings(element.stateRefs),
    eventRefs: sortStrings(element.eventRefs),
    accessibilityObligations: [...element.accessibilityObligations].sort((left, right) =>
      `${left.kind}:${left.obligationRef}`.localeCompare(`${right.kind}:${right.obligationRef}`)),
    lineage: normalizeLineage(element.lineage)
  };
  return element.content === undefined ? normalized : { ...normalized, content: element.content };
}

export function resolveDeclaredUiPresentation(authority: DeclaredUiAuthority) {
  const elements = [...authority.elements].map(normalizeElement)
    .sort((left, right) => left.elementId.localeCompare(right.elementId));
  const relationships = [...authority.relationships].map((relationship) => ({
    ...relationship,
    lineage: normalizeLineage(relationship.lineage)
  })).sort((left, right) => left.relationshipId.localeCompare(right.relationshipId));
  const adaptationIntents = [...authority.adaptationIntents].map((intent) => ({
    ...intent,
    allowedChangeKinds: [...intent.allowedChangeKinds].sort(),
    invariantRefs: sortStrings(intent.invariantRefs)
  })).sort((left, right) => left.adaptationId.localeCompare(right.adaptationId));

  const withoutDigest = {
    presentationType: "sda-ui-semantic-presentation.v1" as const,
    presentationId: `${authority.authorityId}:semantic-presentation`,
    sourceAuthority: {
      authorityType: authority.authorityType,
      authorityId: authority.authorityId,
      authorityDigest: authority.authorityDigest
    },
    promisedExperienceRefs: sortStrings(authority.promisedExperiences.map((item) => item.experienceRef)),
    elements,
    relationships,
    adaptationIntents,
    presentationProfileRefs: sortStrings(authority.presentationProfileRefs)
  };
  const presentation = Object.freeze({ ...withoutDigest, canonicalDigest: semanticPresentationDigest(withoutDigest) });

  const elementResults = elements.map((element) => ({
    subjectId: element.elementId,
    originCount: element.lineage.length,
    disposition: element.lineage.length > 0 ? "JUSTIFIED" as const : "UNJUSTIFIED" as const
  }));
  const relationshipResults = relationships.map((relationship) => ({
    subjectId: relationship.relationshipId,
    originCount: relationship.lineage.length,
    disposition: relationship.lineage.length > 0 ? "JUSTIFIED" as const : "UNJUSTIFIED" as const
  }));
  const elementIds = new Set(elements.map((element) => element.elementId));
  const lineageFindings: { code: "UNJUSTIFIED_PRESENTATION_ELEMENT" | "UNJUSTIFIED_PRESENTATION_RELATIONSHIP" | "UNKNOWN_RELATIONSHIP_ENDPOINT"; subjectRef: string }[] = [
    ...elementResults.filter((result) => result.disposition === "UNJUSTIFIED")
      .map((result) => ({ code: "UNJUSTIFIED_PRESENTATION_ELEMENT" as const, subjectRef: result.subjectId })),
    ...relationshipResults.filter((result) => result.disposition === "UNJUSTIFIED")
      .map((result) => ({ code: "UNJUSTIFIED_PRESENTATION_RELATIONSHIP" as const, subjectRef: result.subjectId })),
    ...relationships.filter((relationship) => !elementIds.has(relationship.sourceElementId) || !elementIds.has(relationship.targetElementId))
      .map((relationship) => ({ code: "UNKNOWN_RELATIONSHIP_ENDPOINT" as const, subjectRef: relationship.relationshipId }))
  ].sort((left, right) => `${left.code}:${left.subjectRef}`.localeCompare(`${right.code}:${right.subjectRef}`));
  const lineageEvidence = Object.freeze({
    evidenceType: "semantic-presentation-lineage-evidence.v1" as const,
    sourceAuthorityDigest: authority.authorityDigest,
    presentationDigest: presentation.canonicalDigest,
    elementResults,
    relationshipResults,
    findings: lineageFindings,
    disposition: lineageFindings.length === 0 ? "ADMITTED" as const : "REJECTED" as const
  });

  const promiseResults = [...authority.promisedExperiences].sort((left, right) => left.experienceRef.localeCompare(right.experienceRef))
    .map((promise) => ({
      experienceRef: promise.experienceRef,
      disposition: promise.presentationRequirement === "OBSERVABLE_OR_OPERABLE" && !elements.some((element) =>
        element.lineage.some((origin) => origin.originType === "PROMISED_EXPERIENCE" && origin.originRef === promise.experienceRef))
        ? "MISSING_PRESENTATION" as const
        : "SATISFIED" as const
    }));
  const closureFindings = promiseResults.filter((result) => result.disposition === "MISSING_PRESENTATION")
    .map((result) => ({ code: "MISSING_PRESENTATION_FOR_EXPERIENCE" as const, subjectRef: result.experienceRef }));
  const empty = elements.length === 0 && relationships.length === 0 && adaptationIntents.length === 0 && authority.presentationProfileRefs.length === 0;
  const closureEvidence = Object.freeze({
    evidenceType: "presentation-closure-evidence.v1" as const,
    sourceAuthorityDigest: authority.authorityDigest,
    presentationDigest: presentation.canonicalDigest,
    promiseResults,
    zeroOpinionCounts: {
      visibleElements: elements.length,
      interactions: elements.reduce((count, element) => count + element.interactionRefs.length, 0),
      stylingDecisions: 0 as const,
      implicitActions: 0 as const,
      implicitLayouts: 0 as const,
      defaultPresentationProfiles: 0 as const
    },
    findings: closureFindings,
    disposition: closureFindings.length > 0 || lineageEvidence.disposition === "REJECTED"
      ? "REJECTED" as const
      : empty ? "VALID_EMPTY_PRESENTATION" as const : "CLOSED" as const
  });

  return Object.freeze({ presentation, lineageEvidence, closureEvidence });
}
