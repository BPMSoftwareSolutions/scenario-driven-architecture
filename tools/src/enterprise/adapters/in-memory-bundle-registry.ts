import type {
  CapabilityBundle,
} from "../control-plane/capability-bundle.js";
import { verifyCapabilityBundle } from "../control-plane/capability-bundle.js";
import type { CapabilityBundleRegistry } from "../data-plane/ports.js";

export class InMemoryBundleRegistry implements CapabilityBundleRegistry {
  private readonly bundles = new Map<string, CapabilityBundle>();

  constructor(
    private readonly signatureVerifier?: (bundle: CapabilityBundle) => boolean,
    private readonly requireSignature = false
  ) {}

  register(bundle: CapabilityBundle): void {
    if (!verifyCapabilityBundle(bundle)) throw new Error(`Bundle '${bundle.bundleId}' failed digest verification.`);
    if (this.requireSignature && !bundle.signature) throw new Error(`Bundle '${bundle.bundleId}' is unsigned.`);
    if (bundle.signature && (!this.signatureVerifier || !this.signatureVerifier(bundle))) {
      throw new Error(`Bundle '${bundle.bundleId}' failed signature verification.`);
    }
    const existing = this.bundles.get(bundle.bundleDigest);
    if (existing && existing !== bundle) throw new Error(`Bundle digest collision for '${bundle.bundleDigest}'.`);
    this.bundles.set(bundle.bundleDigest, bundle);
  }

  resolve(bundleDigest: string): CapabilityBundle | null {
    return this.bundles.get(bundleDigest) ?? null;
  }
}
