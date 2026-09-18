import { createGovernedEffectContext, effectNow } from "./native-mechanic-primitives.mjs";
import { applyCredential } from "./secret-vault-provider.mjs";

function credentialBindingEvidence(payload, context, disposition, details = {}) {
  return {
    contractId: "external-credential-binding-evidence.v1",
    disposition,
    opaqueBindingId: details.opaqueBindingId ?? "none",
    referenceName: payload.credentialReference ?? "unavailable",
    invocationIdentity: payload.invocationIdentity ?? "unavailable",
    requestingCapabilityId: payload.requestingCapabilityId ?? "unavailable",
    endpointAuthorityDigest: payload.endpointAuthorityDigest ?? null,
    credentialInjectionRuleId: details.credentialInjectionRuleId ?? "none",
    nonDisclosureVerified: true,
    detail: details.detail ?? disposition,
    effectLineage: [...(Array.isArray(payload.effectLineage) ? payload.effectLineage : []), context.rootExecutionId]
  };
}

function unwrapEffectPayload(input, contractId) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`${contractId.toUpperCase().replaceAll("-", "_")}_REQUEST_REQUIRED`);
  if (input.contractId === contractId) {
    if (!input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) throw new Error(`${contractId.toUpperCase().replaceAll("-", "_")}_PAYLOAD_REQUIRED`);
    return input.payload;
  }
  return input;
}

function vaultAuthorityConfiguration(configuration, authority) {
  const storeLocator = authority.storeLocator ?? configuration?.storeLocator;
  if (typeof storeLocator !== "string" || storeLocator.length === 0) return null;
  return {
    operation: "apply",
    storeLocator,
    maximumSecretBytes: configuration?.maximumSecretBytes,
    allowedReferenceNames: [authority.referenceName],
    referencePolicy: [{
      referenceName: authority.referenceName,
      requestingCapabilityIds: authority.requestingCapabilityIds ?? [],
      endpointAuthorityDigests: authority.endpointAuthorityDigests ?? [],
      effectScopes: authority.effectScopes ?? [],
      lifetimeMilliseconds: authority.lifetimeMilliseconds,
      injectionRule: authority.injectionRule
    }]
  };
}

export async function bindExternalCredentialReference(configuration, input, context, suppliedEffectContext) {
  const effectContext = suppliedEffectContext ?? createGovernedEffectContext();
  const payload = unwrapEffectPayload(input, "bind-external-credential-reference-input.v1");
  const required = ["credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope"];
  if (required.some((field) => typeof payload[field] !== "string" || payload[field].length === 0)) {
    return credentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE", { detail: "required binding authority is absent" });
  }
  const authorities = Array.isArray(configuration?.credentialAuthorities) ? configuration.credentialAuthorities : [];
  const authority = authorities.find((entry) => entry.referenceName === payload.credentialReference);
  if (!authority) return credentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE");
  const admittedCapabilities = authority.requestingCapabilityIds ?? [];
  const admittedDigests = authority.endpointAuthorityDigests ?? [];
  const admittedScopes = authority.effectScopes ?? [];
  if (!admittedCapabilities.includes(payload.requestingCapabilityId) || !admittedDigests.includes(payload.endpointAuthorityDigest) || !admittedScopes.includes(payload.effectScope)) {
    return credentialBindingEvidence(payload, context, "IDENTITY_MISMATCH");
  }
  if (!["environment", "vault"].includes(authority.source) || typeof authority.injectionRule?.id !== "string" || typeof authority.injectionRule?.headerName !== "string") {
    return credentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE");
  }
  if (authority.source === "vault" && typeof effectContext.vaultCredentialReader !== "function") {
    const vaultConfiguration = vaultAuthorityConfiguration(configuration, authority);
    const applied = vaultConfiguration === null ? null : await applyCredential(vaultConfiguration, payload, context, effectContext);
    if (applied?.disposition !== "CREDENTIAL_BOUND") {
      const disposition = ["IDENTITY_MISMATCH", "UNAUTHORIZED_REFERENCE"].includes(applied?.disposition)
        ? applied.disposition
        : "CREDENTIAL_NOT_AVAILABLE";
      return credentialBindingEvidence(payload, context, disposition, {
        detail: applied?.disposition === "VAULT_SEALED" ? "credential vault is sealed" : "vault credential reference is not available"
      });
    }
    return credentialBindingEvidence(payload, context, "BOUND", {
      opaqueBindingId: applied.opaqueBindingId,
      credentialInjectionRuleId: authority.injectionRule.id,
      detail: "one-use credential vault reference bound"
    });
  }
  // The environment source is an explicitly injected host seam, never a
  // fallback: with no reader on the effect context the reference is
  // unavailable. A credential never resolves from process env by default.
  const credentialReader = authority.source === "vault" && typeof effectContext.vaultCredentialReader === "function"
    ? effectContext.vaultCredentialReader
    : effectContext.credentialReader;
  const credential = typeof credentialReader === "function" ? credentialReader(authority.referenceName) : undefined;
  if (typeof credential !== "string" || credential.length === 0) {
    return credentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE");
  }
  const opaqueBindingId = `opaque-credential-binding:${effectContext.randomId()}`;
  const lifetimeMilliseconds = Number.isInteger(authority.lifetimeMilliseconds) && authority.lifetimeMilliseconds > 0
    ? authority.lifetimeMilliseconds
    : 120000;
  const createdAt = effectNow(effectContext).getTime();
  effectContext.credentialBindings.set(opaqueBindingId, {
    credential,
    invocationIdentity: payload.invocationIdentity,
    requestingCapabilityId: payload.requestingCapabilityId,
    endpointAuthorityDigest: payload.endpointAuthorityDigest,
    effectScope: payload.effectScope,
    credentialInjectionRuleId: authority.injectionRule.id,
    headerName: authority.injectionRule.headerName.toLowerCase(),
    expiresAt: createdAt + lifetimeMilliseconds
  });
  return credentialBindingEvidence(payload, context, "BOUND", {
    opaqueBindingId,
    credentialInjectionRuleId: authority.injectionRule.id,
    detail: "one-use external credential reference bound"
  });
}

export { unwrapEffectPayload };
