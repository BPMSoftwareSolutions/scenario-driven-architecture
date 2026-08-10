import type {
  EnterpriseObservationEvaluator,
  EnterpriseProviderRegistry,
  EnterpriseResponsibilityProvider
} from "../data-plane/ports.js";

export class InMemoryProviderRegistry implements EnterpriseProviderRegistry {
  private readonly providers = new Map<string, EnterpriseResponsibilityProvider>();
  private readonly evaluators = new Map<string, EnterpriseObservationEvaluator>();

  registerProvider(provider: EnterpriseResponsibilityProvider): void {
    this.providers.set(provider.providerId, provider);
  }

  registerEvaluator(evaluator: EnterpriseObservationEvaluator): void {
    this.evaluators.set(evaluator.evaluatorId, evaluator);
  }

  resolveProvider(providerId: string): EnterpriseResponsibilityProvider | null {
    return this.providers.get(providerId) ?? null;
  }

  resolveEvaluator(evaluatorId: string): EnterpriseObservationEvaluator | null {
    return this.evaluators.get(evaluatorId) ?? null;
  }
}
