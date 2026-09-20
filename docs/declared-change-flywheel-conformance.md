# Declared-change flywheel conformance ledger

**Review base:** SDA `main` @ `440a650c7658a2fb043e07d4e13f49a67f078d20` ("Step 3 is implemented and live-verified.", 2026-09-19 22:10:33 −0400), estate `sfx-embody` @ `de427e920c35447901b2d7717f0d7d0f8ff4bfbf` (same subject, 2026-09-19 22:10:48 −0400).

**Working tree:** clean at review start except one untracked writer file, `docs/capability-cli-consistency-audit-2026-09-19.md` (left untouched). This ledger is the only file this review adds.

**Verdict vocabulary:** `conformant` = requirement satisfied with current evidence; `partial` = an implementation exists but a named part of the requirement does not; `not implemented` = no implementation, or an implementation with no scope-matched gate.

**Evidence re-run for this ledger (results, not doc claims):**

| Check | Command | Result |
| --- | --- | --- |
| Resolver-boundary sterility | `node --test tools/tests/conformance/resolver-boundary-sterility.test.js` | 3 pass / **1 fail**; repository disposition `NOT_SATISFIED`; 185 resolver bodies, 358 projected executables, 18 vocabulary terms, **12 K030 findings**, 0 K029 findings |
| Projection provenance (existing gate) | `node --test tools/tests/conformance/capability-authority.test.js` | **9 pass / 2 fail** (`workspace-governance`, `execution-vector-projection`; manifest `c9343f53e50bdc30721ef1fae20fcbfbb8c1977c2030958387f8421e06fd2f85` vs disk `af51a7eab2c4aae62a4bc6b4e312e828416773b3a56a25b4479238d2e1476f0d`) |
| Declared-change executor + verification | `node --test tools/tests/declared-change.test.js tools/tests/change-verification.test.js` | **51 / 51 pass** |
| C# provider command | `dotnet test ... --filter FullyQualifiedName~ProviderAddCommandTests` | **12 / 12 pass** |
| `tools/src` surface | node newline count over `git ls-files tools/src` | **32,968 lines / 367 tracked files** (doc baseline: 33,331 / 366; `git diff 2df7e28..HEAD -- tools/src` is empty) |

---

## 0. The models the documents declare

### 0.1 Statement authority — what may be stated where, who blocks

- **Resolver bodies.** A language kernel path declared by a language-binding manifest's `projectReferences.kernel` (e.g. `languages/csharp/binding/scenario-kernel-csharp.binding.json` → `src/ScenarioKernel`) may embody the twelve forbidden mechanics but may not name domain vocabulary. K030, `governance/workspace/governance-rules.json:243-248`, enforced by `tools/src/capabilities/workspace-governance/verify-resolver-boundary-sterility/provider.ts:49-112`, yields `RESOLVER_BOUNDARY_DOMAIN_VOCABULARY`.
- **Statements.** The blocking strategy proposes K031: every statement either appears in an enumerated bootstrap-ground list with a written circularity justification, or is resolved from declared authority at runtime; text may never be built by interpolation or concatenation; any other construction yields `UNDECLARED_STATEMENT_CONSTRUCTION` (`docs/statement-authority-and-violation-blocking-strategy-2026-09-19.md:192-213`). The only statements actually present in current resolver bodies are the per-home ground read (`languages/typescript/src/kernel/bootstrap/data-access.mjs:12-20`; `languages/csharp/src/ScenarioKernel/bootstrap/DataAccess.cs:18-30`), the applock/pin/session setup (`data-access.mjs`, `database-read-session.mjs:32`, `DatabaseReadSession.cs:20`, `database_read_session.py:28`), and the new declared-change executor's scope and guard inspection (`declared-change.mjs:123-129,136-141`).
- **Declared data.** Domain meaning, schema names, procedure names, guard identities and SQL text live in estate authority rows and JSON declarations — the selected `sda-kernel-boot-data-access.v1` authority, `kernel/semantic-authority/*`, `kernel/schemas/*` — where estate-specific content is legitimate.
- **Who blocks.** The intended blockers are the workspace-governance capability and the admission path. Today only K029/K030 exist as a runnable gate and it is red (12 K030 findings); K031, the projection-provenance scan, and the gate registry do not exist; the sterility gate is invoked by a test (`tools/tests/conformance/resolver-boundary-sterility.test.js`), not composed into `tools/tests/conformance/implementation-admission.test.js`.

### 0.2 Whole-estate move (estate/DB final)

The durable kernel statement is `docs/kernel-architecture-achieved.md`: every executable behavior is either declared authority (1) or an admitted resolver boundary (0); there is no third state (`docs/transistor-model.md:81-89`), and a multi-language runtime owes each language a native path from entry to authority to its resolver floor "without delegating executable semantics to another runtime" (`docs/transistor-model.md:400`). The flywheel and fabric documents keep the same line: SDA contributes resolver bodies, the fabric and the conveyor; the estate (a database row store, `sfx-embody/sql/`) is the final home of meaning (`docs/declared-change-flywheel-strategy-2026-09-19.md:388-392`). The declared-change family is a concrete step: the installer, contracts, guard sets and kinds are rows in the selected authority (estate migration `sql/migrations/declare-change-family-admission.sql`, `sfx-embody@de427e9`), not code.

### 0.3 Tooling surface

