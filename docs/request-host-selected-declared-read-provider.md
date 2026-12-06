# Request — the kernel's declared reads go to a host-selected provider

Cross-language request. The kernel's declared reads become one generic operation on the provider the
host binds. The kernel resolves that provider through the generic resolver, sends each read as
`declared-read-request.v1`, and maps the `declared-read-result.v1` it gets back. Which source answers
which read is the provider's business. A host that keeps its own authority pinned, and the
consumer's in the estate, does so in its own provider.

Date: 2026-11-02. Status: approved 2026-11-02 (direction: "everything must be declarable up to the
profile schema boundary"). Supersedes the kernel mechanics of
[request-host-authority-bundle.md](request-host-authority-bundle.md), which shipped in `cd4fcf5` and
was reverted in `2f0b9b4`. No database changes.

Owners:
- SDA language maintainers: the resolver step, in csharp, node and python.
- The host: its declared-read provider, its bundle, its pin and its recording (section 6).

## 1. Why the first design was wrong

`cd4fcf5` put a host authority provider inside the kernel. Three parts of it crossed the profile
schema boundary (ADR-0019 §§4, 6, 7):

- **The kernel determined its own configuration.** It read `hostAuthority` from the runtime
  configuration and interpreted it: serve or record, a manifest path, a pin.
- **The kernel chose the source of each read.** A served subject sent every read to the bundle. That
  rule broke every served request that invokes a consumer capability. A second rule to undo it would
  have been the same defect again.
- **The kernel implemented the provider.** The manifest format, digest admission, matching and
  recording were validation and serialization in three languages. ADR-0019 rejects "a host
  declaration is not real until SDA implements a reader for it."

## 2. Boundary

| Concern | Owner | Classification (ADR-0019 §6) |
| --- | --- | --- |
| Resolving the declared-read port's provider, building the request, invoking it, mapping the result and failure | Kernel | resolver (0) |
| The binding of the port to a provider | Host, in its provider authority | declared (1) |
| Which source answers which read: pinned documents, the estate, a recording | Host provider | consumer-selected implementation |
| A bundle's format, pin, startup check and recording | Host provider | consumer-selected implementation |
| The kernel's own estate session, graph statement reads and declared changes | Kernel, as KV-001 debt | unchanged by this request |

## 3. Contracts

### 3.1 The port

`sda-kernel-declared-read-port.v1` is a kernel boot contract identity, like the boot data-access
authority's `sda-kernel-boot-data-access.v1`. No built-in registry binds it.

### 3.2 The binding

The host binds it the way it binds any port: an `eventPorts` entry in its provider authority (today
the runtime configuration's `providerAuthorityPath`).

```json
{
  "eventPorts": [
    {
      "platformCapabilityId": "sda-kernel-declared-read-port.v1",
      "kind": "direct",
      "invocation": "configuration",
      "providerModule": "<host module or type>",
      "providerExport": "<export>"
    }
  ]
}
```

`providerAssembly`, `providerModuleRoot` and `credentialPointers` mean what they mean for any port.

### 3.3 The operation

One invocation per declared read, through the generic port signature
`(configuration, input, context)`:

- `configuration`: the binding's declared `configuration`, or `{}` when it declares none (D12).
- `input`: `declared-read-request.v1`, `{ "readId", "input"?, "options"? }`. `input` is the read's
  own input object and is absent when the read takes none. `options` carries only `rowLimit` and
  `retainObjects`, when the kernel has them.
- `context`: `builtInRead` (D9), which answers a `declared-read-request.v1` with the kernel's built-in
  reads on the delivery's own session, and the delivery's data access without the port (D13). Node
  and python pass them as the context object's `builtInRead` and `dataAccess` members. csharp binds
  `builtInRead` to a parameter of type `BuiltInDeclaredRead` and the data access to a
  `CarrierContext` parameter, as it binds every typed host binding.

The provider returns `declared-read-result.v1`: `recordsets`, plus the identity fields `snapshotId`,
`projectionDigest` and `viewDefinitionDigest`, and `truncated` if it applies.

## 4. Rules

The rules are declared in
`kernel/semantic-authority/execution/declared-read-port.semantic-authority.json`.

| Rule | Statement |
| --- | --- |
| D1 binding | When the host's provider authority binds `sda-kernel-declared-read-port.v1`, the kernel resolves that provider through the generic resolver and it serves every declared read of every delivery the process carries. When nothing binds the port, the built-in reads serve them, as today (KV-001). |
| D2 operation | Each declared read is one invocation with the request of 3.3. The kernel adds nothing else: no statement, no source kind, no engine, no session. |
| D3 result | A result that is not an object with a `recordsets` array is refused with `DECLARED_READ_RESULT_INVALID:<readId>`. Where the boot data-access authority declares the read's result mapping, the mapping is still checked. |
| D4 failure | A provider failure fails that read, and the delivery, through the same failure mapping as any port. |
| D5 no kernel routing | The kernel passes every declared read to the bound provider and chooses no source. Pinned documents, the estate, a mix or a recording are the provider's choice. |
| D6 evidence | The result's identity fields become the identity of the capability authority the kernel assembles from them. A delivery that runs the capability reports that identity (`outcome.evidence.snapshotId`, `projectionDigest`, `viewDefinitionDigest`); a compile-only stop reports no evidence. A provider that answers from a pinned bundle names the pin there. |
| D7 scope | The kernel's own estate session, its graph statement reads and its declared changes are unchanged. They remain KV-001 debt and leave the kernel at the boot conversion. |
| D8 parity | D1–D7 and D9–D15 hold in csharp, node and python. |
| D9 pass-through | The provider's context carries `builtInRead`: the same request, answered by the kernel's built-in reads on the delivery's own session, pin and impersonation. Calling it is how a provider sends a read to the estate; the kernel still chooses no source. It serves only reads the boot data-access authority declares (`DATA_ACCESS_READ_NOT_DECLARED:<readId>` otherwise). |
| D10 coherence per capability | The reads that assemble one capability (authority, closure, resolver map, mechanics) share one set of identity fields, or the kernel refuses with `DATABASE_AUTHORITY_NOT_COHERENT`. One delivery may read capabilities whose identities differ. Mechanics carried from one capability stand in for another's mechanics read only when they share its identity; otherwise that capability reads its own. A delivery that runs reports `outcome.evidence.authorities`: the identity of every capability authority it read, its own first, once each in read order, including those of the capabilities it composed. |
| D11 cache | A resident declaration cache separates answers by estate generation, envelope pin and the immutable revision of any versioned host authority. Resolve that revision before cache lookup and retain it throughout delivery, including nested calls. A queued delivery keeps its admitted revision. A provider answers consistently under one key. A new revision may serve new admissions without a restart. Refuse an unavailable pinned revision. A host changing unversioned answers under an unchanged key must still restart its kernels. |
| D12 binding configuration | The port's binding entry may declare a `configuration`; the kernel passes it to the provider unchanged, and `{}` when it declares none. |
| D13 provider on the delivery's session | The port's provider runs on the delivery's data access without the port: its context carries that data access and `builtInRead`, so none of its own reads reach the port. The generic capability-invocation provider's configured form takes the target capability's graph source in its configuration and runs it, with the read request as its input, through the declared graph runner every delivery runs through (`run-declared-graph`), never through the capability the `execution-delivery` read names. Its scenario output is the result; a configuration without a graph source is refused with `CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED`. The kernel reads no document and checks no digest. |
| D14 built-in read step | The scheduler provider profile `sda-kernel-built-in-read.v1` sends a cell's input, a `declared-read-request.v1`, to `builtInRead`. The built-in registry declares its overlay rule, so a graph runner that declares none still realizes it. It is bound only while a graph runs as the port's provider; anywhere else it refuses with `BUILT_IN_READ_NOT_BOUND`. It is KV-001 debt with `builtInRead`. |
| D15 host provider bindings | The registry, the built-in registry merged with the host's provider authority, may declare `overlayBindings` (mechanic to provider profile, keyed by `mechanicId`) and `declaredProviders` (the graph runner's provider entries, keyed by `providerProfileId`). The carrier hands both to every port, and a graph runner realizes its plan with them alongside its own. A mechanic both bind is refused with `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:<mechanicId>`, a profile both declare with `PROVIDER_AUTHORITY_DUPLICATE:<providerProfileId>`. |

## 5. What the kernel already provides and keeps

- **The generic resolver** for any `platformCapabilityId`: `MechanicRegistry.ResolvePlatformMechanic`,
  `resolvePlatformMechanic`, `resolve_platform_mechanic`. These include the host merge of
  provider authority (a duplicate identity is a conflict) and credential pointers.
- **The contracts** `declared-read-request.v1` and `declared-read-result.v1`, authored as the
  declared-read provider's contract.
- **The evidence:** the reader and invocation paths already report the identity fields of the
  capability authority they ran.

## 6. Host binding

The host owns all of this:

1. **Write the declared-read provider.** It answers each read from one of two places:
   - **the bundle:** every read for a capability the bundle owns, or the read fails;
   - **the delivery's own estate session:** every other read, including `execution-delivery` and
     `provider-authority`, which are SDA's boot authority and are never pinned.

   It answers all reads for one capability from one place, so they share one set of identity fields;
   otherwise the kernel refuses with `DATABASE_AUTHORITY_NOT_COHERENT`. One delivery may read
   capabilities from both places (D10).
2. **Pin the bundle** in the provider's own configuration, and report the pin as `snapshotId` /
   `projectionDigest` for the reads it serves from the bundle.
3. **Check the bundle at startup**, before the host listens. That is the provider's own admission.
4. **Record** by keeping what the delivery's estate session returns for the capabilities the bundle
   will own.
5. **Bind** the port in the host's provider authority (3.2).

Steps 1 and 4 need the delivery's own estate session: one session, one pin and one impersonation
for the whole delivery. The provider reaches it by calling `builtInRead` (D9). "Pass through to the
estate" means exactly that. A second reader written in the host would not be the same thing: it would
run on another connection, outside the delivery's pin and impersonation.

## 7. Per-language implementation

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Resolve the port, build the request, map the result (D1–D4) | new `DeclaredReadPort.cs` | new `declared-read-port.mjs` | new `declared_read_port.py` |
| Serve the delivery's declared reads through the bound provider | `DataAccess.ReadAsync`, bound where the delivery's data access is created | `createDataAccess`, bound to the delivery's query runner | `create_data_access`, bound where the delivery's data access is created |
| Pass-through (D9) | `BuiltInDeclaredRead` in `KernelHostBindings`, bound by `MechanicRegistry` | context `builtInRead` | context `builtInRead` |
| Coherence per capability; mechanics stand in only from the same source (D10) | `AuthorityRead.ReadAuthorityAsync` | `readAuthority`; the per-delivery identity check in `invocation-boot.mjs` and `command-carrier.mjs` is removed | `read_authority` |
| Binding configuration (D12) | `MechanicRegistry.ResolvePlatformBinding`, passed by `DeclaredReadProvider.ReadAsync` | `resolvePlatformBinding`, passed by `resolveDeclaredReadPort` | `resolve_platform_binding`, passed by `resolve_declared_read_port` |
| Provider on the data access without the port (D13) | `DataAccess.WithoutPort`, one `CarrierContext` per data access | `createDataAccess({ declaredRead: null })`, one carrier per data access | `create_data_access` without `declared_read`, one port context per data access |
| Configured capability (D13) | `RequestNamedCapabilityInvocationProvider.InvokeConfiguredCapability` | `invokeConfiguredCapability` | `invoke_configured_capability` |
| Host provider bindings (D15) | `MechanicRegistry` merge; `DeclaredOperationCarrier` port context; `SemanticExecutionGraphExecutionProvider` | `mechanic-registry.mjs` merge; `declared-operation-carrier.mjs`; `semantic-execution-graph-execution-provider.mjs` | `mechanic_registry.py` merge; `declared_operation_carrier.py`; `semantic_execution_graph_execution_provider.py` |
| One declared graph runner (D13) | `DeclaredOperationCarrier.DeclaredGraphRunner` | `DECLARED_GRAPH_RUNNER` | `DECLARED_GRAPH_RUNNER` |
| Built-in read step (D14) | `bootstrap/BuiltInReadProvider.cs` | `runtimes/node/built-in-read-provider.mjs` | `platform/built_in_read_provider.py` |
| `evidence.authorities` (D10) | `DataAccess.AssembledAuthorities`, `AuthorityRead.AuthoritiesSince`, reported by `InvocationBoot` and `CommandCarrier` | recorded per query runner in `authority-read.mjs`, reported by `invocation-boot.mjs` and `command-carrier.mjs` | `DataAccess.assembled_authorities`, `authorities_since`, reported by `invocation_boot.py` and `command_carrier.py` |

## 8. Conformance evidence

Per language, with a provider bound through a host provider authority:

- every declared read of a delivery reaches the provider as `declared-read-request.v1`, and the kernel
  reads nothing through its own source for them;
- the provider's results serve the delivery, whose outcome equals the same delivery served by the
  built-in reads from equal declarations;
- the capability authority assembled from the provider's results carries the provider's identity
  fields;
- a result without `recordsets` is refused with `DECLARED_READ_RESULT_INVALID`;
- a provider failure fails the delivery;
- a provider that passes every read through `builtInRead` serves the delivery with an outcome equal
  to the built-in reads, and every read it passes reaches the delivery's own session;
- a provider that routes `execution-delivery` through `builtInRead` and a capability to its bundle
  gets the session's identity for the first and the bundle's pin for the second;
- `builtInRead` refuses a read the boot authority does not declare;
- with nothing bound, the built-in reads serve, unchanged;
- one delivery whose capability comes from a pinned source and whose `run-declared-graph` comes
  through `builtInRead` runs to the end, its outcome equals the same delivery served by the built-in
  reads, and `evidence.authorities` names each capability with its own source's identity (D10);
- mechanics from another source never stand in for a capability's own; mechanics from the same
  source still save the read (D10);
- a request-named dispatch from a carrier whose capability came from the pinned source assembles the
  dispatched capability from its own reads, and it runs (D10);
- the binding's declared configuration reaches the provider unchanged (D12);
- a host capability bound at the port, run the way the estate runs it, answers every read exactly as
  the built-in reads do: its sources go through the declared graph runner although the execution
  delivery names the delivery wrapper, its host mechanic is realized from the host's overlay rule and
  provider, its built-in read step from the kernel's rule, and its own reads are served by the
  delivery's session (D13–D15);
- a mechanic the runner and the registry both bind, and a provider both declare, are refused (D15);
- the built-in read step refuses outside the port's provider (D14);
- a configured capability without a graph source is refused (D13).

## 9. Exit criteria

- [x] Semantic authority admitted and the section 8 conformance passing in all three languages;
      CI green (`93a7a56`).
- [x] Section 10 decided (D9) and implemented in all three languages.
- [x] Section 11 decided (D10, D11) and implemented in all three languages.
- [x] Section 12 decided (D12–D14) and implemented in all three languages.
- [x] Section 13 decided (D13 and D14 amended, D15) and implemented in all three languages.
- [ ] The host binds its provider and serves a host operation from its pinned bundle (host work,
      section 6).

## 10. Decided: reaching the delivery's estate session

**Gap.** A provider that sends a read to the estate must use the delivery's own session: its pin,
transaction and impersonation. The port as first shipped (`93a7a56`) gave it no way to.

**Rule D9.** The port's context carries `builtInRead`: the same request, answered by the kernel's
built-in reads on the delivery's own session. Then:
- the provider routes each read to the bundle or to `builtInRead`;
- "pass through to the estate" means exactly one thing: call `builtInRead`;
- the kernel still chooses no source;
- each delivery keeps one session and one pin;
- the host needs no estate reader of its own.

**Later.** KV-001 moves the session itself to the host. `builtInRead` then goes with it, and the host
owns the session, the pin and every read.

## 11. Decided: one delivery, capabilities from two sources

**Evidence.** sfx-api's request (`sfx-api/docs/request-sda-one-delivery-two-sources.md`, 2026-11-03)
found that every kernel held one identity across all the capabilities of a delivery, while section 6
promised coherence per capability. A delivery whose capability came from a pinned source and whose
`run-declared-graph` came through `builtInRead` was refused in all three kernels:
- **csharp and python:** the delivered capability's mechanics were carried into the
  `run-declared-graph` read and checked against its identity (`AuthorityRead.cs`,
  `authority_read.py`). Run at `bcbdbec`, the csharp delivery returned
  `{"disposition":"failed","errorCode":"DATABASE_AUTHORITY_NOT_COHERENT"}`.
- **node:** the invocation fixed its identity to the `execution-delivery` read's own
  (`invocation-boot.mjs`, `command-carrier.mjs`), so the delivered capability itself was refused.
  That check existed in no other kernel. Node also took the trusted context's generation from that
  read; csharp and python take it from the delivered capability, and node now does too.

The section 8 tests missed it: each delivery test served every capability from one source.

**Rule D10.** Coherence is per capability. One delivery may read capabilities from different
sources. Carried mechanics are an optimisation, not authority: they stand in for a capability's own
mechanics read only when they share its identity. The delivery's evidence names every capability
authority it read, with that capability's identity.

**Rule D11.** The original implementation covers unversioned providers. The versioned extension
requires conformance in C#, Node, Python and Java before a host enables it. Exercise two overlapping
deliveries with identical estate generation and envelope pin but distinct host revisions. Warm both
caches, roll back, and finish the queued delivery against its admitted revision. Check nested reads,
missing revisions and isolation of cached misses. Keep the process alive throughout.

A bound provider opts in with `configuration.revisionReadId`. Before a resident
delivery looks in the declaration cache, it invokes that read once on the delivery
lifetime. Its input is an empty object for current resolution, or the request's
opaque, nonempty `authorityRevision` string for pinned resolution. Exactly one
recordset containing one row must return that string as `authorityRevision`.
Refuse a mismatch or unavailable pin. Only a trusted host supplies a pin on a
delivery request. Business input cannot select the revision.

Include the resolved string in the cache generation when the estate supplies a
generation. Without an estate generation, keep the delivery uncached. Send the
resolved string on subsequent declared reads and inherit it across request-named
crossings before computing the trusted request digest. A provider can reserve a
revision for its recovery surface during an outage. It must keep answers for
that revision stable. Unversioned providers keep their existing request shape.

The shared cache corpus exercises changes of host revision with fixed estate
facts. The resident delivery scenarios in
`conformance/owed/resident-authority-revision.v1.json` still require execution
through the four bindings before promotion.

**A nested request-named invocation.** The session route reads the dispatched capability's
authority afresh in all three kernels (`InvokeDeclaredCapabilityInSessionAsync`,
`invokeDeclaredCapabilityInSession`, `invoke_declared_capability_in_session`). The
declared-operations route reads it through the carrier's carried mechanics in csharp and node, so
D10 applies there; python builds that nested context without them.

**Unchanged.** A trusted context names one authority generation, the delivered capability's
`snapshotId`. A nested invocation under a narrowed context presents its own capability's
`snapshotId`, so a child from another source is refused as `AUTHORITY_STALE`. Changing that is a
trusted-invocation request, not part of D10.

## 12. Decided: a declared capability at the port

**Evidence.** sfx-api's request (`sfx-api/docs/request-sda-declared-provider-at-the-port.md`,
2026-11-03) found that the port could bind only a module. ADR-0017 and ADR-0019 already let a
capability back a provider, through a generic capability-invocation provider whose configuration
names the target. That route could not reach this port:
- the kernel invoked the provider with configuration `{}` (D2 as first shipped), so a binding could
  name no capability;
