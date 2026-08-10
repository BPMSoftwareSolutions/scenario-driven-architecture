import type { DomainIsolationSourceFile } from "../../ports/consumer-projection/domain-isolation-repository.js";

export const BANNED_DOMAIN_TERMS = Object.freeze([
  "resume", "resumé", "applicant", "job", "hiring", "recruiter", "interview",
  "medical", "diagnosis", "patient", "invoice", "banking", "loan", "mortgage"
]);

export interface DomainIsolationEvidence {
  readonly evidenceType: "consumer-domain-isolation-evidence.v1";
  readonly scannedFiles: number;
  readonly violations: readonly { readonly file: string; readonly term: string }[];
  readonly valid: boolean;
  readonly disposition: "DOMAIN_ISOLATED" | "DOMAIN_LEAKAGE_DETECTED";
}

export class DomainIsolationEvaluator {
  evaluate(files: readonly DomainIsolationSourceFile[]): DomainIsolationEvidence {
    const violations: { file: string; term: string }[] = [];
    for (const file of files) {
      for (const term of BANNED_DOMAIN_TERMS) {
        if (new RegExp(`\\b${term}\\b`, "i").test(file.content)) violations.push({ file: file.path, term });
      }
    }
    return Object.freeze({
      evidenceType: "consumer-domain-isolation-evidence.v1",
      scannedFiles: files.length,
      violations: Object.freeze(violations),
      valid: violations.length === 0,
      disposition: violations.length === 0 ? "DOMAIN_ISOLATED" : "DOMAIN_LEAKAGE_DETECTED"
    });
  }
}
