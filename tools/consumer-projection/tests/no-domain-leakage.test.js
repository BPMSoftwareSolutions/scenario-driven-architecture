"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateNoDomainLeakage } = require("../validates-no-domain-leakage");

test("the consumer-projection toolchain and its canonical fixtures contain zero external-consumer domain vocabulary", () => {
  const { valid, violations } = validateNoDomainLeakage();
  assert.ok(valid, `domain vocabulary leaked into generic tooling: ${JSON.stringify(violations, null, 2)}`);
});