- a capability that serves the port runs through the delivery's declared reads, which go to the port,
  which is the capability itself;
- `builtInRead` was only in a provider's context, so a graph had no step that could call it.

**Not adopted.** The request asked the kernel to load the capability's graph source from a document
named in the binding and check it against a SHA-256 digest. That is the kernel loading and admitting
a host document, the design reverted in `2f0b9b4`. Reading host files is a filesystem provider
family, and checking the pin is the host's own admission.

**Rules D12–D14.** The binding declares its configuration (D12). The port's provider runs on the
delivery's data access without the port, and the generic capability-invocation provider's configured
form runs a graph source carried in that configuration (D13). A graph reaches the delivery's session
through the built-in read step (D14).

**The host's binding**, in the host's provider authority, for the kernel's language (§4a):

```json
{
  "platformCapabilityId": "sda-kernel-declared-read-port.v1",
  "kind": "direct",
  "invocation": "configuration",
  "providerModule": "<the generic module, as the language's built-in registry names it>",
  "providerExport": "<the configured-capability export>",
  "configuration": { "graphSource": { "...": "the host capability's graph source" } }
}
```

| Language | `providerModule` | `providerExport` |
| --- | --- | --- |
| csharp | `bootstrap/RequestNamedCapabilityInvocationProvider.cs` | `InvokeConfiguredCapability` |
| node | `request-named-capability-invocation-provider.mjs` | `invokeConfiguredCapability` |
| python | `platform/request_named_capability_invocation_provider.py` | `invoke_configured_capability` |

