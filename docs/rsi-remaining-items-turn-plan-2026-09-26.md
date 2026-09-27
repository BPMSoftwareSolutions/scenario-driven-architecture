# RSI remaining items — one-turn plan: self-driving repair loop + `PLATFORM_BINDING_WITHOUT_PROVIDER`

Date: 2026-09-27 (plan for the 2026-09-26 remaining-items turn). Status: plan, not executed.
North star: [sidefx-equals-rsi.md](sidefx-equals-rsi.md). Request in scope for the install-side link:
[request-sda-embodiment-plan-port-registration.md](request-sda-embodiment-plan-port-registration.md).
No database or repository change was made while producing this plan; every fact below is a read-only probe
(runner `run-migration.mjs`, `SET NOCOUNT ON; BEGIN TRANSACTION; … ROLLBACK TRANSACTION;`) or a deck run into
a temp directory. Scratch SQL: `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\plan-01…14-*.sql`.

## 1. Summary and end state

Two remaining items close the observation→repair half of the loop:

1. **Self-driving repair loop.** Today the deck (`sfx-providers`) emits review findings under contract
   `capability-blueprint-review.v1`, but nothing maps a finding code to a repair, nothing dispatches that
   repair through an admitted path, and no receipt records the attempt. The end state:
   (a) a declared mapping code → repair procedure + parameters, (b) an admitted dispatcher procedure
   `model.apply_blueprint_finding_repair` that resolves the mapping, applies the mapped repair in the
   caller's serializable transaction, (c) a repair receipt in the estate carrying capability, finding,
   procedure, before/after graph digests and outcome, (d) a runner that goes deck → findings → dispatcher
   → deck and reports closure (or a recorded HELD reason) per finding.
2. **New review finding `PLATFORM_BINDING_WITHOUT_PROVIDER`.** For a selected, invoked binding whose
   platform capability has no declared provider identity and no declared platform implementation, the deck
   warns. Acceptance: the deck for `request-capability-from-objective` (view `capability`, altitude 7)
   shows the new warning for the invocation binding on port version 4425 / platform
   `sda-embodiment-plan-port.v1`, alongside the three general warnings (4 warnings, 0 errors).

End state after the turn: the loop is executable end-to-end on the live anchor; the new finding is visible
in the same deck that the request doc's exit criteria consume; every repair attempt (including
`NO_REPAIR_DECLARED` and `NO_INSTALLED_REPAIR`) leaves an estate receipt. The provider implementation
itself stays install-side (section 6).

## 2. Findings (emitter, inputs, design names, evidence)

### 2.1 Measured baseline (2026-09-27)

Deck run: `node capability-deck.mjs --capability-id request-capability-from-objective --view capability
--context-altitude 7 --output <temp>\deck-baseline-4425` (from `C:\lab\repos\sfx-providers`; exit 0,
22 slides, 1 volume, contentDigest `10cc3ca8…`). Result facts:

| Fact | Value |
| --- | --- |
| Selected capability version | 1161284 (request doc used 910966; estate moved on) |
| Snapshot digest / graph function digest | `15ce6ce5…` / `c12b3855…` |
| Review (`capability-blueprint-review.v1`) | 0 errors, 3 warnings: `CANONICAL_BLUEPRINT_EDGES_NOT_AVAILABLE` (R01), `OBSERVABILITY_CONTRACT_NOT_RETAINED` (R02), `MONOTONIC_PROGRESS_NOT_PROVEN` (R03); signal `EVIDENCE_INCOMPLETE` |
| Bindings | 6; all invoked by `request-capability-from-objective.v1` ordinals 1–6 |
| `invoke-database-capability-port` | port version 4425, definition 211713, platform `sda-embodiment-plan-port.v1`, configuration keys `null` (empty) |
| `resolve-proposed-capability-port`, `assemble-agent-relevance-port` | same platform id, configuration keys `statement,resultColumn` (declared reads) |
| Platform implementation rows (`analysis.v_declared_platform_implementation`, estate-wide) | 57 total; `sda-embodiment-plan-port.v1` **0**, `sda-authority-transformation-port.v1` 3, `sda-projected-capability-invocation-port.v2` 1 |
| `sda-embodiment-plan-port.v1` identity rows | capability 0, provider 0, pci 0 (confirms request doc §1) |
| sfx-providers test baseline | `node --test tests` → 164 pass / 0 fail |

