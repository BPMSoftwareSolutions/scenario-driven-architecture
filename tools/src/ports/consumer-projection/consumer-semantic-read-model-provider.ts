import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";

export interface ConsumerSemanticReadModelRequest {
  readonly workspaceRoot: string;
  readonly authorityRef: string;
  readonly authorityDigest: `sha256:${string}`;
  readonly authority: JsonRecord;
  readonly recipeId: string;
  readonly sources: Readonly<Record<string, unknown>>;
}

export interface ConsumerSemanticReadModelResolution {
  readonly disposition: "ADMITTED";
  readonly outputs: Readonly<Record<string, unknown>>;
  readonly evidence?: JsonRecord;
}

export interface ConsumerSemanticReadModelProvider {
  readonly providerId: string;
  readonly authorityTypes: readonly string[];
  resolve(request: ConsumerSemanticReadModelRequest): Promise<ConsumerSemanticReadModelResolution>;
}
