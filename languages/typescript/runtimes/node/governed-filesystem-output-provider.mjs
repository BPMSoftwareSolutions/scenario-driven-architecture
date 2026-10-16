import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createGovernedEffectContext } from "./native-mechanic-primitives.mjs";
import { unwrapEffectPayload } from "./external-credential-reference-binding-provider.mjs";

const INPUT_CONTRACT_ID = "governed-filesystem-output-input.v1";
const EVIDENCE_CONTRACT_ID = "governed-filesystem-output-evidence.v1";
const DEFAULT_MAXIMUM_BYTES = 8388608;
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

function sha256Bytes(bytes) {
  return `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
}

function refusal(reasonCode, detail) {
  const evidence = { contractId: EVIDENCE_CONTRACT_ID, disposition: "refused", reasonCode };
  if (typeof detail === "string" && detail.length > 0) evidence.detail = detail;
  return evidence;
}

function osCause(error) {
  return `${error?.code ?? "UNKNOWN"}: ${error?.message ?? "unknown filesystem failure"}`;
}

function observedEntry(candidate) {
  try {
    return fs.lstatSync(candidate);
  } catch (error) {
    // A parent that is a file makes every deeper entry unresolvable: Linux
    // reports ENOTDIR where Windows reports ENOENT. Both mean the entry cannot
    // exist; the collision itself surfaces as the write failure it is.
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    throw error;
  }
}

function resolvedRoots(configuration) {
  const allowedRoots = configuration?.allowedRoots;
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) return null;
  const roots = [];
  for (const declaredRoot of allowedRoots) {
    if (typeof declaredRoot !== "string" || declaredRoot.length === 0 || !path.isAbsolute(declaredRoot)) return null;
    let observed;
    try {
      observed = fs.lstatSync(declaredRoot);
    } catch {
      return null;
    }
    if (observed.isSymbolicLink() || !observed.isDirectory()) return null;
    try {
      roots.push(fs.realpathSync(declaredRoot));
    } catch {
      return null;
    }
  }
  return roots;
}

function relativePathSegments(relativePath) {
  if (typeof relativePath !== "string" || relativePath.length === 0 || relativePath.includes("\0")) return null;
  if (path.posix.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) return null;
  const segments = relativePath.replaceAll("\\", "/").split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return null;
  return segments;
}

function admittedBounds(configuration) {
  const mediaType = configuration?.mediaType;
  if (typeof mediaType !== "string" || mediaType.length === 0) return null;
  const overwrite = configuration?.overwrite ?? "refuse";
  if (overwrite !== "refuse" && overwrite !== "replace") return null;
  const maximumBytes = configuration?.maximumBytes ?? DEFAULT_MAXIMUM_BYTES;
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes <= 0) return null;
  return { mediaType, overwrite, maximumBytes };
}

function decodedArtifact(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const reference = payload.artifact;
  if (!reference || typeof reference !== "object" || Array.isArray(reference)) return null;
  if (typeof reference.contentDigest !== "string" || !SHA256_PATTERN.test(reference.contentDigest)) return null;
  if (!Number.isSafeInteger(reference.byteLength) || reference.byteLength < 0) return null;
  const contentBase64 = payload.contentBase64;
  if (typeof contentBase64 !== "string" || contentBase64.length % 4 !== 0 || !BASE64_PATTERN.test(contentBase64)) return null;
  const bytes = Buffer.from(contentBase64, "base64");
  if (bytes.toString("base64") !== contentBase64) return null;
  return { reference, bytes };
}

export function observeGovernedFilesystemOutput(configuration, input, context, suppliedEffectContext) {
  const effectContext = suppliedEffectContext ?? createGovernedEffectContext();
  const payload = unwrapEffectPayload(input, INPUT_CONTRACT_ID);
  const bounds = admittedBounds(configuration);
  if (bounds === null) return refusal("FILESYSTEM_ROOT_UNAUTHORIZED");
  let destination;
  try {
    // The destination is authorized when the resolved path stays under at
    // least one allowed root: each root is resolved in turn, the per-segment
    // symlink rules decide whether that root authorizes the path, and only a
    // path every root refuses is refused. Nested or overlapping roots do not
    // refuse; the first authorizing root materializes the destination.
    const roots = resolvedRoots(configuration);
    const segments = relativePathSegments(configuration?.relativePath);
    if (roots === null || segments === null) return refusal("FILESYSTEM_ROOT_UNAUTHORIZED");
    destination = null;
    for (const root of roots) {
      const candidate = path.resolve(root, ...segments);
      if (!candidate.startsWith(root + path.sep)) continue;
      let cursor = root;
      let escaped = false;
      for (const segment of segments) {
        cursor = path.join(cursor, segment);
        if (observedEntry(cursor)?.isSymbolicLink()) {
          escaped = true;
          break;
        }
      }
      if (escaped) continue;
      destination = candidate;
      break;
    }
    if (destination === null) return refusal("FILESYSTEM_ROOT_UNAUTHORIZED");
  } catch {
    return refusal("FILESYSTEM_ROOT_UNAUTHORIZED");
  }
  if (bounds.overwrite === "refuse" && observedEntry(destination) !== null) {
    return refusal("FILESYSTEM_OVERWRITE_REFUSED");
  }
  const artifact = decodedArtifact(payload);
  if (artifact === null) return refusal("FILESYSTEM_ARTIFACT_UNRESOLVED");
  if (artifact.bytes.length !== artifact.reference.byteLength ||
      sha256Bytes(artifact.bytes) !== artifact.reference.contentDigest) {
    return refusal("FILESYSTEM_ARTIFACT_DIGEST_MISMATCH");
  }
  if (artifact.bytes.length > bounds.maximumBytes) return refusal("FILESYSTEM_ARTIFACT_OVERSIZED");
  let temporary = null;
  try {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    temporary = `${destination}.${effectContext.randomId()}.tmp`;
    fs.writeFileSync(temporary, artifact.bytes);
    fs.renameSync(temporary, destination);
    temporary = null;
    const readback = fs.readFileSync(destination);
    return {
      contractId: EVIDENCE_CONTRACT_ID,
      disposition: "DELIVERED",
      surface: "filesystem",
      path: destination,
      mediaType: bounds.mediaType,
      byteLength: readback.length,
      contentDigest: sha256Bytes(readback)
    };
  } catch (error) {
    if (temporary !== null) {
      try {
        fs.rmSync(temporary, { force: true });
      } catch {
        temporary = null;
      }
    }
    return refusal("FILESYSTEM_WRITE_FAILED", osCause(error));
  }
}