Evidence: probes `plan-01…14-*.sql`; snapshot and review files in the deck output directory above.

### 2.2 Emitters and consumers

**Review emitter (item 2 target).** `C:\lab\repos\sfx-providers\src\capability-presentation\blueprint-review.mjs`
— `reviewBlueprint(snapshot, model)` builds issues in the node loop at lines 19–27 and returns
`{contractId:'capability-blueprint-review.v1', …}` at line 43. The existing sibling finding
`ENDPOINT_BINDING_WITHOUT_PROVIDER_ID` is at line 22–24:
`n.kind==='binding' && n.used && n.endpoints?.length && !n.providerIds?.length`. Binding nodes are created
by `buildBlueprint` (`blueprint.mjs:42–47`) as `add('binding:'+b.portId,'binding',…,{...b,used,ref})`, so
every snapshot binding field is on the node. The review consumes `snapshot`, so a new
`snapshot.platformImplementations` is available to the emitter without changing its signature.

**Review consumers.** `capability-deck.mjs:32,37–39` writes `circuit-review.json` and
`receipt.json.review`; `provider.mjs:80` returns issues as `findings`; `scenario-sheet.mjs:95` already
consumes `ENDPOINT_BINDING_WITHOUT_PROVIDER_ID`. The runner (item 1d) consumes the same JSON files.

**Context-audit emitter (item 2 sibling, not changed by this turn).**
`C:\lab\repos\sfx-providers\src\capability-presentation\model.mjs:156–172` (`contextFindings`) emits
`FEATURE_VERSION_BINDING_NOT_READ`, `FEATURE_SCENARIO_SELECTION_DIFFERS`,
`FEATURE_PROSE_DIFFERS_FROM_SOURCE`, `AUTHORITY_GRAPH_ROOT_DIFFERS`, `INTERFACE_ROOT_NOT_IN_GRAPH`; they
surface in `context-audit.json.findings`, not in the review contract.

**Data inputs to the new finding.** Per binding node: `portId`, `platformCapabilityId`, `used`,
`providerIds`, `endpoints`, `realizations`, `transformationId`, `selectors`, `inputAdmission`,
`sourceRef`, `configurationDigest` (all present today; `snapshot.mjs:117–119`, `physicalFields` at
`snapshot.mjs:51–74`, `bindingContext` at `context-evidence.mjs:60–64`). Missing input: the snapshot drops
`statement` text by design (`snapshot.mjs:69` excludes keys matching `/statement|…/i`), so a declared-read
binding and an empty-configuration invocation are currently indistinguishable except by digest. Missing
input: no recordset of declared platform implementations; `read-estate.sql` ends at `blueprintSources`
(133 lines), destructured by position in `estate.mjs:22`.

**What distinguishes an endpoint binding from a platform binding** (as asked): the endpoint finding keys
on `endpoints.length` (URL-shaped configuration values extracted by `physicalFields`); a platform binding
has a `platformCapabilityId` and no endpoint. The new finding is the platform-side analogue for bindings
whose platform id resolves to no declared implementation and whose configuration declares no other
realization (no `statement`/declared read, no `transformationId`, no `providerIds`, no
`endpoints`/`realizations`).

**How "no registered implementation" is established at generation time.** Three candidates, with
measured evidence:

1. **DB lookup of `analysis.v_declared_platform_implementation` (recommended).** Function-backed view over
   `model.provider_capability_implementation` + selected definitions; columns include
   `platform_capability_id`, `provider_id`, `target_language`, `declaration_status`, `implementation_id`.
   Measured: 0 rows for `sda-embodiment-plan-port.v1`, 3 for `sda-authority-transformation-port.v1`,
   1 for `sda-projected-capability-invocation-port.v2`. Fast (< a few seconds), relational, scoped to the
   selected estate. This is "declared provider/pci rows", not the install-side registry; the review message
   must not overclaim runtime resolvability.
2. **DB lookup of the DB-held mechanic-registry authorities** (`sidefx:authorities/*-mechanic-registry-authority.v1`).
   Present, but stale: the DB `csharp-mechanic-registry-authority.v1` has 0 `eventPorts` while the kernel
   file has 8; node has 31. Not reliable as the registry source of truth at generation time — **do not use
   as primary evidence**.
