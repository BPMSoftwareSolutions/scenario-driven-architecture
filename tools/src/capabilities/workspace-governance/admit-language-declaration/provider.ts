import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { LanguageDeclarationEvidence, LanguageDeclarationInput } from "./model.js";

const CONTENT_ARRAY_SCOPES = ["/semanticObjects", "/executionStepEmbodiments", "/dataAuthority"];

function messages(errors: readonly { readonly instancePath: string; readonly message: string }[]): readonly string[] {
  return errors.map((error) => `${error.instancePath} ${error.message}`);
}

function errorsOutsideScope(
  errors: readonly { readonly instancePath: string; readonly message: string }[]
): readonly { readonly instancePath: string; readonly message: string }[] {
  return errors.filter((error) => !CONTENT_ARRAY_SCOPES.some((prefix) =>
    error.instancePath === prefix || error.instancePath.startsWith(`${prefix}/`)));
}

export class LanguageDeclarationProvider implements ResponsibilityProvider<LanguageDeclarationInput, LanguageDeclarationEvidence> {
  readonly responsibilityId = "validate-declared-implementation-identity-and-claim";

  async execute(input: LanguageDeclarationInput): Promise<LanguageDeclarationEvidence> {
    const bindingValidation = input.bindingValidation.value;
    if (!input.manifest || !input.manifestValidation) {
      return {
        bindingValid: bindingValidation.valid,
        bindingErrors: bindingValidation.valid ? [] : messages(bindingValidation.errors),
        manifestPath: input.manifestPath,
        conformanceClaimValid: false,
        conformanceClaimErrors: ["conformance manifest not found"]
      };
    }

    const declarationErrors = errorsOutsideScope(input.manifestValidation.value.errors);
    return {
      bindingValid: bindingValidation.valid,
      bindingErrors: bindingValidation.valid ? [] : messages(bindingValidation.errors),
      manifestPath: input.manifestPath,
      conformanceClaimValid: declarationErrors.length === 0,
      conformanceClaimErrors: messages(declarationErrors)
    };
  }
}
