# Shared-invocation reuse spike: can the eleven altitudes call the ONE shared model scenario?

**Date:** 2026-09-22. **Surface:** `authoring-altitude-model-stubs` (11 altitude
scenarios) and `obtain-governed-model-response` (the ONE shared governed model
lane) in the selected estate model. **Question:** can the eleven altitudes call
the shared `obtain-governed-model-response` scenario via `invoke-scenario` (the
agent-lane pattern) instead of the eleven copied live-model port placements?
**Result:** yes — the spike is feasible with existing procedures plus derived
DML following two installed precedents; the compiler admits a mid-chain
`invoke-scenario` without any new binding authority, and the shared lane has
executed live behind exactly that edge shape since 2026-09-17. The spike must
shape a governed-request carrier first (the altitude carriers do not satisfy the
shared input contract) and must keep the `stub:true` output const honest via a
spike marker.

## 1. What the eleven copies are

Each altitude scenario currently carries its own live-model port,
`<scenario>-live-model-port`, whose configuration is the selected
`obtain-governed-model-response-port` envelope copied verbatim
(E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:3-13): the projected
invocation of `execute-governed-model-invocation` with `bindingDigest`,
`capabilityAuthorityDigest`, `lineageMode retain-nested-execution`, `requestPath
currentInvocationRequest`, `resultMode bind-outcome`, `resultPath
primaryModelEvidence`, and `declaredApplication`. The copy is mechanical:
`JSON_QUERY(@live_config) AS configuration` inside the placement document
(E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:207-210), installed
per altitude through `model.install_model_placement_change` with an
in-transaction replay proof (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:213-222).
The eleven copied envelopes total 12.4 MB of graph source
(E:sql/migrations/declare-altitude-model-request-contracts.sql:66-68), i.e.
≈1.13 MB per copy [INFERENCE: 12.4 / 11; `inspection.sql` i1 measures each copy
directly]. A later repoint kept the copies and added one
`<scenario>-compose-port` adapter per altitude, switching each model port to
`requestPath "."` and dropping the copied `invocationCondition`
(E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:6-16)
while preserving binding/authority digests, lineage mode, result mode/path, the
declared application, the `LOC_GEMINI_API_KEY` credential reference and the
endpoint digest (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:18-23).
Current per-altitude authority shape is therefore two operations, compose then
model (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:269-283),
and both repoints preserved scenario faces and contracts
(E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:15-17;
E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:90-124).

## 2. The shared-invocation precedent (agent lane)

The agent capability `request-capability-from-objective` already calls the ONE
shared scenario: its `decide-agent-route` authority runs `build-agent-model-request`
(invoke-port), `invoke-scenario obtain-governed-model-response`, `resolve`
(invoke-port), `decide` (invoke-port)
(E:sql/migrations/declare-agent-capability.sql:326-331,341). The builder shapes a
`governed-model-invocation-request.v1` carrier — `carrierType`, `requestId`,
`requestHash`, full `modelRequest` (provider authority, model alias,
structured-generation interaction, response/execution/evidence policies) and
`requestLineage` ending in `obtain-governed-model-response`
(E:sql/migrations/declare-agent-capability.sql:58-90) — and the downstream port
reads the proposal from `$.normalizedResponse.structuredValue`
(E:sql/migrations/declare-agent-capability.sql:166). The cross-capability link is
an `operation_scenario_invocation` row whose target is the shared capability's
selected scenario version (E:sql/migrations/declare-agent-capability.sql:305-309,383-387),
minted by direct authority-version DML because `model.declare_scenario` accepts
only `invoke-port` operations and throws `SCENARIO_OPERATION_BINDING_NOT_DECLARED`
otherwise (E:sql/schema/declare-scenario.sql:146-148); the mint pattern is the
established one (E:sql/migrations/declare-agent-capability.sql:344-397;
E:sql/migrations/declare-authoring-altitude-model-stubs.sql:250-307). The lane
was installed 2026-09-17 with routing, admitted-child execution and refusal
verified (E:sql/migrations/declare-agent-capability.sql:433-437), and
cross-capability composition was already installed then — the shared lane itself
is composed of four `invoke-scenario` operations and executes live
(E:docs/agent-lane-declaration.md:28-34). The compiler resolves invoked targets
from the graph source's scenarios array, which emits the invocation closure
(own scenarios UNION downstream closure), precisely so cross-capability invokes
compile (E:sql/migrations/emit-composed-closure-scenarios.sql:3-11,100-109).

## 3. Copy-vs-shared comparison

