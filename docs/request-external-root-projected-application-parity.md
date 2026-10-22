# Request - external-root projected-application execution parity

Date: 2026-10-18. Status: open. Owners: SDA language maintainers (csharp is the
live kernel and unblocks acceptance; python completes parity).

Evidence: `docs/capability-parity-ledger.md` and
`kernel/semantic-authority/consumer/capability-parity.authority.v1.json`. The
capability is registered in the node mechanic registry only; the csharp and
python registries do not carry it. No database or estate change is proposed
here.

## 1. Finding

`sda-governed-external-root-projected-application-execution-port.v1` is a
language-neutral event port with generic mechanics:

- `caller-authorized-external-root`
- `digest-bound-projected-application-invocation`
- `bounded-projected-fixture-execution`
- `nested-execution-lineage`

It is declared only in
`kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`
(`composition: invoke-external-application-batch-v1`). The node implementation
executes `invoke` and `prove-fixtures` operations over a digest-bound binding
and a `consumer-capability-fixtures.v1` suite
(`languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:220-305`).

The csharp and python consumer hosts carry the underlying fixture execution
(`AdmittedConsumerPlatform.ExecuteFixtureAsync`; `consumer._execute_fixture`),
but neither language exposes this port. The live csharp kernel therefore cannot
perform what node can. The capability is not node-specific by nature; a
single-target supplier is an unregistered parity gap, not a target-specific
capability class.

## 2. Declared identity to register

| Member | Value |
| --- | --- |
| Capability id (existing) | `sda-governed-external-root-projected-application-execution-port.v1` |
| Kind | event-port |
| C# module | `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphExternalRootProjectedApplicationExecutionProvider.cs` |
| C# export | `InvokeExternalRootProjectedApplicationExecution` |
| Python module | `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_external_root_projected_application_execution_provider.py` |
| Python export | `invoke_external_root_projected_application_execution` |
| Registry | `eventPorts`, `kind: "composed"`, `composition: "invoke-external-application-batch-v1"` in csharp and python |

The node entry stays as the reference implementation; the semantics are the
shared corpus, not the node bytes.

## 3. Behavior contract

Configuration carries the caller-authorized external root, the operations path
and the result path (the node provider's `rootPath`, `operationsPath`,
`resultPath`, `lineageMode`; `invocationCondition` remains optional).

Each operation is one of:

- `invoke` - resolve the binding reference under the external root, verify the
  binding digest and capability-authority digest, execute the projected
  application with the runtime request, and return the disposition, outcome and
  findings.
- `prove-fixtures` - resolve the same binding, verify both digests, select the
  declared fixture ids (all declared ids when `fixtureIds` is absent), execute
  each case with its input and port/graph outcomes, and return the per-fixture
  observations plus the application gate. The application gate is one test;
  each selected fixture is one test.

The following are declared refusals, not fallbacks:

- `EXTERNAL_APPLICATION_ROOT_REQUIRED` / `_UNAVAILABLE` / `_SYMBOLIC_LINK_REJECTED`
- `EXTERNAL_APPLICATION_BINDING_REFERENCE_REJECTED` / `_UNAVAILABLE`
- `EXTERNAL_APPLICATION_EXECUTION_LINEAGE_MISMATCH`
- `EXTERNAL_APPLICATION_FIXTURE_SCOPE_REJECTED`
- `EXTERNAL_APPLICATION_EXECUTION_KIND_UNSUPPORTED`
- `EXTERNAL_APPLICATION_EXECUTION_UNIQUE_OPERATION_ID_REQUIRED`

The implementation must use the language's existing fixture execution and
projected-application composition; it must not delegate executable semantics to
node and must not read an SDA source tree.

## 4. Testimony

The port invocation emits the standard `cell-execution-testimony.v1` and its
return/failure facts. The returned observation is
`governed-external-application-execution-observation.v1` with `observations`,
`fixtureObservations`, dispositions, digests and `effectLineage`. The node
implementation's observation shape is the corpus, not a language-specific
schema invention.

## 5. Conformance evidence and exit criteria

- [ ] Shared corpus `conformance/corpus/external-root-projected-application/`
      covers: false invocation condition preserving the carrier; one successful
      invoke; the declared fixture suite (multiple cases, per-case selection,
      port and graph outcomes); traversal and digest divergence refusals;
      unknown fixture ids; fixture failure outcomes; nested lineage.
- [ ] C# implementation and registry entry land first; the C# suite proves the
      corpus against the live kernel.
- [ ] Python implementation and registry entry complete parity.
- [ ] Node continues to pass the same corpus without becoming the specification.
- [ ] The parity ledger entry `sda-governed-external-root-projected-application-execution-port.v1`
      changes from `PARITY_OWED` to `PARITY`; the disposition is removed.
- [ ] A live invocation through the installed kernel proves the external root,
      binding digest, fixture selection and returned observation.

## 6. Non-goals

- No change to the node provider's existing operation names or observation
  shape.
- No estate identity, capability identity, scenario identity or contract
  identity in runtime code.
- No new platform capability id; this is the existing capability's csharp and
  python suppliers.
