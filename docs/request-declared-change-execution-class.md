# Request — governed declared-change execution class on the invocation path

Date: 2026-10-11. Status: implemented in Node, C# and Python; the estate
declares the writer capability; a live first-install mutation has been committed
and verified through the installed C# lane. Remaining: the generic target-state
payload construction in the capability and the acceptance-suite drift record.
Owner authority, 2026-10-11:

> **Governed Read/Write Execution Law.** The SideFX capability execution
> circuit MUST support both read and write operations through admitted,
> authority-bound capabilities. Read, write, mutation, creation, revision,
> installation, repair, and other consequential operations are legitimate
> execution effects when their contracts, provider bindings, authorization
> requirements, and outcome obligations are satisfied.

The former sentence "the invocation path is read-only by law" is retired (see
`sfx-embody/docs/harness-rsi-plan.md`, plan correction 2026-10-11, new P0b).

## 1. Finding

The estate already carries the writers: ~120 `model.*` procedures and the
admitted declared-change family (`changeKinds` / `changeAdmissions` /
`changeOperations` / guard sets / result contracts, executed by
`declared-change.mjs` in Node and Python). What was missing is the execution
class that lets the circuit invoke them. A raw statement cannot ride the
circuit: the pinned session impersonates the read principal, which the estate
deliberately denies on model writers. The class therefore runs the writer on its
own writer-identity transaction, resolved and admitted against the selected boot
authority, and returns the mutation receipt to the graph.

## 2. What landed (Node, working tree)

| Member | Value |
| --- | --- |
| Provider profile | `sda-declared-change-graph-provider.v1` |
| Provider module | `languages/typescript/runtimes/node/semantic-execution-graph-declared-change-provider.mjs` |
| Provider export | `createDeclaredChangeProvider(host)` |
| Registry | `node-mechanic-registry.authority.v1.json` `schedulerProviders`, `effectClassification: "effect"`, `factory: true` |
| Host runner | `languages/typescript/src/kernel/bootstrap/declared-change-runner.mjs` → `createDeclaredChangeRunner({ bootConfiguration, mode })` |
| Boot wiring | `executeDeclaredChange` travels on every invocation context (`invocation-boot.mjs`, `command-carrier.mjs`, `entry.mjs`, nested request-named invocations, the transaction preflight) |
| Mode authority | boot configuration `declaredChangeMode` (`preflight` default, `install` opt-in); the change admission still authorizes the writer either way |

Provider contract (no writer, capability, scenario, contract or table is named
in code):

- `configuration.changeKind` or `changeKindPath` names the declared change kind;
  the payload is `configuration.payload`, `configuration.payloadPath` into the
  running carrier, or the carrier itself. An upstream transformation constructs
  the change from the target state (owner step 2).
- The runner resolves kind + admission + installer grant + guard scope against
  the boot authority, reads the admission row (**before/authorization
  evidence**), executes the installer in an explicit serializable transaction
  with guard suspension and restore-required, validates the declared result
  contract, and returns the installer recordsets (**actual post-write state**).
- Receipt `declared-change-receipt.v1`: `changeId`, `changeKind`,
  `authorityDigest`, `parametersDigest`, `modelId`, `mode`, `disposition`
  (`COMMITTED` | `ROLLED_BACK`), `guardsRestored`, `before` (admitted row),
  `result` (post-write recordsets). A malformed envelope or unknown mode fails
  closed before any connection opens.

## 3. Live receipts (2026-10-11, live estate model 34)

Change: `scenario-registration` / `install-scenario-registration-change`
(existing admitted kind; payload registers `declared-change-hello-world` on
`say-hello-world`). Raw outputs:
`artifacts/declared-change-execution-class-20261011/01-provider-preflight.out.txt`,
`02-install-and-verify.out.txt`.

1. **Prepare/admission** — `PREPARED`, authority digest
   `sha256:f0d075a91c211f31ee0949759e3d014c2116a02c474c1ac031bd13143116d1b1`.
2. **Provider preflight (rollback)** — receipt `disposition: ROLLED_BACK`,
   `before: { disposition: ADMITTED, reason: SCENARIO_REGISTRATION_ADMITTED }`,
   `result: [[{ result_set: "already_installed", capability_id: "say-hello-world",
   scenario_id: "declared-change-hello-world" }]]`. A real `model.*` installer
   executed in an explicit transaction through the provider.
3. **Circuit observation** — the transaction preflight applied the same change
   uncommitted and invoked the registered scenario through the kernel; the
   fixture returned `{"contractId":"hello-world-greeting.v1","payload":
   {"message":"Hello, World!"}}` with full testimony and `PASSED`.
4. **Install mode (durable)** — receipt `disposition: COMMITTED` (the change was
   already installed, so the writer returned `already_installed`: the commit
   path is proven, with no estate churn); `run-declared-change verify` then
   returned `VERIFIED` against committed state, verification `PASSED`.

