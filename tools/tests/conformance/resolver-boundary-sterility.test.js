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

const STATEMENT_GROUND = [
  {
    statementId: "node-boot-authority-ground-read",
    site: "languages/typescript/src/kernel/bootstrap/data-access.mjs",
    purpose: "fetch the declared data-access authority itself",
    realization: "literal",
    match: ["SELECT co.byte_length"],
    justification: "the circular ground read"
  },
  {
    statementId: "node-declared-change-guard-disable",
    site: "languages/typescript/src/kernel/bootstrap/declared-change.mjs",
    purpose: "suspend one declared guard",
    realization: "authority-quoted-identifiers",
    match: ["DISABLE TRIGGER"],
    justification: "T-SQL cannot bind an identifier as a parameter"
  }
];

function syntheticInput(executables, vocabulary = VOCABULARY, statements = [], statementBaseline = statements.length) {
  return { boundaries: [BOUNDARY], executables, vocabulary, statements, statementBaseline, conformanceHarnessPatterns: [] };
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

test("an unenumerated statement planted in a resolver body yields UNENUMERATED_RESOLVER_STATEMENT with file and line", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([{
    path: "languages/typescript/src/kernel/install/acceptance.mjs",
    content: "const query = 'SELECT * FROM secret_table';\n",
    origin: "RESOLVER_BODY"
  }], []));
  assert.equal(evidence.conforming, false);
  assert.deepEqual(evidence.findings, [{
    rule: "K031",
    file: "languages/typescript/src/kernel/install/acceptance.mjs",
    line: 1,
    disposition: "UNENUMERATED_RESOLVER_STATEMENT",
    statement: "SELECT * FROM secret_table",
    detail: 'UNENUMERATED_RESOLVER_STATEMENT: resolver statement "SELECT * FROM secret_table" is not enumerated in governance/statement-authority.policy.v1.json for languages/typescript/src/kernel/install/acceptance.mjs'
  }]);
});

test("removing the planted statement clears the K031 finding", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([{
    path: "languages/typescript/src/kernel/install/acceptance.mjs",
    content: "const query = 'fetch the default';\nconst label = 'table';\n",
    origin: "RESOLVER_BODY"
  }], [], []));
  assert.equal(evidence.conforming, true);
  assert.deepEqual(evidence.findings, []);
});

test("an enumerated statement passes at its own site and the same statement fails at another site", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const atGround = await provider.execute(syntheticInput([{
    path: STATEMENT_GROUND[0].site,
    content: "export const read = `SELECT co.byte_length FROM x`;\n",
    origin: "RESOLVER_BODY"
  }], [], STATEMENT_GROUND));
  assert.equal(atGround.conforming, true, JSON.stringify(atGround.findings, null, 2));
  const elsewhere = await provider.execute(syntheticInput([{
    path: "languages/typescript/src/kernel/install/acceptance.mjs",
    content: "export const read = `SELECT co.byte_length FROM x`;\n",
    origin: "RESOLVER_BODY"
  }], [], STATEMENT_GROUND));
  assert.equal(elsewhere.conforming, false);
  assert.ok(elsewhere.findings.some((finding) =>
    finding.rule === "K031" && finding.disposition === "UNENUMERATED_RESOLVER_STATEMENT"
    && finding.file === "languages/typescript/src/kernel/install/acceptance.mjs" && finding.line === 1));
});

test("constructed statement text is named as constructed in the K031 finding", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([{
    path: "languages/typescript/src/kernel/install/acceptance.mjs",
    content: "const query = `SELECT * FROM ${table}`;\n",
    origin: "RESOLVER_BODY"
  }], [], []));
  assert.equal(evidence.conforming, false);
  assert.equal(evidence.findings[0].rule, "K031");
  assert.equal(evidence.findings[0].disposition, "UNENUMERATED_RESOLVER_STATEMENT");
  assert.match(evidence.findings[0].detail, /statement text is constructed/);
});

test("a concatenated statement head is detected as constructed statement text", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([{
    path: "languages/typescript/src/kernel/install/acceptance.mjs",
    content: "const query = 'SELECT ' + columns + ' FROM secret';\n",
    origin: "RESOLVER_BODY"
  }], [], []));
  assert.equal(evidence.conforming, false);
  assert.equal(evidence.findings[0].rule, "K031");
  assert.equal(evidence.findings[0].statement, "SELECT");
  assert.match(evidence.findings[0].detail, /statement text is constructed/);
});

test("an enumerated ground count above the shrink-only baseline yields STATEMENT_AUTHORITY_BASELINE_EXPANDED", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([], [], STATEMENT_GROUND, 1));
  assert.equal(evidence.conforming, false);
  assert.deepEqual(evidence.findings.map((finding) => `${finding.rule}:${finding.disposition}`), [
    "K031:STATEMENT_AUTHORITY_BASELINE_EXPANDED"
  ]);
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
  assert.equal(evidence.groundStatements > 0, true, "the enumerated statement ground cannot be empty");
  assert.deepEqual(evidence.findings.filter((finding) => finding.rule === "K031"), [],
    JSON.stringify(evidence.findings.filter((finding) => finding.rule === "K031"), null, 2));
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