The capability binds its reading cells to `sda-kernel-built-in-read.v1` to reach the delivery's
session. Reading the bundle's own files needs a provider the host declares; SDA ships none. The same
provider authority declares the host's overlay rules and providers (section 13).

## 13. Decided: the graph runner and the host's provider bindings

**Evidence.** sfx-api's request (`sfx-api/docs/request-sda-host-provider-bindings.md`, 2026-11-03)
ran the kernel built from `1bd400e` against the estate with its provider authority bound. The first
declared read failed with `PLATFORM_MECHANIC_NOT_DECLARED:execute-declared-capability:read-execution-capability-authority`.
- **The runner.** D13 as first shipped ran the bound capability through the capability the
  `execution-delivery` read names. In the estate that is `execute-declared-capability`, the
  delivery wrapper. Every kernel runs a delivered capability's graph through `run-declared-graph`
  and reads nothing else from the delivery's identity. D13 was wrong.
- **The bindings.** The estate's graph runner realizes a compiled plan from its execute port's own
  `overlayBindings` and `providers`. No rule there names the host's bundle reader or the built-in
  read step, and the host has no way to add one without declaring its providers into the estate,
  which ADR-0020's consequences rule out.

**Why section 8 passed.** Its fixtures matched no estate shape: the `execution-delivery` read named
`run-declared-graph`, the bound capability was a compiled plan carrying its own realization overlay,
and the runner's execute port had no configuration. The conformance now runs
`conformance/declared-read-port/declared-capability-at-the-port.v1.json` in every kernel. That fixture
has the estate's shape: the delivery names the wrapper, the runner compiles the capability's sources
and executes them from its own rules, and those rules bind neither the host's mechanic nor the
built-in read step. Each new test fails on the `1bd400e` kernels.

