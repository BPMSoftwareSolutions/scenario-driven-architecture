import { sha256 } from "../../primitives/sha256.js";
import type {
  ConsumerProjectionPlan,
  ConsumerProjectionPlanFile
} from "../model/consumer-projection-plan.js";

export const FORBIDDEN_EXECUTABLE_MECHANICS = Object.freeze({
  branch: /\b(?:if|else|switch|case)\b|\?\s*[^.]/,
  iteration: /\b(?:for|while|map|flatMap|reduce|forEach)\b/,
  "exception-handling": /\b(?:try|catch|finally)\b/,
  throw: /\bthrow\b/,
  "object-construction": /\bnew\s+[A-Za-z_$]|(?:^|[=(,])\s*\{\s*[A-Za-z_$"']/m,
  serialization: /\b(?:JSON\.(?:parse|stringify)|serialize|deserialize)\b/,
  normalization: /\bnormaliz(?:e|ation)\b/i,
  validation: /\b(?:validate|validator|assert)\b/i,
  fallback: /\b(?:fallback|default)\b|\?\?|\|\|/i,
  retry: /\bretr(?:y|ies)\b/i,
  "state-mutation": /(?:\+\+|--|\.(?:push|pop|shift|unshift|splice)\s*\()/,
  "meaning-hidden-in-text": /(?:score\s*[><=]|business\s*rule|domain\s*logic)/i
});

export type ForbiddenMechanic = keyof typeof FORBIDDEN_EXECUTABLE_MECHANICS;

export interface MechanicalSterilityEvidence {
  readonly conformanceType: "projected-artifact-mechanical-sterility.v1";
  readonly sourceOrigin: "PROJECTED";
  readonly forbiddenExecutableMechanics: Readonly<Record<ForbiddenMechanic, number>>;
  readonly violations: readonly {
    readonly file: string;
    readonly mechanic: ForbiddenMechanic;
    readonly count: number;
  }[];
  readonly disposition: "PURE_PROJECTION_CONFORMS" | "PROJECTED_EXECUTION_MECHANIC_VIOLATION";
}

function executable(file: ConsumerProjectionPlanFile): boolean {
  return /\.(?:js|mjs|cjs|ts|tsx|cs|py|java)$/.test(file.relativePath);
}

function recognizedSeam(file: ConsumerProjectionPlanFile): boolean {
  const base = file.relativePath.split("/").at(-1) ?? "";
  if (base === "Program.generated.cs") {
    return /^\/\/ GENERATED PURE PROJECTION SEAM\. Do not hand-edit\.\nusing ScenarioKernel\.Adapters\.Consumer;\nreturn await AdmittedConsumerPlatform\.RunAsync\("authority\/application-binding\.csharp\.json", args\);\n$/.test(file.content);
  }
  if (base === "ProjectedConsumerClient.generated.cs") {
    return /^\/\/ GENERATED PURE PROJECTION SEAM\. Do not hand-edit\.\nusing System\.Text\.Json\.Nodes;\nusing ScenarioKernel\.Adapters\.Consumer;\n\nnamespace ScenarioKernel\.ProjectedConsumer;\n\npublic sealed class ProjectedConsumerClient\n\{\n    private readonly string _bindingPath;\n\n    public ProjectedConsumerClient\(string bindingPath\)\n    \{\n        _bindingPath = bindingPath;\n    \}\n\n    public static ProjectedConsumerClient CreateDefault\(\) =>\n        new\(Path\.Combine\(AppContext\.BaseDirectory, "authority", "application-binding\.csharp\.json"\)\);\n\n    public Task<ConsumerExecutionResult> ExecuteAsync\(JsonNode input, CancellationToken cancellationToken = default\) =>\n        AdmittedConsumerPlatform\.ExecuteAsync\(_bindingPath, input, cancellationToken\);\n\n    public ValueTask<JsonNode\?> QueryAsync\(\n        JsonNode profile,\n        string queryId,\n        JsonObject\? parameters = null,\n        CancellationToken cancellationToken = default\) =>\n        AdmittedConsumerPlatform\.QueryAsync\(_bindingPath, profile, queryId, parameters, cancellationToken\);\n\}\n$/.test(file.content);
  }
  if (base === "consumer.generated.py") {
    return /^# GENERATED PURE PROJECTION SEAM\. Do not hand-edit\.\nfrom scenario_kernel\.platform\.consumer import main\n\nraise SystemExit\(main\(__file__\)\)\n$/.test(file.content);
  }
  if (base.endsWith(".generated.mjs") || base === "capability.projected.test.mjs") {
    return /^(?:#!\/usr\/bin\/env node\n)?\/\/ GENERATED PURE PROJECTION SEAM\. Do not hand-edit\.\nimport [A-Za-z]+ from "[^"]+";\n(?:export const [A-Za-z]+ = [^\n]+;|[A-Za-z]+\.[A-Za-z]+\([^\n]+\);)\n$/.test(file.content);
  }
  return false;
}

export function evaluateMechanicalSterility(files: readonly ConsumerProjectionPlanFile[]): MechanicalSterilityEvidence {
  const violations: { file: string; mechanic: ForbiddenMechanic; count: number }[] = [];
  for (const file of files.filter(executable)) {
    if (recognizedSeam(file)) continue;
    for (const [mechanic, pattern] of Object.entries(FORBIDDEN_EXECUTABLE_MECHANICS) as readonly [ForbiddenMechanic, RegExp][]) {
      const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
      const count = file.content.match(new RegExp(pattern.source, flags))?.length ?? 0;
      if (count > 0) violations.push({ file: file.relativePath, mechanic, count });
    }
    violations.push({ file: file.relativePath, mechanic: "meaning-hidden-in-text", count: 1 });
  }
  const counts = Object.fromEntries(Object.keys(FORBIDDEN_EXECUTABLE_MECHANICS).map((mechanic) => [
    mechanic,
    violations.filter((violation) => violation.mechanic === mechanic).reduce((sum, violation) => sum + violation.count, 0)
  ])) as Readonly<Record<ForbiddenMechanic, number>>;
  return Object.freeze({
    conformanceType: "projected-artifact-mechanical-sterility.v1",
    sourceOrigin: "PROJECTED",
    forbiddenExecutableMechanics: counts,
    violations: Object.freeze(violations),
    disposition: violations.length === 0 ? "PURE_PROJECTION_CONFORMS" : "PROJECTED_EXECUTION_MECHANIC_VIOLATION"
  });
}

export function addSterilityEvidence(
  plan: ConsumerProjectionPlan,
  evidence: MechanicalSterilityEvidence
): ConsumerProjectionPlan {
  const content = `${JSON.stringify(evidence, null, 2)}\n`;
  const proofFile: ConsumerProjectionPlanFile = Object.freeze({
    relativePath: "projection-conformance.json",
    content,
    digest: sha256(content),
    sourcePointers: ["consumer-assurance/prove-mechanical-sterility"],
    target: "shared"
  });
  return Object.freeze({ ...plan, files: Object.freeze([...plan.files, proofFile].sort((left, right) => left.relativePath.localeCompare(right.relativePath))) });
}
