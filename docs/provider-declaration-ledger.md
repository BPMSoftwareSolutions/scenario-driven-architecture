# Provider declaration ledger (living)

**Status:** Living ledger. Update every turn that touches a provider declaration. Version-controlled;
all agents working this transformation record here, not in chat history.

**Scope:** declaring the CLI providers in the `sfx-embody` estate through four lanes. Evidence is an
estate migration path plus a dry-run or commit output. A cell is only `C` when the commit ran and
its output is recorded here.

**Focus scenario (scope lock):** `capability invoke` — one capability identity; input required;
`inputType`; runs the selected capability through `execution-delivery`; output is the declared
scenario output (`command-surface.test.mjs:263-269`). The four lanes and work item §3.1 must land
and verify for `invoke` before any other scenario or provider is started. Coverage is tracked in §8.

**References:** the scenario inventory, providers, and boundaries live in
`docs/sda-cli-capability-node-and-csharp-2026-09-25.md`; the live scenario declaration mechanics
(tables, minimum rows, verified recipes, procedures) live in
`docs/scenario-declaration-mechanics.md`; the live execution/provider binding mechanics live in
`docs/execution-binding-mechanics.md`; this ledger tracks declaration state only.

**Evidence symbols:** `—` not started · `K` declared in the kernel registry only (not estate) ·
`D` dry-run green · `C` committed · `V` verified by a read after commit.

---

## 1. The four lanes

| Lane | Owner declaration | Lane file pattern | Evidence |
| --- | --- | --- | --- |
| 1 Declared port | `model.put_semantic_definition 'PORT'` with `{portId, platformCapabilityId}` | `declare-<p>-port.sql` | dry run + commit output |
| 2 Declared mechanic | `put_semantic_definition 'MECHANIC'` + mechanic/mechanic_version inserts + `model.add_mechanic` | `declare-<p>-mechanic.sql` | same |
| 3 Declared provider binding | `model.declare_scenario` with `operations` + `port_bindings` (`portId`, `platformCapabilityId`, `configuration.providerId`) | `declare-<p>-provider-binding.sql` | same |
| 4 Declared provider | `model.scaffold_estate_provider_capability` (module, export, contracts, schemas) | `declare-<p>-provider.sql` | same |

**Standard path (from argv on):** one provider document + `model.declare_estate_provider`. The four
per-lane files above are the argv reference implementation and evidence; they are **frozen, not
maintained, and not re-run** — the orchestrator owns declaration and re-declaration. Lane files are
authored only to introduce a lane for the first specimen.

**Rules learned the hard way:**
1. **No `REPLACE` prerequisites in lane files.** A lane file may not reset a capability another lane
   owns. The orchestrator owns ordering.
2. **Commit order:** provider (lane 4) → port (1) → mechanic (2) → binding (3), so later lanes never
   reset earlier ones.
3. **`install_provider_binding_change` is HTTP-only** (requires `endpoint.*`, `credential.*`,
   `effectScope`). Host providers bind through `declare_scenario` port bindings.

---

## 2. Provider status

| Provider | Port | Mechanic | Binding | Provider | Evidence / notes |
| --- | --- | --- | --- | --- | --- |
| argv | C | C | C | C | lane files committed; re-declared through `declare_estate_provider` (guarded scaffold, no REPLACE); commit result sets recorded; `reveal` blocked (D1); `read-projected-bodies` zero bodies (declaration-only) |
| stdin | — | — | — | — | |
| stdout | — | — | — | — | |
| stderr | — | — | — | — | |
| sql-data-access | — | — | — | — | host-owned since KV-001 closed (2026-12-02): the graph read and write steps are the declared change on the host session (`sda-kernel-host-session-port.v1`, S4); no kernel module executes a statement; estate lanes not started |
| filesystem | — | K | K | K | kernel registry (artifact store); estate lanes not started |
| vault/credential | — | K | K | K | kernel registry (+ estate provider profiles); estate lanes not started |
| process | — | K | K | K | kernel registry (`execute-bounded-process`); estate lanes not started |
| clock | — | K | K | K | kernel registry (`read-clock`); estate lanes not started |