**Rules.** D13 runs the configured capability through `run-declared-graph`, named once per kernel
and used by every delivery. D14's overlay rule is the built-in registry's. D15 lets the host's
provider authority declare `overlayBindings` and `declaredProviders`; a graph runner uses them
alongside its own, and an overlap is refused, never overridden.

**For the host.** The provider authority carries the binding of section 12 and:

```json
{
  "overlayBindings": [
    { "mechanicId": "<the host's mechanic>", "providerProfileId": "<the host's profile>",
      "providerProfileDigest": "sha256:...", "implementationRef": "..." }
  ],
  "declaredProviders": [
    { "providerProfileId": "<the host's profile>", "...": "the entry, in the form the runner's providers take" }
  ]
}
```

A mechanic or profile the estate's runner already declares cannot be redeclared by the host: it is a
conflict. A host provider of its own needs an identity the estate's runner does not declare, or the
estate's copy is retired by an estate change.

**The host's own conformance.** sfx-api wrote `HostProviderBindingsInDeliveryConformanceTests.cs` and
`conformance/declared-read-port/host-provider-bindings-in-delivery.v1.json`: full deliveries, not
compile stops, whose capabilities bind host mechanics with host-declared programs, beside the
estate runner's copy of a shared provider. They found one more divergence: the boot realized the
plan a second time for the delivery's `evidence.graph`, from the runner's rules alone, so a delivery
that used the host's rules failed after it ran. Every realization now goes through one function
(`RealizeOverlay`, `realizeOverlay`, `realize_overlay`), and the evidence names the plan that ran.
The tests run in all three kernels (`host-provider-bindings-in-delivery.conformance.test.mjs`,
`test_host_provider_bindings_in_delivery.py`). Porting them showed two more parity gaps, now
closed: node reported no `evidence.graph`, and python's testimony records lacked members their
schemas require (`graphId`, `canonicalGraphDigest`, `realizedGraphDigest`, and the input, authority
and outcome digests). Each kernel now validates its testimony against those schemas, as csharp
already did.

