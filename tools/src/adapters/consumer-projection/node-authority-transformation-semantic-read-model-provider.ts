import path from "node:path";
import { pathToFileURL } from "node:url";
import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";
import type {
  ConsumerSemanticReadModelAuthorityAdmissionRequest,
  ConsumerSemanticReadModelProvider,
  ConsumerSemanticReadModelRequest,
  ConsumerSemanticReadModelResolution
} from "../../ports/consumer-projection/consumer-semantic-read-model-provider.js";

interface TransformationPlatformModule {
  readonly platformMechanics: {
    evaluateTransformation(expression: JsonRecord, scope: Readonly<Record<string, unknown>>): unknown;
  };
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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

  constructor(private readonly repositoryRoot: string) {}

  admit(request: ConsumerSemanticReadModelAuthorityAdmissionRequest): void {
    admittedTransformation(request);
  }

  private platform(): Promise<TransformationPlatformModule> {
    this.platformModule ??= import(pathToFileURL(path.join(
      this.repositoryRoot,
      "languages",
      "node",
      "platform",
      "admitted-consumer-platform.mjs"
    )).href) as Promise<TransformationPlatformModule>;
    return this.platformModule;
  }

  async resolve(request: ConsumerSemanticReadModelRequest): Promise<ConsumerSemanticReadModelResolution> {
    const transformation = admittedTransformation(request);

    const sourceEnvelope = Object.freeze({ sources: structuredClone(request.sources) });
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
        outputRoles: Object.freeze(Object.keys(evaluated).sort())
      })
    });
  }
}
