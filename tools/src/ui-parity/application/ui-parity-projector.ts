import fs from "node:fs";
import path from "node:path";
import { sha256 } from "../../primitives/sha256.js";
import { evaluateMechanicalSterility } from "../../consumer-projection/proof/mechanical-sterility-evaluator.js";
import type { ConsumerProjectionPlanFile } from "../../consumer-projection/model/consumer-projection-plan.js";
import type { UiEmbodimentTarget } from "../model/ui-parity.js";
import { canonicalDigest, loadUiParityWorkspace } from "../proof/canonical-ui-authority.js";

interface UiProjectionFile {
  readonly relativePath: string;
  readonly content: string;
  readonly digest: string;
  readonly sourcePointers: readonly string[];
}

interface UiEmbodimentCapability {
  readonly capabilityId: string;
  readonly status: "ADMITTED" | "DECLARED";
  readonly embodimentTarget: UiEmbodimentTarget;
  readonly implementationRef: string;
  readonly conformanceRef: string;
  readonly toolchainRequirements?: readonly string[];
}

function projected(relativePath: string, content: string, sourcePointers: readonly string[]): UiProjectionFile {
  return Object.freeze({ relativePath, content, digest: sha256(content), sourcePointers: Object.freeze([...sourcePointers]) });
}

function safe(value: unknown): string {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function renderBrowserHtml(title: unknown, target: "react" | "html"): string {
  const scripts = target === "react"
    ? "  <script src=\"/__sda/react/react.production.min.js\"></script>\n  <script src=\"/__sda/react/react-dom.production.min.js\"></script>\n"
    : "";
  return `<!doctype html>\n<!-- GENERATED PURE UI PROJECTION. Do not hand-edit. -->\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n  <title>${safe(title)}</title>\n  <link rel="stylesheet" href="/__sda/browser/authority-backed-application.css" />\n</head>\n<body>\n  <main id="sda-root"></main>\n${scripts}  <script type="module" src="./application.generated.mjs"></script>\n</body>\n</html>\n`;
}

function renderApplicationSeam(target: "react" | "html"): string {
  const module = target === "react" ? "/__sda/react/authority-backed-application.mjs" : "/__sda/html/authority-backed-dom-application.mjs";
  return `// GENERATED PURE UI PROJECTION SEAM. Do not hand-edit.\nimport mountAuthorityApplication from "${module}";\nmountAuthorityApplication("sda-root", "./authority/ui-authority.${target}.json");\n`;
}

function projectionPlan(files: readonly UiProjectionFile[]): readonly ConsumerProjectionPlanFile[] {
  return files.map((file) => ({ relativePath: file.relativePath, content: file.content, digest: file.digest,
    sourcePointers: file.sourcePointers, target: "shared" }));
}

export interface UiProjectionEvidence {
  readonly projectionType: "consumer-ui-embodiment-projection.v1";
  readonly applicationId: string;
  readonly authorityDigest: string;
  readonly vectorCorpusDigest: string;
  readonly targets: readonly UiEmbodimentTarget[];
  readonly declaredTargets: readonly UiEmbodimentTarget[];
  readonly outputDirectory: string;
  readonly files: readonly UiProjectionFile[];
  readonly executableOrigin: "PROJECTED_ONLY";
  readonly disposition: "PROJECTED";
}

export class UiParityProjector {
  constructor(private readonly repositoryRoot: string) {}

  project(workspaceRoot: string): UiProjectionEvidence {
    const documents = loadUiParityWorkspace(workspaceRoot);
    const catalogRef = "kernel/semantic-authority/consumer/sda-ui-embodiment-capabilities.semantic-authority.json";
    const objectModelRef = "kernel/semantic-authority/consumer/consumer-ui-object-model.semantic-authority.json";
    const objectModel = JSON.parse(fs.readFileSync(path.join(this.repositoryRoot, objectModelRef), "utf8"));
    const catalog = JSON.parse(fs.readFileSync(path.join(this.repositoryRoot, catalogRef), "utf8")) as { readonly capabilities: readonly UiEmbodimentCapability[] };
    const admitted = catalog.capabilities.filter((capability) => capability.status === "ADMITTED");
    const declared = catalog.capabilities.filter((capability) => capability.status === "DECLARED");
    if (admitted.length < 2) throw new Error("Cross-apply UI projection requires at least two admitted embodiment capabilities.");
    for (const capability of admitted) {
      if (!fs.existsSync(path.join(this.repositoryRoot, capability.implementationRef)) ||
          !fs.existsSync(path.join(this.repositoryRoot, capability.conformanceRef))) {
        throw new Error(`MISSING_SDA_UI_EMBODIMENT_CAPABILITY: '${capability.embodimentTarget}' is not admitted with implementation and conformance evidence.`);
      }
    }

    const outputRoot = path.join(path.resolve(workspaceRoot), "projected");
    const authorityContent = `${JSON.stringify(documents.authority, null, 2)}\n`;
    const identityContent = `${JSON.stringify(documents.identity, null, 2)}\n`;
    const vectorContent = `${JSON.stringify(documents.vectors, null, 2)}\n`;
    const coverageContent = `${JSON.stringify(documents.coverage, null, 2)}\n`;
    const objectModelContent = `${JSON.stringify(objectModel, null, 2)}\n`;
    const registry = {
      targetRegistryType: "consumer-ui-claimant-registry.v1",
      authorityDigest: documents.identity.authorityDigest,
      vectorCorpusDigest: canonicalDigest(documents.vectors),
      admittedTargets: admitted.map((capability) => capability.embodimentTarget),
      declaredTargets: declared.map((capability) => capability.embodimentTarget),
      claimants: catalog.capabilities.map((capability) => ({ capabilityId: capability.capabilityId,
        target: capability.embodimentTarget, status: capability.status,
        toolchainRequirements: capability.toolchainRequirements ?? [] }))
    };
    const files: UiProjectionFile[] = [
      projected("ui-parity/authority-identity.json", identityContent, [documents.authorityRef]),
      projected("ui-parity/vectors.json", vectorContent, [documents.vectorRef]),
      projected("ui-parity/experience-coverage.json", coverageContent, [documents.coverageRef]),
      projected("ui-parity/object-model.json", objectModelContent, [objectModelRef]),
      projected("ui-parity/targets.json", `${JSON.stringify(registry, null, 2)}\n`, [catalogRef, documents.authorityRef, documents.vectorRef])
    ];

    for (const target of admitted.map((capability) => capability.embodimentTarget).filter((value): value is "react" | "html" => value === "react" || value === "html")) {
      const targetFiles = [
        projected(`${target}/authority/ui-authority.${target}.json`, authorityContent, [documents.authorityRef]),
        projected(`${target}/authority/ui-authority.identity.json`, identityContent, [documents.authorityRef]),
        projected(`${target}/authority/ui-vectors.${target}.json`, vectorContent, [documents.vectorRef]),
        projected(`${target}/authority/ui-experience-coverage.${target}.json`, coverageContent, [documents.coverageRef]),
        projected(`${target}/authority/ui-object-model.${target}.json`, objectModelContent, [objectModelRef]),
        projected(`${target}/index.generated.html`, renderBrowserHtml(documents.authority.title, target), [documents.authorityRef]),
        projected(`${target}/application.generated.mjs`, renderApplicationSeam(target), [documents.authorityRef])
      ];
      const sterility = evaluateMechanicalSterility(projectionPlan(targetFiles));
      if (sterility.disposition !== "PURE_PROJECTION_CONFORMS") {
        throw new Error(`${target.toUpperCase()}_PROJECTION_STERILITY_FAILED: ${JSON.stringify(sterility.violations)}`);
      }
      targetFiles.push(projected(`${target}/projection-conformance.json`, `${JSON.stringify(sterility, null, 2)}\n`, [documents.authorityRef]));
      const manifest = {
        projectionManifestType: "consumer-ui-embodiment-projection-manifest.v1",
        generator: "scenario-driven-architecture/tools/src/ui-parity", target,
        admittedUiEmbodimentCapability: admitted.find((capability) => capability.embodimentTarget === target)?.capabilityId,
        authorityDigest: documents.identity.authorityDigest, objectModelDigest: canonicalDigest(objectModel),
        vectorCorpusDigest: canonicalDigest(documents.vectors), executableOrigin: "PROJECTED_ONLY",
        files: targetFiles.map((file) => ({ path: file.relativePath, digest: file.digest, sourcePointers: file.sourcePointers }))
      };
      targetFiles.push(projected(`${target}/projection-manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`,
        [documents.authorityRef, documents.vectorRef, documents.coverageRef, objectModelRef, catalogRef]));
      files.push(...targetFiles);
    }

    for (const file of files) {
      const destination = path.join(outputRoot, file.relativePath);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, file.content, "utf8");
    }
    return Object.freeze({
      projectionType: "consumer-ui-embodiment-projection.v1", applicationId: documents.identity.applicationId,
      authorityDigest: documents.identity.authorityDigest, vectorCorpusDigest: canonicalDigest(documents.vectors),
      targets: Object.freeze(admitted.map((capability) => capability.embodimentTarget)),
      declaredTargets: Object.freeze(declared.map((capability) => capability.embodimentTarget)),
      outputDirectory: outputRoot, files: Object.freeze(files), executableOrigin: "PROJECTED_ONLY", disposition: "PROJECTED"
    });
  }
}