`tools/` is hand-authored surface outside every declared boundary (53,393 lines / 455 files at research time; `tools/src` 33,331 / 366 by the doc's count). ADR-0013 §5 requires monotonic shrinkage, K029 requires a repository-wide sterility scan, and the projector freeze is a genuine deadlock: nine files at 4,004 mechanics must be projected, projection needs an admitted bootstrap compiler, and ADR-0014 §5 permits exactly one, already spent (`docs/tools-hand-authored-surface-research-2026-09-19.md:58-104,138-194`).

### 0.4 Capabilities declared layer

`capabilities/` is 87% declaration; its `projected/` seams are legitimate, but the manifests record output digests and no input digests, and 509 of 1,507 recorded files do not match their own digest — the executable half was never true (`docs/capabilities-declared-layer-executable-surface-research-2026-09-19.md:36-49,129-176`). The layer's own README never admitted `projected/`, and six carrier fixtures are data parked where scanners read source (`:212-233,301-307`).

### 0.5 JSON resolver (SEJ) opportunity

`semantic-transformation-authority.v1` (32 ops) and `execution-pattern.v1` (10 patterns) already cover the stitching; Class C (50% of the C# resolver home) is orchestration/validation/DTO work that could be one shared declaration. The migration is ordered: acceptance evaluator → 18 envelope sites → `InvocationBoot`/`CommandCarrier` → Go/Java pattern registrations → Kotlin/Swift → arg grammar/help, each with byte-identical cross-language evidence (`docs/semantic-executable-json-resolver-opportunity-research-2026-09-19.md:15-38,166-206,247-287`).

### 0.6 Flywheel — end-to-end flow and self-hosting intent

One turn: `author → render → dry-run → preflight → install → verify`, with stages 3–4 (uncommitted apply, invoke through the kernel's declared reads, roll back) as the safety boundary (`declared-change-flywheel-strategy-2026-09-19.md:55-110`). The declared end state is `declared-change.v1 { changeKind, payload, contract }` with per-kind author/install/verify and artifact-agnostic dry-run/preflight, so each installed kind widens what the next change can declare — the self-hosting intent (`:129-243`). Sequencing: fabric write path → replace `render` → family → general authoring/verification → generated migrations → declared model providers (`:347-367`).

### 0.7 Provider pilot

Six declared stages replace the interpolated `RenderMigration`; the request is `declared-change-request.v2` with pinned `authorityDigest`, `parametersDigest`, `modelId`; the declared installer is `model.install_provider_binding_change` bound as a JSON parameter; guard suspension observes trigger identity/digest/enabled state and restores or fails closed (`docs/declared-change-provider-pilot-2026-09-19.md:10-72`; superseded to v2 by `docs/declared-change-family-2026-09-19.md:1-6,24-45`).

### 0.8 Data-access fabric

The database is the only platform effect surface with no declared family: `platform-effect-mechanics.authority.v1` has 18 mechanics, none database; `DataAccess` reads only, `sourceKind` hard-bound to `tsql`, no schema among the 104 in `kernel/schemas`, no result contracts. The missing write path is why the violation existed (`docs/data-access-fabric-design-2026-09-19.md:15-37,82-152,174-201`). Target: `resolve-declared-read` / `execute-declared-change` / transaction scopes as a declared port family; migration path 1 schematise → 2 result contracts → 3 change vocabulary → 4 catalog → 5 `sourceKind` registry → 6 retire loader (`:360-383`).

---

## 1. Per-document conformance checklists

### 1.1 `statement-authority-and-violation-blocking-strategy-2026-09-19.md` (Proposed)

| # | Requirement | State and evidence | Verdict | Exact gap | Smallest next unit |
| --- | --- | --- | --- | --- | --- |
| A1 | The live write-path violation is removed (interpolated trigger-dropping T-SQL) | `RenderMigration` introduced at `d5ecd00`; deleted at `7dab137`; current `ProviderAddCommand.cs` contains no T-SQL (searched at HEAD) | conformant | — | — |
| A2 | K031 declared statement authority is a rule | `governance/workspace/governance-rules.json` ends at K030 (`:243-248`); no K031 | not implemented | No rule ID, no `governance/statement-authority.policy.v1.json`, no baseline | Land the policy JSON with the enumerated ground and a baseline count, then the rule |
| A3 | No statement text built by interpolation or concatenation | No interpolated statement in C#/Python resolver homes (greps); constant SQL at `data-access.mjs:12`, `declared-change.mjs:124,136`; concatenated identifiers at `declared-change.mjs:159,176-178` | partial | Concatenated `DISABLE/ENABLE TRIGGER` construction and unenumerated constant statements are outside any policy | Enumerate or move those statements behind authority as part of A2 |
| A4 | K029 actual scope equals rule scope (`tools/` scanned) | `PROJECTED_EXECUTABLE_ROOTS` still two roots, `tools/src/adapters/workspace/node-workspace-governance-repository.ts:22-25,205-215`; K029 provider now exists and runs | not implemented | 32,968 `tools/src` lines / 367 files contribute zero files; no measured baseline, no scopeGap record | Add `tools/` as a measured baseline in the scan, then a hard gate |
| A5 | Repo-wide projection digest scan reporting `PROJECTION_PROVENANCE_MISMATCH` | Symbol absent (grep); digest assertion still per-capability in `tools/tests/conformance/capability-authority.test.js:54-62`, currently 9/11 | not implemented | 509 drifted manifests unobserved; gate fails inside a test not in admission | Lift the assertion into a scan over all projection manifests |
| A6 | Resolver-body scan extended past vocabulary to statements | `provider.ts:49-112` scans vocabulary (K030) and projected mechanics (K029) only | not implemented | Statements inside the resolver boundary remain exempt; the executor's own SQL is not scanned | Add statement extraction to the same provider once A2 exists |
| A7 | Gate registry (`governance-gate-registry.v1`) | No registry file in `governance/` (directory listing) | not implemented | No `declaredScope`/`actualScope` record anywhere | Add `governance/gate-registry.v1.json` generated from implementations |
| A8 | Every `failsClosed` gate runs in admission | Sterility gate runs only via `tools/tests/conformance/resolver-boundary-sterility.test.js:91-109`; `implementation-admission.test.js` does not reference it | not implemented | K030/K029 gate red and off the admission path | Compose registered gates into `implementation-admission` |
| A9 | Dropped-trigger question resolved independently of K031 | Trigger-drop mechanism gone; `restoreRequired:true` enforced (`declared-change.mjs:98-113,168-185`); estate records an explicit empty guard set (`change-family-admission.sql` `guardSuspensions[0].guards: []`) | conformant | Historical guard recreation remains an estate decision by declaration, as the doc allows | — |

### 1.2 `tools-hand-authored-surface-research-2026-09-19.md` (Research)

| # | Requirement | State and evidence | Verdict | Exact gap | Smallest next unit |
| --- | --- | --- | --- | --- | --- |
| B1 | ADR-0013 §5 gets ADR-0014 machinery: recorded baseline, closed enumeration, `TOOLING_SURFACE_EXPANSION`, trigger/overdue | No `hand-authored-tooling-surface.v1` policy; `governance/` contains only four policies, none for tools | not implemented | §5 remains a sentence; no gate, no disposition | Add the policy with the measured baseline |
| B2 | Surface shrinks monotonically | Measured at HEAD: 32,968 lines / 367 files; doc baseline 33,331 / 366; `git diff 2df7e28..HEAD -- tools/src` empty; growth from `0f8c85e` (+7,716 net per doc) not reversed | not implemented | No baseline record means no month-over-month comparison is possible | Record the baseline in B1's policy and refuse growth |
| B3 | `tools/` inside the K029 scan | Two roots only (`node-workspace-governance-repository.ts:22-25`); sterility run scans 185 resolver bodies + 358 projected executables, 0 `tools/` files | not implemented | Rule's declared scope is "every executable file"; actual scope excludes the 33k-line tree | Add the root as a measured baseline before hard-gating |
| B4 | Projector freeze stops recording `BLOCKED` as a steady state (trigger/overdue or accepted exception) | `governance/projector-surface-freeze.policy.v1.json:11-17` (4,004 mechanics @ `0bff62b`), `:22-27` status `BLOCKED` unchanged | not implemented | No trigger, no overdue disposition, no ADR decision | Take the ADR-0014 extension/exception decision, then amend the policy |
| B5 | Close the bootstrap policy record (13 entries `DELETED` or closure reference) | `governance/admitted-bootstrap-compiler.policy.v1.json:32-86`; only `legacy-plan-lifter.ts` carries `disposition: DELETED` (`:47`) | not implemented | 12 entries still read in-flight though `projectionObligation: CLOSED` and `selfHostingEvidence: ADMITTED` | Mark the surface closed |
| B6 | ADR-0013 Consequences surfaces replaced | All five named surfaces still present (checklist in doc; file listing at HEAD unchanged) | not implemented | Same five surfaces, same status | Smallest demonstration: delete or project `tools/legacy/` + `tools/compatibility/` |

### 1.3 `capabilities-declared-layer-executable-surface-research-2026-09-19.md` (Research)

| # | Requirement | State and evidence | Verdict | Exact gap | Smallest next unit |
| --- | --- | --- | --- | --- | --- |
| C1 | `consumer-capability-projection-manifest.v1` gains input digests + `projectorDigest` | `authorityRefs` is an array of path strings (e.g. `capabilities/sda-platform/bind-os-environment-credential/projected/projection-manifest.json`); no digests | not implemented | Regeneration produces equally unverifiable digests until this lands | Extend the manifest emitter with `{path, sha256}` + `projectorDigest` |
| C2 | Regenerate + repo-wide provenance scan (`PROJECTION_PROVENANCE_MISMATCH`) | No such symbol; per-capability test 9/11 (`c9343f53…` vs `af51a7ea…`) | not implemented | 509 files drift unobserved; the two loud failures are not admission | Land C1 first, then the scan, then regenerate |
| C3 | Decide and write where admitted projection bytes live | `capabilities/README.md:11-12,46` still documents `system/` and `examples/` (nonexistent) and never admits `projected/` | not implemented | No stated rule for `projected/` ownership | Amend README + governance policy to admit machine-owned `projected/`, or move to an evidence root |
| C4 | Six carrier fixtures relocated to `conformance/corpus/` per K006A and relabelled | Six `.carrier.ts` files remain under `capabilities/sda-platform/verify-scenario-semantic-carrier-*/fixtures/` | not implemented | `.ts` extension invites scanners; no inert declaration | Move + relabel |
| C5 | The six fixtures are inert (read as text, never executed) | Every consumer reads them via `readFileSync`; `hidden-meaning.carrier.ts` is a negative fixture (doc evidence `:106-119`, unchanged) | conformant | — | — |
| C6 | `ProjectedConsumerClient.generated.cs` run through the twelve counters | No scan covers `capabilities/`; open question unanswered in the doc | not implemented | 29-line emitter output assumed sterile | Feed it to the sterility provider |

### 1.4 `semantic-executable-json-resolver-opportunity-research-2026-09-19.md` (Research)

| # | Requirement | State and evidence | Verdict | Exact gap | Smallest next unit |
| --- | --- | --- | --- | --- | --- |
| D1 | Step 1: acceptance evaluator becomes one SEJ declaration + existing engines | Suite is declared data (`kernel/schemas/sfx-kernel-acceptance-suite.v1.schema.json`, single-sourced by `tools/scripts/project-kernel-acceptance-schemas.mjs`; generic evaluators in `KernelAcceptance.cs:300-421` and the Python/Node mirrors) but the evaluator is still three hand-authored bodies | partial | The data half exists; the evaluator half is native ×3 | Convert one evaluator (C#) to SEJ and prove byte parity with the other two |
| D2 | Step 2: 18 envelope-construction sites converted | `new JsonObject` counts at HEAD: `InvocationBoot.cs` 26, `CommandCarrier.cs` 21, `KernelInstaller.cs` 16, `KernelAcceptance.cs` 11, `KernelEntry.cs` 12 (doc: 25/19/16/11/11) | not implemented | Hand-stitching unchanged | Convert the 18 `contractId`+`payload` sites first |
| D3 | Step 3: `InvocationBoot`/`CommandCarrier` field projection converted | `InvocationBoot.cs` 51 `DeepClone` calls; `CommandCarrier.cs` 45 (doc: 51/45) | not implemented | The line-count reduction is not started | One stitching shape (field projection with fallback) at a time |
| D4 | Step 4: Go and Java register the ten patterns | `go-mechanic-registry.authority.v1.json` and `java-mechanic-registry.authority.v1.json`: 0 `patternType` entries; C# 10 | not implemented | Both pass vectors but cannot host a carrier | Register the ten patterns per language |
| D5 | Step 5: Kotlin and Swift stand on the substrate | No binding manifests for either; presentation-only | not implemented | No kernel home attempted | Decide only after D4 proves the substrate |
| D6 | Step 6: arg grammar and help rendered from vocabulary | `KernelEntry.cs:102-124` renders declared operations into help but `HelpHeader`/`HelpOptions` and `ParseCarrier` grammar (`:287-321`) remain authored | partial | Shadow vocabulary still hand-maintained | Move the option grammar into the operation rows |
| D7 | Equivalence obligation: byte-identical canonical output + deleted hand bodies | No conversion evidence exists | not implemented | — | Attach parity evidence to D1 |

### 1.5 `declared-change-flywheel-strategy-2026-09-19.md` (Design proposal, partially implemented)

| # | Requirement | State and evidence | Verdict | Exact gap | Smallest next unit |
| --- | --- | --- | --- | --- | --- |
| E1 | Step 1: fabric write path `execute-declared-change`, piloted on `install-provider-binding-change` | `languages/typescript/src/kernel/bootstrap/execute-declared-change.mjs:9-59`; `declared-change.mjs:34-189`; estate authority has the operation (`declare-data-access-provider-change.sql`, v1) | conformant | — | — |
| E2 | Step 2: replace `render`; six declared stages | `RenderMigration` deleted (`7dab137`); stages at `ProviderAddCommand.cs:175-303`; no SQL in the command | conformant | — | — |
| E3 | Step 3: `declared-change.v1` + second kind | `kernel/schemas/declared-change.v1.schema.json:1-18`; estate `changeKinds` has `provider-binding` and `scenario-registration` | conformant | — | — |
| E4 | Per-kind admission lands with the second kind, not after | `declared-change.mjs:34-62` resolves exactly one kind + `ADMITTED` policy + installer grant + guard grants; migrations record `changeAdmissions` | conformant | — | — |
| E5 | Guard suspension with `restoreRequired` lands with step 1 | `declared-change.mjs:98-113,168-185`; `executePreparedChange` never drops/recreates; Node tests pass 51/51 | conformant | — | — |
| E6 | Step 4: generalise authoring and verification by kind (artifact-agnostic conveyor) | Two kinds share the executor; verification vocabulary is two recipes (`change-verification.mjs:12-53`); no general authoring CLI; family doc concedes step 4 open (`declared-change-family-2026-09-19.md:99-100`); `ProviderAddCommand` remains provider-specific | partial | No second conveyor for authoring other than `provider set`; verification recipes bounded | Add one non-provider command path (scenario) through the same six stages |
| E7 | Step 5: generated migrations for model deltas | Migrations are hand-authored (`declare-change-family-admission.sql`); no generator in `tools/src` | not implemented | Second differently-shaped pilot now exists, so the doc's precondition is met | Project one migration from a declared model delta |
| E8 | Step 6: declared model providers in the author stage once the ADR note lands | No ADR note after `docs/decisions/0014`; no model-provider change kind | not implemented | ADR-0013 reading still unclosed by decision | Write the short ADR note |
| E9 | Self-hosting: the family's own admissions are installed through declared changes | `changeKinds`/`changeAdmissions`/`changeOperations` are installed by a hand-authored migration (`declare-change-family-admission.sql`) and the doc permits bootstrap authority as trusted (`declared-change-family-2026-09-19.md:74-77`) | not implemented | No declared change has installed a change kind/admission | After E6, express one admission as a change document |
| E10 | Preflight composition/concurrency conformance for arbitrary changes | Docs concede the gap (`flywheel:383-386`; `family:127-128`); no tests | not implemented | One pinned session proves nothing about concurrency/composition | Add a second concurrent declared change case to the SQL suite |
| E11 | Estate/SDA line kept: SDA fabric, estate authority | Declarations live in the estate; but execution requires the SDA checkout: `ProviderAddCommand.cs:216-220,386-394` resolves `run-declared-change.mjs` from `--sda-root`/`SDA_ROOT`/sibling, and the estate README directs migrations through `../scenario-driven-architecture/.../run-migration.mjs` | partial | The conveyor is not installable/runnable from an installed kernel; change executor exists only in Node (`data-access.mjs:107-118`; no equivalent in `DataAccess.cs`, `data_access.py`) | Make the change executor native per language (K below) |

### 1.6 `declared-change-provider-pilot-2026-09-19.md` (Implemented pilot, superseded in part by the family doc)

| # | Requirement | State and evidence | Verdict | Exact gap | Smallest next unit |
| --- | --- | --- | --- | --- | --- |
| F1 | `provider add` runs author → prepare → dry-run → preflight → install → verify; `RenderMigration` deleted | `ProviderAddCommand.cs:175-303`; stage names and dispositions match | conformant | — | — |
| F2 | Command carries no installer SQL, schema names, trigger convention or procedure name | Command has no statement text; installer identity comes from the kind declaration (`declared-change.mjs:46-49,72-77`); request `CreateChangeRequest` (`:364-369`) | conformant | — | — |
| F3 | Estate authority declares `changes`, `changeContracts`, `guardSuspensions`; digest check; idempotent | `declare-data-access-provider-change.sql` (`changes[0]`, contracts, `guardSuspensions`, digest pin at line ~36); v2 replaces `changes` with kinds/admissions/operations in the family migration | conformant | — | — |
| F4 | `executeChange` resolves, admits parameters/results; unknown/duplicate/undeclared/unresolved/non-restoring fail before a write | `declared-change.mjs:34-118` admission order (all before `executePreparedChange`); tests pass 51/51 | conformant | — | — |
| F5 | Guard scope observes identity/digest/enabled; restores or fails closed; originally disabled stay disabled; never drops/recreates | `declared-change.mjs:131-145,150-189`; tested with real triggers (SQL suite, opt-in) | conformant | — | — |
| F6 | Zero-trigger estate carries an explicitly empty guard set | `guardSuspensions[0].guards: []` in both estate migrations | conformant | — | — |
| F7 | Lifecycle behavior incl. `verify.input`/`capabilityId`/`expected` overrides | Runner now rejects caller overrides (`run-declared-change.mjs:13` `DECLARED_CHANGE_VERIFICATION_OVERRIDE_REJECTED`); the family doc records "Capability/input overrides are rejected" (`family:96-99`) | partial | Pilot text is superseded; the command's final live verify still exercises `spec.verify` C#-side (`ProviderAddCommand.cs:291-301`) | Update the pilot/family text to one behavior; keep one override story |
| F8 | Verification counts retained (20 Node executor, 11 C# command, 9 bootstrap, SQL suite) | Current focused counts: 51 Node tests, 12 C# provider tests; SQL suites are opt-in and were not re-run here | partial | Historical counts no longer describe the tree; SQL suites not re-run | Re-record counts from a full run, including both SQL suites |
| F9 | Publishing/selecting a new installed kernel executable | Both docs call it a separate release step (`pilot:124-128`, `family:50-53`); `KernelInstaller.Assemble` stages only `kernel/semantic-authority` + config (`:366-379`) | not implemented | Installed kernel cannot execute `provider add` (runner not staged; `manifest sdaRoot: "."`) | Stage or replace the lifecycle runner as part of a release |
| F10 | Downstream: mechanic catalog generalization, other kinds/stores, schema projection, model-assisted authoring | Other change kinds now exist (scenario registration); catalog, stores, schema projection and model-assisted authoring do not | partial | Four named downstream items remain; one (kinds) landed | Fold into E7/E8/G4 |

### 1.7 `data-access-fabric-design-2026-09-19.md` (Design proposal, partially implemented)

| # | Requirement | State and evidence | Verdict | Exact gap | Smallest next unit |
| --- | --- | --- | --- | --- | --- |
| G1 | Step 1: schematise the authority (`data-access-authority.v1`) in `kernel/schemas/`, validate on load | `kernel/schemas/` has no data-access schema (directory listing); the estate body still points `$schema` at `../../schemas/node-boot-data-access-authority.v1.schema.json` (family migration offset 6082) | not implemented | The authority cannot be validated, diffed or reviewed; the referenced schema does not exist | Add the schema under the kernel-neutral name and validate on load |
| G2 | Step 2: result contracts on reads (beyond index checking) | `data-access.mjs:32-42` and `DataAccess.cs:132-143` validate only that declared recordset indexes exist | not implemented | Shape/type/nullability failures stay downstream | Extend `resultMapping` with contract refs per K021 |
| G3 | Step 3: change vocabulary + one declared change, `restoreRequired` landed | `changeOperations`/`changeKinds`/`changeAdmissions` in the estate; `execute-declared-change.mjs`; `restoreRequired` at `declared-change.mjs:100` | conformant | — | — |
| G4 | Step 4: register the family in the mechanics catalog (18 + db, observation/effect) | `kernel/semantic-authority/consumer/platform-effect-mechanics.authority.v1.json`: 18 mechanics, none database | not implemented | The database remains outside the catalog that governs every other effect surface | Add the change/read/session mechanics with classification after G1/G2 |
| G5 | Step 5: `sourceKind` becomes a registry lookup | Node `data-access.mjs:50-56,103-104` and Python `data_access.py:91,130` use a resolver registry; C# `DataAccess.cs:123-125` still compares to `"tsql"` | partial | C# is still single-store; the seam exists in two of three homes | Register the C# resolver map |
| G6 | Step 6: retire the bespoke loader (`DataAccess` becomes a thin binding) | `DataAccess.cs` and `data_access.py` remain bespoke reads-only classes; only Node wires the fabric | not implemented | Two homes cannot execute a declared change at all | Implement `execute-declared-change` natively in C#/Python |
| G7 | Ground read enumerated by the statement-authority policy | `data-access.mjs:12-20` (and C#/Python equivalents) present and argued in place; no policy | not implemented | Exactly the enumeration A2 exists to carry | Fold into A2 |
| G8 | Validation that the authority is well-formed, not merely unchanged | Load path verifies digest and that `reads` is an array (`data-access.mjs:61-74`; `DataAccess.cs:100-113`) | not implemented | No schema validation of the authority body | Fold into G1 |

### 1.8 Verdict counts

| Verdict | Count |
| --- | --- |
| conformant | 15 |
| partial | 9 |
| not implemented | 33 |
| **Total checklist items** | **57** |

---

## 2. Cross-document dependencies

| Dependent item | Blocked by | Why (evidence) | Current state |
| --- | --- | --- | --- |
| A2/A3 statement authority | — | The catalog of statements must exist before a scan can have a ground list | Open; nothing in flight |
| A5/C2 projection-provenance scan | C1 input digests | Scanning before input digests records another round of unverifiable output digests (`capabilities doc:277-279`) | Open |
| A4 tools scope | B1 baseline + B4/B2 projector freeze decision | Adding `tools/` lights up the frozen projector first; the doc requires measure-baseline-refuse-growth (`tools doc:255-263`) | Open |
| B2 shrink | B4 deadlock resolution | `consumer-projection` is +8,610 of the growth and cannot be projected under the current one-bootstrap rule (`tools doc:138-194`) | Open |
| B4 deadlock resolution | ADR-0014 §5 decision | Obligation extension vs second admission vs permanent exception (`tools doc:228-253`) | Open; policy records `BLOCKED` |
| D1–D3 SEJ conversion | A3 + G1/G2 + K030 green | "Remove the literals first — that work is nearly complete — then convert the body" (`SEJ doc:299-302`); authority must be schematised and result-contracted first (`fabric doc:334-339`) | K030 red on 12 findings |
| E7 generated migrations | E6 + a second differently shaped pilot | Recommendation sequences generated migrations after a second pilot (`flywheel:288-290`); the second kind now exists | Precondition met; unit not started |
| E8 declared model providers | ADR-0013 reading by decision | `flywheel:326-330`; no ADR note after 0014 | Open |
| E9 self-hosting | E6/E7 | Needs a declared change path for admissions; family doc's bootstrap boundary | Open |
| F9 installed-kernel release | Kernel release lifecycle | `KernelInstaller.Assemble` stages no lifecycle runner (`:366-379`); command resolves an SDA checkout (`ProviderAddCommand.cs:216-220,386-394`) | Open |
| G1/G2 schematise + contracts | — | Safe, independently valuable per the fabric doc (`:382-383`) | Not started |
| G4 catalog registration | G3 + second pilot (now exists) | Risk section says freeze vocabulary only after a second differently shaped pilot (`fabric:409-413`) | Precondition met |
| G6 per-language fabric | G1 + per-language work | Executable semantics delegated to another runtime violates the transistor corollary (`docs/transistor-model.md:400`) | Node only |
| Any green claim | K030 red gate | The repository sterility obligation is `NOT_SATISFIED` with 12 findings | Red |

**Projector freeze note:** nothing in the flywheel/provider work moves the frozen projector; commit `adf5db2` explicitly records that projected consumer emitters stayed at the N-PROJ baseline, so the freeze still holds at 4,004 mechanics with `homing.status: BLOCKED` (`projector-surface-freeze.policy.v1.json:11-27`). The freeze therefore blocks the tools doc's shrink claim, not the flywheel directly, but it blocks any K029 scan over `tools/` from being green.

---

## 3. Known open items from the session (verified)

1. **K030 flags the installers' `VAULT_CREDENTIAL_REFERENCES` — 12 findings.** Exact rows from the live run:
   - `languages/csharp/src/ScenarioKernel/Install/KernelInstaller.cs:62` — `RAPID_API_KEY`, `LOC_OPENAI_API_KEY`, `LOC_GEMINI_API_KEY`, `sidefx-connection-string` (4).
   - `languages/typescript/src/kernel/install/kernel-install.mjs:71` — same 4.
   - `languages/python/src/scenario_kernel/kernel/install/kernel_install.py:120-123` — same 4.
   Vocabulary is `governance/resolver-boundary-vocabulary.policy.v1.json:56-64` (`estate-credential-name`); the repository obligation is `NOT_SATISFIED` and the test is red. Commit `19fa9bf` disclosed this: "Remaining: the installers still embed VAULT_CREDENTIAL_REFERENCES defaults, which K030 flags (12 findings) - move them to estate data next." The roster is written into the install manifest (`KernelInstaller.cs:130-137`; `kernel-install.mjs:288`; `kernel_install.py:293`) and read back for acceptance scrubbing (`KernelAcceptance.cs:53-64`), so the move must preserve manifest-stamped scrubbing.
2. **The flywheel's lifecycle runner requires the SDA checkout.** Estate `sql/README.md` documents `SDA:languages/typescript/src/kernel/bootstrap/run-migration.mjs` and `invoke-from-transaction.mjs` with default `../scenario-driven-architecture`; the estate's `admit-provider-binding-change` read embeds lifecycle instructions naming those SDA paths; `ProviderAddCommand.cs:216-220` requires `run-declared-change.mjs` under a resolved `--sda-root` (`:386-394`). The installed manifest sets `sdaRoot: "."` and `Assemble` stages no runner (`KernelInstaller.cs:374-378`). The family doc records publishing the rebuilt binary as a separate release step (`family:50-53`).
3. **Schema/doc drift after the authority renames.** The estate authority body still names `../../schemas/node-boot-data-access-authority.v1.schema.json` and `kernel/semantic-authority/consumer/sda-node-boot-data-access.authority.v1.json` (both migrations), while all SDA code uses `sda-kernel-boot-data-access.v1` (`data-access.mjs:11`, `DataAccess.cs:18`, `data_access.py:20`). Neither the schema nor the authority file exists on disk; the code comment says no repository path is kept (`data-access.mjs:9-10`). This is also fabric step G1.
4. **Gate state:** K030 red; K031, statement-authority policy, gate registry, and projection-provenance scan absent; sterility gate not composed into admission (A2, A5, A7, A8).
5. **Projection provenance:** 509 drifted artifacts per the capabilities doc; the only gate is the per-capability test, 9/11, with the same `c9343f53…`/`af51a7ea…` mismatch (C1, C2).
6. **Tools surface:** 32,968 lines / 367 files; no baseline policy; `tools/` outside K029; projector freeze `BLOCKED`; bootstrap policy record 1/13 marked deleted (B1–B5).
7. **SEJ lagging-language gap:** Go and Java 0/10 pattern registrations; Kotlin/Swift no binding; evaluators native ×3 (D1, D4, D5).
8. **Scenario-registration admission is deliberately narrow:** new non-root terminal scenarios on `say-hello-world`, exact existing transformation port, existing contracts; revisions, roots, arbitrary capabilities/ports/mechanics excluded (`declared-change-family-2026-09-19.md:62-72`; estate `admit-scenario-registration-change` statement). Broader admission policy is step-4 work.
9. **Commit-message drift:** `d5ecd00` claims "the declared install mechanic emits the migration; no hand-written row SQL", but the commit added `RenderMigration` with interpolated T-SQL, hard-coded schema names, a trigger-name `LIKE` convention and a `DROP TRIGGER` cursor (`git show d5ecd00 -- ProviderAddCommand.cs`). `19fa9bf` then named it as the live violation; `7dab137` deleted it.

---

## 4. Ordered plan to full conformance

Units are ordered by dependency and blocking force. `data` = declarations, policies, rows, schemas; `resolver` = executable bodies in a resolver home.

| Unit | Kind | Work | Acceptance | Verification |
| --- | --- | --- | --- | --- |
| **U1. Move the vault credential roster to declared data** | data | Remove the 4-term roster from the three installer bodies; carry `vaultRealization.credentialReferences` from declared estate/install authority (or a `kernel/schemas`-backed declaration), preserving manifest-stamped acceptance scrubbing | No denied credential term in any resolver body; manifest still carries the roster; acceptance scrubs it | `node --test tools/tests/conformance/resolver-boundary-sterility.test.js` green; language install suites; `node tools/scripts/project-kernel-acceptance-schemas.mjs --check` |
| **U2. Statement authority: policy + K031 with enumerated ground** | data + resolver | Add `governance/statement-authority.policy.v1.json` (ground read, applock/pin, session setup, executor scope/guard inspection, migration-runner batches) with baseline and justifications; add K031 with the statement scan; enumerate or move `declared-change.mjs:124,136,159,176-178` | Rule exists; scan finds only enumerated statements; baseline recorded and shrink-only; existing 51 declared-change tests pass | New statement-scan test; K029/K030/K031 evidence in one run; admission wiring in U8 |
| **U3. Schematise the data-access authority + fix drift** | data | Add the authority schema under the kernel-neutral name to `kernel/schemas/`; validate on load in all three homes; migrate the estate `$schema`/`authorityRef` strings off `node-boot-*`/`sda-node-*`; refresh digest chain | Authority validates before use; no stale names remain; every read and change family member is schema-checked | Grep for stale names; rollback dry-run + uncommitted preflight of the migration; three-home load tests |
| U4. Input digests + repo-wide provenance scan | data + resolver | Manifest emitter writes `{path, sha256}` `authorityRefs` + `projectorDigest`; lift the digest assertion into a scan over all manifests | Scan reports zero `PROJECTION_PROVENANCE_MISMATCH` after regeneration | The new scan; `capability-authority.test.js` 11/11 |
| U5. `tools/` into K029, measured baseline first | data + resolver | Add `tools/**` to scanned roots with a recorded ceiling and `TOOLING_SURFACE_EXPANSION`; then hard gate | Baseline recorded; growth refused; scopeGap recorded for any exclusion | Sterility run over tools; policy check |
| U6. Result contracts on reads | data + resolver | Extend `resultMapping` with contract refs per K021; validate shape/type/nullability in all homes | A wrong-shape read fails at the declaration, not downstream | Contract fixtures in `declared-change`/data-access tests; K021 reference |
| U7. Projector deadlock decision + policy close-out | data | ADR-0014 obligation extension (preferred), second admission, or permanent exception; add trigger/overdue; close bootstrap surface entries | Policy no longer records `BLOCKED` as a steady state; all 13 bootstrap entries `DELETED`/closed | Policy review; `admitted-bootstrap-compiler.policy.v1.json` closure evidence |
| U8. Compose gates into admission + gate registry | data + resolver | Add `governance/gate-registry.v1.json`; run registered `failsClosed` gates inside admission | One admission command runs K029/K030/K031/provenance and reports dispositions by name | `implementation-admission` references the registry; red→green demonstration |
| U9. Capabilities layer home + fixtures | data | Amend `capabilities/README.md` and the policy to admit/relocate `projected/`; move the six carrier fixtures to `conformance/corpus` with inert labelling; run `ProjectedConsumerClient.generated.cs` through the counters | README matches the tree; fixtures are corpus data; emitter output measured | Placement tests; sterility evidence |
| U10. SEJ pilot with equivalence evidence | resolver | Convert one acceptance evaluator to SEJ; byte parity across C#/Python/Node; delete the converted body | Byte-identical canonical output from the shared declaration | Cross-language parity receipt; line-count drop |
| U11. Per-language `execute-declared-change` | resolver | Implement prepare/admit/execute in C# and Python; sourceKind registries in C#; move `ProviderAddCommand` off the Node runner | A change installs from an installed kernel without an SDA checkout | C#/Python declared-change tests; installed-kernel acceptance with no checkout present |
| U12. Generated migrations | data + resolver | Project one model-delta migration from declared authority; lifecycle unchanged (`run-migration`/`run-declared-change`) | Generated migration passes rollback dry-run and preflight | Delta projection test; migration dry-run |
| U13. Model-provider ADR note + first declared model provider | data + resolver | Short ADR stating declared model providers are estate authority, not SDA surface; install one as a change kind | Note accepted; provider installs through U11 path | ADR review; six-stage `provider add` receipt |

**The first three units (minimal unblocking sequence):**

1. **U1 (data)** — clears the only currently red hard gate (12 K030 findings) with a small relocation that preserves acceptance scrubbing.
2. **U2 (data + resolver)** — installs the missing statement rule and enumerates the executor's own constant SQL, which is the precondition for every SEJ conversion and for the fabric's step 4.
3. **U3 (data)** — schematises and de-drifts the authority the whole flywheel resolves through, satisfying fabric step 1 and the known schema/doc drift item.

---

## 5. Review of the recent commits

| Commit | Date | What it delivered | What it left | Did the message match the change? |
| --- | --- | --- | --- | --- |
| `b94be2a` | 09-19 15:18 | Declared operation vocabulary keyed by (object, verb); provider `list`/`reveal`/`set` across C#/TS/Python carriers; `provider set` authoring with outcome-schema mapping, secret refusal, endpoint digest (`CommandCarrier.cs`, `KernelEntry.cs`, `command-carrier.mjs`, `command_carrier.py`, `entry.*`, `KernelAcceptance.cs`) | Provider authoring only; nothing yet about installation | Yes; claims "eleven operations" and "257/257" are not independently re-verified here, but the code matches the described shape |
| `19fa9bf` | 09-19 16:54 | K030 rule + governed vocabulary; real K029/K030 provider and run path; `timing-coherence.mjs` moved out of the boundary; dispatch/help/read policy declared; language-neutral `sda-kernel-*` ids; data-driven acceptance suite with single-sourced schemas and drift test | 12 K030 findings on the installers; sterility gate red and outside admission; `tools/` still unscanned; capability-provenance test still red | Mostly; body discloses the remaining 12 findings and lists them as next work. The trailing claim "Node green" conflicts with the red repository sterility subtest it introduced; "four hard-coded dispatch rules" matches the code as `observationAltitudes`/`request`/`subjectField`/`readerInputProjection` (naming differs from the message's abstract labels) |
| `adf5db2` | 09-19 18:06 | `httpStatus` integer ≥ 0 in `kernel/schemas/cell-execution-testimony.schema.json` and propagation in node/python/csharp/java/go/cpp schedulers with tests; projected emitters untouched at the freeze baseline | Nothing flywheel-specific; provider evidence field only | Yes; explicit and precise |
| `d5ecd00` | 09-19 20:31 | First `provider add` command with six stages, HELD authoring stop, three command tests, `RenderMigration` and `run-migration.mjs` shell-out | `RenderMigration`: interpolated T-SQL, `s.name IN ('model','source')`, `t.name LIKE 'guard%'`, `DROP TRIGGER` cursor without restore, `.Replace("'","''")` — the exact violation catalogued at `19fa9bf` and `docs/statement-authority...:54-114` | **No.** "the declared install mechanic emits the migration; no hand-written row SQL" is false of this commit; the emitter is hand-written SQL. This is the clearest message/change mismatch in the set |
| `2df7e28` | 09-19 20:33 | Four research documents (data-access fabric, flywheel, statement authority, tools surface) | Also changes `tools/tests/semantic-execution-graph.test.js` (9 lines) with no description | **No** beyond the subject. Subject is "documentation." (empty body), but the commit is not documentation-only |
| `7dab137` | 09-19 21:24 | Deletes `RenderMigration`; `prepare` + `declared-change-request.v1`; bound JSON via `execute-declared-change`; guard inspection/restoration; pilot doc; SQL integration tests; `ProviderAddCommandTests` rewritten (12 tests) | Requires SDA checkout runner; `verify` overrides behavior later superseded; SQL suites opt-in; installed binary still not published | Yes; matches the code and the doc, including the "publishing is a separate release step" caveat |
| `440a650` | 09-19 22:10 | `declared-change.v1` schema; mandatory per-kind admission; legacy provider input normalization; second kind `scenario-registration` with fixture verification; pins/restoration preserved; `change-verification.mjs`; family doc; 92 claimed tests | Step 4 authoring/verification breadth; generated migrations; model providers; self-hosting; publishing | Yes in body (five specific bullets, doc link, test count, release caveat). Subject "Step 3 is implemented and live-verified." is vague without the linked doc; the estate commit `de427e9` carries the same subject and the matching migrations |
| Estate `de427e9` | 09-19 22:10 | `declare-change-family-admission.sql`, `declare-data-access-provider-change.sql`, `sql/schema/install-scenario-change.sql`, graph read, flywheel README | Same remaining items; both migrations embed the stale `node-boot-*` names | Yes, mirroring the SDA commit |

---

## Appendix A — measured surface at the review base

| Measure | Value | Source |
| --- | --- | --- |
| `tools/src` files / lines | 367 / 32,968 | node newline count over `git ls-files tools/src` |
| `tools/src` file count at doc baseline | 366 (doc), 367 at `0f8c85e` per the doc's own text | doc `tools...:11-12,98`; `git ls-tree` gives 367 at `2df7e28` and HEAD |
| Resolver bodies / projected executables / vocabulary / findings | 185 / 358 / 18 / 12 K030, 0 K029 | live `runResolverBoundarySterilityVerification` |
| Projection manifest count | 56 manifest files under `capabilities/` (54 admitted + 2 under `kernel-decomposition/candidates` per the doc's count) | `Get-ChildItem -Recurse -Filter projection-manifest.json` |
| Drifted capability subtests | 2 of 11 | live `capability-authority.test.js` |
| C# DTO literals (`new JsonObject`) | 26 / 21 / 16 / 11 / 12 (`InvocationBoot`, `CommandCarrier`, `KernelInstaller`, `KernelAcceptance`, `KernelEntry`) | grep counts |
| C# `DeepClone` calls | 51 (`InvocationBoot`), 45 (`CommandCarrier`) | grep counts |
| Pattern registrations | C# 10, Go 0, Java 0 | `*-mechanic-registry.authority.v1.json` |
| Platform effect mechanics | 18, none database | `platform-effect-mechanics.authority.v1.json` |
| Projector freeze | 9 files / 4,004 mechanics @ `0bff62b`, `BLOCKED` | `projector-surface-freeze.policy.v1.json:11-27` |

## Appendix B — review commands (selected)

```text
git status --short
git log --oneline -40
git log --oneline -50 --grep="provider|flywheel|acceptance|K030|dispatch|read policy|authority|httpStatus|observe" -i
node --test tools/tests/conformance/resolver-boundary-sterility.test.js
node --test tools/tests/conformance/capability-authority.test.js
node --test tools/tests/declared-change.test.js tools/tests/change-verification.test.js
dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests/ScenarioKernel.ConformanceTests.csproj --no-build --filter "FullyQualifiedName~ProviderAddCommandTests"
node tools/scripts/project-kernel-acceptance-schemas.mjs --check
```

Estate evidence read (read-only): `sfx-embody/sql/migrations/declare-change-family-admission.sql` (`changeKinds`, `changeAdmissions`, `changeOperations`, `guardSuspensions`, embedded authority body), `sfx-embody/sql/migrations/declare-data-access-provider-change.sql`, `sfx-embody/sql/README.md`.
