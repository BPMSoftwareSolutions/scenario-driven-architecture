"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { NodeLanguageToolchains } = require("../../../artifacts/tools/dist/adapters/conformance/language-toolchains.cjs");

const REPO_ROOT = path.resolve(__dirname, "../../..");

test("a registered argv target closes behavior and execution through its native toolchain profile", async () => {
  const target = "cpp";
  const binding = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "languages", target, "binding", `scenario-kernel-${target}.binding.json`), "utf8"));
  const toolchains = new NodeLanguageToolchains(REPO_ROOT);
  const behavior = toolchains.observeBehavior({ language: target, binding, status: "IMPLEMENTING", isActiveObligation: true });

  assert.equal(behavior.toolchainAvailable, true);
  assert.equal(behavior.ran, true);
  assert.equal(behavior.conforming, true);
  assert.equal(behavior.testsTotal, 5);
  assert.equal(behavior.testsPassed, 5);
  assert.match(behavior.summary, /NATIVE RUNTIME: compiler Apple Clang, target macOS-arm64, binary Mach-O, foreign-runtime NONE, semantic-delegation NONE/);

  const closure = await toolchains.observeExecutionClosure(target);
  assert.deepEqual(closure, {
    language: target,
    ran: true,
    conforming: true,
    disposition: "SATISFIED"
  });
});
