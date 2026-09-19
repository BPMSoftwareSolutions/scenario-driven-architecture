"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const assert = require("node:assert/strict");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const DIST_ROOT = path.join(REPO_ROOT, "artifacts", "tools", "dist");

function importDist(...segments) {
  return import(pathToFileURL(path.join(DIST_ROOT, ...segments)).href);
}

async function modules() {
  const [provider, model, obligation, run] = await Promise.all([
    importDist("capabilities", "workspace-governance", "verify-resolver-boundary-sterility", "provider.js"),
    importDist("capabilities", "workspace-governance", "verify-resolver-boundary-sterility", "model.js"),
    importDist("capabilities", "workspace-governance", "verify-resolver-boundary-sterility", "obligation.js"),
    importDist("interfaces", "resolver-boundary-sterility-verification", "run.js")
  ]);
  return { ...provider, ...model, ...obligation, ...run };
}

const BOUNDARY = {
  language: "node",
  manifestRef: "languages/typescript/binding/scenario-kernel-node.binding.json",
  boundaryPath: "languages/typescript/src/kernel"
};

const VOCABULARY = [
  { categoryId: "consumer-capability-id", term: "resolve-equity-market-price-evidence" },
  { categoryId: "domain-literal", term: "AVGO" },
  { categoryId: "estate-credential-name", term: "RAPID_API_KEY" }
];

function syntheticInput(executables, vocabulary = VOCABULARY) {
  return { boundaries: [BOUNDARY], executables, vocabulary, conformanceHarnessPatterns: [] };
}

test("a domain literal planted in a resolver body yields the exact RESOLVER_BOUNDARY_DOMAIN_VOCABULARY finding", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([{
    path: "languages/typescript/src/kernel/install/acceptance.mjs",
    content: "const objective = \"What is Broadcom's current market price?\";\nconst symbol = 'AVGO';\n",
    origin: "RESOLVER_BODY"
  }]));
  assert.equal(evidence.conforming, false);
  assert.deepEqual(evidence.findings.map(({ rule, file, line, term, categoryId, count }) => ({
    rule, file, line, term, categoryId, count
  })), [{
    rule: "K030",
    file: "languages/typescript/src/kernel/install/acceptance.mjs",
    line: 2,
    term: "AVGO",
    categoryId: "domain-literal",
    count: 1
  }]);
});

test("removing the planted vocabulary clears the resolver boundary finding", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([{
    path: "languages/typescript/src/kernel/install/acceptance.mjs",
    content: "const objective = \"What is the current market price?\";\nconst label = 'default';\n",
    origin: "RESOLVER_BODY"
  }]));
  assert.equal(evidence.conforming, true);
  assert.deepEqual(evidence.findings, []);
});

test("a nonzero mechanic outside a resolver boundary yields NON_RESOLVER_HAND_AUTHORED_MECHANIC", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([{
    path: "capabilities/example/projected/node/runtime.generated.mjs",
    content: "export function run(value) { if (value) { for (const item of value) { throw new Error(JSON.stringify(item)); } } }\n",
    origin: "PROJECTED",
    provenanceRef: "capabilities/example/projected/projection-manifest.json"
  }], []));
  assert.equal(evidence.conforming, false);
  assert.ok(evidence.findings.every((finding) => finding.rule === "K029"));
  assert.ok(evidence.findings.some((finding) => finding.mechanic === "branch"));
  assert.ok(evidence.findings.some((finding) => finding.mechanic === "iteration"));
  assert.ok(evidence.findings.some((finding) => finding.mechanic === "throw"));
  assert.ok(evidence.findings.some((finding) => finding.mechanic === "serialization"));
});

test("the repository resolver bodies are domain-neutral and the projected surface is mechanically sterile", async () => {
  const { runResolverBoundarySterilityVerification } = await modules();
  const result = await runResolverBoundarySterilityVerification({
    repositoryRoot: REPO_ROOT,
    executionId: "parity-resolver-boundary-sterility"
  });
  const evidence = result.closure.evidence;
  assert.equal(evidence.evidenceType, "resolver-boundary-sterility-evidence.v1");
  assert.ok(evidence.scannedResolverBodies > 0, "the resolver-body surface cannot be empty");
  assert.ok(evidence.scannedProjectedExecutables > 0, "the projected executable surface cannot be empty");
  assert.equal(result.closure.obligationDisposition.kind, "SATISFIED", JSON.stringify(evidence.findings, null, 2));
  assert.equal(result.closure.experienceDisposition, "REALIZED");
  assert.deepEqual(result.observations.map((item) => item.stepId), [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition"
  ]);
});
