# Consumer conformance query

This tool loads one downstream consumer into a semantic object graph and
evaluates conformance without letting file I/O leak into that graph.

```text
FileSystemAuthorityRepository
  -> ConsumerWorkspace
       -> CapabilityAuthority
            -> FeatureIntent
            -> ScenarioAuthority[]
            -> TransitionAuthority[]
            -> ExecutionAuthority[]
            -> ProjectionAuthority[]
            -> TelemetryAuthority
```

`ConsumerWorkspace.queryConformance(capabilityId)` returns a
`ConformanceResult` with independently inspectable feature, scenario,
contract, execution-authority, transition, projection, telemetry, and
behavioral closures. Findings are typed objects with stable codes and
structured context; callers never need to parse their messages.

The query is read-only. Execution operations are semantic instructions such
as `invoke-port`, `invoke-scenario`, and `project-state`; this layer never
stores or invokes executable functions. Runtime mechanics remain owned by the
admitted Scenario Kernel.

Run the generic example:

```powershell
npm run query:consumer-conformance -- examples/generic-capability capability-a
```

Provide observations to `FileSystemAuthorityRepository.loadConsumerWorkspace`
when runtime testimony is available. A single-capability workspace may pass an
array; a multi-capability workspace can pass an object keyed by capability ID.
The telemetry evaluator compares each execution with the canonical vector and
proves parent/root lineage against governed transitions. Without observations,
the result still carries the expected trace as queryable evidence.
