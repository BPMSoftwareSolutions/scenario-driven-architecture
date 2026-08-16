import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { valueAt } from "./native-mechanic-primitives.mjs";

const fsShaperModules = new Map();

async function loadFsShaper(fsShaperRootUrl) {
  const root = fileURLToPath(fsShaperRootUrl);
  const cached = fsShaperModules.get(root);
  if (cached) return cached;
  const tsxApiUrl = pathToFileURL(path.join(root, "node_modules", "tsx", "dist", "esm", "api", "index.mjs"));
  const { tsImport } = await import(tsxApiUrl.href);
  const shaper = await tsImport(pathToFileURL(path.join(root, "semantic-authority", "shapes-file-system.ts")).href, {
    parentURL: pathToFileURL(path.join(root, "sda-platform-provider.mjs")).href
  });
  fsShaperModules.set(root, shaper);
  return shaper;
}

export async function invokeBatchFsShaper(configuration, input, context, bindingUrl) {
  const required = ["fsShaperRootRef", "lineageMode"];
  const missing = required.filter((property) => configuration?.[property] === undefined || configuration?.[property] === "");
  if (missing.length > 0) throw new Error(`BATCH_FS_SHAPER_CONFIGURATION_MISSING: '${missing.join(",")}'`);
  if (configuration.lineageMode !== "retain-effect-lineage") throw new Error("BATCH_FS_SHAPER_LINEAGE_MODE_UNSUPPORTED");
  const shape = configuration.shape ?? valueAt(input, configuration.shapePath);
  const sourceRootRef = configuration.sourceRootRef ?? valueAt(input, configuration.sourceRootPath);
  const targetRootRef = configuration.targetRootRef ?? valueAt(input, configuration.targetRootPath);
  if (!shape || typeof shape !== "object" || Array.isArray(shape)) throw new Error("BATCH_FS_SHAPER_SHAPE_MISSING");
  if (typeof sourceRootRef !== "string" || typeof targetRootRef !== "string") throw new Error("BATCH_FS_SHAPER_ROOTS_MISSING");
  const rootUrl = new URL(configuration.fsShaperRootRef, bindingUrl);
  const sourceRootUrl = new URL(sourceRootRef, bindingUrl);
  const targetRootUrl = new URL(targetRootRef, bindingUrl);
  for (const url of [rootUrl, sourceRootUrl, targetRootUrl]) if (url.protocol !== "file:") throw new Error("BATCH_FS_SHAPER_LOCAL_FILE_AUTHORITY_REQUIRED");
  const shaper = await loadFsShaper(rootUrl);
  const receipt = await shaper.shapesFileSystem(structuredClone(shape), {
    sourceRoot: fileURLToPath(sourceRootUrl),
    targetRoot: fileURLToPath(targetRootUrl)
  });
  return {
    carrierType: "batch-file-system-shape-evidence.v1",
    receipt,
    acceptanceClaimed: false,
    effectLineage: [...(configuration.lineage ?? []), context.rootExecutionId].filter(Boolean)
  };
}
