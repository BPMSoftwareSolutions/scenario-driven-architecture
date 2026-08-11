import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { sha256Digest } from "../../../enterprise/control-plane/canonical-json.js";
import {
  digestWithoutField,
  digestCapabilityGraph,
  type CapabilityGraphEntry,
  type ConstructDeterministicRealizationPlanInput,
  type EnvironmentProfile,
  type ProviderDeclaration,
  type RealizationPlan,
  type RealizationPlanCompilationEvidence,
  type RealizationPlanFinding,
  type RealizationPlanProviderBinding,
  type RealizationTargetResolution
} from "./model.js";

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sorted(values: readonly string[]): readonly string[] {
  return [...values].sort(compareText);
}

function includesEvery(available: readonly string[], required: readonly string[]): boolean {
  const availableValues = new Set(available);
  return required.every((value) => availableValues.has(value));
}

function findingSort(left: RealizationPlanFinding, right: RealizationPlanFinding): number {
  return compareText(
    `${left.code}\u0000${left.targetId ?? ""}\u0000${left.responsibilityId ?? ""}\u0000${left.detail}`,
    `${right.code}\u0000${right.targetId ?? ""}\u0000${right.responsibilityId ?? ""}\u0000${right.detail}`
  );
}

function bindingSort(left: RealizationPlanProviderBinding, right: RealizationPlanProviderBinding): number {
  return compareText(
    `${left.scenarioId}\u0000${left.responsibilityId}\u0000${left.providerId}`,
    `${right.scenarioId}\u0000${right.responsibilityId}\u0000${right.providerId}`
  );
}

function matchingProviders(
  providers: readonly ProviderDeclaration[],
  profile: EnvironmentProfile,
  graphEntry: CapabilityGraphEntry
): readonly ProviderDeclaration[] {
  return providers.filter((provider) =>
    provider.responsibilityIds.includes(graphEntry.responsibilityId) &&
    provider.environmentProfileIds.includes(profile.profileId) &&
    profile.permittedProviderClasses.includes(provider.providerClass) &&
    includesEvery(provider.mechanics, graphEntry.requiredMechanics)
  ).sort((left, right) => compareText(left.providerId, right.providerId));
}

function validateIntegrity(input: ConstructDeterministicRealizationPlanInput): RealizationPlanFinding[] {
  const findings: RealizationPlanFinding[] = [];
  const authorities: readonly [string, object, string, string][] = [
    ["intent authority", input.intentAuthority, "authorityDigest", input.intentAuthority.authorityDigest],
    ["capability registration", input.capabilityRegistration, "registrationDigest", input.capabilityRegistration.registrationDigest],
    ["realization policy", input.realizationPolicy, "policyDigest", input.realizationPolicy.policyDigest],
    ["provider catalog", input.providerCatalog, "catalogDigest", input.providerCatalog.catalogDigest],
    ...input.environmentProfiles.map((profile): [string, object, string, string] =>
      [`environment profile '${profile.profileId}'`, profile, "profileDigest", profile.profileDigest])
  ];

  for (const [label, authority, digestField, actualDigest] of authorities) {
    const expectedDigest = digestWithoutField(authority, digestField);
    if (actualDigest !== expectedDigest) {
      findings.push({
        code: "AUTHORITY_DIGEST_MISMATCH",
        detail: `${label} digest '${actualDigest}' does not match canonical content digest '${expectedDigest}'`
      });
    }
  }

  const expectedGraphDigest = digestCapabilityGraph(input.capabilityGraph);
  if (input.capabilityGraphDigest !== expectedGraphDigest) {
    findings.push({
      code: "CAPABILITY_GRAPH_DIGEST_MISMATCH",
      detail: `capability graph digest '${input.capabilityGraphDigest}' does not match canonical graph digest '${expectedGraphDigest}'`
    });
  }

  for (const [label, digest] of [
    ["intent admission evidence", input.intentAuthority.admissionEvidenceDigest],
    ["registration admission evidence", input.capabilityRegistration.admissionEvidenceDigest],
    ["realization policy admission evidence", input.realizationPolicy.admissionEvidenceDigest],
    ["interface authority", input.interfaceAuthorityDigest],
    ["capability graph", input.capabilityGraphDigest],
    ["policy snapshot", input.policySnapshotDigest],
    ["projector", input.projectorDigest],
    ...input.capabilityRegistration.releases.map((release): [string, string] =>
      [`release '${release.releaseId}' bundle`, release.bundleDigest]),
    ...input.environmentProfiles.map((profile): [string, string] =>
      [`environment profile '${profile.profileId}' admission evidence`, profile.admissionEvidenceDigest]),
    ...input.contractDigests.map((digest, index): [string, string] => [`contract[${index}]`, digest]),
    ...input.providerCatalog.providers.map((provider): [string, string] =>
      [`provider '${provider.providerId}' implementation`, provider.implementationDigest])
  ] as readonly [string, string][]) {
    if (!DIGEST_PATTERN.test(digest)) {
      findings.push({ code: "EXTERNAL_DIGEST_INVALID", detail: `${label} digest '${digest}' is not a sha256 digest` });
    }
  }
  return findings;
}

