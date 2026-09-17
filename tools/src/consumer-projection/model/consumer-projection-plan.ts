import type {
  ConsumerCrossApplyProofProfile,
  ConsumerProjectionTarget,
  JsonRecord
} from "./consumer-workspace-facts.js";
import type { PlatformResponsibilityResolution } from "./platform-responsibility-resolution.js";
import type { ConsumerExecutionEmbodimentPlan } from "./consumer-execution-embodiment-plan.js";

export interface ConsumerProjectionPlanFile {
  readonly relativePath: string;
  readonly content: string;
  readonly digest: string;
  readonly sourcePointers: readonly string[];
  readonly target: ConsumerProjectionTarget | "shared";
}

export type ConsumerDatabaseArtifactDisposition = "ROLLBACK" | "COMMIT";

export interface ConsumerDatabaseArtifactBody {
  readonly relativePath: string;
  readonly projectionTarget: ConsumerProjectionTarget | "shared";
  readonly digest: string;
  readonly byteLength: number;
}

// The generation list published with the projection manifest. It is the
// installed form of the model precedent: content objects addressed by sha256,
// appearance rows keyed by capability + generation + projection target +
// relative path, under one estate-snapshot generation. `manifestDigest` is the
// sha256 of the manifest entries of `bodies` reduced to path +
// executableOrigin + sha256 + digest (artifact and provenance pointers
// excluded), and generation is sha256 of
// 'projected-body-generation.v1|<capabilityId>|<manifestDigest hex>', so the
// generation is a pure function of the projected body set.
export interface ConsumerDatabaseArtifact {
  readonly artifactType: "projected-bodies-database-artifact.v1";
  readonly artifactPath: string;
  readonly artifactDigest: string;
  readonly capabilityId: string;
  readonly generationKey: "projected-body-generation.v1";
  readonly generation: string;
  readonly manifestDigest: string;
  readonly disposition: ConsumerDatabaseArtifactDisposition;
  readonly bodies: readonly ConsumerDatabaseArtifactBody[];
}

export interface ConsumerDatabaseArtifactOptions {
  readonly disposition?: ConsumerDatabaseArtifactDisposition;
  readonly relativePath?: string;
}

export interface ConsumerProjectionPlan {
  readonly planType: "consumer-projection-plan.v1";
  readonly workspaceRoot: string;
  readonly outputDirectory: "projected";
  readonly targets: readonly ConsumerProjectionTarget[];
  readonly preserveUntargeted: boolean;
  readonly proofProfile?: ConsumerCrossApplyProofProfile;
  readonly authorityRefs: readonly string[];
  readonly admittedPlatformCapabilityIds: readonly string[];
  readonly files: readonly ConsumerProjectionPlanFile[];
  readonly databaseArtifact?: ConsumerDatabaseArtifact;
}

export interface ConsumerProjectionPlanEvidence {
  readonly evidenceType: "consumer-projection-plan-evidence.v1";
  readonly plan: ConsumerProjectionPlan;
  readonly scenarios: readonly JsonRecord[];
  readonly transitions: readonly JsonRecord[];
  readonly capability: JsonRecord;
  readonly query: JsonRecord;
  readonly queries: Readonly<Record<ConsumerProjectionTarget, JsonRecord>>;
  readonly mechanicResolution: PlatformResponsibilityResolution;
  readonly mechanicResolutions: Readonly<Record<ConsumerProjectionTarget, PlatformResponsibilityResolution>>;
  readonly expectedTelemetry: JsonRecord;
  readonly executionPlans: Readonly<Partial<Record<ConsumerProjectionTarget, ConsumerExecutionEmbodimentPlan>>>;
}

export interface ConsumerPublicationEvidence {
  readonly evidenceType: "consumer-capability-publication-evidence.v1";
  readonly outputDirectory: string;
  readonly publishedFiles: readonly { readonly relativePath: string; readonly digest: string }[];
  readonly preservedTargets: readonly string[];
  readonly disposition: "PUBLISHED";
  readonly databaseArtifact?: ConsumerDatabaseArtifact;
}