| Dimension | Eleven copied placements | ONE shared `invoke-scenario` |
| --- | --- | --- |
| Graph bytes (altitude capability) | base + 11 envelopes ≈ +12.4 MB (E:sql/migrations/declare-altitude-model-request-contracts.sql:66-68) | base + 1 shared envelope via closure ≈ +1.1 MB [INFERENCE from §1 per-copy size; closure pulls the shared namespace's ports/authorities/transformations per E:sql/migrations/declare-model-provider-protocol-routing.sql:161-169] |
| Port rows (altitude namespace) | 11 live-model + 11 compose ports (§1) | 0 live-model ports; 11 build + 11 shape transformation ports [PROPOSED cutover] |
| `port_version` rows | ≥11 live-model versions, growing per replace wave (each `replace_port_configuration` appends a version per E:sql/migrations/implement-model-placement-procedures.sql:233-245) | shared port versions once in its own namespace |
| Digest verifications per altitude model call | 3 per executed copy (binding, authority, plan digests recomputed and compared per SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:138-149,160-168) | same 3 checks, against the single shared definition |
| Rotation / drift | 11 digests to rotate; one stale copy fails only its altitude | 1 digest; a mismatch fails all altitudes uniformly (single blast surface, single audit site) |
| Failure modes | per-copy `BINDING_DIGEST_MISMATCH` / `AUTHORITY_DIGEST_MISMATCH` / `EXECUTION_PLAN_DIGEST_MISMATCH` / `REQUEST_PATH_MISSING` (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:119-149,165-168); stale credential ref in any of 11 definitions | same codes at one site; plus closure coupling — a shared-lane change re-churns every altitude graph digest [INFERENCE from closure assembly] |
| Credential references | `LOC_GEMINI_API_KEY` embedded in 11 definitions (asserted per copy at E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:319-321) | 1 definition (the shared original) |

## 4. Contract-compatibility analysis for the altitude → shared `invoke-scenario` edge

**Shared faces.** Capability `obtain-governed-model-response`, scenario
`obtain-governed-model-response`: input `governed-model-invocation-request.v1`,
outcome `governed-model-response-evidence.v1`
(E:docs/research/scenario-experiences/scenario-inventory.md:453). The request
schema requires the carrier members `carrierType` (const), `requestId`,
`requestHash`, `modelRequest`, `requestLineage`
(E:docs/research/scenario-experiences/contract-taxonomy.json:36353-36366).

**Input fit: a builder must shape the carrier first.** No altitude carrier
satisfies the shared input contract: the root input is the open
`authoring-altitude-model-stubs-request.v1` (`{objective}`, no required members;
E:sql/migrations/declare-authoring-altitude-model-stubs.sql:114) and every
later altitude input is the previous altitude's stub output contract
(E:sql/migrations/declare-authoring-altitude-model-stubs.sql:187) — none carries
`modelRequest`. The shared lane's own transformations read `modelRequest.modelAlias`,
`modelRequest.interaction.messages` and sibling paths from the entering state
(E:sql/migrations/order-model-protocol-transformation-bindings.sql:31), so
entering without a shaped carrier is functionally dead even before any
contract question. The spike therefore leads with a builder port emitting the
§2 carrier member-for-member (carrierType, requestId, zero requestHash per the
agent precedent, modelRequest with altitude prompt + response schema,
evidencePolicy all-true, lineage ending at the shared scenario).

**Output fit: a shaper must map the evidence to the altitude outcome.** The
shared outcome carries top-level `disposition`, `resolvedProvider`,
`resolvedModel` (read via the carried evidence at
E:sql/migrations/declare-agent-capability.sql:101-112) and
`normalizedResponse.structuredValue`
(E:sql/migrations/declare-agent-capability.sql:166). The spike shaper maps those
paths onto the altitude outcome envelope. Constraint: all eleven altitude output
schemas pin `"stub":{"const":true}`
(E:sql/migrations/declare-authoring-altitude-model-stubs.sql:122), so a ROLLBACK
spike cannot honestly emit `stub:false`; it keeps `stub:true` with the spike
marker in `altitudeName`/`shapeSource` (runway §1). The cutover must mint new
output contract versions or keep the marker convention — an open decision, not a
spike blocker.

**Carrier/edge mechanics: mid-chain placement needs no binding authority.** The
compiler assigns the first operation the scenario input contract and the last
operation the scenario outcome contract; every middle operation is
`semantic-value.v1`
(SDA:languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:155-158).
An `invoke-return` binding is synthesized only when the invoked exit contract
differs from the parent operation's outcome contract AND that outcome is not
`semantic-value.v1`
(SDA:languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:367-369).
Consequences: (a) the spike's mid-chain invoke (operation 1 of build → invoke →
shape) can never attract a synthesized binding, so the scheduler's
`UNDECLARED_EDGE_BINDING_MECHANIC` refusal cannot fire on this edge; (b) the
contract-equality rule that bit the stub root — trailing invoke exit must equal
the scenario outcome contract (SDA:docs/authoring-altitude-model-stubs-2026-09-21/analysis.md:140-146)
— applies only to trailing invokes, and the spike's trailing operation is a
shape port whose output is the declared outcome contract by construction. The
scheduler passes the parent token input into decomposition entries without a
contract gate (SDA:languages/typescript/runtimes/node/semantic-execution-graph/scheduler.js:298-313;
contract ids appear in testimony, not admission, at scheduler.js:564), so
entry-side equality is functional (the child reads governed-request paths) rather
than scheduler-enforced [INFERENCE from the decomposition code path]. This also
distinguishes the edge from cross-contract *selection* routing, which would
require a binding authority the estate does not declare
(E:sql/migrations/declare-model-provider-protocol-routing.sql:36-40):
`invoke-scenario` is decomposition, not a transition, and needs none here.

