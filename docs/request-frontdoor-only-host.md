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

## 5. The estate step

The kernels require the revised contract: a kernel built from this change refuses the estate's
current copy with `CLI_INVOCATION_CONTRACT_MALFORMED`. The estate is redeclared first, through its
mandatory flight process (`sfx-embody/AGENTS.md`):
`sfx-embody/sql/migrations/redeclare-kernel-cli-invocation-contract-admission.sql` (preflight,
`ROLLBACK`) and its `.commit.sql` twin re-declare the authority with the exact bytes of
`kernel/contracts/cli/cli-invocation-contract.v1.json`, as
`redeclare-kernel-cli-invocation-contract.sql` did before. Until the flight lands, the tests that
run against the live estate (`@requires_connection` in the python suite) refuse the old copy; CI
does not run them.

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