## 14. Decided: a warm envelope pays no extra round trips for the port

**Evidence.** sfx-api's request (`sfx-api/docs/request-sda-warm-envelope-round-trips.md`,
2026-11-03) measured one resident kernel built from `05ff751` on WSL. A warm envelope made 2
queries with the port unbound and 6 with sfx-api's provider authority bound, each 77 to 85 ms from
WSL, while `evidence.declarations` reported 0 reads in both. The source confirmed both causes in
every kernel:

- **The command vocabulary.** The resident loop supplies no vocabulary, so every envelope read
  `sda-kernel-command-operations.v1` directly (`CommandCarrier.ReadOperationsAsync`,
  `loadCommandOperations` keyed by the envelope's query runner, `read_command_operations`). It did
  not go through the declaration cache, and with a provider bound it went through the port. Node
  read its CLI invocation contract the same way.
- **The port's data access.** The configured capability runs on the delivery's data access
  without the port (D13). That data access had no declaration envelope, so each read through the
  port re-read the execution delivery and the runner's authority, closure and mechanics.

**Rule.** D16: the data access without the port resolves through the delivery's declaration
envelope under its own scope, `built-in`. It shares the envelope's generation, pin and evidence
counts, and has its own keys, so a built-in answer is never served for the port. The command
vocabulary resolves through the envelope's declarations.

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Scoped view | `DeclarationEnvelope.Scoped` | `scoped`, `bindScopedDeclarations` | `DeclarationEnvelope.scoped` |
| The port's data access | `DataAccess.WithoutPort` | `createDataAccess` (`withoutPort`) | `create_data_access` (`port_context`) |
| Vocabulary | `CommandCarrier.ReadOperationsAsync` | `loadCommandOperations`, `loadCliInvocationContract` | `read_command_operations` |

**Conformance.** The same four tests run in each kernel's declared-read port suite, on the estate
shape of section 13:

- a warm resident envelope, with no vocabulary supplied, makes the same queries bound and
  unbound (none), answers as the cold one does, and reports 0 reads;
- a changed pin reads the vocabulary again;
- a warm read through the port makes the one query its built-in read step answers, the same
  number as the built-in read;
- after the configured capability has resolved the execution delivery on the session, the
  delivery's own resolution of it still goes to the port.

The first three fail on the `9926177` kernels. The fourth passes there, because nothing on the
port's side was cached, and fails against a cache that drops the scope.

**Not done here.** Each Node envelope still resolves the port's binding from the host's provider
authority file (`resolveDeclaredReadPort` in `executeResidentEnvelope`). That is process-local
work, not a round trip to the database.
