import type { SourceFact } from "../../../model/semantic-model.js"; import type { ImplementationAdmission } from "../../../conformance/model/conformance-evidence-set.js";
import { isNonEmptyString, isRecord, isSourceFact } from "../../../conformance/model/runtime-contracts.js";
import { isImplementationAdmissionEvidence } from "../../kernel-implementation-admission/decide-implementation-admission/model.js";
export interface PublishImplementationEvidenceInput { readonly admission: ImplementationAdmission; readonly generatedAt: SourceFact<string>; readonly proofInputDigest: string }
export interface PublishedImplementationEvidence extends Omit<ImplementationAdmission, "details"> { readonly conformanceType: "scenario-kernel-admission-result.v1"; readonly generatedAt: string; readonly proofInputDigest: string; readonly details: Readonly<Record<string, unknown>> }
export type PublishImplementationEvidenceEvidence = PublishedImplementationEvidence;
export const isPublishImplementationEvidenceInput = (value: unknown): value is PublishImplementationEvidenceInput =>
  isRecord(value) &&
  isImplementationAdmissionEvidence(value["admission"]) &&
  isSourceFact(value["generatedAt"], isNonEmptyString) &&
  /^sha256:[0-9a-f]{64}$/.test(String(value["proofInputDigest"]));

export const isPublishedImplementationEvidence = (value: unknown): value is PublishedImplementationEvidence =>
  isRecord(value) &&
  value["conformanceType"] === "scenario-kernel-admission-result.v1" &&
  isNonEmptyString(value["generatedAt"]) &&
  /^sha256:[0-9a-f]{64}$/.test(String(value["proofInputDigest"])) &&
  isImplementationAdmissionEvidence(value);