function validateAuthorityRelationships(input: ConstructDeterministicRealizationPlanInput): RealizationPlanFinding[] {
  const findings: RealizationPlanFinding[] = [];
  const { request, intentAuthority: intent, capabilityRegistration: registration, realizationPolicy: policy } = input;

  if (request.intentId !== intent.intentId) {
    findings.push({ code: "INTENT_MISMATCH", detail: `request intent '${request.intentId}' does not match authority '${intent.intentId}'` });
  }
  if (request.registrationId !== registration.registrationId || intent.capabilityId !== registration.capabilityId) {
    findings.push({
      code: "REGISTRATION_MISMATCH",
      detail: `registration '${registration.registrationId}' does not bind request '${request.registrationId}' and capability '${intent.capabilityId}'`
    });
  }
  if (registration.state !== "REGISTERED") {
    findings.push({ code: "REGISTRATION_NOT_ELIGIBLE", detail: `registration state '${registration.state}' does not permit a new plan` });
  }
  if (!registration.releases.some((release) => release.releaseId === request.releaseId)) {
    findings.push({ code: "RELEASE_NOT_FOUND", detail: `release '${request.releaseId}' is not admitted by registration '${registration.registrationId}'` });
  }
  if (request.realizationPolicyId !== policy.policyId) {
    findings.push({ code: "POLICY_MISMATCH", detail: `request policy '${request.realizationPolicyId}' does not match authority '${policy.policyId}'` });
  }
  if (!registration.allowedRealizationPolicyIds.includes(request.realizationPolicyId)) {
    findings.push({ code: "POLICY_NOT_PERMITTED", detail: `policy '${request.realizationPolicyId}' is not permitted by registration '${registration.registrationId}'` });
  }

  const duplicateValues = (values: readonly string[]): readonly string[] => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const value of values) {
      if (seen.has(value)) duplicates.add(value);
      seen.add(value);
    }
    return [...duplicates].sort(compareText);
  };
  for (const releaseId of duplicateValues(registration.releases.map((release) => release.releaseId))) {
    findings.push({ code: "DUPLICATE_RELEASE", detail: `release '${releaseId}' is declared more than once` });
  }
  for (const profileId of duplicateValues(input.environmentProfiles.map((profile) => profile.profileId))) {
    findings.push({ code: "DUPLICATE_ENVIRONMENT_PROFILE", detail: `environment profile '${profileId}' is declared more than once` });
  }
  for (const providerId of duplicateValues(input.providerCatalog.providers.map((provider) => provider.providerId))) {
    findings.push({ code: "DUPLICATE_PROVIDER", detail: `provider '${providerId}' is declared more than once` });
  }
  for (const entryId of duplicateValues(input.capabilityGraph.map((entry) => `${entry.scenarioId}/${entry.responsibilityId}`))) {
    findings.push({ code: "DUPLICATE_GRAPH_ENTRY", detail: `capability graph entry '${entryId}' is declared more than once` });
  }

  const requiredScenarios = new Set(intent.requiredScenarioIds);
  const requiredObligations = new Set(intent.requiredObligationIds);
  const requiredExperiences = new Set(intent.requiredExperienceIds);
  for (const entry of input.capabilityGraph) {
    if (!requiredScenarios.has(entry.scenarioId) ||
        !requiredObligations.has(entry.obligationId) ||
        !requiredExperiences.has(entry.experienceId)) {
      findings.push({
        code: "CAPABILITY_GRAPH_MISMATCH",
        responsibilityId: entry.responsibilityId,
        detail: `graph entry '${entry.scenarioId}' is not fully required by intent '${intent.intentId}'`
      });
    }
  }
  for (const scenarioId of [...requiredScenarios].sort(compareText)) {
    if (!input.capabilityGraph.some((entry) => entry.scenarioId === scenarioId)) {
      findings.push({ code: "CAPABILITY_GRAPH_MISMATCH", detail: `required scenario '${scenarioId}' is absent from the capability graph` });
    }
  }
  for (const obligationId of [...requiredObligations].sort(compareText)) {
    if (!input.capabilityGraph.some((entry) => entry.obligationId === obligationId)) {
      findings.push({ code: "CAPABILITY_GRAPH_MISMATCH", detail: `required obligation '${obligationId}' is absent from the capability graph` });
    }
  }
  for (const experienceId of [...requiredExperiences].sort(compareText)) {
    if (!input.capabilityGraph.some((entry) => entry.experienceId === experienceId)) {
      findings.push({ code: "CAPABILITY_GRAPH_MISMATCH", detail: `required experience '${experienceId}' is absent from the capability graph` });
    }
  }

  return findings;
}

