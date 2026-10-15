export type IngressClassification = 'AUTHORITATIVE_CAPTURE' | 'CALLER_SUPPLIED' | 'UNKNOWN';

/**
 * The captured `execution-ingress.v1` block attached to an admission: the
 * authoritative surface the call entered on, the receipt of an authoritative
 * capture, the client the ingress authenticated, the authored classification
 * with its basis, and any caller-supplied label kept strictly separate. The
 * classification is authored from the capture, never inferred from the
 * endpoint or the caller's claim, and callerSuppliedLabel never rides any
 * other member.
 */
export interface ExecutionIngressCapture {
  surface: string;
  receiptRef: string | null;
  authenticatedClientRef: string | null;
  classification: IngressClassification;
  classificationBasis: string;
  callerSuppliedLabel: string | null;
}

export interface IngressEvidence {
  authenticatedClientRef?: string | null;
  callerSuppliedLabel?: string | null;
}

export interface IngressCaptureEvidence extends IngressEvidence {
  surface: string;
}

function held(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Author the declared ingress capture from what the ingress actually holds.
 * AUTHORITATIVE_CAPTURE requires an authenticated client; CALLER_SUPPLIED is
 * the honest state when the only attribution is the caller's own label;
 * UNKNOWN is the honest state when no authorized-ingress capture evidence
 * exists. No member is ever upgraded from the caller's claim.
 */
export function authorIngressCapture(evidence: IngressCaptureEvidence): ExecutionIngressCapture {
  const authenticatedClientRef = held(evidence.authenticatedClientRef);
  const callerSuppliedLabel = held(evidence.callerSuppliedLabel);
  if (authenticatedClientRef !== null) {
    return {
      surface: evidence.surface,
      receiptRef: null,
      authenticatedClientRef,
      classification: 'AUTHORITATIVE_CAPTURE',
      classificationBasis: `the ingress authenticated the client at the declared surface ${evidence.surface}`,
      callerSuppliedLabel
    };
  }
  if (callerSuppliedLabel !== null) {
    return {
      surface: evidence.surface,
      receiptRef: null,
      authenticatedClientRef: null,
      classification: 'CALLER_SUPPLIED',
      classificationBasis: "no authorized-ingress capture attributed a client; the only attribution is the caller's own label",
      callerSuppliedLabel
    };
  }
  return {
    surface: evidence.surface,
    receiptRef: null,
    authenticatedClientRef: null,
    classification: 'UNKNOWN',
    classificationBasis: 'no authorized-ingress capture evidence exists for this call',
    callerSuppliedLabel: null
  };
}