3. **Snapshot-only structural check** (no implementation lookup). Simpler but cannot distinguish
   "platform registers fine" from "platform missing" — would warn on every platform-only binding. Use only
   as fallback; mark unproven for the anchor acceptance because it would also warn on
   `obtain-governed-model-response-port` (which has a declared pci).

Three-language registries are install-side kernel JSON (`kernel/semantic-authority/consumer/*-mechanic-registry.authority.v1.json`;
grep confirms no language/kernel file names `sda-embodiment-plan-port.v1`). The deck cannot read them; the
catalog entry and per-language providers remain part of the request doc (section 6).

### 2.3 Candidate design names (item 1) and evidence

The estate conventions found:

- Findings recorded as rows: `analysis.integrity_finding` (12207 rows; `finding_code`, `severity`,
  `message`, `expected_content_pk`/`observed_content_pk`) is the model-validation surface, written through
  the `analysis.assessment` family. It is not the deck surface; no repair/receipt tables exist in `model`.
- Receipt precedent: `model.record_candidate_decision @document` and
  `model.record_alignment_evaluation @document` write AUTHORITY receipts under `sidefx:candidates`
  (`<id>.decision.v1`, `<id>.alignment.v1`) via `model.put_semantic_definition`, byte-identical replay →
  `already_installed`, revision → refused. See `sql/migrations/declare-candidate-decision-receipt.commit.sql:58–90`
  and `record-align-evaluation-receipt-and-admission.commit.sql:48–99`.
- Change-admission precedent: `declared-change.mjs` resolves `changeKinds` → `changeAdmissions` →
  `changeOperations` → `changeContracts` from the selected `sda-kernel-boot-data-access.v1` authority;
  `run-declared-change.mjs` executes prepare/preflight/install/verify. This is what "admitting it like
  every other declaration" means mechanically.
- Installed writer inventory (52 `model` procedures; measured signatures): `declare_scenario`,
  `remove_scenario_operations` (`@remove_uninvoked_bindings`), `remove_capability_scenario`,
  `repoint_capability_feature`, `reconcile_scenario_variants`, `remove_scenario_circuit_residue`,
  `declare_capability_envelope`, `declare_capability_interface`, `declare_port_overlay_rule`,
  `bind_provider`, `replace_port_configuration`, `declare_provider_port`, `declare_provider_mechanic`,
  `declare_contract`, `put_semantic_definition`, plus the `install_*_change` document installers.
- `put_semantic_definition` auto-creates namespaces (`plan-07` definition), so no namespace migration is
  needed.
- sfx-embody holds **no code** (`README.md`/`AGENTS.md` dependency law; only `sql/` plus
  `sql/tools/verify-query-columns.mjs`); the runner cannot live there.
- `analysis.v_scenario_language_resolution` (columns `resolution_status`, `diagnostic`,
  `repair_boundary`) is a richer existing source but is heavy: a single filtered probe timed out at 180 s
  (`plan-12`). Do not consume it in the deck; mark as future work.

Proposed names:

| Concern | Proposed name | Form | Evidence for the choice |
| --- | --- | --- | --- |
| Mapping | `blueprint-finding-repair-map.v1` | AUTHORITY doc in `sidefx:authorities`, contract `blueprint-finding-repair-map.v1`, `semantics.repairs[]` | machine catalogs live in `sidefx:authorities` (`platform-effect-mechanics.v1`, `sda-kernel-command-operations.v1`); no repair table exists; data-not-code law |
| Mapping writer | `model.declare_blueprint_finding_repair @finding_code, @repair_procedure, @parameter_contract, @required_parameters, @disposition, @next_unit` | procedure, `put_semantic_definition` under the hood | mirrors `declare_*` writers; keeps the map updatable without hand-edits |
| Dispatcher | `model.apply_blueprint_finding_repair @document nvarchar(max)` | procedure + changeKind `blueprint-finding-repair`, payload `blueprint-finding-repair.v1`, admission `blueprint-finding-repair-admission.v1`, operation `apply-blueprint-finding-repair`, read `admit-blueprint-finding-repair`, result `blueprint-finding-repair-recorded.v1` | single-`@document` writers are the declared-change parameter shape (`declared-change.mjs:84–96`); receipt-style procedures use `record_*` |
| Receipt | `model.record_repair_receipt @document`; AUTHORITY under `sidefx:repairs`, id `<capabilityId>.<findingCode>.<first 16 hex of beforeGraphDigest>.repair.v1`; contract `repair-receipt.v1` | procedure + AUTHORITY doc | `sidefx:candidates` receipt precedent; digest-derived id makes replay idempotent and re-repairs distinct |
| Runner | `sfx-providers\repair-loop.mjs` + `src\capability-presentation\repair-loop.mjs` | Node CLI + injectable module | deck and review JSON live in sfx-providers; runner must not live in sfx-embody (no code) and must not name capability/contract identities in SDA kernel runtime code |
| Finding code | `PLATFORM_BINDING_WITHOUT_PROVIDER` | warning in `blueprint-review.mjs` | working name; sibling of `ENDPOINT_BINDING_WITHOUT_PROVIDER_ID` |

