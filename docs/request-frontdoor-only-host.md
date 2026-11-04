# Request — what a frontdoor-only host needs from the resident kernel

Date: 2026-11-03. From: sfx-api (`sfx-api/docs/request-sda-frontdoor-only-host.md`), through the
owner. Rules: `kernel/semantic-authority/execution/resident-delivery.semantic-authority.json`.

## 1. Evidence

The host wants `host/serve.py` to be a frontdoor and nothing else. About 500 of its 716 lines are a
runtime the kernel does not offer. Each of the host's four claims was checked against the kernels at
`29355da`:

| Claim | Finding |
| --- | --- |
| The resident loop serves one envelope at a time. | True in all three kernels (`ResidentDelivery.RunAsync`, `runResidentDelivery`, `run_resident_envelopes`). `docs/request-resident-kernel-delivery.md` deferred parallel envelopes until a host's concurrency need exceeded serialized throughput. A stream or a run holding a kernel for minutes is that need. |
| Each envelope answers with one line. | True in all three. |
| No work outlives an envelope's answer. | True. `docs/declaration-controlled-concurrency-design-2026-09-21.md` keeps detached work out of its first profile. |
| A declared provider's state may not outlive an envelope. | Unverified by the host; it was a parity defect. C# types' statics and Node's module cache keep a provider module for the process. Python executed a file module again on every resolution, so a provider's state survived in two kernels and was lost in the third. No rule said which was right. |

## 2. Decided: a provider module lives as long as the process (R1)

The generic resolver loads a provider module once per kernel process, identified by its resolved
path or name, and never executes it again. Its state is the process's, shared by every envelope.
A factory export is still called per resolution. A provider that keeps state answers for that state
under concurrent envelopes.

- **python:** both resolver loaders (`mechanic_registry._load_export`,
  `declared_provider_operation._load_export`) load through `adapters/provider_modules.py`, one module
  per resolved path for the process.
- **csharp, node:** already so.

Conformance, in each kernel's declared-read port suite: one host provider module resolved twice
through the generic resolver keeps its count across the resolutions. The test fails on the python
kernel at `24ce0c2`.

## 3. Decided: the carrier's rules are the contract's

Every kernel hand-coded the carrier's option rules: which request members an operation offers, the
views, formats and input types it admits, and the refusal each breach carries, including the
literal `"meaning"` view and `operation == "prepare"`. Every kernel also built the telemetry read's
envelope in code, naming the capability `read-observation-telemetry-authority` and the contract
`observation-telemetry-request.v1`. One revision of `sda-kernel-cli-invocation-contract.v1`
declares them:

- **`resolution.admitRequest`:** an expression over `request`, `spec`, `vocabulary`, `contract` and
  `operation` that yields the refusal code of the first rule the request breaks, or null. Each
  kernel's transformation engine evaluates it; the carrier throws the code it yields. The rules and
  their order are those every kernel coded, and the shared corpus
  (`conformance/corpus/kernel/cli-invocation-contract.v1.json`) now covers each refusal code,
  `PREPARATION_INPUT_NOT_OFFERED`, `CAPABILITY_INPUT_TYPE_NOT_OFFERED` and the retained-view
  format rule among them.
- **`observationTelemetry`:** the operation and request of the telemetry read. The carrier sends
  `{deliveryType, operation, request}` from it.
- **Input types:** the invocation boots no longer carry their own list. The request's input type is
  admitted against `inputTypes`; the boot's coercion of a typed scalar (`text`, `number`,
  `boolean`) is the native primitive, and a type no primitive coerces is refused.
- **Presentation:** an observation's named presentation is requested with the presentation
  operation's declared object and verb, not a literal `capability`.
- **`transport` and `envelopeId`:** see section 4.

The contract's own schema (`kernel/schemas/cli-invocation-contract.v1.schema.json`) admits the new
members, and every kernel now proves the contract is admitted by it.

## 4. The transport's ground

A transport reads some members before any declared read, so before this contract is resolved: the
delivery's type, the member that decides its observation (S1 and S2 decide sampling before the
session begins), and, for concurrent envelopes, the member that names an envelope. Like the boot's
one fixed ground read, these cannot come from the authority they lead to. They are declared in the
contract's `transport` member and kept in one module per kernel (`DeliveryTransport.cs`,
`delivery-transport.mjs`, `delivery_transport.py`), and every kernel proves those constants equal
the declared values. Everything after the transport is the contract's.

Still hand-coded, recorded for the next turn:

- the observation stream's frame identities (`observation-stream-opened.v1`,
  `observation-stream-closed.v1`), which the transport writes and the delivery-observation
  authority declares;
- the installers' carrier identity (`KernelInstallContract.CarrierContract`, `CARRIER_CONTRACT`);
- node's `project` verb, served by the delivery outside the declared vocabulary.

## 5. The authority the kernels require

A kernel built from this change requires `sda-kernel-cli-invocation-contract.v1` with the bytes of
`kernel/contracts/cli/cli-invocation-contract.v1.json` at `5c3a066` (`sha256:b28645c7…`, 36,151
bytes). It refuses an estate that holds an older copy with `CLI_INVOCATION_CONTRACT_MALFORMED`.
Holding the authority is the consumer's. For the sfx estate, its redeclaration is authored in
`sfx-embody/sql/migrations/redeclare-kernel-cli-invocation-contract-admission.{sql,commit.sql}`,
as `redeclare-kernel-cli-invocation-contract.sql` was before. The python suite's tests that run
against a live estate (`@requires_connection`) refuse an estate that holds an older copy; CI does
not run them.

## 6. Decided: concurrent envelopes (R2)

