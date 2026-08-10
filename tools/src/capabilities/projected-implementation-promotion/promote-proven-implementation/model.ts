export interface PromoteProvenImplementationInput { readonly proofConforming: boolean; readonly committed: boolean; readonly planDigests: readonly string[]; readonly manifestDigests: readonly string[] }
export interface PromotionEvidence extends PromoteProvenImplementationInput { readonly exactManifest: boolean }
export const isPromoteProvenImplementationInput = (value: unknown): value is PromoteProvenImplementationInput => !!value && typeof value === "object" && typeof (value as Partial<PromoteProvenImplementationInput>).committed === "boolean";
export const isPromotionEvidence = (value: unknown): value is PromotionEvidence => !!value && typeof value === "object" && typeof (value as Partial<PromotionEvidence>).exactManifest === "boolean";