function resolveTargets(
  input: ConstructDeterministicRealizationPlanInput,
  findings: RealizationPlanFinding[]
): readonly RealizationTargetResolution[] {
  const profileById = new Map(input.environmentProfiles.map((profile) => [profile.profileId, profile]));
  const seenTargets = new Set<string>();
  const resolutions: RealizationTargetResolution[] = [];

  for (const target of [...input.request.targets].sort((left, right) => compareText(left.targetId, right.targetId))) {
    if (seenTargets.has(target.targetId)) {
      findings.push({ code: "DUPLICATE_TARGET", targetId: target.targetId, detail: `target '${target.targetId}' occurs more than once` });
      continue;
    }
    seenTargets.add(target.targetId);

    const profile = profileById.get(target.environmentProfileId);
    if (!profile) {
      findings.push({
        code: "ENVIRONMENT_PROFILE_NOT_FOUND",
        targetId: target.targetId,
        detail: `environment profile '${target.environmentProfileId}' is not present in the admitted input`
      });
      continue;
    }
    if (!input.capabilityRegistration.allowedEnvironmentProfileIds.includes(profile.profileId)) {
      findings.push({
        code: "ENVIRONMENT_PROFILE_NOT_PERMITTED",
        targetId: target.targetId,
        detail: `environment profile '${profile.profileId}' is not permitted by registration '${input.capabilityRegistration.registrationId}'`
      });
      continue;
    }

    const bindings: RealizationPlanProviderBinding[] = [];
    for (const entry of input.capabilityGraph) {
      if (!includesEvery(profile.supportedMechanics, entry.requiredMechanics)) {
        findings.push({
          code: "PROFILE_MECHANIC_UNSUPPORTED",
          targetId: target.targetId,
          responsibilityId: entry.responsibilityId,
          detail: `profile '${profile.profileId}' does not support mechanics: ${sorted(entry.requiredMechanics).join(", ")}`
        });
        continue;
      }

      const candidates = matchingProviders(input.providerCatalog.providers, profile, entry);
      if (candidates.length === 0) {
        findings.push({
          code: "PROVIDER_NOT_FOUND",
          targetId: target.targetId,
          responsibilityId: entry.responsibilityId,
          detail: `no admitted provider satisfies profile '${profile.profileId}' and required mechanics`
        });
        continue;
      }
      if (candidates.length > 1) {
        findings.push({
          code: "PROVIDER_AMBIGUOUS",
          targetId: target.targetId,
          responsibilityId: entry.responsibilityId,
          detail: `multiple admitted providers satisfy the requirement: ${candidates.map((candidate) => candidate.providerId).join(", ")}`
        });
        continue;
      }

      const provider = candidates[0];
      if (!provider) continue;
      bindings.push({
        scenarioId: entry.scenarioId,
        responsibilityId: entry.responsibilityId,
        obligationId: entry.obligationId,
        experienceId: entry.experienceId,
        requiredMechanics: sorted(entry.requiredMechanics),
        providerId: provider.providerId,
        providerClass: provider.providerClass,
        implementationDigest: provider.implementationDigest
      });
    }

    resolutions.push({
      targetResolutionType: "sda-realization-target-resolution.v1",
      targetId: target.targetId,
      environmentProfileId: profile.profileId,
      environmentProfileDigest: profile.profileDigest,
      providerBindings: bindings.sort(bindingSort)
    });
  }

  return resolutions;
}

