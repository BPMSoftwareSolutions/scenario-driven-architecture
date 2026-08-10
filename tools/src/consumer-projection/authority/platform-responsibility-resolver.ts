import type { PlatformCapabilityRepository } from "../../ports/consumer-projection/platform-capability-repository.js";
import type {
  MechanicRequirement,
  MechanicResolution,
  PlatformResponsibilityResolution
} from "../model/platform-responsibility-resolution.js";
import type {
  ConsumerInterfaceAuthority,
  ConsumerProjectionTarget,
  MandatoryMechanicProfile,
  PlatformCapabilityCatalog
} from "../model/consumer-workspace-facts.js";

function requirement(
  mechanicId: string,
  capabilityKind: string,
  requiredBy: string,
  requestedCapabilityId?: string
): MechanicRequirement {
  return {
    mechanicId,
    capabilityKind,
    requiredBy,
    ...(requestedCapabilityId ? { requestedCapabilityId } : {})
  };
}

function appliesToTarget(bindingTargets: readonly ConsumerProjectionTarget[] | undefined, target: ConsumerProjectionTarget): boolean {
  return !bindingTargets || bindingTargets.includes(target);
}

export function deriveMechanicRequirements(
  interfaceAuthority: ConsumerInterfaceAuthority,
  mandatoryProfile: MandatoryMechanicProfile,
  projectionTarget: ConsumerProjectionTarget
): readonly MechanicRequirement[] {
  const requirements: MechanicRequirement[] = [
    ...mandatoryProfile.requiredMechanics.map((mechanicId) =>
      requirement(mechanicId, "consumer-runtime", `mandatory-profile:${mandatoryProfile.profileId}`)),
    requirement("contract-validation", "contract-validator", "scenario-contract-admission", interfaceAuthority.contractValidatorCapabilityId)
  ];
  for (const binding of interfaceAuthority.interfaces.filter((item) => appliesToTarget(item.projectionTargets, projectionTarget))) {
    requirements.push(requirement(`${binding.kind}-delivery`, "interface-delivery", `interface:${binding.interfaceId}`, binding.platformCapabilityId));
    if (binding.kind === "cli") {
      requirements.push(requirement("json-reading", "interface-delivery", `interface:${binding.interfaceId}`, binding.platformCapabilityId));
      requirements.push(requirement("json-serialization", "interface-delivery", `interface:${binding.interfaceId}`, binding.platformCapabilityId));
    }
  }
  for (const binding of interfaceAuthority.portBindings) {
    requirements.push(requirement("event-port-invocation", "event-port", `port:${binding.portId}`, binding.platformCapabilityId));
  }
  for (const binding of interfaceAuthority.projectionBindings) {
    requirements.push(requirement("state-projection", "state-projection", `projection:${binding.projectionId}`, binding.platformCapabilityId));
  }
  return Object.freeze(requirements);
}

function missing(requirementValue: MechanicRequirement, reason: Extract<MechanicResolution, { status: "MISSING" }>["reason"]): MechanicResolution {
  return { ...requirementValue, status: "MISSING", reason };
}

export class PlatformResponsibilityResolver {
  constructor(private readonly repository: PlatformCapabilityRepository) {}

  resolve(options: {
    readonly requirements: readonly MechanicRequirement[];
    readonly projectionTarget: ConsumerProjectionTarget;
    readonly platformCapabilityCatalog: PlatformCapabilityCatalog;
  }): PlatformResponsibilityResolution {
    const resolutions = options.requirements.map((item): MechanicResolution => {
      const found = this.repository.resolve(item, options.projectionTarget, options.platformCapabilityCatalog);
      if (!found) return missing(item, "CAPABILITY_NOT_FOUND");
      if (found === "IMPLEMENTATION_EVIDENCE_MISSING") return missing(item, found);
      if (found.projectionTarget !== options.projectionTarget) return missing(item, "TARGET_MISMATCH");
      if (found.kind !== item.capabilityKind && item.requestedCapabilityId) return missing(item, "KIND_MISMATCH");
      if (!found.providesMechanics.includes(item.mechanicId)) return missing(item, "MECHANIC_NOT_PROVIDED");
      if (found.status !== "ADMITTED") return missing(item, "CAPABILITY_NOT_ADMITTED");
      return {
        ...item,
        status: "AVAILABLE",
        capabilityId: found.capabilityId,
        provider: found.provider,
        implementationRef: found.implementationRef,
        conformanceRef: found.conformanceRef
      };
    });
    return Object.freeze({
      resolutionType: "consumer-platform-mechanic-resolution.v1",
      projectionTarget: options.projectionTarget,
      requirements: options.requirements,
      resolutions: Object.freeze(resolutions),
      disposition: resolutions.every((resolution) => resolution.status === "AVAILABLE") ? "RESOLVED" : "MISSING"
    });
  }
}

export function resolvePlatformMechanics(options: {
  readonly requirements: readonly MechanicRequirement[];
  readonly projectionTarget: ConsumerProjectionTarget;
  readonly platformCapabilityCatalog: PlatformCapabilityCatalog;
  readonly repository: PlatformCapabilityRepository;
}): PlatformResponsibilityResolution {
  return new PlatformResponsibilityResolver(options.repository).resolve(options);
}