**What must be shaped first (checklist).** Builder output: `carrierType`,
`requestId`, `requestHash`, `modelRequest` (`$schema`, `requestId`,
`providerAuthorityId`, `modelAlias`, `interaction.messages[system,user]`,
`responsePolicy{format,maximumOutputTokens,temperature,schema}`,
`executionPolicy{timeoutMilliseconds,attemptAuthority,providerSubstitution}`,
`evidencePolicy` six captures), `requestLineage`. Shaper output: the altitude
outcome envelope (`contractId`, `altitude`, `altitudeId`, `altitudeName`,
`stub:true`, `shapeSource`, `canned`) with `canned` sourced from
`normalizedResponse.structuredValue` + evidence members. User content is read
from `root`/`objective` (root binds to the executing scenario's input per
E:docs/agent-lane-declaration.md:3-8).

## 5. Why the copies are heavy: `declaredApplication` vs `bindingRef` vs nested applications

The kernel resolves a projected port's application in three ways
(SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:71-105):
an inline `declaredApplication` object composes from the row (no repository read;
the row is the authority per ProjectedConsumerPlatform.cs:9-13); otherwise a
`bindingRef` resolves against the parent's nested applications; otherwise the
binding loads from the filesystem (`bindingBase` + `bindingRef`). Every copied
altitude port carries the full inline `declaredApplication` (binding, execution
plan, fixtures, sterility documents), which is why each copy is ≈1.1 MB [INFERENCE
from §1 sizing and the verbatim-copy evidence]. Mechanism C refuses the legacy
`bindingRef` form at install (`PLACEMENT_LEGACY_BINDING_NOT_IMPLEMENTED`;
E:sql/migrations/implement-model-placement-procedures.sql:121-122), so a
lightweight reference placement was not an available alternative at copy time.
Configuration requires `bindingDigest`, `capabilityAuthorityDigest`,
`requestPath`, `lineageMode` (+ `resultPath` unless `replace-carrier`, +
`bindingRef` when no `declaredApplication`)
(SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:114-121),
and each execution re-verifies all three digests (§3). The shared-invocation
design keeps exactly one such envelope (the shared original) and reaches it
through scenario topology instead of duplicating it.

## 6. Verdict: the seamless path was and is available

It **was** available when the copies were made: the agent lane — same edge
shape, same shared target, same mint procedure — was installed 2026-09-17
(E:sql/migrations/declare-agent-capability.sql:433-437), before the altitude
stubs were declared 2026-09-21
(E:sql/migrations/declare-authoring-altitude-model-stubs.sql:1-19) and long
before the repoint copied the envelope. The closure-emission enabling fix that
lets cross-capability invokes compile was already landed (it is listed among the
agent lane's enabling fixes at E:docs/agent-lane-declaration.md:3-8). The one
authoring constraint then and now is that `model.declare_scenario` cannot
declare the `invoke-scenario` operation (E:sql/schema/declare-scenario.sql:146-148),
so the relink uses the composed-authority mint — an established pattern with two
installed precedents (§2), not new machinery. It **is** available now: the same
procedures, the same closure assembly, and the same shared target exist
unchanged; the spike adds two transformations, two ports, and one authority
version, all removable by ROLLBACK. No kernel change, no new binding authority,
and no contract change is required for the spike; the cutover additionally needs
the §4 output-contract decision and the retire wave (`model.retire_model_placement`
per E:sql/migrations/implement-model-placement-procedures.sql:248-324, which
de-selects definitions and removes links while deleting no history at
E:sql/migrations/implement-model-placement-procedures.sql:311-316).

## 7. Load-bearing facts (ranked) and open questions

1. Mid-chain `invoke-scenario` needs no contract equality and no binding
authority (compiler.js:155-158,367-369) — this is what makes the spike seamless.
2. The agent lane executes build → invoke-shared → shape live since 2026-09-17
(§2) — the spike replays a proven shape, not a new one.
3. The altitude carriers cannot enter the shared lane unshaped (child reads
`modelRequest.*`; §4) — the builder is mandatory, not cosmetic.
4. Mechanism C refuses `bindingRef` placements (§5) — copying was the only
available placement form, which explains but does not justify the 12.4 MB.
5. Output schemas pin `stub:true` (§4) — the spike marker keeps the spike honest;
the cutover needs a contract decision.

Open questions for the executor lane: (a) is scenario-outcome schema validation
enforced at runtime (`sda-schema-contract-admission.v1`), advisory, or absent —
the preflight outcome will show whether the envelope consts bite; (b) should the
cutover mint live output contract versions or keep the `shapeSource` marker
convention; (c) should the cutover restore the root's 1→11 invoke chain or keep
the post-repoint standalone topology (the repoint re-declared single-op
authorities, abandoning the original 11-op root chain [INFERENCE from
E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:164-169 with
E:sql/schema/declare-scenario.sql:135-149]); (d) one parameterized builder
versus eleven builder pairs at cutover; (e) acceptable blast radius of shared-lane
changes re-churning all altitude graph digests.
