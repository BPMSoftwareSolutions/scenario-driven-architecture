import type { CapabilityBundle } from "../control-plane/capability-bundle.js";
import type { ObligationEvaluator, ResponsibilityProvider } from "../../ports/capability-ports.js";
import type { ExecutionRecord, ExecutionRequest, OrchestrationEvent, SubmissionResult } from "./model.js";

export interface CapabilityBundleRegistry {
  resolve(bundleDigest: string): CapabilityBundle | null;
}

export interface InvocationPolicyPort {
  decide(request: ExecutionRequest, bundle: CapabilityBundle): Promise<{
    readonly disposition: "ALLOW" | "DENY";
    readonly decisionId: string;
    readonly reasonCodes: readonly string[];
  }>;
}

export interface ExecutionRepository {
  admit(request: ExecutionRequest, admittedEvent: OrchestrationEvent): SubmissionResult;
  deny(request: ExecutionRequest, deniedEvent: OrchestrationEvent, reasonCode: string): ExecutionRecord;
  appendEvent(event: OrchestrationEvent): void;
  claimNext(): ExecutionRecord | null;
  save(record: ExecutionRecord): void;
  get(executionId: string): ExecutionRecord | null;
  events(executionId: string): readonly OrchestrationEvent[];
}

export interface EnterpriseProviderRegistry {
  resolveProvider(responsibilityId: string): ResponsibilityProvider<unknown, unknown> | null;
  resolveObligation(obligationId: string): ObligationEvaluator<unknown> | null;
}
