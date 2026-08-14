---
name: migrate-sda-tooling-batches
description: Run repeatable, controlled batches that migrate legacy SDA repository tooling into projected SDA capabilities, with Gemini authoring complete declarative scaffolds as untrusted testimony, useful generated artifacts preserved in lineage-bound editable workbenches, and deterministic gates retaining sole admission, verification, and promotion authority. Use when asked to migrate the next tooling capabilities, continue or scale tooling migration, run a migration batch, curate an LLM-generated SDA candidate, turn legacy tooling providers into SDA projected capabilities, or audit a Gemini-assisted migration across agentic-harness and scenario-driven-architecture.
---

# Migrate SDA tooling batches

Preserve this invariant throughout the run:

> Gemini produces a complete declarative scaffold as testimony. The raw response remains immutable; a lineage-bound workbench preserves and may minimally curate that scaffold. Contracts, source admission, fixtures, legacy-oracle equality, cross-target execution, repository tests, and conveyor exit codes decide acceptance and promotion.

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

## Author and preserve one bounded candidate scaffold

Repeat these steps for each selected capability.

### 1. Freeze semantic identity

Derive capability, scenario, responsibility, input/event/outcome, and contract IDs from admitted repository authority. The model must not invent or alter these identities.

### 2. Delegate the complete candidate workspace to Gemini

Create a closed model request under `agentic-harness/live/` that:

- resolves through Gemini using `LOC_GEMINI_API_KEY`;
- permits exactly one attempt and no provider substitution;
- uses structured generation with temperature zero;
- fixes every semantic identity;
- fixes the exact harness-owned logical names for every required artifact;
- supplies admitted SDA artifact archetypes and permitted semantic-transformation vocabulary;
- requests complete capability, workspace, graph, execution, projection,
  interface, transformation, fixture, catalog, input-contract, and
  outcome-contract JSON content;
- forbids executable source, model-selected filenames, identity changes,
  provider substitution, admission claims, projection claims, acceptance
  claims, and promotion claims.

Use fixed named response slots rather than a model-authored filename array. If
the provider cannot carry open JSON objects in its response schema, use one
canonical JSON text value per fixed slot. Retain the response bytes before
deriving any editable workspace.

Invoke the generic connector from its repository:

```powershell
npm run obtain -- --request <absolute-request-path> --provider-authority .\config\provider-authority.json
```

Persist the normalized response beneath `agentic-harness/artifacts/live/<run-id>/model-response.json` as immutable diagnostic testimony. That ignored run artifact can support curation lineage, but it is not a migration, projection, verification, or promotion receipt and cannot satisfy a completion gate. Reject responses that are not `MODEL_RESPONSE_OBTAINED`, do not use Gemini, or report an attempt count other than one.

Generate the testimony binding fields without reserializing the response:

```powershell
node <skill-root>\scripts\hash-testimony.mjs --request <request-path> --response <response-path>
```

### 3. Preserve, curate, and admit the generated scaffold

Treat every artifact returned by Gemini as untrusted testimony. Preserve the
raw response immutably, then derive an editable workbench that initially
contains every fixed artifact slot. Do not discard valid artifacts merely
because another artifact has a bounded defect.

Run deterministic preflight and ordinary SDA admission. The workbench cannot
advance unless all of the following are true:

- the artifact set exactly matches the bounded profile, with no missing,
  duplicate, extra, absolute, or traversal path;
- every content value parses as JSON and contains no executable source;
- all feature-derived identities and connectors are preserved exactly;
- every authority and contract passes its applicable admitted schema;
- cross-file references, transformation IDs, port bindings, fixture contracts,
  and projection targets close;
- transformations use only admitted declarative operations;
- fixture partitions cover observed legacy behavior and carry exact expected
  outcomes and obligation dispositions;
- request, response, provider, model, attempt, feature, archetype profile, and
  structured candidate hashes are retained.

