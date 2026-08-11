import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";
import type {
  ConsumerSourceObservationAdmission,
  ConsumerSourceObservationProvider,
  ConsumerSourceObservationRequest,
  ConsumerSourceObservationResolution
} from "../../ports/consumer-projection/consumer-source-observation-provider.js";

const SOURCE_TYPE = "ui-file-source-envelope.v1";
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;

interface FileSourceEnvelope extends JsonRecord {
  readonly fileName: string;
  readonly mediaType: string;
  readonly contentBase64: string;
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parsedEnvelope(sourceValue: unknown): { readonly candidate: boolean; readonly envelope?: FileSourceEnvelope } {
  if (typeof sourceValue !== "string") return { candidate: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(sourceValue);
  } catch {
    return { candidate: false };
  }
  if (!isRecord(parsed)) return { candidate: false };
  const candidate = ["fileName", "mediaType", "contentBase64"].some((property) =>
    Object.prototype.hasOwnProperty.call(parsed, property)
  );
  if (!candidate) return { candidate: false };
  const properties = Object.keys(parsed).sort();
  if (
    properties.length !== 3 ||
    properties[0] !== "contentBase64" ||
    properties[1] !== "fileName" ||
    properties[2] !== "mediaType" ||
    typeof parsed.fileName !== "string" || parsed.fileName.trim().length === 0 ||
    typeof parsed.mediaType !== "string" || parsed.mediaType.trim().length === 0 ||
    typeof parsed.contentBase64 !== "string"
  ) {
    return { candidate: true };
  }
  return {
    candidate: true,
    envelope: {
      fileName: parsed.fileName.trim(),
      mediaType: parsed.mediaType.trim().toLowerCase(),
      contentBase64: parsed.contentBase64
    }
  };
}

function decodedBytes(envelope: FileSourceEnvelope): Buffer | null {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(envelope.contentBase64)) {
    return null;
  }
  const bytes = Buffer.from(envelope.contentBase64, "base64");
  return bytes.toString("base64") === envelope.contentBase64 ? bytes : null;
}

function admittedTextMediaType(mediaType: string): boolean {
  return mediaType.startsWith("text/") || mediaType === "application/json";
}

export class NodeTextSourceObservationProvider implements ConsumerSourceObservationProvider {
  readonly providerId = "sda-node-text-source-observation.v1";

  admit(sourceValue: unknown): ConsumerSourceObservationAdmission {
    const parsed = parsedEnvelope(sourceValue);
    if (!parsed.candidate) return { disposition: "NOT_APPLICABLE" };
    if (!parsed.envelope) {
      return {
        disposition: "UNSUPPORTED",
        sourceType: SOURCE_TYPE,
        code: "SOURCE_OBSERVATION_ENVELOPE_INVALID",
        reason: "fileName, mediaType, and canonical contentBase64 are required."
      };
    }
    const bytes = decodedBytes(parsed.envelope);
    if (!bytes) {
      return {
        disposition: "UNSUPPORTED",
        sourceType: SOURCE_TYPE,
        mediaType: parsed.envelope.mediaType,
        code: "SOURCE_OBSERVATION_ENVELOPE_INVALID",
        reason: "contentBase64 must be canonical Base64."
      };
    }
    if (bytes.length > MAX_SOURCE_BYTES) {
      return {
        disposition: "UNSUPPORTED",
        sourceType: SOURCE_TYPE,
        mediaType: parsed.envelope.mediaType,
        code: "SOURCE_OBSERVATION_SIZE_LIMIT_EXCEEDED",
        reason: `source bytes exceed the ${MAX_SOURCE_BYTES}-byte reference-provider limit.`
      };
    }
    if (!admittedTextMediaType(parsed.envelope.mediaType)) {
      return {
        disposition: "UNSUPPORTED",
        sourceType: SOURCE_TYPE,
        mediaType: parsed.envelope.mediaType,
        code: "SOURCE_OBSERVATION_MEDIA_TYPE_NOT_SUPPORTED",
        reason: `provider '${this.providerId}' admits UTF-8 text media only.`
      };
    }
    return {
      disposition: "SUPPORTED",
      sourceType: SOURCE_TYPE,
      mediaType: parsed.envelope.mediaType
    };
  }

  async observe(request: ConsumerSourceObservationRequest): Promise<ConsumerSourceObservationResolution> {
    const admission = this.admit(request.sourceValue);
    if (admission.disposition !== "SUPPORTED") {
      const code = admission.disposition === "UNSUPPORTED"
        ? admission.code
        : "SOURCE_OBSERVATION_NOT_APPLICABLE";
      const reason = admission.disposition === "UNSUPPORTED"
        ? admission.reason
        : "source value is not a file-source envelope.";
      throw new Error(`${code}: ${reason}`);
    }
    const envelope = parsedEnvelope(request.sourceValue).envelope!;
    const bytes = decodedBytes(envelope)!;
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("SOURCE_OBSERVATION_TEXT_ENCODING_INVALID: source bytes are not valid UTF-8.");
    }
    const contentDigest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    const observation = Object.freeze({
      observationType: "consumer-source-observation.v1",
      sourceType: SOURCE_TYPE,
      sourceRole: request.sourceRole,
      fileName: envelope.fileName,
      mediaType: envelope.mediaType,
      byteLength: bytes.length,
      contentDigest,
      text
    });
    return Object.freeze({
      disposition: "OBSERVED",
      observation,
      evidence: Object.freeze({
        evidenceType: "consumer-source-observation-evidence.v1",
        providerId: this.providerId,
        sourceType: SOURCE_TYPE,
        sourceRole: request.sourceRole,
        mediaType: envelope.mediaType,
        byteLength: bytes.length,
        contentDigest
      })
    });
  }
}
