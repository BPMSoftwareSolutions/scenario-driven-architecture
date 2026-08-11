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

For UI delivery, consumers author UI authority rather than views or
ViewModels. Projected XAML may contain only declarative layout and bindings to
the admitted UI platform. Event handlers, code blocks, converters, object data
providers, method calls, triggers, or other meaning-bearing escape hatches are
mechanical-sterility violations. Observable state, command dispatch,
cancellation, and data adaptation remain generic admitted platform mechanics.

Source acquisition and consumer interpretation are separate mechanics. A UI
platform may capture a selected file, bind opaque source values to semantic
roles, verify authority identity and digest, and route a request. It may not
derive consumer records, classifications, aggregates, or document structure.
That meaning is supplied through a consumer-owned
`ConsumerSemanticReadModelProvider`, normally by executing projected consumer
scenario/transformation/read-model authority on an admitted generic platform
capability. Absence of that provider fails closed with
`MISSING_CONSUMER_SEMANTIC_READ_MODEL_PROVIDER`; it never authorizes a generic
UI fallback or handwritten consumer UI glue.

The reference Node embodiment realizes this boundary through
`sda-node-authority-transformation-semantic-read-model.v1`. It admits
consumer-owned `semantic-transformation-authority.v1` recipes, evaluates them
with the existing generic transformation platform, and treats the resulting
record keys as semantic output roles. Authority containment, canonical digest,
and provider authority-type support are checked before the UI gateway listens.
Raw-media decoding or external observation is a separate provider capability;
read-model admission does not silently grant either mechanic.

File-selection embodiments share the versioned
`ui-file-source-envelope.v1` contract. A source-observation provider, selected
independently from the semantic read-model provider, may turn that envelope
into `consumer-source-observation.v1`. Its evidence records provider identity,
media type, byte length, and content digest but never copies observed text.
Zero providers for a required observation, multiple admitting providers,
malformed envelopes, unsupported media, invalid encoding, and size-limit
violations all fail closed.

Cross-apply UI claims are digest-bound. A framework embodiment is compared only
when it executes the same frozen `consumer-ui-authority.v1` digest and the same
`consumer-ui-vector-corpus.v1` digest. Parity compares canonical semantic
testimony plus canonical presentation-intent testimony, never XAML, JSX, native
widget trees, DOM snapshots, or pixels. Presentation conformance is required:
hierarchy, grouping, emphasis, typography roles, spacing and density, surface
semantics, state distinction, adaptation, focus, media, motion, and native
embodiment must all close. Pixel or screenshot identity remains an optional
specialized profile.
Native wiring is proven separately and bidirectionally: every authority input
and action must have one native realization, and every projected interactive
element must trace to authority. Both embodiment origins must remain
`PROJECTED_ONLY` before `EXPERIENCE_PARITY` can pass.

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

Platform parity is mandatory for every active (`IMPLEMENTING`) language
binding. The canonical `sda-consumer-mandatory-mechanics.v1` authority defines
one language-neutral profile: contract/document reading, canonicalization,
schema admission, authority resolution, semantic execution, telemetry
observation, scenario invocation, transition/binding projection, interface
delivery, runtime projection, and artifact/result delivery. Admission tests
discover active language bindings rather than maintaining a separate language
list. Authority-driven transformation and durable artifact materialization are
also mandatory: data-dependent semantics and recoverable delivery cannot be
replaced by constant fixtures or streams. A new binding cannot become active
until admitted suppliers cover all 13 mechanics. Kernel admission and consumer platform closure remain separate
reported facts. `DECLARED` bindings are `NOT_APPLICABLE` and are never
presented as available.
