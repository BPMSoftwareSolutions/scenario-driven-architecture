# MCP capability audit: `deliver-capability-change-mcp` and `deliver-capsule-estate-mcp`

**Date:** 2026-09-22. **Read-only research; this file is the only artifact created. No DB writes, no commits.**
**Repos:** `C:\lab\repos\sfx-embody` (`E:`) and `C:\lab\repos\scenario-driven-architecture` (`SDA:`).
**Targets:** `deliver-capability-change-mcp` (capability_pk 48, semantic_object_pk 1962, feature_pk 25) and
`deliver-capsule-estate-mcp` (capability_pk 50, semantic_object_pk 2034, feature_pk 27), namespace `sidefx:capabilities`.

**Method.** Live reads (all read-only): `sfx capability reveal <id> --json` and `--as meaning --json` (both exit 0);
`sfx capability observe <id> --input '<declared-contract input>' --json` (once each); `sfx capability find capsule --json`;
`sfx provider list --json`; `sfx capability reveal open-capability-change --json`. Repository traces: `sql/` content scans,
`evidence/capability-wiring-audit-20260919/` retained meaning captures, git history, SDA kernel schemas/authorities/source.
Live reveals ran against estate snapshot `sha256:1a770ac0795d10665a88166f8d8c968dc5b2d030fdfab2b837aa6071d135f9e9` (both).
Inference is marked **[SPECULATION]**; anything not reproduced live is marked **[UNVERIFIED]**.

**Bottom line.** Both capabilities are *declared delivery projections*, not servers. MCP lives entirely in estate rows
(contracts + authority transformations + interface authorities) and is executed only by the kernel's generic
authority-transformation evaluator. There is no MCP host, transport loop, JSON-RPC handling, resources, prompts, or
tool-call protocol anywhere in either repository. `deliver-capsule-estate-mcp` currently renders a valid 5-tool MCP
surface; `deliver-capability-change-mcp` renders its 4-tool descriptor set but fails closed at execution
(`PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`) because its four projected-invocation port bindings were retired.

---

## (A) Capability graphs

### A.1 Declared identity and contracts (live `reveal --as meaning --json`)

| Fact | `deliver-capability-change-mcp` | `deliver-capsule-estate-mcp` |
| --- | --- | --- |
| namespaceId | `sidefx:capabilities` | `sidefx:capabilities` |
| rootScenarioId | `deliver-capability-change-mcp` | `deliver-capsule-estate-mcp` |
| contractIds | `capability-change-mcp-delivery-request.v1`, `-delivery-result.v1`, `-failure.v1`, `-tool-request.v1`, `-tool-result.v1` (5) | `capsule-estate-mcp-delivery-request.v1`, `-delivery-result.v1` (2) |
| scenarios | 4: `deliver-…`, `register-…-tools`, `invoke-…-tool`, `represent-…-failure` | 4: `deliver-…`, `register-…-tools`, `invoke-…-tool`, `represent-…-failure` |
| execution authorities | 4 (one per scenario) | 4 |
| semantic transformations | 5 | 4 |
| interface authority | 1 interface, **kind `cli`**, platform `sda-json-cli.v1`; 9 port bindings | 1 interface, **kind `cli`**, platform `sda-json-cli.v1`; 4 port bindings |
| circuit available (`find`) | `false` | `false` |
| user story (reveal) | "deliver capability change management through MCP" | "operate the capsule estate" / "an MCP stdio server is available with all declared tools" |

Line-numbered retained captures of the same graph:
`E:evidence/capability-wiring-audit-20260919/deliver-capability-change-mcp.meaning.json` (1959 lines) and
`…deliver-capsule-estate-mcp.meaning.json` (871 lines). These are gitignored local captures, not committed artifacts.

### A.2 Ports and mechanisms

