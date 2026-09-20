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

const CLASS_C_BASELINE = {
  recordedFiles: 0,
  recordedLines: 0,
  ceilingFiles: 0,
  ceilingLines: 0,
  amendments: []
};

function syntheticInput(
  executables,
  vocabulary = VOCABULARY,
  statements = [],
  statementBaseline = statements.length,
  classCBoundaries = [],
  classCBaseline = CLASS_C_BASELINE
) {
  return {
    boundaries: [BOUNDARY],
    executables,
    vocabulary,
    statements,
    statementBaseline,
    classCBoundaries,
    classCBaseline,
    conformanceHarnessPatterns: []
  };
}

function classCHome(entries = [], primitiveSurface = []) {
  return [{ ...BOUNDARY, role: "CLASS_C_HOME", primitiveSurface, entries }];
}

function classCEntry(file, lines, overrides = {}) {
  return {
    file,
    lines,
    classification: "admission-chain",
    successor: "declared-change-conveyor.v1 graph resolved by the admitted execution-pattern interpreter",
    disposition: "OPEN",
    revisitTrigger: "sej-slice-4-declared-change-workflow",
    ...overrides
  };
}

function classCBaselineFor(classCBoundaries, overrides = {}) {
  const entries = classCBoundaries.flatMap((boundary) => boundary.entries);
  const lines = entries.reduce((sum, entry) => sum + entry.lines, 0);
  return {
    recordedFiles: entries.length,
    recordedLines: lines,
    ceilingFiles: entries.length,
    ceilingLines: lines,
    amendments: [],
    ...overrides
  };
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

test("a Class C file planted inside a resolver boundary yields RESOLVER_CLASS_C_GROWTH", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const planted = "languages/typescript/src/kernel/bootstrap/planted-class-c.mjs";
  const evidence = await provider.execute(syntheticInput([{
    path: planted,
    content: "export const envelope = { contractId: 'example.v1' };\n",
    origin: "RESOLVER_BODY"
  }], [], [], 0, classCHome()));
  assert.equal(evidence.conforming, false);
  assert.ok(evidence.findings.some((finding) =>
    finding.rule === "K032" && finding.disposition === "RESOLVER_CLASS_C_GROWTH" && finding.file === planted));
});

test("removing the planted Class C file clears the K032 finding", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([], [], [], 0, classCHome()));
  assert.equal(evidence.conforming, true);
  assert.deepEqual(evidence.findings, []);
});

test("a recorded Class C file that grows beyond its recorded lines yields RESOLVER_CLASS_C_GROWTH", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const file = "languages/typescript/src/kernel/bootstrap/recorded-class-c.mjs";
  const content = "export const a = { x: 1 };\nexport const b = { y: 2 };\nexport const c = { z: 3 };\n";
  const classCBoundaries = classCHome([classCEntry(file, 2)]);
  const evidence = await provider.execute(syntheticInput([{
    path: file, content, origin: "RESOLVER_BODY"
  }], [], [], 0, classCBoundaries, classCBaselineFor(classCBoundaries)));
  assert.equal(evidence.conforming, false);
  assert.deepEqual(evidence.findings.filter((finding) => finding.rule === "K032").map((finding) => ({
    file: finding.file, line: finding.line, disposition: finding.disposition, count: finding.count
  })), [{ file, line: 3, disposition: "RESOLVER_CLASS_C_GROWTH", count: 1 }]);
});

test("a recorded Class C line reduction is always allowed", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const file = "languages/typescript/src/kernel/bootstrap/recorded-class-c.mjs";
  const classCBoundaries = classCHome([classCEntry(file, 10)]);
  const evidence = await provider.execute(syntheticInput([{
    path: file,
    content: "export const a = { x: 1 };\nexport const b = { y: 2 };\n",
    origin: "RESOLVER_BODY"
  }], [], [], 0, classCBoundaries, classCBaselineFor(classCBoundaries)));
  assert.equal(evidence.conforming, true, JSON.stringify(evidence.findings, null, 2));
  assert.deepEqual(evidence.findings, []);
});

test("a declared boundary with no Class C classification yields RESOLVER_CLASS_C_UNOBLIGATED", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const input = syntheticInput([], [], [], 0, classCHome());
  input.boundaries.push({
    language: "node",
    manifestRef: "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json",
    boundaryPath: "languages/typescript/runtimes/node/some-provider.mjs"
  });
  const evidence = await provider.execute(input);
  assert.equal(evidence.conforming, false);
  assert.deepEqual(evidence.findings.map((finding) => ({
    rule: finding.rule, file: finding.file, disposition: finding.disposition
  })), [{
    rule: "K032",
    file: "languages/typescript/runtimes/node/some-provider.mjs",
    disposition: "RESOLVER_CLASS_C_UNOBLIGATED"
  }]);
});

