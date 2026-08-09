"use strict";

const fs = require("node:fs");
const path = require("node:path");

function requirement(mechanicId, capabilityKind, requiredBy, requestedCapabilityId) {
  return {
    mechanicId,
    capabilityKind,
    requiredBy,
    ...(requestedCapabilityId ? { requestedCapabilityId } : {})
  };
}

function deriveMechanicRequirements(interfaceAuthority) {
  const requirements = [
    requirement("scenario-orchestration", "consumer-runtime", "consumer-capability"),
    requirement("authority-resolution", "consumer-runtime", "scenario-event-authority"),
    requirement("semantic-execution", "consumer-runtime", "scenario-execution"),
    requirement("telemetry-observation", "consumer-runtime", "scenario-execution-telemetry"),
    requirement(
      "contract-validation",
      "contract-validator",
      "scenario-contract-admission",
      interfaceAuthority.contractValidatorCapabilityId
    )
  ];

  for (const binding of interfaceAuthority.interfaces) {
    requirements.push(requirement(
      `${binding.kind}-delivery`,
      "interface-delivery",
      `interface:${binding.interfaceId}`,
      binding.platformCapabilityId
    ));
    if (binding.kind === "cli") {
      requirements.push(requirement("json-reading", "interface-delivery", `interface:${binding.interfaceId}`, binding.platformCapabilityId));
      requirements.push(requirement("json-serialization", "interface-delivery", `interface:${binding.interfaceId}`, binding.platformCapabilityId));
    }
  }

  for (const binding of interfaceAuthority.portBindings) {
    requirements.push(requirement(
      "event-port-invocation",
      "event-port",
      `port:${binding.portId}`,
      binding.platformCapabilityId
    ));
  }
  for (const binding of interfaceAuthority.projectionBindings) {
    requirements.push(requirement(
      "state-projection",
      "state-projection",
      `projection:${binding.projectionId}`,
      binding.platformCapabilityId
    ));
  }
  return requirements;
}

function missing(requirementValue, reason) {
  return { ...requirementValue, status: "MISSING", reason };
}

function resolveOne(requirementValue, projectionTarget, capabilities, repositoryRoot) {
  let capability;
  if (requirementValue.requestedCapabilityId) {
    capability = capabilities.find((item) => item.capabilityId === requirementValue.requestedCapabilityId);
    if (!capability) return missing(requirementValue, "CAPABILITY_NOT_FOUND");
    if (capability.projectionTarget !== projectionTarget) return missing(requirementValue, "TARGET_MISMATCH");
    if (capability.kind !== requirementValue.capabilityKind) return missing(requirementValue, "KIND_MISMATCH");
    if (!capability.providesMechanics.includes(requirementValue.mechanicId)) {
      return missing(requirementValue, "MECHANIC_NOT_PROVIDED");
    }
  } else {
    capability = capabilities.find((item) =>
      item.projectionTarget === projectionTarget &&
      item.kind === requirementValue.capabilityKind &&
      item.providesMechanics.includes(requirementValue.mechanicId));
    if (!capability) return missing(requirementValue, "CAPABILITY_NOT_FOUND");
  }

  if (capability.status !== "ADMITTED") return missing(requirementValue, "CAPABILITY_NOT_ADMITTED");
  const implementationExists = fs.existsSync(path.join(repositoryRoot, capability.implementationRef));
  const conformanceExists = fs.existsSync(path.join(repositoryRoot, capability.conformanceRef));
  if (!implementationExists || !conformanceExists) return missing(requirementValue, "IMPLEMENTATION_EVIDENCE_MISSING");

  return {
    ...requirementValue,
    status: "AVAILABLE",
    capabilityId: capability.capabilityId,
    provider: capability.provider,
    implementationRef: capability.implementationRef,
    conformanceRef: capability.conformanceRef
  };
}

function resolvePlatformMechanics({ requirements, projectionTarget, platformCapabilityCatalog, repositoryRoot }) {
  const resolutions = requirements.map((item) =>
    resolveOne(item, projectionTarget, platformCapabilityCatalog.capabilities, repositoryRoot));
  return {
    resolutionType: "consumer-platform-mechanic-resolution.v1",
    projectionTarget,
    requirements,
    resolutions,
    disposition: resolutions.every((resolution) => resolution.status === "AVAILABLE") ? "RESOLVED" : "MISSING"
  };
}

module.exports = { deriveMechanicRequirements, resolvePlatformMechanics };
