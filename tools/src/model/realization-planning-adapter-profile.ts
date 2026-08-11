import { sha256Digest } from "../enterprise/control-plane/canonical-json.js";
import type {
  EnvironmentProfile,
  RealizationPolicy
} from "../capabilities/realization-planning/construct-deterministic-realization-plan/model.js";

export interface RealizationPolicyDecisionProfile {
  readonly profileType: "sda-realization-policy-decision-profile.v1";
  readonly profileId: string;
  readonly version: string;
  readonly evaluatorId: string;
  readonly rulesAuthorityDigest: string;
  readonly supportedActivationModes: readonly RealizationPolicy["activation"]["mode"][];
  readonly supportedIdleDispositions: readonly RealizationPolicy["retention"]["idleDisposition"][];
  readonly maximumMinimumWarmInstances: number;
  readonly requireScaleToZero: boolean;
  readonly supportedRehydrationModes: readonly RealizationPolicy["rehydration"]["mode"][];
  readonly supportedPlacementModes: readonly RealizationPolicy["placement"]["mode"][];
  readonly supportedEnvironmentClasses: readonly EnvironmentProfile["environmentClass"][];
  readonly profileDigest: string;
}

export interface RealizationProjectorProfile {
  readonly profileType: "sda-realization-projector-profile.v1";
  readonly profileId: string;
  readonly version: string;
  readonly projectorId: string;
  readonly projectionAuthorityDigest: string;
  readonly actionType: "PROJECT_PROVIDER_ARTIFACT";
  readonly artifactMediaType: "application/vnd.scenario-driven.realization-provider+json";
  readonly artifactNaming: "TARGET_RESPONSIBILITY";
  readonly profileDigest: string;
}

export function digestAdapterProfile(profile: object): string {
  const digestable = { ...(profile as Record<string, unknown>) };
  delete digestable["profileDigest"];
  return sha256Digest(digestable);
}

export function cloneFrozenProfile<TValue>(value: TValue): TValue {
  const cloned = structuredClone(value);
  const freeze = (candidate: unknown): void => {
    if (!candidate || typeof candidate !== "object" || Object.isFrozen(candidate)) return;
    for (const member of Object.values(candidate as Record<string, unknown>)) freeze(member);
    Object.freeze(candidate);
  };
  freeze(cloned);
  return cloned;
}
