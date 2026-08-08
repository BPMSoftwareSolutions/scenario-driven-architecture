"use strict";

const { discoverLanguageBindings } = require("./discovers-language-bindings");

/**
 * A declared language binding is only an *active* (RED-eligible) conformance
 * obligation once it has moved past DECLARED. The workspace's own design
 * distinguishes DECLARED / IMPLEMENTING / CONFORMING / ADMITTED and treats
 * "merely declared, not yet implemented" as expected, not a defect — so a
 * language sitting at DECLARED is reported informationally, not failed.
 */
function evaluateObligations() {
  return discoverLanguageBindings().map(({ language, bindingPath, binding }) => ({
    language,
    bindingPath,
    binding,
    status: binding.status || "UNKNOWN",
    isActiveObligation: binding.status != null && binding.status !== "DECLARED"
  }));
}

module.exports = { evaluateObligations };
