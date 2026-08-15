import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { LanguageDeclarationEvidence, LanguageDeclarationInput } from "./model.js";
// @ts-ignore
import { executeCapability } from "../../../../../../capabilities/sda-tooling/projected-tools/admit-language-declaration/projected/node/capability-runtime.generated.mjs";

export class LanguageDeclarationProvider implements ResponsibilityProvider<LanguageDeclarationInput, LanguageDeclarationEvidence> {
  readonly responsibilityId = "validate-declared-implementation-identity-and-claim";

  async execute(input: any): Promise<LanguageDeclarationEvidence> {
    if (input && input.contractId === "language-declaration-admission-input.v1") {
      const result = await executeCapability(input);
      return result.outcome as LanguageDeclarationEvidence;
    }
    const bindingValidation = input.bindingValidation?.value;
    if (!input.manifest || !input.manifestValidation) {
      return {
        bindingValid: Boolean(bindingValidation?.valid),
        bindingErrors: bindingValidation?.valid ? [] : (bindingValidation?.errors?.map((e: any) => `${e.instancePath} ${e.message}`) ?? []),
        manifestPath: input.manifestPath,
        conformanceClaimValid: false,
        conformanceClaimErrors: ["conformance manifest not found"]
      };
    }
    const CONTENT_ARRAY_SCOPES = ["/semanticObjects", "/executionStepEmbodiments", "/dataAuthority"];
    const declarationErrors = (input.manifestValidation.value.errors || []).filter((error: any) =>
      !CONTENT_ARRAY_SCOPES.some((prefix) => error.instancePath === prefix || error.instancePath.startsWith(`${prefix}/`))
    );
    return {
      bindingValid: Boolean(bindingValidation?.valid),
      bindingErrors: bindingValidation?.valid ? [] : (bindingValidation?.errors?.map((e: any) => `${e.instancePath} ${e.message}`) ?? []),
      manifestPath: input.manifestPath,
      conformanceClaimValid: declarationErrors.length === 0,
      conformanceClaimErrors: declarationErrors.map((error: any) => `${error.instancePath} ${error.message}`)
    };
  }
}
