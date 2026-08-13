import { createHash } from "node:crypto";
import {
  declaredUiAuthorityDigest,
  executeDeclaredUiPresentationResolution,
  type DeclaredUiAuthority
} from "./declared-ui-presentation-resolver.js";
import {
  compileSemanticPresentation,
  type CanonicalSemanticPresentation,
  type SemanticPresentationCompilerAuthority
} from "./semantic-presentation-compiler.js";

type Digest = `sha256:${string}`;
type JsonRecord = Record<string, unknown>;
type LegacySourceType = "consumer-ui-authority.v1" | "sda-ui-presentation-ir.v2" | "UNKNOWN";
type TargetKind = "PROMISED_EXPERIENCE" | "ELEMENT" | "RELATIONSHIP" | "ADAPTATION" | "PRESENTATION_PROFILE";
type FactClass = "SEMANTIC" | "PHYSICAL_PRESENTATION" | "VISUAL_PRESENTATION" | "TARGET_RECIPE";

export interface LegacyOriginManifest {
  readonly manifestType: "legacy-ui-semantic-origin-manifest.v1";
  readonly manifestId: string;
  readonly sourceType: Exclude<LegacySourceType, "UNKNOWN">;
  readonly sourceDigest: Digest;
  readonly declaredAuthorityDigest: Digest;
  readonly factMappings: readonly Readonly<{ sourcePath: string; targetKind: TargetKind; targetRef: string }>[];
  readonly manifestDigest: Digest;
}

interface CandidateFact {
  readonly sourcePath: string;
  readonly candidateKind: TargetKind;
  readonly valueDigest: Digest;
}

interface PreservedFact {
  readonly sourcePath: string;
  readonly factClass: Exclude<FactClass, "SEMANTIC">;
  readonly valueDigest: Digest;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const record = value as JsonRecord;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalize(record[key])]));
  }
  return value;
}

function digest(value: unknown): Digest {
  return `sha256:${createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex")}`;
}

function digestWithoutField(value: object, field: string): Digest {
  const digestable = { ...(value as JsonRecord) };
  delete digestable[field];
  return digest(digestable);
}

export function legacySourceDigest(value: object): Digest {
  return digest(value);
}

export function legacyOriginManifestDigest(value: object): Digest {
  return digestWithoutField(value, "manifestDigest");
}

export function legacyRepairWorkbenchDigest(value: object): Digest {
  return digestWithoutField(value, "canonicalDigest");
}

function record(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined;
}

function array(value: unknown): readonly JsonRecord[] {
  return Array.isArray(value) ? value.filter((item) => record(item) !== undefined) as JsonRecord[] : [];
}

function sourceType(source: JsonRecord): LegacySourceType {
  if (source.uiAuthorityType === "consumer-ui-authority.v1") return "consumer-ui-authority.v1";
  if (source.presentationIrType === "sda-ui-presentation-ir.v2") return "sda-ui-presentation-ir.v2";
  return "UNKNOWN";
}

function semanticCandidates(source: JsonRecord, type: LegacySourceType): CandidateFact[] {
  if (type === "UNKNOWN") return [];
  const v1 = type === "consumer-ui-authority.v1";
  const interactionPath = v1 ? "/interactionAuthority" : "/application/interaction";
  const experiencePath = v1 ? "/experienceAuthority" : "/application/experience";
  const presentationPath = v1 ? "/presentationProfile" : "/application/presentation";
  const application = v1 ? source : record(source.application) ?? {};
  const interaction = record(v1 ? source.interactionAuthority : application.interaction) ?? {};
  const experience = record(v1 ? source.experienceAuthority : application.experience) ?? {};
  const presentation = record(v1 ? source.presentationProfile : application.presentation) ?? {};
  const candidates: CandidateFact[] = [];
  array(experience.conditions).forEach((item, index) => candidates.push({
    sourcePath: `${experiencePath}/conditions/${index}`,
    candidateKind: "PROMISED_EXPERIENCE",
    valueDigest: digest(item)
  }));
  for (const collection of ["information", "inputs", "actions", "collections", "feedback", "navigation"] as const) {
    array(interaction[collection]).forEach((item, index) => candidates.push({
      sourcePath: `${interactionPath}/${collection}/${index}`,
      candidateKind: "ELEMENT",
      valueDigest: digest(item)
    }));
  }
  array(interaction.views).forEach((view, viewIndex) => {
    const members = array(view.members);
    members.forEach((item, memberIndex) => candidates.push({
      sourcePath: `${interactionPath}/views/${viewIndex}/members/${memberIndex}`,
      candidateKind: "ELEMENT",
      valueDigest: digest(item)
    }));
  });
  if (typeof presentation.profileId === "string") candidates.push({
    sourcePath: `${presentationPath}/profileId`,
    candidateKind: "PRESENTATION_PROFILE",
    valueDigest: digest(presentation.profileId)
  });
  return candidates.sort((left, right) => left.sourcePath.localeCompare(right.sourcePath));
}

