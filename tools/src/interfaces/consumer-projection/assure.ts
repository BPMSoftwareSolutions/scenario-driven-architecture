import path from "node:path";
import { ConsumerAssuranceService } from "../../consumer-projection/application/consumer-assurance-service.js";
import type { ConsumerCompilationResult } from "../../consumer-projection/application/consumer-capability-compiler.js";
import type { ConsumerProjectionTarget } from "../../consumer-projection/model/consumer-workspace-facts.js";
import type { ConsumerPlatformObservation } from "../../consumer-projection/model/platform-mechanic-conformance.js";
export { canonicalize } from "../../consumer-projection/proof/projection-equivalence-observer.js";
export { satisfies, valueAt } from "../../consumer-projection/proof/assertion-evaluator.js";
export { evaluateMechanicalSterility, FORBIDDEN_EXECUTABLE_MECHANICS } from "../../consumer-projection/proof/mechanical-sterility-evaluator.js";
export {
  DomainIsolationEvaluator,
  BANNED_DOMAIN_ALGORITHM_MARKERS,
  BANNED_DOMAIN_TERMS
} from "../../consumer-projection/proof/domain-isolation-evaluator.js";
export { MechanicConformanceObserver } from "../../consumer-projection/proof/mechanic-conformance-observer.js";
export { consumerPlatformInputDigest, consumerProofIsCurrent } from "../../adapters/consumer-projection/consumer-platform-input-digest.js";

export function observeConsumerPlatformConformance(
  repositoryRoot: string,
  observations?: Readonly<Record<string, ConsumerPlatformObservation>>
) {
  return new ConsumerAssuranceService(path.resolve(repositoryRoot)).determinePlatformMechanicConformance(observations);
}

export function validateNoDomainLeakage(repositoryRoot: string) {
  return new ConsumerAssuranceService(path.resolve(repositoryRoot)).proveDomainIsolation();
}

export function validateProjectedMechanicalSterility(repositoryRoot: string, compilation: ConsumerCompilationResult) {
  return new ConsumerAssuranceService(path.resolve(repositoryRoot)).proveMechanicalSterility(compilation);
}

export function observeConsumerProjectionEquivalence(
  repositoryRoot: string,
  workspaceRoot: string,
  compilation: ConsumerCompilationResult,
  targets: readonly ConsumerProjectionTarget[] = ["node", "csharp", "python"]
) {
  return new ConsumerAssuranceService(path.resolve(repositoryRoot)).proveCrossTargetEquivalence(workspaceRoot, compilation, targets);
}

export function observeConsumerQueryCatalog(
  repositoryRoot: string,
  workspaceRoot: string,
  compilation: ConsumerCompilationResult,
  catalogReference: string
) {
  return new ConsumerAssuranceService(path.resolve(repositoryRoot)).proveQueryClosure(workspaceRoot, compilation, catalogReference);
}

export function observeConsumerExperienceClosure(
  repositoryRoot: string,
  workspaceRoot: string,
  compilation: ConsumerCompilationResult
) {
  return new ConsumerAssuranceService(path.resolve(repositoryRoot)).proveExperienceClosure(workspaceRoot, compilation);
}