Allow a human or governed agent to make minimal declarative corrections in the
derived workbench. Never alter the raw request or response, and never hand-edit
projected executable source. For every changed artifact retain:

- its logical name;
- the exact deterministic finding or approved semantic decision;
- the source artifact hash and curated artifact hash;
- the bounded edit operation;
- the cumulative unchanged-artifact count; and
- explicit non-claims for admission, projection, acceptance, and promotion.

Prefer incremental curation when the scaffold has the complete envelope and
the defect is local: malformed JSON, wrong schema vocabulary, a path prefix,
catalog key, connector reference, or fixture assertion syntax. Submit the same
workbench again after each correction and let the next deterministic finding
drive the next edit.

Request a full new one-attempt generation only when the scaffold is missing a
required artifact, drifts semantic identity, contains executable source,
requires broad semantic replacement, or the user explicitly asks to regenerate
it. Do not use regeneration as the default response to a one-line defect.

An optional reviewer LLM may translate compact deterministic findings into
correction advice. Give it candidate hashes, exact gate findings, admitted
archetype excerpts, and only the relevant artifacts. Do not embed an enormous
accumulated transcript. Reviewer output is testimony and cannot justify an edit
unless admitted authority or a deterministic finding supports it.

A provider-unavailable run is immutable execution testimony, not a candidate
admission attempt. Continue with a new run ID when the provider becomes
available. The curation loop terminates only when all expected artifacts are
present, parseable, cross-file closed, schema-admitted, and accepted together by
SDA source admission. Behavioral fixtures, legacy equality, and promotion
remain subsequent gates and must not be inferred from source admission.

### 4. Materialize and project the admitted candidate

After candidate-content admission succeeds, atomically materialize the
unchanged feature and the admitted workbench artifacts beneath the governed
capability destination. Require byte hashes to match the admitted derived
bundle, retain its chain to the raw model testimony, and require partial
publication to leave no admitted workspace.

Use the ordinary SDA projector to produce the Node, Python, and C# executable
workspace. Executable source must originate only from projection. The operator
must not write or patch generated executable files.

The durable receipt is the physical, version-controlled capability workspace
under `capabilities/<capability-id>`. Its semantic source, target applications,
and hash-complete `projected/projection-manifest.json` must be added to version
control together. A run report, ignored artifact, workbench, model response, or
standalone attestation may diagnose the run but cannot substitute for the
physical projection or establish completion.

Use a shorter physical workspace alias when Windows path budgets require it. Preserve the semantic capability ID.

### 5. Prove before promotion

Run focused fixture suites on Node, Python, and C#. Then run from the harness:

```powershell
npm run tooling:verify -- <capability-id>
```

Require all of the following:

- closed-contract admission;
- projected-only executable origin;
- every required physical target projection is present beneath the capability,
  is listed with its byte hash in `projected/projection-manifest.json`, matches
  that hash, and is tracked by version control;
- every fixture passes on every required target;
- projected Node outcomes deeply equal the legacy provider outcomes;
- obligation dispositions exactly match;
- request, response, structured candidate, curation findings, final workbench,
  provider, model, attempt, identities, and canonical wording remain
  hash-bound lineage testimony without being mistaken for the durable physical
  projection receipt.

Treat every mismatch as information about the candidate or shared platform. Fix reusable platform causes and add regression coverage before re-verifying. Never weaken a fixture or oracle merely to obtain a pass.

### 6. Close the operational seam

Prove that the repository's real interface loads the provider selected by binding authority. Replace direct legacy construction with binding-driven loading when necessary, while preserving a legitimate legacy fallback before promotion. Exercise the real interface in the full gate.

### 7. Promote serially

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

Require exit code zero. Run `git diff --check` in both repositories and report
tests, physical capability projections, inventory movement, reusable fixes,
deferred candidates, and uncommitted changes. Never report an ignored run
artifact as the durable proof of migration.

Apply the scale/hold/shrink rule from the control policy. A successful batch authorizes only the next bounded increment; it never authorizes unattended migration of the remaining inventory.