`K` means the mechanic/binding/provider exists for the kernel's graph effects; it does **not** mean
the provider is declared for the CLI's own use. The four columns track estate declaration.

---

## 3. Reusable procedures

### 3.1 Work item: `declare-estate-provider-procedures.sql`

**State:** W1–W5 COMPLETE. `declare_estate_provider_procedures.commit.sql` ran (`procedures: READY`) and
the procedures are committed. The argv document dry-ran and committed through the orchestrator
(`declare_estate_provider` result: capability `argv-provider`, port `argv-reading-port`, mechanic
`read-argv`, provider `argv-provider.provideArguments`; `MIGRATION COMMIT COMPLETE`). The
orchestrator's scaffold is guarded with `IF NOT EXISTS` so re-declaration over committed state does
not REPLACE referenced capabilities. **W6 closed as superseded:** the lane files are frozen evidence
and are not re-run; the orchestrator owns re-declaration, so patching a lane file would maintain a
path the flow no longer uses. W7 recorded: the commit result sets are the declaration evidence; the
`read-projected-bodies` read returns zero bodies for this declaration-only provider, and `reveal`
remains blocked (D1).

**Work needed before this file is clean and deterministically executable:**

| # | Work | Exit criterion |
| --- | --- | --- |
| W1 | Fix the syntax in `model.declare_estate_provider` (line ~32 region: parameter list commas, `EXEC` boundaries) | file parses; `CREATE OR ALTER` for all four procedures succeeds in the dry run |
| W2 | Dry-run each lane procedure alone with argv data in a rollback file | each returns its own result set; no missing-object errors |
| W3 | Dry-run `declare_estate_provider` with the argv document | lane 4 → 1 → 2 → 3 result sets in order |
| W4 | Prove idempotence: run the same dry run again against the committed argv state | no resets, no FK conflicts, identical results |
| W5 | Commit twin and commit; record the exact output here | `MIGRATION COMMIT COMPLETE` plus lane outputs recorded |
| W6 | ~~Remove the `scaffold_capability` prerequisite from `declare-argv-mechanic.sql`/`.commit.sql`, then re-commit argv in order~~ **CLOSED as superseded** — lane files are frozen evidence; the orchestrator owns re-declaration | n/a |
| W7 | Verification read that survives defect D1 (`read-projected-bodies` or base-table read) | argv `Provider` cell moves from `C` to `V` |

**Determinism requirements:** `CREATE OR ALTER` only; no `REPLACE` across lanes; fixed names across
runs; procedures read base tables (verification selects may use views — decision pending); no
date/random/time dependence; persistence is decided solely by the runner's `ROLLBACK`/`COMMIT`
marker.

| Procedure | Signature | Status |
| --- | --- | --- |
| `model.declare_provider_port` | `@namespace_id, @port_id, @platform_capability_id` | authored in `declare-estate-provider-procedures.sql`; dry run FAILED (syntax in orchestrator) |
| `model.declare_provider_mechanic` | `@capability_id, @mechanic_id, @meaning, @effect_classification, @source_profile, @native_floor, @input_contract, @outcome_contract, @output_field` | same |
| `model.bind_provider_port` | `@capability_id, @port_id, @platform_capability_id, @provider_id, @scenario` | same |
| `model.declare_estate_provider` | `@document nvarchar(max)` | same; calls the four lanes in order |
| `model.scaffold_estate_provider_capability` | `@capability_id, @provider_module, @provider_export, @input_contract, @input_schema, @outcome_contract, @outcome_schema, @description, @on_exists` | exists in the estate |

