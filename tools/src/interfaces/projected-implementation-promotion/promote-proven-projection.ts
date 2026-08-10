import fs from "node:fs";
import path from "node:path";
import { TransactionalProjectionMaterializer } from "../../adapters/projection/transactional-projection-materializer.js";
import { NodeTargetToolchain } from "../../adapters/projection/node-target-toolchain.js";
import { PromoteProvenImplementationObligation } from "../../capabilities/projected-implementation-promotion/promote-proven-implementation/obligation.js";
import { PromoteProvenImplementationProvider } from "../../capabilities/projected-implementation-promotion/promote-proven-implementation/provider.js";
import type { PromotionEvidence } from "../../capabilities/projected-implementation-promotion/promote-proven-implementation/model.js";
import type { ObligationDisposition } from "../../model/semantic-model.js";
import type { ProjectionTarget } from "../../projection/model/projection-profile.js";
import { generateExecutionVector } from "../execution-vector-projection/generate-execution-vector.js";
import { evaluateExecutionProjection, evaluateStructuralProjection } from "../projection/evaluate-observation.js";
import { generateStructuralModel } from "../structural-model-projection/generate-structural-model.js";

export interface ProvenProjectionPromotionResult {
  readonly evidence: PromotionEvidence;
  readonly disposition: ObligationDisposition;
}

export async function promoteProvenProjection(options: {
  readonly repositoryRoot: string;
  readonly target: ProjectionTarget;
  readonly plane: "structural" | "execution";
}): Promise<ProvenProjectionPromotionResult> {
  const evaluation = options.plane === "structural"
    ? evaluateStructuralProjection(options.repositoryRoot, options.target)
    : evaluateExecutionProjection(options.repositoryRoot, options.target);
  if (!evaluation.observed || !evaluation.conforming) {
    throw new Error(`Cannot promote ${options.target} ${options.plane} projection without current conforming evidence.`);
  }
  const structuralPromotionOverrides = {
    csharp: { outputDirectory: "src/ScenarioKernel.Contracts", namespace: "ScenarioKernel.Contracts" },
    go: {},
    java: {},
    node: { outputDirectory: "src/contracts" },
    python: { outputDirectory: "src/scenario_kernel/contracts" }
  } as const;
  const plan = options.plane === "structural"
    ? generateStructuralModel(options.repositoryRoot, options.target, structuralPromotionOverrides[options.target]).plan
    : generateExecutionVector(options.repositoryRoot, options.target).plan;
  const managedExtensions = { csharp: [".cs"], go: [".go"], java: [".java"], node: [".ts"], python: [".py"] } as const;
  const preserveExistingFiles = options.plane === "structural" && ["csharp", "node", "python"].includes(options.target);
  const transaction = new TransactionalProjectionMaterializer(options.repositoryRoot).stage(plan, {
    preserveExistingFiles,
    managedFileExtensions: managedExtensions[options.target]
  });
  try {
    transaction.activate();
    const toolchain = new NodeTargetToolchain(options.repositoryRoot, options.target);
    if (!toolchain.available()) throw new Error(`Required '${options.target}' toolchain became unavailable before promotion.`);
    const compile = options.plane === "structural" ? toolchain.compileStructural() : toolchain.compileExecution();
    const behavior = options.plane === "execution" && compile.conforming ? toolchain.proveExecutionBehavior() : undefined;
    if (!compile.conforming || (behavior && !behavior.conforming)) {
      throw new Error(`Promoted candidate failed fresh ${options.plane} proof: ${compile.reason ?? compile.stderr ?? behavior?.reason ?? behavior?.stderr ?? "toolchain rejected candidate"}`);
    }
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }
  const manifestPath = path.join(transaction.destination, ".sda-projection-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { readonly files: readonly { readonly digest: string }[] };
  const evidence = await new PromoteProvenImplementationProvider().execute({
    proofConforming: true,
    committed: true,
    planDigests: plan.files.map((file) => file.digest),
    manifestDigests: manifest.files.map((file) => file.digest)
  });
  return { evidence, disposition: new PromoteProvenImplementationObligation().evaluate(evidence) };
}