test("a Class C entry without a recorded successor yields RESOLVER_CLASS_C_UNOBLIGATED", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const file = "languages/typescript/src/kernel/bootstrap/recorded-class-c.mjs";
  const classCBoundaries = classCHome([classCEntry(file, 1, { successor: "" })]);
  const evidence = await provider.execute(syntheticInput([{
    path: file, content: "export const a = { x: 1 };\n", origin: "RESOLVER_BODY"
  }], [], [], 0, classCBoundaries, classCBaselineFor(classCBoundaries)));
  assert.equal(evidence.conforming, false);
  assert.deepEqual(evidence.findings.map((finding) => ({
    rule: finding.rule, file: finding.file, disposition: finding.disposition
  })), [{ rule: "K032", file, disposition: "RESOLVER_CLASS_C_UNOBLIGATED" }]);
});

test("a bare baseline expansion without a recorded successor fails as unrecorded", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const evidence = await provider.execute(syntheticInput([], [], [], 0, [], {
    recordedFiles: 0,
    recordedLines: 0,
    ceilingFiles: 1,
    ceilingLines: 10,
    amendments: []
  }));
  assert.equal(evidence.conforming, false);
  assert.deepEqual(evidence.findings.map((finding) => ({
    rule: finding.rule, file: finding.file, disposition: finding.disposition
  })), [{
    rule: "K032",
    file: "governance/resolver-class-c-baseline.policy.v1.json",
    disposition: "RESOLVER_CLASS_C_BASELINE_UNRECORDED"
  }]);
});

test("an amendment naming successor and revisit trigger admits a raised ceiling", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const file = "languages/typescript/src/kernel/bootstrap/recorded-class-c.mjs";
  const evidence = await provider.execute(syntheticInput([{
    path: file, content: "export const a = { x: 1 };\n", origin: "RESOLVER_BODY"
  }], [], [], 0, classCHome([classCEntry(file, 1)]), {
    recordedFiles: 0,
    recordedLines: 0,
    ceilingFiles: 1,
    ceilingLines: 1,
    amendments: [{
      recordedAt: "2026-09-20",
      reason: "acceptance pilot opens one recorded Class C entry",
      successor: "shared sfx-kernel-acceptance-suite decision body",
      revisitTrigger: "sej-slice-1-acceptance"
    }]
  }));
  assert.equal(evidence.conforming, true, JSON.stringify(evidence.findings, null, 2));
  assert.deepEqual(evidence.findings, []);
});

test("recorded Class C entries above the governed ceiling fail as unrecorded", async () => {
  const { ResolverBoundarySterilityProvider } = await modules();
  const provider = new ResolverBoundarySterilityProvider();
  const file = "languages/typescript/src/kernel/bootstrap/recorded-class-c.mjs";
  const evidence = await provider.execute(syntheticInput([{
    path: file, content: "export const a = { x: 1 };\n", origin: "RESOLVER_BODY"
  }], [], [], 0, classCHome([classCEntry(file, 9)]), {
    recordedFiles: 0,
    recordedLines: 0,
    ceilingFiles: 1,
    ceilingLines: 3,
    amendments: [{
      recordedAt: "2026-09-20",
      reason: "recorded amendment",
      successor: "shared decision body",
      revisitTrigger: "sej-slice-1-acceptance"
    }]
  }));
  assert.equal(evidence.conforming, false);
  assert.ok(evidence.findings.some((finding) =>
    finding.rule === "K032" && finding.disposition === "RESOLVER_CLASS_C_BASELINE_UNRECORDED"
    && /exceed the governed ceiling/u.test(finding.detail)));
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
  assert.ok(evidence.recordedClassCFiles > 0, "the Class C baseline cannot be empty");
  assert.ok(evidence.recordedClassCLines > 0, "the Class C baseline cannot be empty");
  assert.deepEqual(evidence.findings.filter((finding) => finding.rule === "K031"), [],
    JSON.stringify(evidence.findings.filter((finding) => finding.rule === "K031"), null, 2));
  assert.deepEqual(evidence.findings.filter((finding) => finding.rule === "K032"), [],
    JSON.stringify(evidence.findings.filter((finding) => finding.rule === "K032"), null, 2));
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
