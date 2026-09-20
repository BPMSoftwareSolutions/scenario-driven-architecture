# Declared change family and per-kind admission

Step 3 is implemented. `provider-binding` and `scenario-registration` share the
bound installer executor, restoring guards, serializable transaction and pinned
request. The second kind was installed and verified against SQL Server; the
rebuilt provider command still completes all six stages against finance15.

## Request and authority

The public candidate is a closed `declared-change.v1` envelope:

```json
{
  "contractId": "declared-change.v1",
  "changeKind": "provider-binding",
  "payload": { "contractId": "provider-binding-change.v1" }
}
```

The payload above is abbreviated. Each kind declares its full payload contract.
The envelope schema is `kernel/schemas/declared-change.v1.schema.json`; structural
validation alone grants no write permission.

The selected `sda-kernel-boot-data-access.v1` authority contains:

| Member | Responsibility |
| --- | --- |
| `changeKinds` | Bind a discriminator to its payload contract, admission policy, installer and verification recipe. |
| `changeAdmissions` | An explicit `ADMITTED` policy, narrower payload contract, observation read, and procedure/guard privileges. |
| `changeOperations` | Named procedure, bound parameter, result contract, transaction scope and restoring guard preconditions. |
| `changeContracts` | Payload, admission and result JSON Schemas. |
| `guardSuspensions` | Exact schema/table/trigger identities. |

Admission requires exactly one kind and named policy, matching payload contracts,
an explicitly granted procedure and parameter, and grants for every requested
guard set. Its observation must return exactly one `ADMITTED` row. Missing or
held policies, unknown privileges, arbitrary installer selection, invalid
verification recipes and non-restoring scopes fail before guard suspension or
installer execution. Held reads retain their reason.

The transport is `declared-change-request.v2`, with `change` and preparation pins.
Callers cannot supply a `changeId`, parameter map, SQL or privileges.
`parametersDigest` covers the entire envelope, including its kind and verification
inputs. Every stage rechecks model and whole authority digests and repeats
admission under the model lock. Drift requires preparation again.

The retired `changes` catalogue is absent from the estate authority. Old v1
runners cannot discover new installers while ignoring their policies. Change
operations require the rebuilt runtime. `provider add` accepts either the legacy
provider payload or the new envelope and normalizes both to v2. Existing read
and invocation paths remain available. This turn built and exercised the checkout
executable; publishing/selecting a new installed binary remains the kernel release
step.

## Admitted scope

Provider admission repeats the existing authoring read's outcome-contract and
mapping checks. That statement is retained in the pinned data-access authority,
so its validation cannot silently change between stages. Its only installer grant
is `model.install_provider_binding_change`.

Scenario registration grants `model.install_scenario_change`. The initial policy
permits new non-root terminal scenarios on `say-hello-world`, using its exact
existing pure transformation port and existing contracts. Identity references
and fixture IDs must belong to the new scenario. Existing identities, including
historical definitions, cannot be overwritten. An identical installed document
can be replayed; revisions require a separate admission policy.

The installer calls existing `model.declare_scenario`, retains scenario-owned
`FIXTURE` rows, and retains the installed document for replay admission. These
fixtures do not enter the capability root's fixture suite. Arbitrary capabilities,
ports, root replacement and mechanic registration are not admitted by this policy.

These are executor-enforced grants under trusted estate authority. This change
does not create database principals or sandbox arbitrary SQL. Bootstrap authority
and schema changes remain trusted migrations; procedures participate in the
caller's transaction.

## Verification and lifecycle

The supported recipes are a capability invocation with a required resolved
disposition, and single-terminal-scenario fixtures with equality assertions.
Recipes name payload paths, not executable commands. Fixtures use the existing
consumer fixture shape and check the selected scenario, actual scenario-cell
testimony, terminal identity, sequence and canonical output. Unsupported
assertions fail admission rather than being ignored.

The declared graph read selects the requested scenario's reachable graph through
transitions and nested invocations. Registering an unconnected non-root scenario
preserves the original root's executable graph. An unknown scenario fails instead
of falling back to the root.

`run-declared-change.mjs` supports `prepare`, `dry-run`, `preflight`, `install` and
`verify`. Preflight installs uncommitted, executes every fixture through the
existing invocation ground on the same connection, and rolls back. Verify reads
the committed estate through a pinned reader session. Capability/input overrides
are rejected. Lower-level install mode still relies on its caller to complete
the lifecycle; it does not require a preflight receipt or automatically execute
preceding stages. The provider command enforces stage order. A general authoring
CLI and broader verification vocabulary remain step 4.

For a scenario candidate, place the envelope from
`tools/tests/fixtures/scenario-registration-change.json` in the `change` member of
a request with `requestType: "declared-change-request.v2"`. Run `prepare`, copy its
`authorityDigest`, `parametersDigest` and `modelId` into that request, then run
dry-run, preflight, install and verify in order. Previously prepared requests are
rejected after an authority change.

## Evidence and checks

Estate declarations are in `sql/migrations/declare-change-family-admission.sql`;
readable installer and graph-read SQL are under `sql/schema/` and `sql/inspect/`.
The migration passed rollback and from-transaction preflight before installation.
No guard was dropped. The existing explicit empty model/source guard set remains
unchanged; real enabled/disabled trigger restoration is covered separately.

The live `declared-change-hello-world` scenario passed preparation, dry-run,
fixture preflight, commit, verification and replay. Rollback probes left no rows.
The original Hello World root and finance15 retained their outcomes, and finance15
completed the six-stage command. Local receipts are under the estate's ignored
`evidence/declared-change-family/` directory.

The final focused run passed **92 tests**: 71 Node tests including both enabled
SQL suites, plus 21 C# provider/bootstrap tests. The envelope schema also compiled
and rejected an injected installer field. Both legacy and enveloped provider
inputs completed the live six-stage command. The currently installed kernel
still invokes the original Hello World root successfully.

Run the focused checks from SDA:

```powershell
node --test tools/tests/declared-change.test.js tools/tests/change-verification.test.js
$env:SFX_DECLARED_CHANGE_SQL_TESTS='1'
$env:SFX_DECLARED_CHANGE_FAMILY_SQL_TESTS='1'
node --test tools/tests/declared-change-sql.integration.test.js tools/tests/declared-change-family-sql.integration.test.js
dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests/ScenarioKernel.ConformanceTests.csproj --filter 'FullyQualifiedName~ProviderAddCommandTests|FullyQualifiedName~KernelBootstrapEntryTests'
```

Both SQL suites are opt-in. The guard suite creates/removes unique SQL objects;
the family suite requires this authority and rolls back all candidate registrations.