An envelope that carries `envelopeId` (the contract's `transport.envelopeIdMember`) is tagged.
Tagged envelopes run at once, up to the host's `resident.concurrentEnvelopes` (runtime configuration,
an integer from 1 to 64; absent, 1), each on its own session with its own transaction and pin. Each
answer and failure line of a tagged envelope carries its id first; lines are written whole, in the
order envelopes finish. An untagged envelope is served alone after the envelopes in flight have
answered, exactly as before. An id outside the declared shape, or one still in flight, is a protocol
rejection. A tagged envelope's timeout fails it alone and its slot gets a new session; an untagged
envelope's timeout still ends the process.

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Loop | `ResidentDelivery.RunAsync` | `runResidentDelivery` | `run_resident_envelopes` |
| Sessions in flight | `ResidentSessionPool` | `openSession` | `_ResidentSessionPool` |
| Whole lines | `ResidentOutput` | one `write` per line | `_ResidentOutput` |
| Bound | `ResidentBounds` | `residentBounds` | `resident_bounds` |

Making envelopes concurrent found one unsafe shared table: the C# mechanic registry cache was a
plain dictionary written without a lock, and handed out parsed documents whose members .NET builds
lazily. It is now a concurrent table of fully built documents.

Conformance, in all three kernels: `conformance/corpus/resident-delivery/concurrent-envelopes.v1.json`
(two envelopes in flight answer independently; a bound of one serves in order; an untagged envelope
waits; an id in flight or out of shape is refused; a tagged timeout fails alone), the bound's
declared range, and four tagged envelopes through the real carrier answering as each does alone.

**For the host:** set `resident.concurrentEnvelopes` in `kernel-host.json`, give each envelope an
`envelopeId`, and match each answer line to its envelope by that id. The member is admitted only
once the estate holds the contract of section 5.

## 7. Decided: answers in parts and detached deliveries (R3, R4)

One coherence pin per envelope is law, and an envelope holds its pin and the shared model-write
lock for its whole life. A stream or a run that waits for minutes inside one envelope would hold
both across every wait, stalling estate writers and reading a frozen snapshot. So nothing holds a
pin across a wait: a long delivery is a chain of short envelopes, each with its own session and pin.
Two kernel built-in ports, bound by the built-in registries' overlay rules like the built-in read
step (D14), give a declared capability what it needs:

- **R3, `sda-kernel-delivery-part.v1`:** a cell sends a value, and the kernel writes it at once as a
  part line, `{envelopeId, sequence, part}` (`kernel/schemas/delivery-part.v1.schema.json`), before
  the delivery's final answer. Parts are written in the order sent; the sequence counts the stream's
  parts across its continuations.
- **R4, `sda-kernel-detached-delivery.v1`:** a cell sends a `detached-delivery-request.v1`
  (`kernel/schemas/detached-delivery-request.v1.schema.json`): an operation and request to run as a
  new envelope, with its own session and pin, after the current envelope ends, optionally after
  `afterMs` with no session held. It continues either:
  - **the stream** (`continues: stream`): the current envelope's own answer is withheld, and the
    continuation runs under the same envelope id, so its parts and final answer are the stream's. A
    keep-alive or a session recheck is one more continuation;
  - **nothing:** it starts once the admitting envelope's line is written, its answer is never
    written to the host, and it becomes the request input of its declared `then` delivery.

  The deliveries held are bounded by the host's `resident.detachedDeliveries` (0 to 256; absent,
  none offered). When the input ends no new delivery is admitted, waiting ones are dropped, and
  running ones and their `then` deliveries answer before the kernel exits.

The resident loop gives each envelope step its delivery scope ambiently (`AsyncLocal`,
`AsyncLocalStorage`, `contextvars`, as the command timeline carries its spans), so the ports reach
it without a new parameter through the carrier. Outside a resident delivery both ports refuse.

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Scope | `DeliveryScope` | `delivery-scope.mjs` | `delivery_scope.py` |
| Ports | `DeliveryPortProviders` | `runtimes/node/delivery-port-providers.mjs` | `platform/delivery_port_providers.py` |
| Steps and streams | `ResidentDelivery.StepAsync`, `DeliveryStream` | `runResidentDelivery` (`step`, `serve`) | `run_resident_envelopes` (`step`, `serve`) |
| Detached deliveries | `DetachedDeliveries` | `runResidentDelivery` (`detached`) | `_DetachedDeliveries` |

Conformance, in all three kernels: `conformance/corpus/resident-delivery/parts-and-detached.v1.json`
through each kernel's own providers. It covers:

- a delivery's parts arrive before its final answer, in order, tagged or untagged;
- a stream continues as new envelopes under one id with one final answer;
- a detached delivery runs after its starter answered, and its answer, or its failure, reaches its
  `then` delivery;
- the refusals: not offered, a full bound, a second continuation, no stream to continue, closed
  after the input ends, and a malformed request.

Each kernel also proves that both ports refuse outside a resident delivery, that the built-in
registry binds them, that the detached bound has its declared range, and that two envelopes in
flight at once share a provider module's state.

**For the host:** declare `resident.detachedDeliveries`. A run is a detached delivery whose `then`
records its completion. A stream answers its head as a part, then continues as one envelope per
event or keep-alive, each sending its part. The drawing poll is a detached delivery that admits the
next one after its delay.

## 8. Exit criteria

- [x] R1: provider modules live as long as the process, in all three kernels (`235ce5f`).
- [x] The carrier's rules, the telemetry read and the transport ground are the contract's (`5c3a066`).
- [x] R2: concurrent tagged envelopes, in all three kernels (`3a5c33e`).
- [ ] The commits after `235ce5f` are pushed.
- [ ] The live-estate tests pass against an estate that holds the contract of section 5.
- [x] R3 and R4, in all three kernels.
