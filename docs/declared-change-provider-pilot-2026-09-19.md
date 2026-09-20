# Declared provider change: implemented pilot

**Family update:** [Step 3](declared-change-family-2026-09-19.md) supersedes this
pilot's v1 transport and `changes` catalogue with a discriminated envelope,
mandatory per-kind admission, and `changeOperations`. This document records the
original pilot and its evidence.

**Status:** Implemented and verified against the connected estate, 2026-09-19.

`provider add` now runs **author → prepare → dry-run → preflight → install →
verify**. `RenderMigration` is deleted. Preparation writes a JSON request naming
`install-provider-binding-change`; the document is bound through the SQL driver's
RPC parameter API. The command contains no installer SQL, schema names, trigger
selection convention, or procedure name.

## Authority and execution

The existing database-selected `sda-kernel-boot-data-access.v1` authority now
declares `changes`, `changeContracts`, and `guardSuspensions`. The estate migration
is `sfx-embody/sql/migrations/declare-data-access-provider-change.sql`. It adds the
installer declaration and preserves all existing read and session declarations.
The migration checks the previous content digest, refuses a changed guard
inventory, and is idempotent against its installed content digest.

The pilot declaration is:

```json
{
  "changeId": "install-provider-binding-change",
  "sourceKind": "tsql",
  "classification": "effect",
  "operation": {
    "kind": "procedure",
    "name": "model.install_provider_binding_change"
  },
  "parameters": [{
    "name": "document",
    "contract": "provider-binding-change.v1",
    "binding": "parameter",
    "encoding": "json"
  }],
  "resultContract": "provider-change-installed.v1",
  "scope": { "transaction": "required", "isolation": "serializable" },
  "preconditions": [{
    "declaredGuardSuspension": "model-write-guards",
    "restoreRequired": true
  }]
}
```

`createDataAccess().executeChange()` resolves this entry and admits its parameters
and result recordsets against the embedded JSON Schema contracts. The bounded
pilot supports T-SQL procedures, JSON parameters, and explicit DML trigger
identities. Unknown changes, duplicate identities, undeclared parameters,
unresolved contracts, and non-restoring guard scopes fail before a write.

`execute-declared-change.mjs` owns the change transaction. Preparation pins the
selected model, the canonical digest of the entire data-access authority, and
the parameters digest. All subsequent stages check those identities again.
Writes take the model's exclusive application lock in a serializable transaction.
The procedure must leave transaction ownership with the runner.

The guard scope observes each declared trigger's identity, definition digest and
enabled state, disables enabled guards inside the transaction, and restores and
checks the original state before allowing commit. Originally disabled guards stay
disabled. Missing, replaced, or unrestorable guards fail the change; the owning
scope rolls back. The executor never drops or recreates a trigger.

The inspected estate currently has **zero model/source DML triggers**, so its
`model-write-guards` declaration explicitly contains `guards: []`. Restoring
historically removed triggers remains an estate decision. The restoring scope
itself is implemented and tested with real enabled and disabled SQL triggers.

## Lifecycle behavior

`run-declared-change.mjs` supplies prepare, dry-run, preflight and install modes.
Preflight reuses `invoke-from-transaction.mjs`: the declared change is applied
before the existing production read boundary, the target capability is invoked
on that same connection, and the transaction is rolled back. Ordinary authored
SQL migrations retain their existing bootstrap path.

An authored provider document requires `preflight.input` plus either
`preflight.expected` or `route.resolvedDisposition`. Expected values are matched
against paths in the canonical outcome. Verification defaults to the same input
and expectations; `verify.input`, `verify.capabilityId` and `verify.expected` can
override them. A failed dry-run, failed preflight, missing receipt, or unexpected
outcome prevents install. An unexpected live verification outcome reports failure
with `installed: true`, since installation has already committed.

Each command owns a separate workspace subdirectory and carries the same prepared
request through all stages. `--config` is forwarded to the Node lifecycle runner,
so authoring, writes and verification select the same configured estate.

## Verification retained

- 20 Node executor tests: bound JSON, input/result admission, stale authority,
  model/input drift, restoration, rollback, missing/deleted guards, and driver abort.
- 11 C# provider command tests: six stages, held authoring, dry-run, lifecycle
  failures, outcome mismatch, and post-install verification failure.
- 9 existing C# bootstrap tests passed against the connected estate.
- SQL Server fixture suite: 6 scenarios plus the enclosing test passed. It
  exercised real writes, commit and rollback, preserved apostrophes and Unicode,
  restored enabled/disabled triggers, rejected unscoped writes, and rolled back
  installer errors, deleted guards, and invalid results. All fixture objects were
  removed afterward.
- The estate declaration passed a rollback migration and an uncommitted live
  `resolve-equity-market-price-evidence` invocation before installation.
- The rebuilt `provider add` completed all six stages on the existing finance15
  declaration (idempotent install), with live
  `EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED` testimony from that provider.
- A distinct provider route passed dry-run and uncommitted preflight. Afterward,
  the probe was absent and the provider graph matched its original digest:
  `sha256:8fb88efda3e76da6aeb897c129c00b17460fd4030c4008949e4131c34bddf1e9`.

Run the focused tests from the SDA root:

```powershell
node --test tools/tests/declared-change.test.js
$env:SFX_DECLARED_CHANGE_SQL_TESTS='1'
node --test tools/tests/declared-change-sql.integration.test.js
dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests/ScenarioKernel.ConformanceTests.csproj --filter 'FullyQualifiedName~ProviderAddCommandTests|FullyQualifiedName~KernelBootstrapEntryTests'
```

The C# executable was built and exercised from this checkout. Publishing and
selecting a new installed kernel executable remains the normal kernel release
lifecycle. Mechanic catalog generalization, other change kinds, other stores,
schema projection and model-assisted authoring remain downstream work. This pilot
does not establish composition or concurrency conformance for arbitrary changes.