export class ConstructDeterministicRealizationPlanProvider implements ResponsibilityProvider<
  ConstructDeterministicRealizationPlanInput,
  RealizationPlanCompilationEvidence
> {
  readonly responsibilityId = "resolve-admitted-authority-into-target-plans";

  async execute(input: ConstructDeterministicRealizationPlanInput): Promise<RealizationPlanCompilationEvidence> {
    const findings = [
      ...validateIntegrity(input),
      ...validateAuthorityRelationships(input)
    ];
    const targetResolutions = resolveTargets(input, findings);

    if (findings.length > 0) {
      return {
        evidenceType: "sda-realization-plan-compilation-evidence.v1",
        disposition: "BLOCKED",
        findings: findings.sort(findingSort)
      };
    }

    const release = input.capabilityRegistration.releases.find((candidate) => candidate.releaseId === input.request.releaseId);
    if (!release) {
      throw new Error("Release resolution invariant failed after admission.");
    }

    const planWithoutDigest: Omit<RealizationPlan, "planDigest"> = {
      planType: "sda-realization-plan.v1",
      planId: input.request.planId,
      intent: {
        intentId: input.intentAuthority.intentId,
        version: input.intentAuthority.version,
        authorityDigest: input.intentAuthority.authorityDigest
      },
      capabilityRegistration: {
        registrationId: input.capabilityRegistration.registrationId,
        registrationDigest: input.capabilityRegistration.registrationDigest
      },
      capabilityRelease: {
        capabilityId: input.capabilityRegistration.capabilityId,
        releaseId: release.releaseId,
        bundleDigest: release.bundleDigest
      },
      realizationPolicy: {
        policyId: input.realizationPolicy.policyId,
        version: input.realizationPolicy.version,
        policyDigest: input.realizationPolicy.policyDigest
      },
      interfaceAuthorityDigest: input.interfaceAuthorityDigest,
      contractDigests: sorted(input.contractDigests),
      capabilityGraphDigest: input.capabilityGraphDigest,
      policySnapshotDigest: input.policySnapshotDigest,
      providerCatalogId: input.providerCatalog.catalogId,
      providerCatalogDigest: input.providerCatalog.catalogDigest,
      projectorDigest: input.projectorDigest,
      targetResolutions,
      provenance: {
        compilerId: "typescript-deterministic-realization-plan-provider.v1",
        canonicalization: "RFC8785",
        digestAlgorithm: "sha256"
      }
    };

    return {
      evidenceType: "sda-realization-plan-compilation-evidence.v1",
      disposition: "PLANNED",
      findings: [],
      plan: {
        ...planWithoutDigest,
        planDigest: sha256Digest(planWithoutDigest)
      }
    };
  }
}