Proposed mapping seed rows (`semantics.repairs[]`; `disposition` drives the dispatcher):

| Finding code | Repair procedure / disposition | Parameters | Confidence |
| --- | --- | --- | --- |
| `ENDPOINT_BINDING_WITHOUT_PROVIDER_ID` | `model.replace_port_configuration` | `@namespace`, `@port`, `@configuration_json` | proven writer and exact parameters (`plan-06`, `plan-13`) |
| `BINDING_NOT_INVOKED` | `model.remove_scenario_operations` | `@capability_id`, `@scenario`, `@operation_ids=NULL`, `@remove_uninvoked_bindings=1` | writer exists; semantics need a preflight rehearsal (unproven) |
| `PLATFORM_BINDING_WITHOUT_PROVIDER` | `NO_INSTALLED_REPAIR`, `nextUnit: request-sda-embodiment-plan-port-registration.md` | — | proven: 0 identity rows; no installed procedure declares `sidefx:platform-capabilities` capabilities (request doc §2) |
| `FEATURE_VERSION_BINDING_NOT_READ` | `model.repoint_capability_feature` | `@capability_id`, `@feature_version_pk` | writer exists; parameter derivation from the finding unproven |
| `AUTHORITY_GRAPH_ROOT_DIFFERS`, `INTERFACE_ROOT_NOT_IN_GRAPH` | `model.declare_capability_interface` | `@capability_id`, `@cli_json`, … | writer exists; recipe unproven |
| `CANONICAL_BLUEPRINT_EDGES_NOT_AVAILABLE`, `OBSERVABILITY_CONTRACT_NOT_RETAINED`, `MONOTONIC_PROGRESS_NOT_PROVEN`, `ADVANCED_ROUTING_NOT_PROJECTED`, `FEATURE_SCENARIO_SELECTION_DIFFERS`, `FEATURE_PROSE_DIFFERS_FROM_SOURCE`, `SCENARIO_DISCONNECTED`, `EXECUTION_AUTHORITY_EMPTY` | `NONE` (explicit) | — | no writer exists today; the explicit row makes `NO_REPAIR_DECLARED` a declared answer, not an omission |

Dispatcher document (`blueprint-finding-repair.v1`): `{contractId, capabilityId, namespaceId?,
finding:{code, severity, nodeIds, sourceRefs, reviewContractId}, parameters:{…},
observed:{snapshotDigest?, reviewDigest?}}`. Dispatcher behavior: resolve mapping by code and selected
estate; validate required parameters; require `OBJECT_ID(mapped procedure)`; compute
`beforeGraphDigest = SHA-256(graph_source UTF-8)`; execute the mapped procedure in the caller's
serializable transaction via `sp_executesql` with named parameter binding (identifiers quoted, values
bound); compute `afterGraphDigest`; write the receipt; return one row
`{result_set, capability_id, finding_code, repair_procedure, outcome, reason, before_digest, after_digest,
receipt_id}` with `outcome ∈ APPLIED | HELD | ALREADY_APPLIED`.

## 3. Lane plan (one turn)

Four lanes. Two run in parallel (disjoint repos); two are serialized. Lane names, scopes, allowed paths,
DB changes, dependencies and acceptance:

### L-DECK — item 2 emitter (sfx-providers; parallel with L-ESTATE)

- Scope: extend the snapshot with `platformImplementations` and per-binding `declaredRead`; add the
  `PLATFORM_BINDING_WITHOUT_PROVIDER` warning; tests; no DB writes (one added read-only recordset).
