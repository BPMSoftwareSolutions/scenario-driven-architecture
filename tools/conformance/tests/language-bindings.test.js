"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateObligations } = require("../evaluates-language-obligations");

test("every language directory with a binding manifest is discovered", () => {
  const obligations = evaluateObligations();
  const languages = obligations.map((o) => o.language).sort();
  assert.deepStrictEqual(languages, ["csharp", "java", "node", "python"]);
});

test("obligation status is reported per language", () => {
  const obligations = evaluateObligations();
  for (const o of obligations) {
    console.log(`  [${o.language}] status=${o.status} activeObligation=${o.isActiveObligation}`);
  }

  // status is now declared INTENT only (DECLARED/IMPLEMENTING) — whether a
  // language has actually reached CONFORMING/ADMITTED is a proven fact
  // computed by evaluateAdmission, not something this field claims. See
  // admission.test.js's ADMITTED_LANGUAGES for the verified end-state.
  for (const lang of ["csharp", "node", "python"]) {
    const o = obligations.find((x) => x.language === lang);
    assert.strictEqual(o.status, "IMPLEMENTING");
    assert.strictEqual(o.isActiveObligation, true);
  }

  for (const lang of ["java"]) {
    const o = obligations.find((x) => x.language === lang);
    assert.strictEqual(o.status, "DECLARED");
    assert.strictEqual(o.isActiveObligation, false, `${lang} is DECLARED and should not be an active obligation yet`);
  }
});
