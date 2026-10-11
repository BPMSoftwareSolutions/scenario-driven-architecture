# Evidence — Node/Python request-named invocation parity for the CLI dispatch preflight

Date: 2026-10-08. Status: implemented in SDA; live uncommitted-state preflight
passes. Estate installation (commit twin, kernel selection, deck regeneration)
is the remaining turn and is not claimed here.

Closes the SDA-side gap recorded by `sfx-embody` request
`docs/request-sda-cli-dispatch-preflight-parity.md`: the Node transaction
preflight could not resolve the request-named invocation mechanic that the
installed C# kernel already registers, so the standard invocation preflight of
`repair-sda-cli-invoke-dispatch.sql` failed with
`PROVIDER_BINDING_DIVERGENCE: 'slot:cell:mechanic:cli-dispatch.sda-cli-invoke'`.

## 1. Declared authority changes

No capability, scenario, contract, provider or port identity is named in
runtime code. The registry is the per-language implementation authority; the
estate's overlay rule names the profile.

| Language | Registry | Added |
| --- | --- | --- |
| node | `kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json` | `schedulerProviders` profiles `node:provider:sda-node-consumer-runtime.v1` and `csharp:provider:sda-node-consumer-runtime.v1` -> `request-named-capability-invocation-provider.mjs#createRequestNamedCapabilityInvocationProvider`; direct `eventPorts` entry `sda-node-consumer-runtime.v1` -> `invokeRequestNamedCapability` (`invocation: configuration`) |
| python | `kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json` | same two profiles -> `platform/request_named_capability_invocation_provider.py#create_request_named_capability_invocation_provider`; direct event port -> `invoke_request_named_capability` |

C# already declared these profiles in
`csharp-mechanic-registry.authority.v1.json` (`RequestNamedCapabilityInvocationProvider`);
this turn adds shared conformance receipts for them.

## 2. Runtime changes (generic, configuration-driven)

- Node `languages/typescript/runtimes/node/request-named-capability-invocation-provider.mjs`
  implements the C# provider's semantics: declared `capabilityIdPath`,
  `requestPath`, optional `namespacePath`/`scenarioPath`, `resultPath`,
  `authoritySource: DATABASE`, `lineageMode: retain-nested-execution`; the
  `ESTATE_COMPOSITION_CYCLE` invocation-chain guard; the pinned-session nested
  route through `invokeDeclaredCapabilityInSession` (same pinned read session,
  same governed effect seams, same credential realization) and the
  declared-operations fallback; the C# `KernelEntry.ScenarioOutput` envelope law.
- Node `src/kernel/bootstrap/mechanic-registry.mjs` adds
  `resolveSchedulerProviders`: the registry's declared scheduler profiles
  resolve to language-native provider instances once per carrier context
  (factory exports receive the carrier host), exactly as the C# kernel's
  `MechanicRegistry.ResolveSchedulerProviders` and Python's
  `resolve_scheduler_providers` do.
- Node `src/kernel/bootstrap/declared-operation-carrier.mjs` resolves the
  registry scheduler providers onto the carrier context before declared
  operations run, so a graph overlay binding to a profile the estate port row
  does not list resolves from declared authority. A fixture carrier with no
  repository root keeps its injected mechanic resolver (`ENOENT` tolerated).
- Pinned session and chain plumbing: `invocation-boot.mjs` carries
  `sessionEvidence` and the invocation chain (`[subject]` by default) on the
  execution context and accepts `request.scenario`/`scenarioId`;
  `command-carrier.mjs` and `entry.mjs` thread `sessionEvidence` and seed the
  chain for the production CLI paths. Python `CarrierContext` gains
  `invocation_chain`; `invocation_boot.py` carries `sessionEvidence`/`dataAccess`
  and the chain, and `declared_operation_carrier.py` publishes providers, the
  chain, the session and data access on the port context.

## 3. Shared conformance corpus

`conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json`
(17 vectors: 10 refusals, 7 scenario-output laws). Consumed by all three
languages; no expectation is fabricated: refusals assert the exact declared
code, output vectors assert the declared unwrap law.

Per-language receipts (2026-10-08):

- C# `dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests`:
  **496 passed, 0 failed** (`RequestNamedCapabilityInvocationProviderTests`,
  18 new).
- Node: `tsc --noEmit` clean; main selection **81/81**; `test:sej`
  **479/479** (23 new including the corpus and registry inventory).
- Python `pytest languages/python/tests/conformance`: **853 passed, 0 failed**
  (22 new). Python's direct and scheduler paths are implemented, not audited
  only.

## 4. Live uncommitted-state preflight receipts (sfx-embody, 2026-10-08)

Run: `node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/invoke-from-transaction.mjs sql/migrations/repair-sda-cli-invoke-dispatch.sql sda-cli-invoke <request.json>`.

1. **Two distinct targets, equal to direct-invocation controls.**
   `hello-world-sql` with `CLI repair` -> nested
   `{"contractId":"hello-world-greeting.v1","payload":{"message":"Hello CLI repair!"}}`,
   equal to `sfx capability invoke hello-world-sql ...`; provider profile
   resolved `node:provider:sda-node-consumer-runtime.v1`, `disposition:
   completed`. `say-hello-world` -> `Hello, World!`, equal to its direct
   control.
2. **Uncommitted child change observed.** A probe experiment applied
   `repair-sda-cli-invoke-dispatch.sql` and rebound the child transformation
   template inside the same transaction to `Probe {name}!`. The nested
   invocation returned `Probe CLI repair!`; the post-rollback direct control
   returned `Hello CLI repair!`. A committed-state fallback would have returned
   the control text.
3. **Deterministic refusals, no timeout.** Unknown capability and unknown
   namespace -> `CELL_EXECUTION_FAILED` / `CAPABILITY_NOT_FOUND`; invalid child
   input with declared `inputType: json` ->
   `CAPABILITY_INPUT_JSON_REJECTED: 'hello-world-request.v1'`; direct
   self-invocation -> `CELL_EXECUTION_FAILED` /
   `ESTATE_COMPOSITION_CYCLE:sda-cli-invoke`.

Raw outputs: `sfx-embody/docs/research/cli-login/07-node-preflight-parity.out.txt`,
`08-node-preflight-uncommitted-child.out.txt`.

## 5. Not yet claimed

- The estate commit twin install through the lifecycle runner, then `sfx
  capability invoke`/`observe` on the installed surface and deck regeneration.
- Updating the login plan's baseline status (request exit criterion 6), which
  depends on the installed invocation.
