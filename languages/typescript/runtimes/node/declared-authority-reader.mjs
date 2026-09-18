import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDataAccess } from "../../src/kernel/bootstrap/data-access.mjs";

// One shared reader for a provider authority that is declared data. The
// authority content is served by the kernel's declared data-access read
// (`provider-authority`): the invocation carrier resolves the binding's
// `providerAuthorityRef` against the model's declared authority rows and
// attaches the exact bytes to the port context as `declaredAuthorities`. Each
// provider then verifies the requested digest over those bytes, exactly as it
// verified the local file before. The file protocol remains only as the legacy
// fallback for a direct provider call with no declared invocation context.
export const PROVIDER_AUTHORITY_READ_ID = "provider-authority";

const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/u;

const DEFAULT_CODES = Object.freeze({
  incomplete: "PROVIDER_AUTHORITY_BINDING_INCOMPLETE",
  localFileRequired: "PROVIDER_AUTHORITY_LOCAL_FILE_REQUIRED",
  digestMismatch: (reference) => `PROVIDER_AUTHORITY_DIGEST_MISMATCH:${reference}`
});

export function sha256Bytes(bytes) {
  return `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
}

function digestMismatch(code, reference) {
  return typeof code === "function" ? code(reference) : code;
}

function contentBytes(content) {
  if (Buffer.isBuffer(content)) return content;
  if (content && typeof content === "object" && typeof content.base64 === "string") {
    return Buffer.from(content.base64, "base64");
  }
  if (typeof content === "string") return Buffer.from(content, "base64");
  throw new Error("PROVIDER_AUTHORITY_CONTENT_UNREADABLE");
}

function declaredBytes(source, reference) {
  if (source === null || typeof source !== "object" || Buffer.isBuffer(source)) return null;
  const declared = source.declaredAuthorities?.[reference];
  if (declared !== undefined) return declared.bytes;
  if (typeof source.readDeclaredAuthority === "function") return source.readDeclaredAuthority(reference);
  return null;
}

// The declared authority host. A caller that owns the pinned read session
// supplies `readQuery` (the kernel boot and the estate preflight do); a test or
// an already assembled context may supply `readProviderAuthority` or a
// `dataAccess` read surface directly.
async function declaredAuthorityRead(context) {
  if (typeof context?.readProviderAuthority === "function") return context.readProviderAuthority;
  if (context?.dataAccess && typeof context.dataAccess.read === "function") {
    return (input) => context.dataAccess.read(PROVIDER_AUTHORITY_READ_ID, input, { retainObjects: false, rowLimit: 10 });
  }
  if (typeof context?.readQuery === "function") {
    const dataAccess = await createDataAccess({ query: context.readQuery, sdaRoot: context.sdaRoot });
    return (input) => dataAccess.read(PROVIDER_AUTHORITY_READ_ID, input, { retainObjects: false, rowLimit: 10 });
  }
  return null;
}

// Resolve one port binding's declared provider authority through the kernel's
// declared data-access read. Returns null when the binding declares none or the
// invocation has no declared-read host. The content is not verified here: the
// provider verifies its requested digest so the provider's own error code and
// ordering are preserved.
export async function readDeclaredPortAuthority(configuration, context) {
  const reference = configuration?.providerAuthorityRef;
  if (typeof reference !== "string" || reference.length === 0) return null;
  const read = await declaredAuthorityRead(context);
  if (read === null) return null;
  const result = await read({ reference, digest: configuration?.providerAuthorityDigest });
  const record = result?.recordsets?.[0]?.[0];
  if (record === undefined) throw new Error(`PROVIDER_AUTHORITY_NOT_DECLARED:${reference}`);
  return { reference, bytes: contentBytes(record.content_bytes) };
}

// The carrier seam: return the invocation context with the binding's declared
// authority attached, or the unchanged context when there is nothing declared.
export async function declaredAuthorityPortContext(binding, context) {
  const declared = await readDeclaredPortAuthority(binding?.configuration, context);
  if (declared === null) return context;
  return { ...context, declaredAuthorities: { ...(context?.declaredAuthorities ?? {}), [declared.reference]: declared } };
}

// The provider seam. A `declaredAuthorities` entry (or an injected synchronous
// reader) wins over the binding URL; without one the legacy file read keeps the
// direct-call conformance paths unchanged.
export function readBoundProviderAuthority(reference, expectedDigest, contextOrBindingUrl, codes = DEFAULT_CODES) {
  if (typeof reference !== "string" || reference.length === 0 || !DIGEST_PATTERN.test(expectedDigest ?? "")) {
    throw new Error(codes.incomplete);
  }
  const declared = declaredBytes(contextOrBindingUrl, reference);
  if (declared !== null) {
    const actual = sha256Bytes(declared);
    if (actual !== expectedDigest) throw new Error(digestMismatch(codes.digestMismatch, reference));
    return { reference, digest: actual, bytes: declared };
  }
  if (typeof contextOrBindingUrl !== "string" && !(contextOrBindingUrl instanceof URL)) {
    throw new Error(codes.localFileRequired);
  }
  const url = new URL(reference, contextOrBindingUrl);
  if (url.protocol !== "file:") throw new Error(codes.localFileRequired);
  const bytes = fs.readFileSync(fileURLToPath(url));
  const actual = sha256Bytes(bytes);
  if (actual !== expectedDigest) throw new Error(digestMismatch(codes.digestMismatch, reference));
  return { reference, digest: actual, bytes };
}