- Files it may touch:
  - `sfx-providers/src/capability-presentation/blueprint-review.mjs` (new warning after line 24)
  - `sfx-providers/src/capability-presentation/snapshot.mjs` (map `platformImplementations`, compute
    `declaredRead: typeof config.statement === 'string'`; never retain statement text)
  - `sfx-providers/src/capability-presentation/estate.mjs` (destructure the new recordset)
  - `sfx-providers/src/capability-presentation/read-estate.sql` (append `SELECT DISTINCT … FROM
    analysis.v_declared_platform_implementation WHERE estate_model_pk=@estate`)
  - `sfx-providers/tests/capability-provider-involvement.test.mjs`,
    `sfx-providers/tests/capability-blueprint-review.test.mjs`,
    `sfx-providers/tests/fixtures/capability-presentation.mjs`
- DB changes: none.
- Dependencies: none.
- Acceptance: `node --test tests` ≥164 pass plus the new cases; deck regeneration for
  `request-capability-from-objective` shows `R04 PLATFORM_BINDING_WITHOUT_PROVIDER`, `nodeIds
  ['binding:invoke-database-capability-port','operation:request-capability-from-objective.v1:6']`, exactly
  one new warning (statement bindings suppressed by `declaredRead`; projected invocation suppressed by its
  resolved pci).

### L-ESTATE — item 1 mapping, dispatcher, receipt (sfx-embody; parallel with L-DECK)

- Scope: declare the map + writer; declare the dispatcher and receipt writers; declare the change kind,
  admission, operation, read and contracts in `sda-kernel-boot-data-access.v1`; add inspect sets and a
  rollback rehearsal.
- Files it may touch:
  - `sfx-embody/sql/migrations/declare-finding-repair-map.sql` + `.commit.sql`
  - `sfx-embody/sql/migrations/declare-blueprint-finding-repair-change.sql` + `.commit.sql`
  - `sfx-embody/sql/inspect/repair-loop-truth/00-…05-*.sql` (numbered, read-only, each header states what
    the set proves)
- DB changes: `model.declare_blueprint_finding_repair`, `model.apply_blueprint_finding_repair`,
  `model.record_repair_receipt`, AUTHORITY `sidefx:authorities/blueprint-finding-repair-map.v1`,
  re-minted `sda-kernel-boot-data-access.v1` with `changeContracts` (`blueprint-finding-repair.v1`,
  `blueprint-finding-repair-recorded.v1`, `repair-receipt.v1`), `changeKinds`/`changeAdmissions`/
  `changeOperations`/`reads` entries.
- Dependencies: none on L-DECK. This is the only DB-writing lane; every migration takes
  `sys.sp_getapplock 'sidefx:model-write'` exclusive and ends its preflight in `ROLLBACK`.
- Acceptance: preflight prints (inside the transaction) map resolution, `replace_port_configuration`
  rehearsal on a probe port, receipt construction, `before != after` digests, and the finding predicate
  false; commit twin prints `OBJECT_ID` non-null for the three procedures, selected map row, receipt row,
  and a second run prints `already_installed`/no-op.

### L-LOOP — item 1 runner (sfx-providers; serialized after L-ESTATE commit)

- Scope: `repair-loop.mjs` CLI + injectable `repairLoop` module: run the deck, read
  `circuit-review.json` + `receipt.json`, compose `declared-change.v1` requests (changeKind supplied by
  flag), run preflight then install through the injected `runDeclaredChange`, regenerate the deck, print a
  before/after table with dispatch receipts; classify `NO_REPAIR_DECLARED`/`NO_INSTALLED_REPAIR` as
  recorded HELD, never as failure; unit tests with a canned review JSON and a stubbed declared-change
  runner.
- Files it may touch: `sfx-providers/repair-loop.mjs`,
  `sfx-providers/src/capability-presentation/repair-loop.mjs`,
  `sfx-providers/tests/capability-repair-loop.test.mjs`, `sfx-providers/package.json` (script only).
- DB changes: none (it composes documents; the dispatcher writes).
- Dependencies: L-ESTATE committed; L-DECK landed (review JSON contract stable).
- Acceptance: unit tests pass; integration on the anchor `request-capability-from-objective` dispatches
  R01–R04, produces receipts for all four (R01–R03 `NO_REPAIR_DECLARED`, R04 `NO_INSTALLED_REPAIR`), and
  the after-deck still shows the four warnings with receipt ids printed. First step of any integration
  run executes the OBJECT_ID gate below and fails hard (not PENDING) when L-ESTATE is absent.

### L-ACCEPT — evidence and closure (no repo writes; serialized last)

