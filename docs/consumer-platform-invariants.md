# Consumer platform invariants

There are no consumer-side coding surfaces in Scenario-Driven Architecture.
A downstream consumer authors only canonical intent, semantic authority,
domain contracts, fixtures, expectations, and interface declarations.

Every executable body, interface handler, orchestration path, telemetry hook,
test, adapter binding, and delivery mechanism is either projected or supplied
by an admitted generic SDA platform capability. CLI, API, MCP, agent, SDK, and
UI bindings are delivery interfaces over the same scenario circuit; none is an
escape hatch for application logic.

Allowed consumer executable origins are:

```text
PROJECTED
ADMITTED_PLATFORM_CAPABILITY
```

`HAND_AUTHORED` and `UNKNOWN` are rejected. A physical binding that cannot be
resolved reports `MISSING_SDA_PLATFORM_CAPABILITY`; it does not create
permission to add glue code.

Projected source is mechanically sterile. It may bind canonical references to
an admitted execution point and return its admitted outcome, but it may not
contain branching, iteration, exception handling, throwing, object
construction, serialization, normalization, validation, fallback, retry,
state mutation, or meaning hidden in text. Those mechanics live once in the
admitted platform and are parameterized by authority data.

The consumer compiler emits a machine-readable mechanical-sterility result.
Any forbidden mechanic produces `PROJECTED_EXECUTION_MECHANIC_VIOLATION` and
prevents admission. Runtime admission additionally requires observed telemetry
to match the expected scenario circuit with zero missing steps, unexplained
steps, or unauthorized executions.

Before runtime, the compiler derives required physical mechanics from scenario,
interface, port, projection, contract, and telemetry authority. Each mechanic
must resolve for the projection target to an `ADMITTED` platform capability
whose catalog entry explicitly lists the mechanic and whose implementation and
conformance references exist. Resolution evidence records the provider and
reports `AVAILABLE` or `MISSING`; any missing resolution produces
`MISSING_SDA_PLATFORM_CAPABILITY` and rejects admission.
