import type { ObligationEvaluator, ResponsibilityProvider } from "../../ports/capability-ports.js";
import type { EnterpriseProviderRegistry } from "../data-plane/ports.js";

export class InMemoryProviderRegistry implements EnterpriseProviderRegistry {
  private readonly providers = new Map<string, ResponsibilityProvider<unknown, unknown>>();
  private readonly obligations = new Map<string, ObligationEvaluator<unknown>>();

  registerProvider(provider: ResponsibilityProvider<unknown, unknown>): void {
    this.providers.set(provider.responsibilityId, provider);
  }

  registerObligation(evaluator: ObligationEvaluator<unknown>): void {
    this.obligations.set(evaluator.obligationId, evaluator);
  }

  resolveProvider(responsibilityId: string): ResponsibilityProvider<unknown, unknown> | null {
    return this.providers.get(responsibilityId) ?? null;
  }

  resolveObligation(obligationId: string): ObligationEvaluator<unknown> | null {
    return this.obligations.get(obligationId) ?? null;
  }
}
