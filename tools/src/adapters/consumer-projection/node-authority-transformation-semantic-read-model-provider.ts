import path from "node:path";
import { pathToFileURL } from "node:url";
import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";
import type {
  ConsumerSemanticReadModelAuthorityAdmissionRequest,
  ConsumerSemanticReadModelProvider,
  ConsumerSemanticReadModelRequest,
  ConsumerSemanticReadModelResolution
} from "../../ports/consumer-projection/consumer-semantic-read-model-provider.js";
import type {
  ConsumerSourceObservationAdmission,
  ConsumerSourceObservationProvider
} from "../../ports/consumer-projection/consumer-source-observation-provider.js";

interface TransformationPlatformModule {
  readonly platformMechanics: {
    evaluateTransformation(expression: JsonRecord, scope: Readonly<Record<string, unknown>>): unknown;
  };
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requiresSourceObservations(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(requiresSourceObservations);
  if (!isRecord(value)) return false;
  if (
    value.op === "path" &&
    (value.from === "root" || value.from === "input") &&
    typeof value.path === "string" &&
    (value.path === "observations" || value.path.startsWith("observations."))
  ) {
    return true;
  }
  return Object.values(value).some(requiresSourceObservations);
}

function admittedTransformation(
  request: ConsumerSemanticReadModelAuthorityAdmissionRequest
): JsonRecord & { readonly expression: JsonRecord } {
  const transformations = Array.isArray(request.authority.transformations)
    ? request.authority.transformations
    : [];
  const transformation = transformations.find((candidate) =>
    isRecord(candidate) && candidate.id === request.recipeId
  );
  if (!isRecord(transformation)) {
    throw new Error(`SEMANTIC_READ_MODEL_RECIPE_NOT_FOUND: '${request.recipeId}'`);
  }
  if (!isRecord(transformation.expression)) {
    throw new Error(`SEMANTIC_READ_MODEL_EXPRESSION_MISSING: '${request.recipeId}'`);
  }
  return transformation as JsonRecord & { readonly expression: JsonRecord };
}

export class NodeAuthorityTransformationSemanticReadModelProvider implements ConsumerSemanticReadModelProvider {
  readonly providerId = "sda-node-authority-transformation-semantic-read-model.v1";
  readonly authorityTypes = Object.freeze(["semantic-transformation-authority.v1"]);
  private platformModule?: Promise<TransformationPlatformModule>;
  private readonly sourceObservationProviders: readonly ConsumerSourceObservationProvider[];

  constructor(
    private readonly repositoryRoot: string,
    sourceObservationProviders: readonly ConsumerSourceObservationProvider[] = []
  ) {
    this.sourceObservationProviders = Object.freeze(
      [...sourceObservationProviders].sort((left, right) => left.providerId.localeCompare(right.providerId))
    );
  }

  admit(request: ConsumerSemanticReadModelAuthorityAdmissionRequest): void {
    const transformation = admittedTransformation(request);
    if (requiresSourceObservations(transformation.expression) && this.sourceObservationProviders.length === 0) {
      throw new Error(`SOURCE_OBSERVATION_PROVIDER_MISSING: '${request.recipeId}' requires source observations.`);
    }
  }

  private platform(): Promise<TransformationPlatformModule> {
    this.platformModule ??= import(pathToFileURL(path.join(
      this.repositoryRoot,
      "languages",
      "typescript",
      "runtimes",
      "node",
      "admitted-consumer-platform.mjs"
    )).href) as Promise<TransformationPlatformModule>;
    return this.platformModule;
  }

  private async observeSources(sources: Readonly<Record<string, unknown>>): Promise<{
    readonly observations: Readonly<Record<string, JsonRecord>>;
    readonly evidence: readonly JsonRecord[];
  }> {
    const observations: Record<string, JsonRecord> = {};
    const evidence: JsonRecord[] = [];
    for (const [sourceRole, sourceValue] of Object.entries(sources).sort(([left], [right]) => left.localeCompare(right))) {
      const admissions = this.sourceObservationProviders.map((provider) => ({
        provider,
        admission: provider.admit(sourceValue)
      }));
      const supported = admissions.filter((candidate) => candidate.admission.disposition === "SUPPORTED");
      if (supported.length > 1) {
        throw new Error(
          `SOURCE_OBSERVATION_PROVIDER_AMBIGUOUS: source role '${sourceRole}' is admitted by '${supported.map((candidate) => candidate.provider.providerId).join(",")}'.`
        );
      }
      const selected = supported[0];
      if (selected) {
        const resolution = await selected.provider.observe({ sourceRole, sourceValue });
        if (resolution.disposition !== "OBSERVED" || !isRecord(resolution.observation) || !isRecord(resolution.evidence)) {
          throw new Error(`SOURCE_OBSERVATION_RESOLUTION_INVALID: provider '${selected.provider.providerId}'.`);
        }
        observations[sourceRole] = resolution.observation;
        evidence.push(resolution.evidence);
        continue;
      }
      const rejected = admissions.find((candidate): candidate is {
        readonly provider: ConsumerSourceObservationProvider;
        readonly admission: Extract<ConsumerSourceObservationAdmission, { readonly disposition: "UNSUPPORTED" }>;
      } => candidate.admission.disposition === "UNSUPPORTED");
      if (rejected) {
        throw new Error(`${rejected.admission.code}: source role '${sourceRole}' ${rejected.admission.reason}`);
      }
    }
    return Object.freeze({
      observations: Object.freeze(observations),
      evidence: Object.freeze(evidence)
    });
  }

  async resolve(request: ConsumerSemanticReadModelRequest): Promise<ConsumerSemanticReadModelResolution> {
    const transformation = admittedTransformation(request);

    const observedSources = await this.observeSources(request.sources);
    const sourceEnvelope = Object.freeze({
      sources: structuredClone(request.sources),
      observations: observedSources.observations
    });
    const platform = await this.platform();
    const evaluated = platform.platformMechanics.evaluateTransformation(
      transformation.expression,
      Object.freeze({ input: sourceEnvelope, root: sourceEnvelope })
    );
    if (!isRecord(evaluated)) {
      throw new Error(`SEMANTIC_READ_MODEL_OUTPUTS_INVALID: '${request.recipeId}'`);
    }

    return Object.freeze({
      disposition: "ADMITTED",
      outputs: Object.freeze(structuredClone(evaluated)),
      evidence: Object.freeze({
        evidenceType: "consumer-semantic-read-model-resolution-evidence.v1",
        providerId: this.providerId,
        authorityType: request.authority.authorityType,
        authorityDigest: request.authorityDigest,
        transformationId: request.recipeId,
        outputRoles: Object.freeze(Object.keys(evaluated).sort()),
        sourceObservations: observedSources.evidence
      })
    });
  }
}
