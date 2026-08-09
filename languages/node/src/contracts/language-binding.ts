// Projected from kernel/schemas/language-binding.schema.json.
//
// BindingStatus is intentionally narrow (DECLARED/IMPLEMENTING only) —
// CONFORMING/ADMITTED are proven facts computed by the conformance
// harness, never hand-set here. See the schema's own description for why.

export type Language = "csharp" | "node" | "python" | "java";
export type BindingStatus = "DECLARED" | "IMPLEMENTING";

export interface LanguageBindingProjectReferences {
  contracts?: string;
  kernel?: string;
  execution?: string;
  adapters?: string;
  generated?: string;
  conformanceTests?: string;
}

export const BINDING_TYPE = "scenario-kernel-language-binding.v1" as const;

export interface LanguageBinding {
  kernelSpecification: string;
  language: Language;
  implementationId: string;
  implements: string[];
  conformanceCorpus: string;
  name?: string;
  status?: BindingStatus;
  implementationVersion?: string;
  implementationDigest?: string;
  projectReferences?: LanguageBindingProjectReferences;
  created?: string;
}