Also reverse-engineered (record in case of reuse): `put_semantic_definition @kind, @namespace, @id,
@semantics` + outputs; `declare_contract @id, @schema`; `declare_scenario @capability_id, @scenario,
@operations, @port_bindings`; `add_mechanic @capability_id, @mechanic_id, @mode, @arguments_json,
@output_field, @position`; `configure_mechanic` is greeting-template only, not a mechanic declaration.

---

## 4. Provider declaration document

`model.declare_estate_provider @document` takes one JSON document per provider:

```json
{
  "capabilityId": "...",
  "providerModule": "src/resolvers/<lang>/<name>.mjs",
  "providerExport": "...",
  "description": "...",
  "input":   { "contract": "...", "schema": { } },
  "outcome": { "contract": "...", "schema": { } },
  "port":    { "portId": "...", "platformCapabilityId": "..." },
  "mechanic": { "mechanicId": "...", "meaning": "...", "effectClassification": "...",
                "sourceProfile": "...", "nativeFloor": true,
                "inputContract": "...", "outcomeContract": "...", "outputField": "..." },
  "binding": { "providerId": "..." },
  "scenario": { "scenarioId": "...", "inputId": "...", "inputContract": "...", "outcomeId": "...",
                "outcomeContract": "...", "eventId": "...", "eventAuthority": "...",
                "terminal": true, "root": true, "given": "...", "when": "...", "then": "..." }
}
```

---

## 5. Runbook

```text
dry run:  node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs <lane>.sql
commit:   copy the file and replace ROLLBACK TRANSACTION; with COMMIT TRANSACTION;, then run it
order:    provider → port → mechanic → binding
verify:   read the declaration after commit (read path below)
```

## 6. Known defects and risks

- **D1 — `reveal` read defect:** `sfx capability reveal <id> --json` returns `OPERAND_NOT_MEASURABLE`
  for `argv-provider` and the legacy CLI capabilities (`sda-json-query-cli.v1`,
  `deliver-capability-change-cli`). Post-commit verification must use `read-projected-bodies` or a
  base-table read until fixed.
- **D2 — REPLACE hazard:** a lane file carrying `scaffold_capability @on_exists='REPLACE'` can reset
  a capability another lane committed. Banned by rule 1.
- **D3 — procedures syntax failure:** see §3.1 (work items W1–W5).
- **D4 — argv verification gap:** the argv declarations are committed, but the provider form after
  lane 2's `REPLACE` is unverified (blocked by D1).

## 7. Change log

| Date | Change |
| --- | --- |
| 2026-09-25 | Four argv lane files dry-run green; committed port, provider, mechanic, binding; D1–D4 recorded; reusable procedures authored, not yet green |
| 2026-09-25 | `declare-estate-provider-procedures.sql` added as work item §3.1 with W1–W7 exit criteria |
| 2026-09-25 | Focus locked to the `invoke` scenario; CLI capability document added as the inventory reference (§8) |
| 2026-09-25 | §3.1 W1–W5 complete: reusable procedures committed (READY); argv re-declared through `declare_estate_provider` with guarded scaffold; W6 closed as superseded (lane files frozen); W7 evidence recorded |
| 2026-09-25 | Live-database research complete: scenario declaration tables, minimum row set, recipes A/B/C, and procedure catalog documented in `docs/scenario-declaration-mechanics.md`; `invoke` scenario declaration is the next unit |
| 2026-09-25 | §8.1: direct `invoke` dry-run green (scenario_version_pk 102123); procedure-creation file blocked on error 156; files pushed to sfx-embody `5a555dc`; estate unchanged |
| 2026-09-25 | §8.1 complete: reserved-keyword root cause (`AS procedure`) fixed by the builder; `model.declare_scenario_from_contract` committed (READY); CLI `invoke` scenario declared and committed (sfx-embody `33b6b2a`) |

## 8. Scenario coverage register

Declaration coverage is tracked per scenario. The full inventory of 21 scenarios is in the CLI
capability document (section 2); rows are added here as each scenario enters declaration.