Honest limit: the install proof committed an idempotent replay. A first-install
mutation (a new capability/provider authored by a change) is the estate binding
acceptance below, not claimed here.

## 4. Per-language parity (landed)

| Language | Implemented |
| --- | --- |
| csharp | `bootstrap/DeclaredChange.cs` (engine) + `bootstrap/DeclaredChangeRunner.cs` (governed writer binding) + `Adapters/Graph/SemanticExecutionGraphDeclaredChangeProvider.cs` + `csharp-mechanic-registry.authority.v1.json` schedulerProviders entry; host bindings on both the invocation and reader/command paths (`KernelHostBindings.ExecuteDeclaredChange`, `InvocationBoot`, `CommandCarrier`, `KernelEntry`); installer `--declared-change-mode preflight|install` writes `declaredChangeMode` into the installed `kernel-host.json`. |
| python | `kernel/bootstrap/declared_change_runner.py` + `adapters/semantic_execution_graph_declared_change_provider.py` + `python-mechanic-registry.authority.v1.json` entry; runner wired through `invocation_boot`/`invoke_declared_capability`; `KernelBootConfiguration.declared_change_mode` boot knob. |
| node | `declared-change-runner.mjs` + `semantic-execution-graph-declared-change-provider.mjs` + registry entry; `declaredChangeMode` boot knob. |
| shared | Not yet: a language-neutral execution corpus (the three provider test suites currently cover the same vectors locally). |

The circuit seat pins the model **Shared**, not Exclusive: the caller's read
session already owns the coherence window, so an Exclusive request deadlocks the
caller. The lifecycle runner keeps Exclusive.

## 4b. Estate declaration and live proof (2026-10-11, model 34)

- Migration pair `sfx-embody/sql/migrations/declare-declared-change-writer-capability{,.commit.sql}`:
  capability `apply-declared-change`, scenario `apply-declared-change` with one
  `invoke-port` to `declared-change-port` (`platformCapabilityId:
  sda-declared-change-port.v1`, `changeKindPath: changeKind`, `payloadPath:
  payload`), contracts `declared-change.v1` / `declared-change-receipt.v1`, and
  the `run-declared-graph-execute` overlay rule for
  `sda-declared-change-graph-provider.v1`. Dry run `ROLLEDBACK`, then committed
  through the lifecycle runner.
- Node preflight: `ROLLED_BACK`, before `ADMITTED/SCENARIO_REGISTRATION_ADMITTED`,
  post-write `scenario_change_installed` for `declared-change-writer-proof`.
- Node install: `COMMITTED`; `say-hello-world --scenario
  declared-change-writer-proof` returns `Hello, World!`.
- C# installed lane (kernel `cf98db9d…`, installed `kernel-host.json` carrying
  `declaredChangeMode: install`): `sfx capability invoke apply-declared-change`
  committed `scenario_change_installed` for `declared-change-writer-csharp`;
  the registered scenario invokes to `Hello, World!`. This is a **first-install
  mutation** (new scenario rows), with before-state and post-write recordsets in
  the receipt.
- Evidence: `sfx-embody/evidence/declared-change-execution/03-05*.json`.
- Kernel acceptance after install: two recorded invocations pass; the equity
  resolved-live `observedPathDigest` (`sha256:3ad66e25…`) is not in the suite's
  declared one-of set. The equity graph binds none of the declared-change
  profiles; this is live-estate drift recorded rather than hidden
  (`06-kernel-acceptance.receipt.json`). The installed `accept` verb and the
  live acceptance suite are outside the repository's native conformance suites
  (CI is green on those); this is neither a conformance failure nor a suite
  edit. Re-declaring the one-of value is the estate-authority turn in §5.

## 5. Estate work remaining

- Target-state construction: the proof capability takes the declared-change
  envelope directly. The owner's example (read the existing record, construct
  the change from it, apply, verify) chains a declared read + transformation
  into this port; declare that scenario where the first writer-class use needs
  it.
- Admit more writer classes as change kinds as coverage requires; the platform
  invents no writer.
- Refresh the acceptance suite's equity one-of digest through the estate
  lifecycle (estate-authority turn; not a conformance-suite repair).
- Kernel database-contract friction (the read binding, `DataAccess`, the
  migration runner and the declared-change transaction executor) is recorded
  as a deferred friction item, not estate work, in
  [deferred-friction-kernel-database-contracts.md](deferred-friction-kernel-database-contracts.md).

## 6. Exit criteria

- [x] Estate port/overlay and writer capability declared; live invocation of
      that capability applies a real change, returns the post-write state and
      leaves a receipt.
- [x] C# native executor + provider installed; `sfx capability invoke` on the
      live lane executes a declared change.
- [x] Python provider registered and conformance green.
- [ ] Shared corpus runs in all three languages (provider suites cover the same
      vectors locally; the shared corpus file is the remaining unit).
- [x] First-install mutation (new rows) proven, with before/after digests, under
      an admitted install scope.
