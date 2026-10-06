import crypto from "node:crypto";
import { normalizeCanonicalRecord } from "./canonical-encoding/canonical-record.mjs";

export function canonicalApplicationDigest(value) {
  const canonical = normalizeCanonicalRecord(JSON.stringify(value), { recordType: "any" });
  return `sha256:${crypto.createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}