| Scenario | Declared row | In scope | Declaration state | Evidence |
| --- | --- | --- | --- | --- |
| `capability invoke` | yes | YES | scenario declared and committed through `model.declare_scenario_from_contract`; argv provider declared | `declare-cli-invoke-scenario*.sql`; `declare-scenario-procedure*.sql`; sfx-embody `33b6b2a` |
| all others | see CLI doc | no | not started | — |

### 8.1 Next unit: declare the `invoke` scenario

Five files: direct path as the executable specification, then the procedure, then re-declaration
through the procedure as the parity proof.

| # | File | Role | Ends |
| --- | --- | --- | --- |
| 1 | `declare-cli-invoke-scenario.sql` | direct declaration: capability guard, contracts, one `declare_scenario` call; the executable specification and reference readback | ROLLBACK |
| 2 | `declare-scenario-procedure.sql` | creates `model.declare_scenario_from_contract` (`@contract_id`, `@scenario_authority`; wrapping `declare_contract` + `declare_scenario`) | ROLLBACK |
| 3 | `declare-scenario-procedure.commit.sql` | commit twin of 2 | COMMIT |
| 4 | `declare-cli-invoke-scenario-through-procedure.sql` | re-declares `invoke` through the procedure; readback must match file 1 row-for-row | ROLLBACK |
| 5 | `declare-cli-invoke-scenario-through-procedure.commit.sql` | commit twin of 4; the durable declaration | COMMIT |

**Order and parity proof:** dry-run 1 (evidence), commit 2–3, dry-run 4 (parity), commit 5. Parity
means identical values for capability, `scenario_version_pk`, all faces, operation, and
`port_version_pk`, plus idempotent replay through the procedure.

**Status 2026-09-25: COMPLETE.** Direct declaration dry-run green (`scenario_version_pk` 102123,
`port_version_pk` 4325, rolled back). Root cause of the 156 failure found and fixed by the builder:
`PROCEDURE` is a reserved keyword and the verification alias `END AS procedure;` was the syntax
error (line 2 of its batch), rolling back the whole transaction. `model.declare_scenario_from_contract`
is committed (`READY`). The through-contract declaration dry-ran green (`scenario_version_pk` 102130,
`port_version_pk` 4332) and committed (`102132`/`4334`). sfx-embody `33b6b2a`.

**Parity:** structural — same capability, scenario, faces, operation, and one port version per run.

### 8.2 Complete: invoke execution boundary

Activated 2026-09-25 through the five files, all verified against live rows:

| # | File | Result |
| --- | --- | --- |
| 1 | `bind-cli-invoke-execution.sql` | dry run minted port_version 4339 and re-pointed the invocation (ROLLBACK) |
| 2 | `bind-port-execution-procedure.sql` | `model.bind_port_from_contract` preflight READY (ROLLBACK) |
| 3 | `bind-port-execution-procedure.commit.sql` | procedure committed READY |
| 4 | `bind-cli-invoke-execution-through-procedure.sql` | dry run minted port_version 4340 (ROLLBACK) |
| 5 | `bind-cli-invoke-execution-through-procedure.commit.sql` | committed port_version 4341; durable binding |

The binding authority conforms to contract `sda-cli-port-binding.v1`; the procedure is
`model.bind_port_from_contract @contract_id, @port_binding_authority`. The bound boundary is
`platformCapabilityId sda-projected-capability-invocation-port.v2` with provider
`ScenarioKernel.NodePlatform.Execution.ProjectedCapabilityInvocationAndBinding` (the admitted
invocation boundary). The graph-execution provider refused `PROVIDER_NOT_FOUND` — it is not a
registered `model.provider`; discovery and correction are recorded in
`docs/execution-binding-mechanics.md` §2. `sda-cli-invoke-port` placeholder `sda-cli-invoke-port.v1`
/ `sda-cli.invoke` remains in history (port_version 4334) and is superseded by the selected version.

