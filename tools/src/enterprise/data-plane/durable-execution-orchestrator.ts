import type { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import type { ClockPort } from "../../ports/infrastructure-ports.js";
import type { CapabilityBundle } from "../control-plane/capability-bundle.js";
import type {
  ExecutionRecord,
  ExecutionRequest,
  OrchestrationEvent,
  OrchestrationEventKind,
  PhysicalExecutionPolicy,
  SubmissionResult
} from "./model.js";
import type {
  CapabilityBundleRegistry,
  EnterpriseProviderRegistry,
  ExecutionRepository,
  InvocationPolicyPort
} from "./ports.js";

export class DurableExecutionOrchestrator {
  constructor(
    private readonly bundles: CapabilityBundleRegistry,
    private readonly executions: ExecutionRepository,
    private readonly providers: EnterpriseProviderRegistry,
    private readonly policy: InvocationPolicyPort,
    private readonly host: ToolCapabilityHost,
    private readonly executionPolicy: PhysicalExecutionPolicy,
    private readonly clock: ClockPort
  ) {}

  private event(options: {
    readonly request: ExecutionRequest;
    readonly kind: OrchestrationEventKind;
    readonly attempt: number;
    readonly providerId?: string;
    readonly reasonCode?: string;
    readonly detail?: string;
  }): OrchestrationEvent {
    const ordinal = this.executions.events(options.request.executionId).length + 1;
    return {
      eventType: "sda-orchestration-event.v1",
      eventId: `${options.request.executionId}.event-${ordinal}`,
      executionId: options.request.executionId,
      rootExecutionId: options.request.executionId,
      tenantId: options.request.tenant.tenantId,
      bundleDigest: options.request.bundleDigest,
      scenarioId: options.request.scenarioId,
      ...(options.providerId ? { providerId: options.providerId } : {}),
      attempt: options.attempt,
      kind: options.kind,
      occurredAt: this.clock.now(),
      ...(options.reasonCode ? { reasonCode: options.reasonCode } : {}),
      ...(options.detail ? { detail: options.detail } : {})
    };
  }

  async submit(request: ExecutionRequest): Promise<SubmissionResult> {
    const bundle = this.bundles.resolve(request.bundleDigest);
    if (!bundle) throw new Error(`Bundle '${request.bundleDigest}' is not admitted.`);
    if (bundle.capability.capabilityId !== request.capabilityId) {
      throw new Error(`Request capability '${request.capabilityId}' does not match pinned bundle.`);
    }
    const scenario = bundle.capability.scenarios.find((candidate) => candidate.scenarioId === request.scenarioId);
    if (!scenario) throw new Error(`Scenario '${request.scenarioId}' is not present in the pinned bundle.`);

    const decision = await this.policy.decide(request, bundle);
    if (decision.disposition === "DENY") {
      const reasonCode = decision.reasonCodes[0] ?? "policy-denied";
      const record = this.executions.deny(
        request,
        this.event({ request, kind: "POLICY_DENIED", attempt: 0, reasonCode }),
        reasonCode
      );
      return { record, duplicate: false };
    }

    const result = this.executions.admit(
      request,
      this.event({ request, kind: "REQUEST_ADMITTED", attempt: 0 })
    );
    if (result.duplicate) {
      const original = result.record.request;
      this.executions.appendEvent(this.event({
        request: original,
        kind: "DUPLICATE_SUPPRESSED",
        attempt: result.record.attempt,
        reasonCode: "idempotency-key-reused"
      }));
    }
    return result;
  }

  async processNext(): Promise<ExecutionRecord | null> {
    const record = this.executions.claimNext();
    if (!record) return null;
    const request = record.request;
    const bundle = this.requireBundle(request.bundleDigest);
    const scenario = bundle.capability.scenarios.find((candidate) => candidate.scenarioId === request.scenarioId);
    if (!scenario) throw new Error(`Pinned scenario '${request.scenarioId}' disappeared from immutable bundle.`);
    const providerBinding = bundle.providerBindings.bindings.find((binding) =>
      binding.responsibilityId === scenario.event.responsibility.responsibilityId);
    const provider = this.providers.resolveProvider(scenario.event.responsibility.responsibilityId);
    const obligation = this.providers.resolveObligation(scenario.outcome.obligation.obligationId);
    if (!providerBinding || !provider || !obligation) {
      return this.failOrRetry(record, providerBinding?.providerId, "provider-resolution-failed");
    }

    this.executions.appendEvent(this.event({
      request,
      kind: "DISPATCHED",
      attempt: record.attempt,
      providerId: providerBinding.providerId
    }));
    this.executions.appendEvent(this.event({
      request,
      kind: "ATTEMPT_STARTED",
      attempt: record.attempt,
      providerId: providerBinding.providerId
    }));

    try {
      const closure = await this.host.executeScenario({
        scenario,
        input: request.input,
        provider,
        obligation,
        executionId: `${request.executionId}.attempt-${record.attempt}`,
        rootExecutionId: request.executionId
      });
      if ((closure.kernelDisposition === "completed" || closure.kernelDisposition === "terminated") &&
          closure.obligationDisposition.kind === "SATISFIED") {
        const completed: ExecutionRecord = {
          ...record,
          status: "COMPLETED",
          providerId: providerBinding.providerId,
          closure
        };
        this.executions.save(completed);
        this.executions.appendEvent(this.event({
          request,
          kind: "ATTEMPT_COMPLETED",
          attempt: record.attempt,
          providerId: providerBinding.providerId
        }));
        return completed;
      }
      return this.failOrRetry(
        { ...record, closure },
        providerBinding.providerId,
        closure.kernelDisposition === "failed" ? "scenario-execution-failed" : "obligation-not-satisfied"
      );
    } catch (error) {
      return this.failOrRetry(
        record,
        providerBinding.providerId,
        "orchestration-attempt-failed",
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  private failOrRetry(
    record: ExecutionRecord,
    providerId: string | undefined,
    reasonCode: string,
    detail?: string
  ): ExecutionRecord {
    const request = record.request;
    this.executions.appendEvent(this.event({
      request,
      kind: "ATTEMPT_FAILED",
      attempt: record.attempt,
      ...(providerId ? { providerId } : {}),
      reasonCode,
      ...(detail ? { detail } : {})
    }));
    if (record.attempt < this.executionPolicy.maximumAttempts) {
      const retry: ExecutionRecord = {
        ...record,
        status: "RETRY_PENDING",
        ...(providerId ? { providerId } : {}),
        reasonCode
      };
      this.executions.save(retry);
      this.executions.appendEvent(this.event({
        request,
        kind: "RETRY_SCHEDULED",
        attempt: record.attempt,
        ...(providerId ? { providerId } : {}),
        reasonCode
      }));
      return retry;
    }
    const quarantined: ExecutionRecord = {
      ...record,
      status: "QUARANTINED",
      ...(providerId ? { providerId } : {}),
      reasonCode
    };
    this.executions.save(quarantined);
    this.executions.appendEvent(this.event({
      request,
      kind: "QUARANTINED",
      attempt: record.attempt,
      ...(providerId ? { providerId } : {}),
      reasonCode: "attempts-exhausted"
    }));
    return quarantined;
  }

  private requireBundle(digest: string): CapabilityBundle {
    const bundle = this.bundles.resolve(digest);
    if (!bundle) throw new Error(`Previously admitted bundle '${digest}' is unavailable.`);
    return bundle;
  }
}
