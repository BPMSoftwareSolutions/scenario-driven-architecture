export interface PreserveAdmittedProjectionInput { readonly beforeDigests: Readonly<Record<string, string>>; readonly afterDigests: Readonly<Record<string, string>>; readonly proofConforming: boolean }
export interface PreservationEvidence extends PreserveAdmittedProjectionInput { readonly preserved: boolean }
export const isPreserveAdmittedProjectionInput = (value: unknown): value is PreserveAdmittedProjectionInput => !!value && typeof value === "object" && typeof (value as Partial<PreserveAdmittedProjectionInput>).proofConforming === "boolean";
export const isPreservationEvidence = (value: unknown): value is PreservationEvidence => !!value && typeof value === "object" && typeof (value as Partial<PreservationEvidence>).preserved === "boolean";