### 8.3 Command-surface scenario selection (sfx-embody `af5984e`)

`sda-kernel-command-operations.v1` re-declared with `$.operations.invoke.scenario = true` (body
`sha256:e6db96c1…`, wrapper `sha256:eca9524c…`; definitions 211026 dry / 211027 commit; `circuit`
and `reveal` already declared true; all 13 operations preserved). The CLI now admits `--scenario`.
Runtime selection still followed the root: the installed C# kernel ignores `request.scenario`
(install-side).

### 8.4 `sda-cli-invoke` root capability (sfx-embody `19512dc`)

Capability pk 100909 / version 1161235 / definition 211112; root scenario `invoke` 102140;
pass-through CLI mapping (no contract/path); contracts `sda-cli-invoke-request.v1` /
`sda-cli-invoke-result.v1` (cv 112666/112667); idempotent replay. The CLI now resolves and executes
the invoke graph; execution refused at the boundary with `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`
(the v2 provider requires a pinned `declaredApplication`/`bindingRef`).

### 8.5 Request-driven rebind (sfx-embody `10d04f4`)

`sda-cli-invoke-port` rebound to `sda-node-consumer-runtime.v1` / `ScenarioKernel.NodePlatform`
(carrier paths `capabilityIdPath`/`requestPath`/`namespacePath`/`scenarioPath`/`resultPath`,
`authoritySource: DATABASE`, input admission); overlay rule `sda-node-consumer-runtime.v1` added to
`run-declared-graph-execute` (overlay port_version 4354); port versions 4356 dry / 4357 commit.
Execution reaches the scheduler and refuses `PROVIDER_BINDING_DIVERGENCE` — the scheduler registry
is the install-dir `csharp-mechanic-registry.authority.v1.json`, and no database procedure can
register a scheduler provider; it needs a compiled C# factory plus a kernel reinstall.

> **Correction (2026-10-23).** The last sentence is not the provider-registry
> law. The host/consumer owns the provider registry, profiles, configuration
> ports and dependencies. A profile declared only in the estate resolves through
> host provider authority (`providerAuthorityPath`, host module root/assembly)
> without editing SDA. The `PROVIDER_BINDING_DIVERGENCE` above means the selected
> profile was not supplied to the runtime; it does not mean SDA must add a
> provider named in the estate. In particular, `sidefx:providers/sql-server-client`
> has `implementationRef: sidefx:dependencies/sql-server-client` and per-language
> `capabilities` entries pointing at dependency read programs; only the
> host/consumer can bind those to executable modules. If the generic resolver
> cannot consume the host's profile binding shape, the repair is an
> identity-neutral resolver gap, never a specific provider entry. See ADR-0016,
> ADR-0018 and `governance/kernel-violation-ledger.v1.json` KV-011. The
> boundary is proven by
> `languages/csharp/tests/ScenarioKernel.ConformanceTests/ProviderProfileBoundaryTests.cs`:
> a schema-admitted `sda-provider-profile.v2` plus a provider entry in the
> invocation configuration reaches the provider without a host authority file.
>
> **Resolved 2026-10-24.** The generic resolver now merges the execution
> port's declared `configuration.providers` with the registry list (duplicate
> IDs fail closed) and executes a declared provider operation program after a
> constructor factory. The proof is
> `DeclaredProviderResolutionTests.cs`, plus the Node
> `declared-provider-operation.conformance.test.mjs` and the Python
> `test_declared_provider_operation.py`. SDA still names no provider. The host
> credential authority declaration is validated by
> `HostCredentialAuthorityDeclarationTests`; it proves the declaration contract.
> The complete consumer proof is `ConsumerSqlServerVaultLiveWiringTests`, gated
> by `SDA_SQLSERVER_TEST_CONNECTION`: it stores the connection string in a temp
> vault, resolves the declared host authority, and runs the declared SQL provider
> operation against a live SQL Server. The credential channel there is the
> consumer's test host, not an SDA runtime path. The Node
> `consumer-sql-server-vault-live-wiring.test.mjs` uses
> `SDA_SQLSERVER_TEST_CONNECTION`; the Python
> `test_consumer_sql_server_vault_live_wiring.py` uses
> `SDA_PYODBC_TEST_CONNECTION`. The fractal provider proof remains
> `conformance/suites/projected-capability-invocation.v1.json` (the native tests were converted on 2026-12-02).

