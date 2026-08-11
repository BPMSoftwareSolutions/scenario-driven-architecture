import fs from "node:fs";
import path from "node:path";
import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";
import type { ConsumerSemanticReadModelProvider } from "../../ports/consumer-projection/consumer-semantic-read-model-provider.js";
import { canonicalDigest } from "../proof/canonical-ui-authority.js";

interface SourceBinding {
  readonly role: string;
  readonly stateId: string;
}

interface ResolutionOperation {
  readonly authorityRef: string;
  readonly authorityDigest: string;
  readonly recipeId: string;
  readonly sourceBindings: readonly SourceBinding[];
}

export class ConsumerSemanticReadModelError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "ConsumerSemanticReadModelError";
  }
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ConsumerSemanticReadModelError("CONSUMER_SEMANTIC_READ_MODEL_REQUEST_INVALID", `${field} is required.`);
  }
  return value.trim();
}

function roleBoundSources(
  bindings: readonly SourceBinding[],
  sourceStates: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  const sources: Record<string, unknown> = {};
  for (const binding of bindings) {
    const role = requiredText(binding.role, "source binding role");
    const stateId = requiredText(binding.stateId, `state ID for source role '${role}'`);
    if (Object.prototype.hasOwnProperty.call(sources, role)) {
      throw new ConsumerSemanticReadModelError(
        "CONSUMER_SEMANTIC_READ_MODEL_SOURCE_DUPLICATE",
        `source role '${role}' is bound more than once.`
      );
    }
    sources[role] = sourceStates[stateId];
  }
  return Object.freeze(sources);
}

function authorityInsideWorkspace(workspaceRoot: string, authorityRef: string): string {
  const root = path.resolve(workspaceRoot);
  const authorityPath = path.resolve(root, authorityRef);
  if (!(authorityPath === root || authorityPath.startsWith(`${root}${path.sep}`))) {
    throw new ConsumerSemanticReadModelError(
      "CONSUMER_SEMANTIC_READ_MODEL_AUTHORITY_OUTSIDE_WORKSPACE",
      "semantic read-model authority must remain inside the consumer workspace."
    );
  }
  return authorityPath;
}

export async function resolveConsumerInput(
  workspaceRoot: string,
  operation: ResolutionOperation,
  sourceStates: Readonly<Record<string, unknown>>,
  provider?: ConsumerSemanticReadModelProvider
): Promise<JsonRecord> {
  const authorityRef = requiredText(operation.authorityRef, "authorityRef");
  const expectedDigest = requiredText(operation.authorityDigest, "authorityDigest");
  const recipeId = requiredText(operation.recipeId, "recipeId");
  const authorityPath = authorityInsideWorkspace(workspaceRoot, authorityRef);
  const authority = JSON.parse(fs.readFileSync(authorityPath, "utf8")) as JsonRecord;
  const observedDigest = canonicalDigest(authority);
  if (observedDigest !== expectedDigest) {
    throw new ConsumerSemanticReadModelError(
      "INPUT_RESOLUTION_AUTHORITY_DIGEST_DIVERGENCE",
      `expected '${expectedDigest}' observed '${observedDigest}'.`
    );
  }
  if (!provider) {
    throw new ConsumerSemanticReadModelError(
      "MISSING_CONSUMER_SEMANTIC_READ_MODEL_PROVIDER",
      "input interpretation must be supplied by an admitted consumer-owned provider."
    );
  }
  const authorityType = requiredText(authority.authorityType, "authority.authorityType");
  if (!provider.authorityTypes.includes(authorityType)) {
    throw new ConsumerSemanticReadModelError(
      "CONSUMER_SEMANTIC_READ_MODEL_AUTHORITY_NOT_SUPPORTED",
      `provider '${provider.providerId}' does not admit authority type '${authorityType}'.`
    );
  }
  const resolution = await provider.resolve({
    workspaceRoot: path.resolve(workspaceRoot),
    authorityRef,
    authorityDigest: observedDigest,
    authority,
    recipeId,
    sources: roleBoundSources(operation.sourceBindings, sourceStates)
  });
  if (resolution.disposition !== "ADMITTED" || !resolution.outputs || typeof resolution.outputs !== "object" || Array.isArray(resolution.outputs)) {
    throw new ConsumerSemanticReadModelError(
      "CONSUMER_SEMANTIC_READ_MODEL_RESOLUTION_INVALID",
      `provider '${provider.providerId}' returned an invalid resolution.`
    );
  }
  return {
    disposition: resolution.disposition,
    recipeId,
    authorityDigest: observedDigest,
    providerId: provider.providerId,
    outputs: resolution.outputs,
    ...(resolution.evidence ? { evidence: resolution.evidence } : {})
  };
}