- Scope: freeze L-DECK/L-LOOP working trees; run the acceptance commands; collect outputs under
  `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\rsi-turn\` (deck before/after, review JSON, receipts,
  test logs); write the turn report.
- Files it may touch: none in-repo.
- DB changes: none (reads only; the dispatcher HELD path still writes receipts through L-ESTATE's
  admitted procedure when integration is run for real).
- Dependencies: L-DECK, L-ESTATE, L-LOOP all complete and frozen.
- Acceptance: section 2.1 table reproduced with warnings 3→4; R04 node/source IDs exact; receipts visible;
  `node --test tests` green; mapping/writer `OBJECT_ID` checks green.

### Race rules and OBJECT_ID checks

- L-DECK ∥ L-ESTATE are safe: disjoint repos, no shared DB writes; L-DECK's added read cannot observe
  L-ESTATE's uncommitted state.
- L-LOOP must not run against the DB until L-ESTATE's commit twin has completed. Reason: between
  preflight and commit the dispatcher/changeKind do not exist; a runner attempt there would report
  `PENDING` for R04 although the declared answer (`NO_INSTALLED_REPAIR`) exists once committed — a false
  PENDING. The runner's integration entry point performs, as its first statement:
  ```sql
  IF OBJECT_ID(N'model.apply_blueprint_finding_repair') IS NULL
   OR OBJECT_ID(N'model.record_repair_receipt') IS NULL
   OR OBJECT_ID(N'model.declare_blueprint_finding_repair') IS NULL
   OR NOT EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition
                WHERE estate_model_pk=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1)
                  AND object_kind='AUTHORITY' AND namespace_id=N'sidefx:authorities'
                  AND declared_id=N'blueprint-finding-repair-map.v1')
   THROW 51000,N'REPAIR_MACHINERY_NOT_INSTALLED',1;
  ```
  `run-declared-change.mjs preflight` independently fails with `DECLARED_CHANGE_KIND_NOT_ADMITTED` /
  `DECLARED_CHANGE_CONTRACT_NOT_DECLARED` when the boot authority is not re-minted.
- L-ACCEPT must not sample the deck while either sfx-providers lane is mid-edit; freeze first, because the
  review digest and issue list come from the working tree.
- Any second DB-writing lane (none planned) would serialize on `sidefx:model-write`; do not add one.

## 4. One-turn execution order

| Lane | Order | Output | Verification |
| --- | --- | --- | --- |
| L-DECK | 1 (parallel with L-ESTATE) | snapshot fields + new warning + tests | `node --test tests`; deck re-run shows 4 warnings, R04 node/source ids, exactly one new warning |
| L-ESTATE | 1 (parallel with L-DECK) | 2 migration pairs + inspect sets + map rows + 3 procedures + boot authority re-mint | preflight ROLLBACK rehearsal (APPLIED path inside transaction); commit twin `OBJECT_ID`/map/receipt prints; replay idempotent |
| L-LOOP | 2 (after L-ESTATE commit; code may be written during 1) | `repair-loop.mjs` + module + tests + npm script | unit tests; OBJECT_ID gate; anchor integration dispatches R01–R04 with receipts; negative test: preflight fails hard without L-ESTATE |
| L-ACCEPT | 3 (after 1–2 frozen) | before/after deck outputs, receipts, test logs, turn report | section 2.1 → 4 warnings; receipts present; all suites green; no new errors in the deck |

Commands:
- deck (from `C:\lab\repos\sfx-providers`): `node capability-deck.mjs --capability-id
  request-capability-from-objective --view capability --context-altitude 7 --output <temp>\rsi-turn\deck-after`
  (add `--pptx` for the request doc's criterion; the CLI requires `--output`, which the task's sample
  command omitted).
- migration (from `C:\lab\repos\sfx-embody`): `node
  ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs
  sql/migrations/<file>.sql`.
- runner: `node repair-loop.mjs --capability-id request-capability-from-objective --change-kind
  blueprint-finding-repair --output <temp>\rsi-turn\repair-loop`.
- tests: sfx-providers `node --test tests`; if the runner later moves to the kernel,
  `npm --prefix languages/typescript run test:sej` (not required by this lane plan).

## 5. Risks and refusals expected

- **Declared-read exclusion is a design decision.** Without retaining a derived `declaredRead` boolean,
  `PLATFORM_BINDING_WITHOUT_PROVIDER` would fire for the two statement bindings (same unregistered platform
  id) and the acceptance would see 3 new warnings, not 1. The plan chooses "invocation with no declared
  realization" as the scope; if the reviewer wants statement bindings included, acceptance changes to 5
  warnings. The alternative is unproven and must be ruled on before L-DECK merges.
- **`v_declared_platform_implementation` is declaration evidence, not runtime evidence.** After the request
  doc's DB identity lands, the finding stops warning even though the install-side registry/provider is
  still missing. Message wording must stay at "no declared platform implementation"; the runtime gap is
  covered by the request doc, not by this finding.
- **DB-held registry authorities are stale** (csharp 0 `eventPorts` vs 8 in file). Never use them to decide
  the finding.
- **Dynamic EXEC in the dispatcher.** The mapped procedure is executed by name with bound parameters.
  Identities must be validated/quoted from the mapping only; values bound through `sp_executesql`; refuse
  procedures outside `model` and mappings whose required parameters are absent. Refusals:
  `NO_REPAIR_DECLARED`, `REPAIR_PROCEDURE_NOT_INSTALLED`, `REPAIR_PARAMETERS_INCOMPLETE`,
  `REPAIR_PROCEDURE_OUT_OF_MODEL`.
- **Boot authority re-mint.** Re-minting `sda-kernel-boot-data-access.v1` can conflict with parallel estate
  work; the migration must assert structural prerequisites and the resulting authority digest, not an exact
  prior digest (see `record-align-evaluation-receipt-and-admission.commit.sql:110–115`). Refusal:
  `KERNEL_BOOT_AUTHORITY_CHANGED_REBASE_DECLARATION`.
- **Declared-change verification vocabulary is bounded** to capability-invocation/capability-fixtures
  (`change-verification.mjs:12–31`). Deck closure cannot be a verification recipe this turn; the admission
  read plus the L-ACCEPT deck run carry the evidence. Attempting a new recipe kind refuses with
  `DECLARED_CHANGE_VERIFICATION_REQUIRED`.
- **Heavy view.** `analysis.v_scenario_language_resolution` timed out (180 s) in a filtered probe; do not
  add it to `read-estate.sql`. The added platform-implementation read is bounded (57 estate rows measured).
- **Receipt idempotency.** Repeated HELD attempts for the same finding+before-digest replay as
  `already_installed` (one receipt). A re-repair after regression gets a new before digest and therefore a
  new receipt. This is intended; state it in the inspect header.
- **No three-language obligation** applies to these DB procedures or to the sfx-providers/dev runner (no
  kernel mechanic, no capability identity in runtime code). The new finding code lives in the sfx-providers
  observation contract, which already owns finding codes.

## 6. What remains install-side, and the link to the request doc

- **Install-side (not this turn):** the `sda-embodiment-plan-port.v1` provider itself — DB identity
  (capability/version/provider/definition/pci under `sidefx:platform-capabilities`), the catalog entry in
  `kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json`, the three
  per-language provider modules and registry entries, per-language conformance tests, and the csharp kernel
  reinstall. All are specified in `request-sda-embodiment-plan-port-registration.md` §§2–5.
- **How the finding links:** R04 is the machine-readable observation the request closes. Before the
  request, the dispatch mapping answers `NO_INSTALLED_REPAIR` and records a receipt with
  `nextUnit: request-sda-embodiment-plan-port-registration.md`. After the request's DB identity lands,
  `analysis.v_declared_platform_implementation` resolves the id and R04 disappears from the deck (the
  request's §5 end-to-end criterion; `BINDING_NOT_INVOKED` 0 / closure 1-6-6). The finding therefore gates
  nothing; it makes the gap visible and leaves estate evidence that the gap was observed and dispatched.
- **Unproven in this plan:** exact contract schema shapes (to be fixed by the migration rehearsal);
  the mapping rows for `BINDING_NOT_INVOKED`, `FEATURE_VERSION_BINDING_NOT_READ` and
  `AUTHORITY_GRAPH_ROOT_DIFFERS`/`INTERFACE_ROOT_NOT_IN_GRAPH` (writers exist, recipe semantics need
  rehearsal); a live capability with a positively repairable review finding was not identified, so the
  APPLIED closure path is proven in the migration preflight plus runner unit tests, and the live anchor
  demonstrates the recorded-HELD path. The context-audit codes are researched but not mapped this turn;
  the map contract reserves a `findingSource` field for them.