### 8.6 Standardized capability authoring procedures (sfx-embody `bde1d72`)

`model.declare_capability_envelope` (atomic envelope + `capability_version` + scenario/root copy +
`estate_capability` repoint; digest-idempotent; `ENVELOPE_TRANSACTION_REQUIRED` /
`ENVELOPE_SEMANTICS_INVALID` / `ENVELOPE_SELECTION_MISMATCH`), `model.declare_capability_interface`
(composes `$.semantics.cli`, preserves every scenario link — proved 3→3 on `admit-capability-authority`,
and closes `argv-provider`'s `interfaceAuthority`), and `model.declare_port_overlay_rule` (merges one
`overlayBindings` rule through `replace_port_configuration`; `already_installed`; `OVERLAY_RULE_PROFILE_CONFLICT`).
Rollback-proven; live state byte-identical; `configure_interface` remains to be retired onto the delegate.

### 8.7 Pinned application grounding (sfx-embody `88bd2a7`)

`sda-cli-invoke-port` rebound to the **registered** `sda-projected-capability-invocation-port.v2` /
`ScenarioKernel.NodePlatform.Execution.ProjectedCapabilityInvocationAndBinding` with an inline pinned
application (binding/plan/fixtures/sterility documents; `bindingDigest sha256:f245797c…`,
`executionPlanDigest sha256:e4624091…`, `capabilityAuthorityDigest sha256:02cbf834…`; exactly one
digest recomputation checked against a live precedent and equal). Definitions 211163 dry / 211164
commit; port_versions 4375/4376; replay idempotent.

**Grounding result:** `sfx capability invoke sda-cli-invoke --input '{"capabilityId":"sda-cli"}' --json`
→ `{"capabilityId":"sda-cli","disposition":"terminated","result":{"contractId":"sda-cli-greeting.v1","payload":{"message":"Hello sda-cli!"}}}`.
Nested projected invocation executes today. The pinned application ignores the request-named
`capabilityId` (passing `argv-provider` returns the same pinned sda-cli result), so **only the
request-named variant** is install-side. Corrects the §8.5 framing: invocation was never blocked.

### 8.8 Units A and C complete (sfx-embody `c5294ad`)

**A — argv-provider interface.** Root cause of `GRAPH_COMPILER_INVALID_INTERFACE_AUTHORITY`: argv's
`estate_capability` pointer (210681) was stale against the selected definition (210698), so the
capability document read empty; its selected request contract also admitted no canonical carrier.
Declared `argv-provider-request.v1` (contract version 112670, sod 211173), re-pointed
`scenario_input.input_contract_version_pk` 112594→112670, and declared the interface through
`model.declare_capability_interface` (capability_version 1161259, definition 211170, digest
`564aa937…`; estate pointer 210681→211170). `capability_graph_source('argv-provider')` now resolves
`interfaceAuthority` with two portBindings. CLI advances to
`SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: 'sda-argv-reading-port.v1'` — the next and only
remaining argv gap is install-side: `sda-argv-reading-port.v1` is absent from
`sda-platform-capabilities.semantic-authority.json`, both mechanic registries, `model.provider`,
overlay rules, and `src/resolvers/node/argv-provider.mjs` has no body. Idempotent; no application
pinned (nothing honest to pin to).

