import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

function usage() {
  console.error("Usage: node inspect-presentation.mjs <deck.pptx> [--max-chars <number>]");
}

function parseArgs(argv) {
  const options = { maxChars: 30000 };
  const positional = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--max-chars") {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value <= 0) {
        throw new Error("--max-chars must be a positive integer.");
      }
      options.maxChars = value;
      index += 1;
    } else if (token.startsWith("--")) {
      throw new Error(`Unknown option: ${token}`);
    } else {
      positional.push(token);
    }
  }

  if (positional.length !== 1) {
    usage();
    process.exit(2);
  }

  return { sourcePath: path.resolve(positional[0]), ...options };
}

async function loadArtifactTool() {
  try {
    return await import("@oai/artifact-tool");
  } catch (originalError) {
    const runtimeNodeModules = process.env.RUNTIME_NODE_MODULES;
    if (!runtimeNodeModules) {
      throw new Error(
        "Could not load @oai/artifact-tool. Run with the bundled presentation runtime or set RUNTIME_NODE_MODULES.",
        { cause: originalError },
      );
    }

    const requireFromRuntime = createRequire(path.join(path.resolve(runtimeNodeModules), "package.json"));
    const artifactToolPath = requireFromRuntime.resolve("@oai/artifact-tool");
    return import(pathToFileURL(artifactToolPath).href);
  }
}

let args;
try {
  args = parseArgs(process.argv.slice(2));
  const stat = await fs.stat(args.sourcePath);
  if (!stat.isFile()) throw new Error("Path is not a file.");
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(2);
}

const { FileBlob, PresentationFile } = await loadArtifactTool();
const presentation = await PresentationFile.importPptx(await FileBlob.load(args.sourcePath));
const snapshot = await presentation.inspect({
  kind: "deck,slide,textbox,shape,image,notes,layout",
  include: "id,slide,name,title,textPreview,textChars,textLines,bbox,bboxUnit,alt,isPlaceholder,placeholders",
  maxChars: args.maxChars,
});

console.log(snapshot.ndjson);
console.log(JSON.stringify({
  file: args.sourcePath,
  slideCount: presentation.slides.items.length,
  masterCount: presentation.masters.items.length,
  layoutCount: presentation.layouts.items.length,
  masters: presentation.masters.items.map((item) => ({ id: item.id, name: item.name })),
  layouts: presentation.layouts.items.map((item) => ({
    id: item.id,
    name: item.name,
    placeholders: item.placeholders.summary(),
  })),
}, null, 2));
