import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type {
  DiscoveredLanguageBinding,
  LanguageBindingDiscoveryEvidence,
  LanguageBindingDiscoveryInput
} from "./model.js";

export class LanguageBindingDiscoveryProvider implements ResponsibilityProvider<
  LanguageBindingDiscoveryInput,
  LanguageBindingDiscoveryEvidence
> {
  readonly responsibilityId = "enumerate-declared-binding-manifests";

  async execute(input: LanguageBindingDiscoveryInput): Promise<LanguageBindingDiscoveryEvidence> {
    const discovered: DiscoveredLanguageBinding[] = input.bindingFiles.map(({ language, fact }) => ({
      language,
      bindingPath: fact.sourceRef,
      binding: fact.value
    }));

    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { bindingPath } of discovered) {
      if (seen.has(bindingPath)) duplicates.add(bindingPath);
      seen.add(bindingPath);
    }

    return {
      languagesDirectory: input.languagesDirectory,
      expectedBindingFileCount: input.bindingFiles.length,
      discovered,
      duplicateBindingPaths: [...duplicates].sort()
    };
  }
}
