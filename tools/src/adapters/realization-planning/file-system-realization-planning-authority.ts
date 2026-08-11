import type { SchemaAdmissionPort } from "../../ports/conformance/schema-admission.js";
import type {
  CapabilityRegistration,
  EnvironmentProfile,
  IntentAuthority,
  ProviderCatalogSnapshot,
  RealizationPolicy
} from "../../capabilities/realization-planning/construct-deterministic-realization-plan/model.js";
import {
  digestCapabilityGraph,
  digestWithoutField
} from "../../capabilities/realization-planning/construct-deterministic-realization-plan/model.js";
import type {
  CapabilityGraphAuthority,
  RealizationPlanningRegistries,
  RealizationPlanningSnapshot
} from "../../capabilities/realization-planning/resolve-registered-realization-plan/model.js";
import {
  digestAdapterProfile,
  type RealizationPolicyDecisionProfile,
  type RealizationProjectorProfile
} from "../../model/realization-planning-adapter-profile.js";
import type { ImmutableAuthorityRegistry } from "../../ports/realization-planning/immutable-authority-registry.js";
import {
  FileSystemImmutableAuthorityRegistry,
  type FileAuthorityKind
} from "./file-system-immutable-authority-registry.js";

export interface FileSystemRealizationPlanningAuthority {
  readonly registries: RealizationPlanningRegistries;
  readonly policyDecisionProfiles: ImmutableAuthorityRegistry<RealizationPolicyDecisionProfile>;
  readonly projectorProfiles: ImmutableAuthorityRegistry<RealizationProjectorProfile>;
  readonly manifestDigest: string;
}

export function loadFileSystemRealizationPlanningAuthority(options: {
  readonly registryRoot: string;
  readonly manifestRef: string;
  readonly schemaAdmission: SchemaAdmissionPort;
}): FileSystemRealizationPlanningAuthority {
  const create = <TValue>(
    authorityKind: FileAuthorityKind,
    verifyAuthority: (value: TValue, digest: string, authorityId: string) => boolean
  ): FileSystemImmutableAuthorityRegistry<TValue> => new FileSystemImmutableAuthorityRegistry({
    ...options,
    authorityKind,
    verifyAuthority
  });

  const intents = create<IntentAuthority>("INTENT", (value, digest, authorityId) =>
    value.intentId === authorityId && value.authorityDigest === digest && digestWithoutField(value, "authorityDigest") === digest);
  const registrations = create<CapabilityRegistration>("CAPABILITY_REGISTRATION", (value, digest, authorityId) =>
    value.registrationId === authorityId && value.registrationDigest === digest && digestWithoutField(value, "registrationDigest") === digest);
  const policies = create<RealizationPolicy>("REALIZATION_POLICY", (value, digest, authorityId) =>
    value.policyId === authorityId && value.policyDigest === digest && digestWithoutField(value, "policyDigest") === digest);
  const environmentProfiles = create<EnvironmentProfile>("ENVIRONMENT_PROFILE", (value, digest, authorityId) =>
    value.profileId === authorityId && value.profileDigest === digest && digestWithoutField(value, "profileDigest") === digest);
  const capabilityGraphs = create<CapabilityGraphAuthority>("CAPABILITY_GRAPH", (value, digest, authorityId) =>
    value.capabilityId === authorityId && value.graphDigest === digest && digestCapabilityGraph(value.entries) === digest);
  const providerCatalogs = create<ProviderCatalogSnapshot>("PROVIDER_CATALOG", (value, digest, authorityId) =>
    value.catalogId === authorityId && value.catalogDigest === digest && digestWithoutField(value, "catalogDigest") === digest);
  const planningSnapshots = create<RealizationPlanningSnapshot>("PLANNING_SNAPSHOT", (value, digest, authorityId) =>
    value.snapshotId === authorityId && value.snapshotDigest === digest && digestWithoutField(value, "snapshotDigest") === digest);
  const policyDecisionProfiles = create<RealizationPolicyDecisionProfile>("POLICY_DECISION_PROFILE", (value, digest, authorityId) =>
    value.profileId === authorityId && value.profileDigest === digest && digestAdapterProfile(value) === digest);
  const projectorProfiles = create<RealizationProjectorProfile>("PROJECTOR_PROFILE", (value, digest, authorityId) =>
    value.profileId === authorityId && value.profileDigest === digest && digestAdapterProfile(value) === digest);

  const all = [
    intents,
    registrations,
    policies,
    environmentProfiles,
    capabilityGraphs,
    providerCatalogs,
    planningSnapshots,
    policyDecisionProfiles,
    projectorProfiles
  ];
  if (!all.every((registry) => registry.manifestDigest === intents.manifestDigest)) {
    throw new Error("Filesystem authority registries did not load one coherent manifest snapshot.");
  }
  return {
    registries: {
      intents,
      registrations,
      policies,
      environmentProfiles,
      capabilityGraphs,
      providerCatalogs,
      planningSnapshots
    },
    policyDecisionProfiles,
    projectorProfiles,
    manifestDigest: intents.manifestDigest
  };
}
