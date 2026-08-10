import fs from "node:fs";
import path from "node:path";
import type { PlatformCapabilityRepository } from "../../ports/consumer-projection/platform-capability-repository.js";
import type { MechanicRequirement } from "../../consumer-projection/model/platform-responsibility-resolution.js";
import type {
  ConsumerProjectionTarget,
  PlatformCapability,
  PlatformCapabilityCatalog
} from "../../consumer-projection/model/consumer-workspace-facts.js";

export class NodePlatformCapabilityRepository implements PlatformCapabilityRepository {
  constructor(private readonly repositoryRoot: string) {}

  resolve(
    requirement: MechanicRequirement,
    target: ConsumerProjectionTarget,
    catalog: PlatformCapabilityCatalog
  ): PlatformCapability | "IMPLEMENTATION_EVIDENCE_MISSING" | null {
    const capability = requirement.requestedCapabilityId
      ? catalog.capabilities.find((item) => item.capabilityId === requirement.requestedCapabilityId && item.projectionTarget === target)
      : catalog.capabilities.find((item) =>
        item.projectionTarget === target && item.kind === requirement.capabilityKind && item.providesMechanics.includes(requirement.mechanicId));
    if (!capability) return null;
    if (!fs.existsSync(path.join(this.repositoryRoot, capability.implementationRef)) ||
      !fs.existsSync(path.join(this.repositoryRoot, capability.conformanceRef))) {
      return "IMPLEMENTATION_EVIDENCE_MISSING";
    }
    return capability;
  }
}
