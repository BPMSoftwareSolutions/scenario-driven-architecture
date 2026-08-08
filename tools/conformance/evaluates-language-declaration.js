"use strict";

const fs = require("node:fs");
const { validate } = require("./validates-schema-instance");
const { conformanceManifestPath } = require("./evaluates-shape-conformance");

/**
 * Does the language's own DECLARATION hold up — distinct from whether the
 * implementation behind it actually embodies anything yet. A binding can
 * validly declare itself IMPLEMENTING with an honestly-empty conformance
 * claim; the claim being schema-valid is a precondition for shape/execution
 * /authority conformance to mean anything, not proof of them.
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
  const { valid: conformanceClaimValid, errors: claimErrorsRaw } = validate(
    manifest,
    "scenario-kernel-implementation-conformance.schema.json"
  );

  return {
    bindingValid,
    bindingErrors: bindingValid ? [] : bindingErrorsRaw.map((e) => `${e.instancePath} ${e.message}`),
    manifestPath,
    conformanceClaimValid,
    conformanceClaimErrors: conformanceClaimValid ? [] : claimErrorsRaw.map((e) => `${e.instancePath} ${e.message}`)
  };
}

module.exports = { evaluateLanguageDeclaration };