function escapePath(value: string): string {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}

function presentationFacts(source: JsonRecord, type: LegacySourceType): PreservedFact[] {
  if (type === "UNKNOWN") return [];
  const v1 = type === "consumer-ui-authority.v1";
  const application = v1 ? source : record(source.application) ?? {};
  const presentation = record(v1 ? source.presentationProfile : application.presentation);
  if (!presentation) return [];
  const rootPath = v1 ? "/presentationProfile" : "/application/presentation";
  const facts: PreservedFact[] = [];
  function visit(value: unknown, path: string): void {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}/${index}`));
      return;
    }
    const object = record(value);
    if (object) {
      Object.keys(object).sort().forEach((key) => {
        if (path === rootPath && key === "profileId") return;
        visit(object[key], `${path}/${escapePath(key)}`);
      });
      return;
    }
    const factClass = path.includes("/tokens/") ? "VISUAL_PRESENTATION" as const
      : path.includes("/intent/") ? "TARGET_RECIPE" as const
        : "PHYSICAL_PRESENTATION" as const;
    facts.push({ sourcePath: path, factClass, valueDigest: digest(value) });
  }
  visit(presentation, rootPath);
  return facts.sort((left, right) => left.sourcePath.localeCompare(right.sourcePath));
}

export function inspectLegacyUiFacts(source: JsonRecord) {
  const type = sourceType(source);
  const sourceDigestValue = legacySourceDigest(source);
  return Object.freeze({
    sourceType: type,
    sourceDigest: sourceDigestValue,
    semanticCandidates: semanticCandidates(source, type),
    preservedLegacyFacts: presentationFacts(source, type)
  });
}

function targetExists(authority: DeclaredUiAuthority, mapping: LegacyOriginManifest["factMappings"][number]): boolean {
  if (mapping.targetKind === "PROMISED_EXPERIENCE") {
    return authority.promisedExperiences.some((item) => item.experienceRef === mapping.targetRef);
  }
  if (mapping.targetKind === "ELEMENT") return authority.elements.some((item) => item.elementId === mapping.targetRef);
  if (mapping.targetKind === "RELATIONSHIP") return authority.relationships.some((item) => item.relationshipId === mapping.targetRef);
  if (mapping.targetKind === "ADAPTATION") return authority.adaptationIntents.some((item) => item.adaptationId === mapping.targetRef);
  return authority.presentationProfileRefs.includes(mapping.targetRef);
}

function workbench(type: LegacySourceType, sourceDigestValue: Digest, unresolved: readonly CandidateFact[], preserved: readonly PreservedFact[]) {
  const withoutDigest = {
    workbenchType: "legacy-ui-repair-workbench.v1" as const,
    sourceType: type,
    sourceDigest: sourceDigestValue,
    unresolvedFacts: unresolved.map((item) => ({
      sourcePath: item.sourcePath,
      candidateKind: item.candidateKind,
      reason: "SEMANTIC_ORIGIN_REQUIRES_EXPLICIT_MAPPING" as const
    })),
    preservedLegacyFacts: preserved,
    requiredRepairArtifactType: "legacy-ui-semantic-origin-manifest.v1" as const
  };
  return Object.freeze({ ...withoutDigest, canonicalDigest: legacyRepairWorkbenchDigest(withoutDigest) });
}

export function importLegacyUiPresentation(
  source: JsonRecord,
  repair?: Readonly<{ manifest: LegacyOriginManifest; declaredAuthority: DeclaredUiAuthority }>,
  compilerAuthority?: SemanticPresentationCompilerAuthority
) {
  const type = sourceType(source);
  const sourceDigestValue = legacySourceDigest(source);
  const candidates = semanticCandidates(source, type);
  const preserved = presentationFacts(source, type);
  const findings: { code: string; subjectRef: string }[] = [];
  const evidenceBase = {
    evidenceType: "legacy-ui-compatibility-evidence.v1" as const,
    sourceType: type,
    sourceDigest: sourceDigestValue
  };
  if (type === "UNKNOWN") findings.push({ code: "UNSUPPORTED_LEGACY_SOURCE", subjectRef: "legacy-source" });

  if (!repair && findings.length === 0) {
    const resultWorkbench = workbench(type, sourceDigestValue, candidates, preserved);
    return Object.freeze({
      evidence: Object.freeze({
        ...evidenceBase,
        originManifestDigest: null,
        declaredAuthorityDigest: null,
        semanticPresentationDigest: null,
        successorIrDigest: null,
        factResults: [
          ...candidates.map((item) => ({ sourcePath: item.sourcePath, factClass: "SEMANTIC" as const, valueDigest: item.valueDigest, targetRef: null, disposition: "UNRESOLVED" as const })),
          ...preserved.map((item) => ({ sourcePath: item.sourcePath, factClass: item.factClass, valueDigest: item.valueDigest, targetRef: null, disposition: "PRESERVED_AS_LEGACY_FACT" as const }))
        ],
        findings: candidates.map((item) => ({ code: "UNMAPPED_SEMANTIC_FACT", subjectRef: item.sourcePath })),
        disposition: "SEMANTIC_ORIGIN_UNRESOLVED" as const
      }),
      workbench: resultWorkbench
    });
  }

  if (!repair) {
    const resultWorkbench = workbench(type, sourceDigestValue, [], preserved);
    return Object.freeze({
      evidence: Object.freeze({
        ...evidenceBase,
        originManifestDigest: null,
        declaredAuthorityDigest: null,
        semanticPresentationDigest: null,
        successorIrDigest: null,
        factResults: preserved.map((item) => ({ sourcePath: item.sourcePath, factClass: item.factClass, valueDigest: item.valueDigest, targetRef: null, disposition: "PRESERVED_AS_LEGACY_FACT" as const })),
        findings,
        disposition: "INCOMPATIBLE" as const
      }),
      workbench: resultWorkbench
    });
  }

  const { manifest, declaredAuthority } = repair;
  if (manifest.sourceType !== type || manifest.sourceDigest !== sourceDigestValue) {
    findings.push({ code: "LEGACY_SOURCE_DIGEST_MISMATCH", subjectRef: manifest.manifestId });
  }
  if (legacyOriginManifestDigest(manifest) !== manifest.manifestDigest) {
    findings.push({ code: "ORIGIN_MANIFEST_DIGEST_MISMATCH", subjectRef: manifest.manifestId });
  }
  if (declaredUiAuthorityDigest(declaredAuthority) !== declaredAuthority.authorityDigest || manifest.declaredAuthorityDigest !== declaredAuthority.authorityDigest) {
    findings.push({ code: "DECLARED_AUTHORITY_DIGEST_MISMATCH", subjectRef: declaredAuthority.authorityId });
  }
  const candidatesByPath = new Map(candidates.map((item) => [item.sourcePath, item]));
  const mappingsByPath = new Map(manifest.factMappings.map((item) => [item.sourcePath, item]));
  const mappingCounts = new Map<string, number>();
  for (const mapping of manifest.factMappings) mappingCounts.set(mapping.sourcePath, (mappingCounts.get(mapping.sourcePath) ?? 0) + 1);
  for (const [mappingPath, count] of mappingCounts) {
    if (count > 1) findings.push({ code: "DUPLICATE_FACT_MAPPING", subjectRef: mappingPath });
  }
  for (const mapping of manifest.factMappings) {
    const candidate = candidatesByPath.get(mapping.sourcePath);
    if (!candidate || candidate.candidateKind !== mapping.targetKind) {
      findings.push({ code: "UNKNOWN_LEGACY_FACT_PATH", subjectRef: mapping.sourcePath });
    } else if (!targetExists(declaredAuthority, mapping)) {
      findings.push({ code: "UNKNOWN_DECLARED_TARGET", subjectRef: mapping.targetRef });
    }
  }
  const unresolved = candidates.filter((candidate) => !mappingsByPath.has(candidate.sourcePath));
  findings.push(...unresolved.map((item) => ({ code: "UNMAPPED_SEMANTIC_FACT", subjectRef: item.sourcePath })));
  findings.sort((left, right) => `${left.code}:${left.subjectRef}`.localeCompare(`${right.code}:${right.subjectRef}`));
  if (findings.length > 0) {
    return Object.freeze({
      evidence: Object.freeze({
        ...evidenceBase,
        originManifestDigest: manifest.manifestDigest,
        declaredAuthorityDigest: declaredAuthority.authorityDigest,
        semanticPresentationDigest: null,
        successorIrDigest: null,
        factResults: [
          ...candidates.map((item) => ({ sourcePath: item.sourcePath, factClass: "SEMANTIC" as const, valueDigest: item.valueDigest, targetRef: mappingsByPath.get(item.sourcePath)?.targetRef ?? null, disposition: mappingsByPath.has(item.sourcePath) ? "REJECTED" as const : "UNRESOLVED" as const })),
          ...preserved.map((item) => ({ sourcePath: item.sourcePath, factClass: item.factClass, valueDigest: item.valueDigest, targetRef: null, disposition: "PRESERVED_AS_LEGACY_FACT" as const }))
        ],
        findings,
        disposition: findings.some((item) => item.code === "UNMAPPED_SEMANTIC_FACT") ? "SEMANTIC_ORIGIN_UNRESOLVED" as const : "INCOMPATIBLE" as const
      }),
      workbench: workbench(type, sourceDigestValue, unresolved, preserved)
    });
  }

  const resolution = executeDeclaredUiPresentationResolution(declaredAuthority);
  if (!("presentation" in resolution)) {
    findings.push({ code: "DECLARED_AUTHORITY_REJECTED", subjectRef: declaredAuthority.authorityId });
  }
  const presentation = "presentation" in resolution ? resolution.presentation as CanonicalSemanticPresentation : undefined;
  const compilation = presentation && compilerAuthority ? compileSemanticPresentation(presentation, compilerAuthority) : undefined;
  if (compilation && !("ir" in compilation)) {
    findings.push({ code: "SUCCESSOR_COMPILATION_REJECTED", subjectRef: presentation!.presentationId });
  }
  const ir = compilation && "ir" in compilation ? compilation.ir : undefined;
  const admitted = findings.length === 0 && presentation !== undefined;
  return Object.freeze({
    evidence: Object.freeze({
      ...evidenceBase,
      originManifestDigest: manifest.manifestDigest,
      declaredAuthorityDigest: declaredAuthority.authorityDigest,
      semanticPresentationDigest: admitted ? presentation!.canonicalDigest : null,
      successorIrDigest: admitted && ir ? ir.canonicalDigest : null,
      factResults: [
        ...candidates.map((item) => ({ sourcePath: item.sourcePath, factClass: "SEMANTIC" as const, valueDigest: item.valueDigest, targetRef: mappingsByPath.get(item.sourcePath)!.targetRef, disposition: admitted ? "CONVERTED" as const : "REJECTED" as const })),
        ...preserved.map((item) => ({ sourcePath: item.sourcePath, factClass: item.factClass, valueDigest: item.valueDigest, targetRef: null, disposition: "PRESERVED_AS_LEGACY_FACT" as const }))
      ],
      findings,
      disposition: admitted ? preserved.length === 0 ? "LOSSLESS" as const : "ADMITTED_WITH_LEGACY_PRESENTATION_FACTS" as const : "INCOMPATIBLE" as const
    }),
    ...(presentation ? { presentation } : {}),
    ...(ir ? { ir, compilationEvidence: compilation!.evidence } : {})
  });
}
