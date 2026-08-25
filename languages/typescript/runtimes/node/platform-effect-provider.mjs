import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { valueAt } from "./native-mechanic-primitives.mjs";

function admittedRoot(bindingUrl, options) {
  const root = options.testExecution === true
    ? options.testArtifactRoot
    : path.dirname(fileURLToPath(bindingUrl));
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("PLATFORM_EFFECT_ROOT_INVALID");
  return fs.realpathSync(root);
}

export function readFileBytes({ bindingUrl, input, configuration, options = {} }) {
  const declaredPath = configuration.path ?? valueAt(input, configuration.pathPath ?? "location");
  if (typeof declaredPath !== "string" || declaredPath.length === 0) throw new Error("READ_FILE_BYTES_PATH_MISSING");
  const root = admittedRoot(bindingUrl, options);
  const candidate = path.isAbsolute(declaredPath) ? path.resolve(declaredPath) : path.resolve(root, declaredPath);
  const relative = path.relative(root, candidate);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("READ_FILE_BYTES_PATH_OUTSIDE_ADMITTED_ROOT");
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile() || fs.lstatSync(candidate).isSymbolicLink()) {
    throw new Error("READ_FILE_BYTES_TARGET_INVALID");
  }
  const bytes = fs.readFileSync(candidate);
  const observedSha256 = `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
  const expectedSha256 = configuration.expectedSha256Path
    ? valueAt(input, configuration.expectedSha256Path)
    : undefined;
  if (configuration.outputMode === "binary-artifact-readback-observation.v2") {
    return Object.freeze({
      observationType: "binary-artifact-readback-observation.v2",
      destination: candidate,
      byteLength: bytes.length,
      sha256: observedSha256,
      expectedSha256,
      equal: observedSha256 === expectedSha256
    });
  }
  return Object.freeze({
    contractId: "mechanic:read-file-bytes:outcome.v1",
    path: candidate,
    bytesBase64: bytes.toString("base64"),
    byteLength: bytes.length,
    sha256: observedSha256
  });
}

const graphMechanics = new Map([
  ["read-file-bytes", readFileBytes]
]);

export function invokePlatformEffectMechanic(mechanicId, request) {
  const provider = graphMechanics.get(mechanicId);
  if (!provider) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${mechanicId}'`);
  return provider(request);
}
