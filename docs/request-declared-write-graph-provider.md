# Request — `sda-declared-write-graph-provider.v1` three-language parity

> **Superseded 2026-12-02.** KV-001 removed the kernels' own sessions, so no kernel
> executes a statement. `sda-declared-write-graph-provider.v1` and
> `sda-declared-read-graph-provider.v1` are now the declared change's one generic
> operation under their own profile ids (host-session port rule S4,
> `kernel/semantic-authority/execution/host-session-port.semantic-authority.json`): the
> cell's binding configuration and input go to the host session's `change`, and the
> host's result envelope is the outcome. The modules and the Node conformance test this
> request names are deleted; `conformance/suites/declared-step-host-provider.v1.json`
> holds the step on csharp, node, python and java. What follows is the record of the
> earlier design.

Date: 2026-10-08. Status: Node implementation and registry entry landed in the
working tree; C#/Python parity, estate declaration and installed acceptance are
pending. No database or estate change is proposed here.

**Relationship to the declared-change class.** This is the statement-level write
class (a declared SQL statement through the pinned write-receipt seam). The
preferred path for the estate's existing writers is the declared-change
execution class, `sda-declared-change-graph-provider.v1`
([request-declared-change-execution-class.md](request-declared-change-execution-class.md)),
which resolves an admitted change kind and installer. Use this statement class
only where the estate deliberately declares a bounded statement as the write.

## 1. Finding

The graph scheduler has a generic declared-read mechanic
(`sda-declared-read-graph-provider.v1` →
`semantic-execution-graph-declared-read-provider.mjs#createDeclaredReadProvider`)
but no declared-write twin. The pinned-session query seam in all three
languages already reserves the write path and refuses it today:

- Node `database-read-session.mjs:73-76` /
  `resident-read-session.mjs:103-106`: `readQuery(statement, { writeReceipt })`
  throws `DATABASE_READ_SESSION_MEMORY_ONLY`;
- C# `DatabaseReadSession.cs:293-295`: same code;
- Python `database_read_session.py:219-224`: same code.

The estate's write surface (`docs/data-access-fabric-design-2026-09-19.md:285`,
`sfx-embody/docs/research/ide-operation-procedures/...:1070`) is therefore an
SDA concern, not an estate row: a capability graph cannot yet execute a
declared mutating statement.

## 2. Node surface landed (working tree)

| Member | Value |
| --- | --- |
| Provider profile | `sda-declared-write-graph-provider.v1` |
| Module | `languages/typescript/runtimes/node/semantic-execution-graph-declared-write-provider.mjs` |
| Factory | `createDeclaredWriteProvider(host)` |
| Registry | `node-mechanic-registry.authority.v1.json` `schedulerProviders`, `effectClassification: "effect"`, `factory: true` |

Contract (configuration is declared data in the cell's port binding):

- `statement` — required; `DECLARED_WRITE_STATEMENT_MISSING` otherwise.
- Executor — `host.writeQuery` when a host binds one, else the pinned-session
  runner `host.readQuery`; missing both →
  `DECLARED_WRITE_EXECUTOR_MISSING`. The runner is always invoked with
  `{ input, rowLimit: 1, retainObjects: false, writeReceipt: true }`.
- Result — with a declared `resultColumn`, one recordset/one row is required
  (truncated or divergent shapes refuse `DECLARED_WRITE_AUTHORITY_NOT_COHERENT`)
  and the column value is returned, JSON text decoded, exactly like the read
  provider. Without one, the session's receipt is returned with `recordsets`
  removed; it never retains or replays rows. A non-object runner result refuses
  `DECLARED_WRITE_RECEIPT_MISSING`.
- The provider names no capability, scenario, contract, table or target.

Node conformance: `semantic-execution-graph-declared-write-provider.conformance.test.mjs`
(6 tests: seam option binding, explicit write seam preference, result column,
refusals, read-only-session passthrough, registry resolution); Node `test:sej`
485/485.

## 3. Required per-language implementation

| Language | Module | Export | Registry |
| --- | --- | --- | --- |
| csharp | `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphDeclaredWriteProvider.cs` | `CreateDeclaredWriteProvider` | `csharp-mechanic-registry.authority.v1.json` `schedulerProviders` |
| python | `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_declared_write_provider.py` | `create_declared_write_provider` | `python-mechanic-registry.authority.v1.json` `schedulerProviders` |

The C# host binding must carry the write-receipt delegate shape; the current
`KernelHostBindings.ReadQuery` (`Func<string, JsonNode?, DeclaredReadResult>`)
has no options parameter, so either widen that delegate to carry the declared
options object or add an explicit write-receipt binding. Python's
`resolve_scheduler_providers` and C# `MechanicRegistry.ResolveSchedulerProviders`
already load factory exports generically.

## 4. Estate and host work (not part of the registry entry)

- A declared port/overlay rule binding a mechanic to
  `sda-declared-write-graph-provider.v1`, with `statement` (and optional
  `resultColumn`) as declared configuration.
- A write-capable session policy: the read session's reserved refusal means the
  declared write can only succeed where the host provides a write-receipt runner
  (committable or preflight-scoped). Which scope commits must be declared, never
  assumed; a read-only session keeps failing closed with
  `DATABASE_READ_SESSION_MEMORY_ONLY`.

## 5. Exit criteria

- [ ] C# and Python providers implement the same contract and are registered.
- [ ] A shared corpus (`conformance/corpus/declared-write/…`) covers receipt,
      result column, and refusal vectors in all three languages.
- [ ] The estate declares the port/overlay and a write-capable session policy;
      installed acceptance proves a declared write either commits under the
      declared scope or fails closed with the declared refusal.
- [ ] Kernel installs pick up the registry entries per language, with receipts.