**C — `configure_interface` retired.** Reimplemented with the same 8-parameter signature and throw
codes (`CURRENT_MODEL_NOT_FOUND`, `DEFAULTS_JSON_INVALID`, `CLI_JSON_INVALID`,
`CAPABILITY_NOT_FOUND`), composing `$.semantics.cli` then delegating to
`model.declare_capability_interface` (requires open transaction). Rollback-proven on
`admit-capability-authority`: scenario links 3→3, root unchanged, replay `already_installed`;
`declare_capability_document`'s path verified compatible. The silent multi-scenario collapse is gone.

### 8.9 Request-named invocation achieved (sfx-embody `77aed54`, SDA `445e393`)

The declared CLI now invokes the target named in the request, through generic mechanics in the
installed runtime. New providers with no capability/scenario/contract names anywhere:
`RequestNamedCapabilityInvocationProvider` (`InvokeRequestNamedCapability`, reads the declared
carrier paths, resolves the named capability's authority, executes its graph) and
`ProcessArgumentsProvider` (`ReadProcessArguments`) for `sda-argv-reading-port.v1`; registry
`schedulerProviders` + direct `eventPorts` entries added; kernel artifact `sha256:8e0b7189…`
installed and verified; both `sfx.config.json` deliveries switched; C# conformance **425/425**.
Evidence: `activate-sda-cli-invoke-request-named` de-selects the pinned application (retained as
history, not deleted) and `declare-argv-reading-provider-overlay` adds argv's provider rule.

Proofs (exit 0):
- `invoke sda-cli-invoke --input '{"capabilityId":"say-hello-world"}' --json` → that capability's
  result (name honored; changing the name changes the output).
- `invoke sda-cli-invoke --input '{"capabilityId":"argv-provider"}' --json` → argv arguments.
- `invoke argv-provider --json` direct → arguments; cycle guard
  `ESTATE_COMPOSITION_CYCLE:sda-cli-invoke` verified.
- Request threading: `{"capabilityId":"sda-cli","input":{"payload":{"name":"World"}}}` → `Hello World!`

Residual notes: the greeting renders `Hello null!` for a bare target because the live
`sda-cli-transform.v1` reads only `payload.name` (the pinned history had a private fallback); the
managed-language-module path is Node-only and was not used — argv's provider was implemented
natively in the runtime. Nothing remained blocked; the pinned path is retained data.

### 8.10 Nested resolution parity (SDA `a0ce7ac`, sfx-embody `cc7361b`)

First nested test against a real effect capability failed with
`PLATFORM_MECHANIC_NOT_DECLARED:resolve-equity-market-price-evidence:bind-equity-price-provider-credential`,
while the direct invocation succeeded. Root cause: the request-named provider executed the target's
operations itself, bypassing invocation-effect mechanics (`ResolvePlatformMechanic` default
configuration skips `invocation:"effects"`). Fix: the nested provider reuses the direct path's
`InvocationBoot.InvokeDeclaredCapabilityInSessionAsync`, with the pinned read session, evidence and
credential realization carried on `CarrierContext`. Kernel `sha256:1c6e7b3f…` installed and both
deliveries switched; conformance 425/425; no capability/scenario/contract/port names in code.

Proof (exit 0):
- `invoke sda-cli-invoke --input '{"capabilityId":"resolve-equity-market-price-evidence","inputType":"text","input":"AVGO"}' --json`
  → `equity-market-price-evidence.v1`, `observedPrice 352.81`, `Nasdaq Real Time Price`.
- Direct `invoke resolve-equity-market-price-evidence --display --input 'AVGO'` unchanged;
  `say-hello-world` and `argv-provider` nested regressions green; self-invocation still refused
  (`ESTATE_COMPOSITION_CYCLE:sda-cli-invoke`).

### 8.11 Scenario face integrity: evidence and deterministic change spec

Full DB-anchored evidence and spec: `docs/scenario-face-integrity-evidence-2026-09-26.md`. Key rows:
installed `model.declare_scenario` body `9D0C1E4A…` (17,319 chars; byte-matches the latest migration,
schema file disagrees); the outcome face is written unconditionally, proven by the sv 91540 incident
(replay moved outcome `112277 → 111680`); refusals inventoried, proposed
`SCENARIO_OUTCOME_CONTRACT_DIVERGENCE` has no collision. Working-set terminal `invoke-scenario`
invocations: **70 consistent / 9 divergent / 0 missing**; one hand-patched authority (eav 111992)
and two procedure-minted unprovenanced pairs. Deterministic unit plan: integrity migration pair,
nine corrected declarations, schema refresh, then delete the restore pair. Formal acceptance tests
and the nine-row correction table are in the evidence doc. UNPROVEN: a face-resolution row proving
the equality law (0 rows), non-terminal divergences, superseded invocation rows.

### 8.12 Request-named invocation Node/Python parity (SDA working tree, 2026-10-08)

The C# request-named provider's profiles are now declared and implemented for
Node and Python: `node:provider:sda-node-consumer-runtime.v1` and
`csharp:provider:sda-node-consumer-runtime.v1` in both registries, plus the
direct `sda-node-consumer-runtime.v1` event port. Node/Python carriers resolve
registry scheduler providers onto the invocation context (Node previously used
only the estate port's `configuration.providers`), and nested reads reuse the
caller's pinned session, evidence and invocation chain. Shared corpus
`conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json`
runs in all three languages. Live uncommitted-state preflight receipts (C#-
equivalent nested result; an in-transaction child change observed; deterministic
refusals) are in `docs/evidence-sda-cli-dispatch-preflight-parity.md`; the
estate commit twin and deck regeneration remain.

### 8.13 Governed write execution classes (SDA working tree, 2026-10-11)

Owner ruling: the former "invocation path is read-only by law" sentence is
retired; writers are legitimate execution effects under the Governed Read/Write
Execution Law. Two Node profiles are declared, with Python/C# parity pending:

- `sda-declared-write-graph-provider.v1` (statement-level write; since 2026-12-02 the
  declared change's operation under its own profile id, with `sda-declared-read-graph-provider.v1`
  — host-session port S4, `conformance/suites/declared-step-host-provider.v1.json`; the
  statement modules are deleted);
- `sda-declared-change-graph-provider.v1` (the estate's existing writers) —
  `semantic-execution-graph-declared-change-provider.mjs` (node),
  `Adapters/Graph/SemanticExecutionGraphDeclaredChangeProvider.cs` (csharp),
  `adapters/semantic_execution_graph_declared_change_provider.py` (python) +
  the governed host runners `declared-change-runner.mjs` /
  `DeclaredChange.cs`+`DeclaredChangeRunner.cs` / `declared_change_runner.py`
  (boot configuration `declaredChangeMode`, default `preflight`; `install`
  opt-in; the circuit seat pins the model Shared). Superseded 2026-12-02: the runners and
  `declaredChangeMode` left with KV-001; the change is one generic operation on the host
  session (host-session port S4) and the four adapters hand it the cell's configuration unchanged.

Live receipts 2026-10-11 (model 34): estate capability `apply-declared-change`
installed by migration pair `declare-declared-change-writer-capability`;
Node preflight `ROLLED_BACK` with admitted before-state; Node install
`COMMITTED` (`declared-change-writer-proof`); installed C# kernel `cf98db9d…`
with `declaredChangeMode: install` committed a **first-install mutation**
(`declared-change-writer-csharp`), verified by invoking the registered scenario.
Evidence: `SDA:docs/request-declared-change-execution-class.md`,
`sfx-embody/evidence/declared-change-execution/`. Kernel acceptance: equity
one-of digest drift recorded, not hidden.

### Current state

The CLI invoke lane's earlier fork was withdrawn; the declaration-only surface now stands at the
scenario-face integrity unit, fully specified from live rows with no code or doc dependence. The
database is the arbiter; every step above is a declaration change verified by row deltas and command
outputs.
