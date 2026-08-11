import fs from "node:fs";
import path from "node:path";
import { sha256 } from "../../primitives/sha256.js";
import { evaluateMechanicalSterility } from "../../consumer-projection/proof/mechanical-sterility-evaluator.js";
import type { ConsumerProjectionPlanFile } from "../../consumer-projection/model/consumer-projection-plan.js";
import { canonicalDigest, loadUiParityWorkspace } from "../proof/canonical-ui-authority.js";

interface UiProjectionFile {
  readonly relativePath: string;
  readonly content: string;
  readonly digest: string;
  readonly sourcePointers: readonly string[];
}

function projected(relativePath: string, content: string, sourcePointers: readonly string[]): UiProjectionFile {
  return Object.freeze({ relativePath, content, digest: sha256(content), sourcePointers: Object.freeze([...sourcePointers]) });
}

function renderHtml(title: unknown): string {
  const safeTitle = String(title).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<!doctype html>\n<!-- GENERATED PURE UI PROJECTION. Do not hand-edit. -->\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n  <title>${safeTitle}</title>\n  <link rel="stylesheet" href="/__sda/react/authority-backed-application.css" />\n</head>\n<body>\n  <main id="sda-root"></main>\n  <script src="/__sda/react/react.production.min.js"></script>\n  <script src="/__sda/react/react-dom.production.min.js"></script>\n  <script type="module" src="./application.generated.mjs"></script>\n</body>\n</html>\n`;
}

function renderApplicationSeam(): string {
  return `// GENERATED PURE UI PROJECTION SEAM. Do not hand-edit.\nimport mountAuthorityApplication from "/__sda/react/authority-backed-application.mjs";\nmountAuthorityApplication("sda-root", "./authority/ui-authority.react.json");\n`;
}

export interface UiProjectionEvidence {
  readonly projectionType: "consumer-ui-embodiment-projection.v1";
  readonly applicationId: string;
  readonly authorityDigest: string;
  readonly vectorCorpusDigest: string;
  readonly targets: readonly ["wpf", "react"];
  readonly outputDirectory: string;
  readonly files: readonly UiProjectionFile[];
  readonly executableOrigin: "PROJECTED_ONLY";
  readonly disposition: "PROJECTED";
}

export class UiParityProjector {
  constructor(private readonly repositoryRoot: string) {}

  project(workspaceRoot: string): UiProjectionEvidence {
    const documents = loadUiParityWorkspace(workspaceRoot);
    const catalogPath = path.join(this.repositoryRoot, "kernel", "semantic-authority", "consumer", "sda-ui-embodiment-capabilities.semantic-authority.json");
    const objectModelRef = "kernel/semantic-authority/consumer/consumer-ui-object-model.semantic-authority.json";
    const objectModel = JSON.parse(fs.readFileSync(path.join(this.repositoryRoot, objectModelRef), "utf8"));
    const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8")) as { readonly capabilities?: readonly Readonly<Record<string, unknown>>[] };
    for (const target of ["wpf", "react"] as const) {
      const capability = catalog.capabilities?.find((candidate) => candidate.embodimentTarget === target);
      if (!capability || capability.status !== "ADMITTED" || typeof capability.implementationRef !== "string" ||
          typeof capability.conformanceRef !== "string" || !fs.existsSync(path.join(this.repositoryRoot, capability.implementationRef)) ||
          !fs.existsSync(path.join(this.repositoryRoot, capability.conformanceRef))) {
        throw new Error(`MISSING_SDA_UI_EMBODIMENT_CAPABILITY: '${target}' is not admitted with implementation and conformance evidence.`);
      }
    }
    const outputRoot = path.join(path.resolve(workspaceRoot), "projected");
    const authorityContent = `${JSON.stringify(documents.authority, null, 2)}\n`;
    const identityContent = `${JSON.stringify(documents.identity, null, 2)}\n`;
    const vectorContent = `${JSON.stringify(documents.vectors, null, 2)}\n`;
    const coverageContent = `${JSON.stringify(documents.coverage, null, 2)}\n`;
    const objectModelContent = `${JSON.stringify(objectModel, null, 2)}\n`;
    const files = [
      projected("ui-parity/authority-identity.json", identityContent, [documents.authorityRef]),
      projected("ui-parity/vectors.json", vectorContent, [documents.vectorRef]),
      projected("ui-parity/experience-coverage.json", coverageContent, [documents.coverageRef]),
      projected("ui-parity/object-model.json", objectModelContent, [objectModelRef]),
      projected("react/authority/ui-authority.react.json", authorityContent, [documents.authorityRef]),
      projected("react/authority/ui-authority.identity.json", identityContent, [documents.authorityRef]),
      projected("react/authority/ui-vectors.react.json", vectorContent, [documents.vectorRef]),
      projected("react/authority/ui-experience-coverage.react.json", coverageContent, [documents.coverageRef]),
      projected("react/authority/ui-object-model.react.json", objectModelContent, [objectModelRef]),
      projected("react/index.generated.html", renderHtml(documents.authority.title), [documents.authorityRef]),
      projected("react/application.generated.mjs", renderApplicationSeam(), [documents.authorityRef])
    ];
    const executableFiles = files.map((file): ConsumerProjectionPlanFile => ({
      relativePath: file.relativePath,
      content: file.content,
      digest: file.digest,
      sourcePointers: file.sourcePointers,
      target: "shared"
    }));
    const sterility = evaluateMechanicalSterility(executableFiles);
    if (sterility.disposition !== "PURE_PROJECTION_CONFORMS") {
      throw new Error(`REACT_PROJECTION_STERILITY_FAILED: ${JSON.stringify(sterility.violations)}`);
    }
    files.push(projected("react/projection-conformance.json", `${JSON.stringify(sterility, null, 2)}\n`, [documents.authorityRef]));
    const manifest = {
      projectionManifestType: "consumer-ui-embodiment-projection-manifest.v1",
      generator: "scenario-driven-architecture/tools/src/ui-parity",
      admittedUiEmbodimentCapabilities: ["sda-wpf-ui.v1", "sda-react-ui.v1"],
      authorityDigest: documents.identity.authorityDigest,
      objectModelDigest: canonicalDigest(objectModel),
      vectorCorpusDigest: canonicalDigest(documents.vectors),
      executableOrigin: "PROJECTED_ONLY",
      files: files.map((file) => ({ path: file.relativePath, digest: file.digest, sourcePointers: file.sourcePointers }))
    };
    files.push(projected("react/projection-manifest.json", `${JSON.stringify(manifest, null, 2)}\n`, [documents.authorityRef, documents.vectorRef, documents.coverageRef, objectModelRef]));
    for (const file of files) {
      const destination = path.join(outputRoot, file.relativePath);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, file.content, "utf8");
    }
    return Object.freeze({
      projectionType: "consumer-ui-embodiment-projection.v1",
      applicationId: documents.identity.applicationId,
      authorityDigest: documents.identity.authorityDigest,
      vectorCorpusDigest: canonicalDigest(documents.vectors),
      targets: Object.freeze(["wpf", "react"] as const),
      outputDirectory: outputRoot,
      files: Object.freeze(files),
      executableOrigin: "PROJECTED_ONLY",
      disposition: "PROJECTED"
    });
  }
}
