import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { LanguageObligation, LanguageObligationEvidence, LanguageObligationInput } from "./model.js";

const DECLARED_STATUS = "DECLARED";

export class LanguageObligationDeterminationProvider implements ResponsibilityProvider<
  LanguageObligationInput,
  LanguageObligationEvidence
> {
  readonly responsibilityId = "classify-binding-as-active-or-informational";

  async execute(input: LanguageObligationInput): Promise<LanguageObligationEvidence> {
    const obligations: LanguageObligation[] = input.bindingFiles.map(({ language, fact }) => {
      const rawStatus = fact.value["status"];
      const status = typeof rawStatus === "string" && rawStatus.length > 0 ? rawStatus : "UNKNOWN";
      const isActiveObligation = rawStatus !== undefined && rawStatus !== null && rawStatus !== DECLARED_STATUS;
      return {
        language,
        bindingPath: fact.sourceRef,
        binding: fact.value,
        status,
        isActiveObligation
      };
    });
    return { obligations };
  }
}
