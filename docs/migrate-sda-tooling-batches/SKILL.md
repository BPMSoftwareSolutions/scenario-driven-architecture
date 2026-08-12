---
name: migrate-sda-tooling-batches
description: Run repeatable, controlled batches that migrate legacy SDA repository tooling into projected SDA capabilities, with Gemini limited to feature and authority wording testimony and the deterministic conveyor retaining sole verification and promotion authority. Use when asked to migrate the next tooling capabilities, continue or scale tooling migration, run a migration batch, turn legacy tooling providers into SDA projected capabilities, or audit a Gemini-assisted migration across agentic-harness and scenario-driven-architecture.
---

# Migrate SDA tooling batches

Preserve this invariant throughout the run:

> Gemini produces candidate testimony. Contracts, fixtures, legacy-oracle equality, cross-target execution, repository tests, and conveyor exit codes decide acceptance and promotion.

Never treat a model response, explanation, confidence statement, or generated implementation as an acceptance signal.

## Prepare the run

1. Locate `agentic-harness`, `scenario-driven-architecture`, and `generic-llm-connector`. Honor user-supplied roots; otherwise discover adjacent repositories before using known local defaults.
2. Read repository instructions and inspect both worktrees. Preserve unrelated and pre-existing changes.
3. Read [references/control-policy.md](references/control-policy.md) completely before selecting or promoting a batch.
4. Confirm `LOC_GEMINI_API_KEY` exists without printing, logging, hashing, or persisting its value.
5. From the harness root, run `npm run tooling:inventory` and inspect `artifacts/tooling-migration/inventory.json`.

Do not proceed with live authoring if the key is absent. Do not substitute another provider or model unless the user explicitly changes the authority.

## Select a controlled batch

Use three capabilities by default. Never exceed five until the scaling rule in the control policy permits it.

Select independent `FEATURE_REQUIRED` capabilities whose legacy providers are small, pure, and deterministic. Prefer classification, normalization, comparison, or decision transformations. Defer candidates that perform filesystem mutation, process execution, network access, clock/random behavior, publication, or transactions.

For every proposed capability, inspect:

- the owning `capability.json` and `provider-bindings.json` responsibility;
- the legacy provider and obligation;
- all callers and the real operational interface;
- existing contracts and tests;
- input partitions, output preservation rules, ordering, null/empty behavior, and error behavior.

State the selected IDs and why each is sufficiently independent and bounded before authoring them. Selection is reversible; promotion is handled serially.

## Author one bounded candidate

Repeat these steps for each selected capability.

### 1. Freeze semantic identity

Derive capability, scenario, responsibility, input/event/outcome, and contract IDs from admitted repository authority. The model must not invent or alter these identities.

### 2. Obtain Gemini testimony

Create a closed model request under `agentic-harness/live/` that:

- resolves through Gemini using `LOC_GEMINI_API_KEY`;
- permits exactly one attempt and no provider substitution;
- uses structured generation with temperature zero;
- fixes every semantic identity;
- permits only feature name, narrative, scenario Given/When/Then wording, actor, intent, outcome, and promise;
- forbids executable code, fixtures, provider selection, admission claims, and promotion claims.

Invoke the generic connector from its repository:

```powershell
npm run obtain -- --request <absolute-request-path> --provider-authority .\config\provider-authority.json
```

Persist the normalized response beneath `agentic-harness/artifacts/live/<run-id>/model-response.json`. Reject responses that are not `MODEL_RESPONSE_OBTAINED`, do not use Gemini, or report an attempt count other than one.

Generate the testimony binding fields without reserializing the response:

```powershell
node <skill-root>\scripts\hash-testimony.mjs --request <request-path> --response <response-path>
```

### 3. Construct admitted mechanics

Use Gemini's accepted wording exactly in the annotated canonical feature. Construct the following from repository authority and observed legacy behavior—not from model assertions:

- closed portable input and evidence contracts;
- capability, execution, projection, interface, and contract-catalog authorities;
- a pure semantic transformation;
- complete partition fixtures with expected outcomes and obligation dispositions;
- the projected Node, Python, and C# workspace;
- the migration entry, frozen legacy provider/obligation oracle, replacement binding, and `authoringTestimony` hashes.

Use a shorter physical workspace alias when Windows path budgets require it. Preserve the semantic capability ID.

### 4. Prove before promotion

Run focused fixture suites on Node, Python, and C#. Then run from the harness:

```powershell
npm run tooling:verify -- <capability-id>
```

Require all of the following:

- closed-contract admission;
- projected-only executable origin;
- every fixture passes on every required target;
- projected Node outcomes deeply equal the legacy provider outcomes;
- obligation dispositions exactly match;
- request, response, structured candidate, provider, model, attempt, identities, and canonical wording are hash-bound.

Treat every mismatch as information about the candidate or shared platform. Fix reusable platform causes and add regression coverage before re-verifying. Never weaken a fixture or oracle merely to obtain a pass.

### 5. Close the operational seam

Prove that the repository's real interface loads the provider selected by binding authority. Replace direct legacy construction with binding-driven loading when necessary, while preserving a legitimate legacy fallback before promotion. Exercise the real interface in the full gate.

### 6. Promote serially

Promote only one verified capability at a time:

```powershell
npm run tooling:promote -- <capability-id>
```

Require `PROMOTED`, verification `VERIFIED`, gate exit code zero, and the projected provider active in the responsibility binding. The conveyor must restore the exact prior binding on any full-gate failure.

After each promotion, refresh inventory and inspect the durable evidence before starting the next promotion. Stop the batch on rollback or an unexplained gate failure; calibrate before continuing.

## Audit and scale

After the batch, run:

```powershell
node <skill-root>\scripts\audit-batch.mjs --harness <agentic-harness-root> <capability-id> [<capability-id> ...]
```

Require exit code zero. Run `git diff --check` in both repositories and report tests, promotion receipts, inventory movement, reusable fixes, deferred candidates, and uncommitted changes.

Apply the scale/hold/shrink rule from the control policy. A successful batch authorizes only the next bounded increment; it never authorizes unattended migration of the remaining inventory.

