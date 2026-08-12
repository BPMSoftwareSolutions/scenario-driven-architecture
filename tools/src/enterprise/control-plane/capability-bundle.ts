import type { CapabilityV2, SourceFact } from "../../model/semantic-model.js";
import { sign, verify, type KeyObject } from "node:crypto";
import { sha256Digest } from "./canonical-json.js";

export interface ProviderBindingAuthority {
  readonly bindingType: "responsibility-provider-bindings.v1";
  readonly bindings: readonly {
    readonly responsibilityId: string;
    readonly providerId: string;
    readonly implementationRef: string;
    readonly protocol?: "responsibility-provider-v1" | "projected-consumer-runtime-v2";
    readonly requires: readonly string[];
  }[];
}

export interface ObservationBindingAuthority {
  readonly bindingType: "observation-bindings.v1";
  readonly bindings: readonly {
    readonly conditionId: string;
    readonly evaluatorId: string;
    readonly evidenceContractId: string;
    readonly configurationRef?: string;
  }[];
}

export interface CapabilityBundle {
  readonly bundleType: "sda-capability-bundle.v1";
  readonly bundleId: string;
  readonly version: string;
  readonly capability: CapabilityV2;
  readonly providerBindings: ProviderBindingAuthority;
  readonly observationBindings: ObservationBindingAuthority;
  readonly authorities: readonly {
    readonly authorityId: string;
    readonly sourceRef: string;
    readonly mediaType: string;
    readonly digest: string;
  }[];
  readonly canonicalization: {
    readonly algorithm: "RFC8785-JCS";
    readonly hashAlgorithm: "sha256";
    readonly mediaType: "application/json";
    readonly excludedFields: readonly ["bundleDigest", "signature"];
  };
  readonly provenance: {
    readonly sourceRevision: string;
    readonly projectorDigest: string;
    readonly toolchain: string;
    readonly builtAt: string;
    readonly sbomRef?: string;
  };
  readonly evidence: readonly {
    readonly gate: string;
    readonly evidenceRef: string;
    readonly digest: string;
  }[];
  readonly bundleDigest: string;
  readonly signature?: {
    readonly algorithm: "Ed25519" | "SIGSTORE-BUNDLE";
    readonly keyId: string;
    readonly value: string;
  };
}

export interface BundleAuthorityInput {
  readonly authorityId: string;
  readonly mediaType: string;
  readonly fact: SourceFact<unknown>;
}

export type UnsignedCapabilityBundle = Omit<CapabilityBundle, "bundleDigest" | "signature">;

export function compileCapabilityBundle(input: {
  readonly bundleId: string;
  readonly version: string;
  readonly capability: CapabilityV2;
  readonly providerBindings: ProviderBindingAuthority;
  readonly observationBindings: ObservationBindingAuthority;
  readonly authorities: readonly BundleAuthorityInput[];
  readonly provenance: CapabilityBundle["provenance"];
  readonly evidence: CapabilityBundle["evidence"];
}): CapabilityBundle {
  const unsigned: UnsignedCapabilityBundle = {
    bundleType: "sda-capability-bundle.v1",
    bundleId: input.bundleId,
    version: input.version,
    capability: input.capability,
    providerBindings: input.providerBindings,
    observationBindings: input.observationBindings,
    authorities: input.authorities
      .map(({ authorityId, mediaType, fact }) => ({
        authorityId,
        sourceRef: fact.sourceRef,
        mediaType,
        digest: fact.digest
      }))
      .sort((left, right) => left.authorityId.localeCompare(right.authorityId)),
    canonicalization: {
      algorithm: "RFC8785-JCS",
      hashAlgorithm: "sha256",
      mediaType: "application/json",
      excludedFields: ["bundleDigest", "signature"]
    },
    provenance: input.provenance,
    evidence: [...input.evidence].sort((left, right) => left.gate.localeCompare(right.gate))
  };
  return Object.freeze({ ...unsigned, bundleDigest: sha256Digest(unsigned) });
}

export function verifyCapabilityBundle(bundle: CapabilityBundle): boolean {
  const { bundleDigest, signature: _signature, ...unsigned } = bundle;
  return sha256Digest(unsigned) === bundleDigest;
}

export function signCapabilityBundle(
  bundle: CapabilityBundle,
  privateKey: KeyObject,
  keyId: string
): CapabilityBundle {
  if (!verifyCapabilityBundle(bundle)) throw new Error("Cannot sign a bundle with an invalid content digest.");
  const value = sign(null, Buffer.from(bundle.bundleDigest, "utf8"), privateKey).toString("base64");
  return Object.freeze({
    ...bundle,
    signature: { algorithm: "Ed25519" as const, keyId, value }
  });
}

export function verifyCapabilityBundleSignature(bundle: CapabilityBundle, publicKey: KeyObject): boolean {
  if (!bundle.signature || bundle.signature.algorithm !== "Ed25519" || !verifyCapabilityBundle(bundle)) return false;
  return verify(
    null,
    Buffer.from(bundle.bundleDigest, "utf8"),
    publicKey,
    Buffer.from(bundle.signature.value, "base64")
  );
}