**Cap-change (9 port bindings, from the live reveal's `interfaces.authority.json` document; same in retained capture):**
- root: `deliver-capability-change-mcp-port` → `sda-authority-transformation-port.v1` / `deliver-capability-change-mcp.v1`
- four projected-invocation ports → `sda-projected-capability-invocation-port.v2`, each with `bindingDigest`,
  `capabilityAuthorityDigest`, `requestPath: payload.operationRequest`, `resultPath: payload.operationResult`,
  `lineageMode: retain-nested-execution`, and `invocationCondition` on `payload.route.operation`:
  `invoke-open-…` = `OPEN`, `invoke-seal-…` = `SEAL`, `invoke-publish-…` = `PUBLISH`, `invoke-observe-…` = `STATUS`
  (retained capture lines 192–249)
- `deliver-capability-change-mcp-bind-outcome-port`, `register-…-tools-port`, `invoke-…-tool-port`,
  `represent-…-failure-port` → authority transformations.

**Capsule (4 port bindings):** `deliver-capsule-estate-mcp-port`, `register-capsule-estate-mcp-tools-port`,
`invoke-capsule-estate-mcp-tool-port`, `represent-capsule-estate-mcp-failure-port` — all
`sda-authority-transformation-port.v1`. **No projected-invocation port is declared**, so the capability never routes to
`operate-capsule-estate` despite its feature text ("an admitted `operate-capsule-estate` binding",
`E:evidence/…deliver-capsule-estate-mcp.meaning.json:626`).

**Transformation bodies (key finding):**

| Transformation | cap-change | capsule |
| --- | --- | --- |
| `deliver-…mcp.v1` | substantive: validates eventType/operation/contract/toolName, computes route (`routeId` `POST /changes`, `POST /changes/{changeId}/seal`, `POST /changes/{changeId}/publish`, `GET /changes/{changeId}`), target capability, toolName (capture 487–541) | substantive: emits the `mcp` literal (tool catalog) + `mcpResult` wrapper over `payload.toolResult` (capture 200–342) |
| `register-…-tools.v1` | identity pass-through (`from: input, op: path, path: ""`) | identity pass-through |
| `invoke-…-tool.v1` | identity pass-through | identity pass-through |
| `represent-…-failure.v1` | identity pass-through | identity pass-through |
| `deliver-…-bind-outcome.v1` | substantive: computes `deliveryDisposition` (`MCP_SURFACE_DELIVERED` / `TOOL_INVOCATION_DELIVERED` / `MCP_REQUEST_REJECTED`), `lifecycleDisposition`, `serverAvailable: true`, `findings`, and the 4-tool `tools` catalogue (capture 1315–1446) | — |

Semantic graphs are empty by declaration: `{"transitions":[]}` (cap-change adds `"executionTopologyAuthority":"graph-v3"`).

### A.3 Live invocation behavior (the only runs performed, once each)

Inputs were derived from the declared fixtures / contracts:
cap-change `{"contractId":"capability-change-mcp-delivery-request.v1","payload":{"eventType":"DELIVERY_CONFIRMED"}}`;
capsule `{"contractId":"capsule-estate-mcp-delivery-request.v1","payload":{}}`.

| Run | Exit | stdout | stderr |
| --- | --- | --- | --- |
| `observe deliver-capability-change-mcp … --json` | **0** | `{"code":"CELL_EXECUTION_FAILED","message":"PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING"}` | empty (0 bytes) |
| `observe deliver-capsule-estate-mcp … --json` | **0** | full `capsule-estate-mcp-delivery-result.v1` document with `mcp.serverIdentity`, `protocolVersion`, 5 tools, `transport: "stdio"` | empty (0 bytes) |
| `reveal deliver-capability-change-mcp --as meaning` (human mode) | **4** | — | `OPTION_NOT_APPLICABLE: OPTION_NOT_APPLICABLE` |

The human-mode failure reproduces the estate-wide regression already recorded in SDA
(`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:7,103`; the launcher injects `display=true`
for authorities that do not offer display). `--as meaning --json` and plain `--json` both work (same 85,161-byte /
46,060-byte documents). Observation/lane events: no `SFX_OBSERVATION` lines surfaced to stderr; the estate's
observability sink (`http://localhost:8787/events`, `E:sfx.config.json:26-29`) is where they would go.

**Why cap-change fails:** the four invocation ports' projected bindings were deliberately retired —
`E:sql/migrations/compose-declared-projection-chain-bindings.sql:203326` ("Retire the 58 dangling rows whose pinned
projections exist in no commit"), lines 203355–203358 list exactly
`sidefx:capability:deliver-capability-change-mcp` × `invoke-open|seal|publish|observe-capability-change-port` with
`bindingRef` paths that "exist in no commit"; the migration nulls `bindingRef`/`bindingBase` (lines 203419–203421).
This matches CD-D6: "the tools register but their routing/effect ports were retired, so they fail closed"
(`E:docs/implementation-plan-capability-demand-flywheel.md:287`).

---

## (B) MCP declaration / transport facts

### B.1 What is declared, and where

| MCP element | cap-change | capsule | Where it lives |
| --- | --- | --- | --- |
| protocolVersion | **absent** | `2025-11-25` | capsule `deliver-capsule-estate-mcp.v1` literal; enforced by result contract |
| serverIdentity | **absent** | `sidefx-capsule-estate` v `0.1.0` | same |
| transport | **absent** | `"stdio"` (`const` in contract) | same |
| tool descriptors | 4 descriptors, **no `inputSchema`** (only `inputContract` ids) | 5 descriptors with full JSON `inputSchema` + 4 hint annotations | cap-change `deliver-…-bind-outcome.v1`; capsule `deliver-…mcp.v1` |
| interface kind | **`cli`** (`sda-json-cli.v1`) | **`cli`** (`sda-json-cli.v1`) | both `interfaces.authority.json` (live reveal; capsule capture 156–159) |
| resources / prompts | none | none | zero matches for `resources`/`prompts` in both reveals |
| `tools/list`, `tools/call`, JSON-RPC | none | none | zero matches in both repos (see B.3) |
| tool-list-change support | none in rows (only prose: "advertises tool-list change support", `E:evidence/…capsule…:626`) | same | — |

### B.2 Where MCP is "served"

- **Not by a server.** No process, host, or transport loop exists in either repo. The declared `stdio` transport is a
  data literal; nothing connects standard input/output. `E:docs/implementation-plan-next-wave.md:59-68` dispositions the
  MCP surface **Defer** ("no external client is connected … client wiring + an MCP server run").
- **By estate rows executed by the kernel.** The `mcp` payload is produced by a row-declared transformation executed
  through the kernel's generic `sda-authority-transformation-port.v1` mechanism
  (`SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:93-104`,
  provider `ScenarioKernel.NodePlatform.Execution.AuthorityTransformation`). MCP is not a kernel feature.
- **Not by an external provider.** `sfx provider list --json` contains no MCP provider/binding.
- **Not in `sql/`.** A full content scan of `E:sql/` finds `mcp` only 4 times, all inside
  `compose-declared-projection-chain-bindings.sql` (the retirement list). `deliver-capsule-estate-mcp`, `sidefx_change_*`,
  `sidefx_capsules_*`, `tools/list`, `tools/call`, `JSON-RPC`, `stdio`, and `SSE` have **zero** occurrences in `sql/`.
  The tool names never appear in any committed file in repository history
  (`git log --all -S "sidefx_change_open"` returns nothing; the MCP contract ids appear only in `docs/` research
  snapshots and the next-wave plan). The runnable declarations exist only in the installed database, plus the
  gitignored `evidence/` captures. **This is an estate-representation gap: the MCP surface cannot be regenerated from
  the committed `sql/` migrations alone.**

### B.3 Contract/transport vocabulary actually used

The MCP wire shape is represented as estate contracts, not MCP protocol messages:
- cap-change delivery request payload keys: `eventType`, `operation`, `operationRequest`, `routeId`, `toolName`
  (`security`-style envelope `{contractId, payload}`).
- cap-change delivery result payload: `deliveryDisposition`, `lifecycleDisposition`, `serverAvailable`, `tools`,
  `content`, `structuredContent`, `isError`, `findings`, `blueprintAuthorityDigest`, `blueprintRouteDisposition`.
- cap-change `-failure.v1`, `-tool-request.v1`, `-tool-result.v1` are **placeholders sharing one `$id`**
  (`deliver-capability-change-mcp-intermediate.schema.json`) with `x-declared-intermediate-contracts` and an open
  `payload`; they do not constrain tool arguments/results.
- capsule result contract fixes `transport: "stdio"`, exactly 5 tools (`minItems`/`maxItems: 5`) with
  `operation ∈ {verify,list,inspect,test,invoke}` and `capabilityOperation ∈ {verify,list,inspect,prove-direct-execution,invoke}`.
- The capsule request contract carries an optional `payload.toolResult` `{isError, content, structuredResult}` — i.e.
  the capability **formats a tool result supplied by a caller**, it does not execute the tool.

---

## (C) Kernel MCP support in SDA

**What the kernel knows: an enum value, nothing more.**

| Finding | Evidence |
| --- | --- |
| `mcp` is an admitted interface kind | `SDA:kernel/schemas/interface-binding.schema.json:13`; `interface-binding.v2.schema.json:11-16`; `consumer-interface-authority.schema.json:30` (`enum: cli, api, mcp, agent, sdk, ui`) |
| No MCP provider/mechanism/host anywhere | `mcp` = 0 matches in `node-mechanic-registry.authority.v1.json`, `platform-effect-mechanics.authority.v1.json`, `csharp-mechanic-registry.authority.v1.json`, and in all non-generated `languages/**` source (`.mjs/.py/.cs/.ts/.go/.java/.cpp`) |
| No MCP contract in `kernel/schemas/` | no file or schema mentions MCP transport, JSON-RPC, tools/list, or tools/call; the only tool-plane schemas present are untracked working-tree files (`governed-tool-call.v1`, `governed-tool-result.v1`, `model-tool-catalog.v1`), which describe a model tool *catalog* (altitudes `altitude-1..11`), not MCP wire contracts. `git status` shows them untracked at SDA `c095941`; the sibling `revised-tool-plan.md:36-38` recommends deleting them. **[Not kernel MCP support]** |
| No MCP tests | zero `mcp` matches in `conformance/`, `governance/`, `tools/`, `languages/*/test|tests` |
| No MCP connector dependency | no `@modelcontextprotocol` (or equivalent) in any `package.json`/`requirements.txt`/`pyproject.toml`/`*.csproj`/`go.mod`/`pom.xml` |
| Kernel position: MCP is an *interface projection*, kept out of the kernel | `SDA:docs/language-authority-tool-evidence-implementation-strategy.md:205` ("MCP transport … stay outside the five-step kernel"), `:912-914` ("The kernel cannot depend on the Agentic Harness, MCP, catalog, resolver, or provider adapters") |
| What the kernel *does* provide | the generic transformation evaluator (`sda-authority-transformation-port.v1`) and projected-capability invocation (`…invocation-port.v2`), plus `sda-json-cli.v1` used by the declared `cli` interface. MCP declarations ride these mechanisms |

So: the kernel supplies the execution machinery for the *rows*; it supplies no MCP semantics. If the estate's MCP
capabilities are to be consumed by an LLM/MCP client, the host must be authored outside both repos (or a new kernel
platform capability must be requested) — neither exists today.

---

## (D) Exposed tool inventory

### D.1 `deliver-capability-change-mcp` — 4 tools (descriptors only)

Source: transformation `deliver-capability-change-mcp-bind-outcome.v1`, `expression.fields.payload.fields.tools`
(live reveal document `semantic-transformation.authority.json`; line-numbered retained capture
`E:evidence/capability-wiring-audit-20260919/deliver-capability-change-mcp.meaning.json:1315-1446`). The same names are
selected for carrier validation in `deliver-capability-change-mcp.v1` (capture 487–541).

| tool `name` | title | bound capability (`boundCapabilityId`) | input contract | effect hints | inputSchema |
| --- | --- | --- | --- | --- | --- |
| `sidefx_change_open` | Open capability change | `open-capability-change` | `capability-change-open-request.v1` | `readOnlyHint:false`, `destructiveHint:false` | **absent** |
| `sidefx_change_seal` | Seal capability change | `seal-capability-change` | `capability-change-set.v1` | `readOnlyHint:false`, `destructiveHint:false` | **absent** |
| `sidefx_change_publish` | Publish capability change | `publish-capability-change` | `sealed-capability-change-set.v1` | `readOnlyHint:false`, `destructiveHint:true` | **absent** |
| `sidefx_change_status` | Status capability change | `observe-capability-change` | `capability-change-status-request.v1` | `readOnlyHint:true`, `destructiveHint:false` | **absent** |

Descriptions are uniform: "Invoke only `<capability>` through its canonical request contract."
No `protocolVersion`, `serverIdentity`, `transport`, resources, or prompts are declared for this capability.

### D.2 `deliver-capsule-estate-mcp` — 5 tools (full schemas)

Source: transformation `deliver-capsule-estate-mcp.v1` literal (capture lines 200–342) and contract
`capsule-estate-mcp-delivery-result.v1` (capture line 641; live observe output matches exactly).

| tool `name` | title | operation / capabilityOperation | inputSchema | hints |
| --- | --- | --- | --- | --- |
| `sidefx_capsules_verify` | Verify SideFX capsule estate | `verify` / `verify` | `{}` (no properties) | readOnly, idempotent, closed-world, non-destructive |
| `sidefx_capsules_list` | List SideFX capsules | `list` / `list` | `{query?: string(minLength 1)}` | same |
| `sidefx_capsule_inspect` | Inspect one SideFX capsule | `inspect` / `inspect` | `{capabilityId: string} required` | same |
| `sidefx_capability_test` | Test capsule-carried capabilities | `test` / `prove-direct-execution` | `{capabilityIds?: string[] (minItems 1)}` | same |
| `sidefx_capability_invoke` | Invoke a capsule-carried capability | `invoke` / `invoke` | `{capabilityId: string, input: *} required` | `destructiveHint:true`, `idempotentHint:false`, `openWorldHint:true`, `readOnlyHint:false` |

The tools carry no `boundCapabilityId`; the feature prose asserts an `operate-capsule-estate` binding but no port or
descriptor binds it (see A.2). The delivery transformation only wraps `payload.toolResult` into
`mcpResult` (`Tool execution succeeded/failed: {content}`), so tool execution is represented, not performed.

### D.3 Provenance summary

| Artifact | Origin |
| --- | --- |
| Tool names/descriptions/annotations (both capabilities) | row-declared transformation literals in the installed DB (estate authority), surfaced at reveal/observe |
| Capsule `inputSchema`s | same literal, duplicated (and enforced) by the `capsule-estate-mcp-delivery-result.v1` contract |
| Cap-change `inputContract` names | same literal; the referenced cap-change contracts exist in the DB but are **not** exposed as MCP resources |
| Cap-change invocation behavior | `sda-projected-capability-invocation-port.v2` bindings — retired (B.1/A.3) |
| Nothing | any `sql/` migration, any kernel source file, any committed tool-name artifact (history search empty) |

---

## (E) Altitude fit and gaps

The 11 authoring altitudes, per `SDA:docs/llm-authoring-tools-2026-09-21/altitude-tool-catalog.md:86-...`
(section headers): **A1** intent/feature parse, **A2** capability identity/meaning, **A3** scenario I→E→O,
**A4** contracts/schemas, **A5** `$.semantics` envelope, **A6** transformation AST, **A7** execution
authorities/operations/ports, **A8** providers/bindings/overlays, **A9** interface/CLI display, **A10** fixtures/proof,
**A11** alignment evaluation/convergence.

### E.1 What the two MCP surfaces actually cover

| Capability | What it is | Altitudes served | Not served |
| --- | --- | --- | --- |
| `deliver-capability-change-mcp` | Governed **change envelope** over a capability: open a change against a baseline capsule (or a first-admission feature/blueprint), seal the set, publish to mainline, observe status | **Change-level wrapper for all altitudes A1–A11**: a change is opened against one `rootCapabilityId`, separates `authorizedMutationSet` from `impactProofSet`, and establishes an authoring boundary (`open-capability-change` feature/reveal). **A11** directly: the open request's `reviewedDesignIdentity` carries `featureDigest`, `blueprintAuthorityDigest`, `reviewerAuthorityDigest`, `reviewDisposition ∈ {APPROVE,HOLD,REJECT}` (`capability-change-open-request.v1` schema, live `reveal open-capability-change --json`). `sidefx_change_status` is a read-only lifecycle observer | No tool authors any altitude's document (A1–A10 produce nothing); no candidate filing; no fixtures/test tool; currently **non-executable** (A.3) |
| `deliver-capsule-estate-mcp` | **Estate operation/proof door** over admitted capsules: verify the estate, list/inspect capsules, run fixtures (`test` → `prove-direct-execution`), invoke any admitted capability | **A10** fixtures/proof (`sidefx_capability_test`, and `sidefx_capability_invoke` as the invocation proof); **inventory/share-of S1/S3 reads** for any altitude (`verify`/`list`/`inspect`); the terminal execution surface for capabilities authored at any altitude | No authoring tool; no `inputSchema`-to-contract binding for `invoke` beyond `{capabilityId, input}`; no binding row to `operate-capsule-estate`; tools format results rather than execute them, so the "door" is a declared shape only |

**[SPECULATION]** If both surfaces were wired today, the only LLM-authoring shape they could express is:
`inspect/list` (discover) → `open` a change → author sub-documents **outside MCP** → `seal` → `publish` → `status`,
with `verify`/`test`/`invoke` for proof. That is the change-lifecycle envelope plus the proof door, not an authoring
toolbox. The siblings' live lane — structured generation + declared reads (`SDA:docs/estate-mcp-and-database-expressiveness-2026-09-21/revised-tool-plan.md` §3, option b) — remains the only executable model path.

### E.2 Additional MCP tools needed for the remaining altitudes

All absent today (no rows, no descriptors):

| Altitude | Tool need (from the altitude catalog) | Present in these MCP surfaces? |
| --- | --- | --- |
| A1 | `intent.parse`, `feature.resolve`, `feature.pin` | No |
| A2 | `meaning.author` | No |
| A3 | `scenario.author` | No |
| A4 | contract author/read (`contract.read`, `contract-change`) | No |
| A5 | semantic-envelope write | No |
| A6 | transformation AST author | No |
| A7 | execution-authority/port author | No |
| A8 | provider proposal/install | No |
| A9 | interface/CLI display author | No |
| A10 | fixture author | Partially: `test` executes admitted fixtures; **no fixture-authoring tool** |
| A11 | alignment evaluation / convergence | No (only the review-identity fields travelling in `sidefx_change_open`) |
| shared | candidate.file / candidate.read (propose), inventory reads, observation read | Partially: capsule `list/inspect` read installed capsules; **no propose tool, no observation tool** |
| MCP protocol | resources (e.g. contract schemas as resources), prompts, tool-list-change notifications | None declared (only prose) |

### E.3 Gaps that block "reuse MCP as the LLM tool surface" as-is

1. **No host.** Declared `stdio` transport with no server, no JSON-RPC loop, no `initialize`/`tools/list`/`tools/call`
   handling in either repo or the kernel (B, C). Consuming these declarations requires new, hand-authored host code —
   exactly what the estate's no-hand-authored-code discipline forbids without a declared mechanism.
2. **Cap-change is dead at execution.** Four invocation ports retired (`compose-declared-projection-chain-bindings.sql:203326,203355-203358`),
   live proof: `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING` (A.3).
3. **Cap-change tool arguments are opaque.** No `inputSchema`; `-tool-request.v1`/`-tool-result.v1`/`-failure.v1` are
   placeholders sharing one `$id`. An MCP client could not schema-validate arguments from the MCP surface alone.
4. **Capsule execution is caller-supplied.** `payload.toolResult` is wrapped, not produced; no port binds
   `operate-capsule-estate`; the `sidefx_capability_invoke` descriptor claims "invoke one admitted capability" but no
   binding resolves which capability or how.
5. **Interfaces are `cli`, not `mcp`.** Even where the kernel permits `kind: mcp`, neither capability declares it; both
   bind `sda-json-cli.v1`. An MCP projection would need a new interface/authority row plus a host mechanism.
6. **Not reproducible from the repo.** No MCP declaration appears in committed `sql/`; only the retirement migration
   mentions the cap-change id, and tool names exist in no commit. The MCP surface survives as installed DB state plus
   gitignored evidence captures.

### E.4 Three biggest surprises (evidence-backed)

1. **`deliver-capsule-estate-mcp` works and returns a complete MCP tool surface** (`protocolVersion 2025-11-25`,
   `serverIdentity`, 5 fully schematized tools, `transport: stdio`) while its sibling fails closed — the two
   "MCP capabilities" are in fully different operational states.
2. **Neither capability declares an MCP interface**: both `interfaces.authority.json` documents declare
   `kind: cli` / `sda-json-cli.v1`. The MCP semantics are smuggled entirely inside a result payload
   (`mcp`/`mcpResult`), not the interface authority.
3. **The MCP contract vocabulary never existed in any commit** (`git log --all -S sidefx_change_open` empty;
   `sql/` has zero MCP rows): the tool names and schemas are live DB rows plus local `evidence/` captures only, so the
   surface is installed, not authored-in-repo or replayable.

---

## Appendix: commands run (all read-only)

```
sfx capability reveal deliver-capability-change-mcp --json                      # exit 0, 85,161 bytes
sfx capability reveal deliver-capability-change-mcp --as meaning --json         # exit 0, identical document
sfx capability reveal deliver-capability-change-mcp --as meaning                # exit 4, OPTION_NOT_APPLICABLE
sfx capability reveal deliver-capsule-estate-mcp --json                         # exit 0, 46,060 bytes
sfx capability observe deliver-capability-change-mcp --input @input.json --json # exit 0, CELL_EXECUTION_FAILED doc
sfx capability observe deliver-capsule-estate-mcp --input @input.json --json    # exit 0, mcp result doc
sfx capability reveal open-capability-change --json                             # exit 0, change-lifecycle graph
sfx capability find capsule --json                                              # exit 0, both capabilities circuitAvailable:false
sfx provider list --json                                                        # exit 0, no mcp provider
git log --all -S sidefx_change_open                                             # no commits
```
