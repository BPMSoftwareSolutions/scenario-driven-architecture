"use strict";

const fs = require("node:fs");
const { validate, errorsOutsideScope } = require("./validates-schema-instance");
const { conformanceManifestPath } = require("./evaluates-shape-conformance");

const CONTENT_ARRAY_SCOPES = ["/semanticObjects", "/executionStepEmbodiments", "/dataAuthority"];

/**
 * Does the language's own DECLARATION hold up — distinct from whether its
 * content arrays (semanticObjects/executionStepEmbodiments/dataAuthority)
 * are complete yet. A binding can validly declare itself IMPLEMENTING with
 * an honestly-empty conformance claim; the claim correctly identifying
 * itself (right conformanceType, right kernel/execution-vector references)
 * is a precondition for shape/execution/authority conformance to mean
 * anything, not proof of them — so this only cares about errors *outside*
 * those three content arrays, using the same schema validation the content
 * tiers use, just scoped differently.
 */
function evaluateLanguageDeclaration(obligation) {
  const { language, binding } = obligation;
  const { valid: bindingValid, errors: bindingErrorsRaw } = validate(binding, "language-binding.schema.json");

  const manifestPath = conformanceManifestPath(language, binding);
  if (!fs.existsSync(manifestPath)) {
    return {
      bindingValid,
      bindingErrors: bindingValid ? [] : bindingErrorsRaw.map((e) => `${e.instancePath} ${e.message}`),
      manifestPath,
      conformanceClaimValid: false,
      conformanceClaimErrors: ["conformance manifest not found"]
    };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const { errors: allErrors } = validate(manifest, "scenario-kernel-implementation-conformance.schema.json");
  const declarationErrors = errorsOutsideScope(allErrors, CONTENT_ARRAY_SCOPES);

  return {
    bindingValid,
    bindingErrors: bindingValid ? [] : bindingErrorsRaw.map((e) => `${e.instancePath} ${e.message}`),
    manifestPath,
    conformanceClaimValid: declarationErrors.length === 0,
    conformanceClaimErrors: declarationErrors.map((e) => `${e.instancePath} ${e.message}`)
  };
}

module.exports = { evaluateLanguageDeclaration };
