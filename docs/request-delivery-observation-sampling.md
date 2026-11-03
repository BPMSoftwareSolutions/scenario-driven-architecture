# Request — sample a delivery's observations by declaration

Cross-language request. The envelope declares whether a delivery's execution facts are emitted.
Every sampled delivery's stream is framed, so a host knows exactly which records belong to the
delivery and when the stream is complete.

Date: 2026-11-01. Status: approved 2026-11-01 (request and rules S1–S10); implemented in all three
languages (section 11). Amendment A1 (asynchronous emission, section 12) was admitted and
implemented the same day: it corrects S5 and the synchronous emission underneath it. The csharp kernel install
and live acceptance are open. No database changes.

Owners:
- SDA language maintainers. csharp is the live kernel; node and python complete parity.
- The host binds to the contracts in section 3. Its own steps are in section 5; they are not SDA
  work.

Source citations are at SDA revision `37a745f`.

## 1. Boundary

The question this request answers: where is a run sampled?

| Concern | Owner | Classification (ADR-0019 §6) |
| --- | --- | --- |
| Whether a delivery is sampled | Whoever composes the envelope: a declared capability, or host data | declared (1) |
| What a sampled delivery emits (altitudes, fields, bounds, budgets) | The declared observation telemetry authority and the request's `observationAltitudes` (unchanged) | declared (1) |
| Emitting each fact as it occurs, for every execution root of the delivery | Kernel | resolver (0) |
| Framing the delivery's stream: one opening, one closing, a record count | Kernel | resolver (0) |
| Attributing the stream to a run; stamping `runId`, `recordedAt` and `eventId` | Host | host/consumer |
| Subscription, fan-out, cursors, retention, transport to observers | Host | host/consumer |
| Selection by rate or chance | Host (a random source is a provider family) | host/consumer |
| Selection after the outcome, such as keeping only failed or slow runs | Host, after the closing frame | host/consumer |
| Retained facts | Estate, after the host ingests them | declared (1) |

Neither the estate nor the kernel makes the sampling decision:
- The estate sees a run only after the host retains it, so it cannot trigger sampling.
- The kernel only honours the decision the envelope carries.

No capability, scenario, provider or run identity enters runtime code.

## 2. Evidence: what the current contract cannot express

**Facts are already emitted as they occur.**
- Admission and graph-capture facts are emitted when the plan is captured
  (`InvocationBoot.cs:213-215`).
- Cell and edge testimony is emitted as each cell and edge runs (`KernelObservation.cs:279-315`).
- All of them go through one observation sink.

Only the producing runtime holds `occurredAt`, `rootExecutionId`, parentage and `admissionRef`. The
host stamps `runId`, `recordedAt` and `eventId` when it ingests a fact (`stamping` in
`execution-fact-envelope.semantic-authority.json`). This request keeps that split.

**The decision is made per process.**
- Whether anything is emitted is read from the process environment (`SIDEFX_OBSERVE=1`):
  - csharp `KernelEntry.cs:612`, `:738`;
  - node `entry.mjs:350`, `:405`, `:497`;
  - python `entry.py:480`, `:816`.
- A resident kernel fixes the setting at start for every envelope it will serve.
- So a host cannot sample one delivery and skip the next.
- On an observing process, an unsampled delivery still pays for observation: the telemetry authority
  is resolved for every envelope (`KernelEntry.cs:618-639`).

**The envelope cannot carry the decision.** `sfx-command-delivery.v1` admits exactly three members:
`deliveryType`, `operation` and `request`. They are listed in `deliveryMembers` of
`cli-invocation-contract.v1.json` and enforced at:
- `CommandCarrier.cs:160-163`;
- `command-carrier.mjs:141-142`;
- `command_carrier.py:190-193`.

**A reader cannot tell when a delivery's stream is complete.**
- The result line and the observation records travel on different channels. When the result
  arrives, records may still be in transit.
- No record marks the end of a delivery's stream. `delivery-phase` records belong to each
  invocation (`InvocationBoot.cs:48-76`, `:466-502`):
  - a nested child emits its own;
  - a delivery that fails before it invokes anything emits none.
- A host is left to infer completeness from silence. The execution-fact law already refuses that as
  evidence: under `execution-fact.outcome-honesty`, idle time is not an outcome.

## 3. Contracts the host binds to

### 3.1 Delivery request: the `observation` member

`sfx-command-delivery.v1` gains one optional member:

```json
{
  "deliveryType": "sfx-command-delivery.v1",
  "operation": "observe",
  "request": { "object": "capability", "verb": "observe", "subject": "<capability>" },
  "observation": { "sample": true, "ref": "run:<host reference>" }
}
```

Schema, `kernel/schemas/delivery-observation.v1.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://schemas.scenario-driven.dev/kernel/delivery-observation.v1.schema.json",
  "title": "SDA Delivery Observation v1",
  "description": "Whether one sfx-command-delivery.v1 delivery emits its execution facts, and the host's opaque name for the delivery's stream.",
  "type": "object",
  "additionalProperties": false,
  "required": ["sample"],
  "properties": {
    "sample": { "type": "boolean" },
    "ref": { "type": "string", "pattern": "^[A-Za-z0-9._:/-]{1,256}$" }
  }
}
```

- `sample` says whether this delivery's facts are emitted.
- `ref` is optional and opaque: the host's own name for the delivery. The kernel:
  - echoes it on the two frames;
  - never interprets it or derives an identity from it;
  - never places it on an execution fact.

Design choices:
- **The member sits on the delivery, not the request.** Sampling is a property of the delivery, so it
  applies to every operation. Request members are checked against each operation's declared options.
- **The member is additive within v1**, as `trustedContext` was for the request. A kernel that
  predates it refuses an envelope carrying it with `DELIVERY_PROTOCOL_REJECTED`. So a host declares
  the member only against a kernel that admits it, and a mismatch fails closed.

### 3.2 Observation stream: frames

A sampled delivery's stream:

```text
observation-stream-opened.v1  {ref?}
<execution facts, in emission order>   execution-fact-envelope.v1, selected by the declared telemetry
observation-stream-closed.v1  {ref?, records, dropped}
```

Schema, `kernel/schemas/observation-stream-frame.v1.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://schemas.scenario-driven.dev/kernel/observation-stream-frame.v1.schema.json",
  "title": "SDA Observation Stream Frame v1",
  "description": "The two frames that bound one sampled delivery's records on the observation channel. The closing frame counts the records written between the frames and the records the full queue refused.",
  "oneOf": [
    {
      "type": "object",
      "additionalProperties": false,
      "required": ["observationType", "observedAt"],
      "properties": {
        "observationType": { "const": "observation-stream-opened.v1" },
        "ref": { "type": "string" },
        "observedAt": { "type": "string", "format": "date-time" }
      }
    },
    {
      "type": "object",
      "additionalProperties": false,
      "required": ["observationType", "observedAt", "records", "dropped"],
      "properties": {
        "observationType": { "const": "observation-stream-closed.v1" },
        "ref": { "type": "string" },
        "observedAt": { "type": "string", "format": "date-time" },
        "records": { "type": "integer", "minimum": 0 },
        "dropped": { "type": "integer", "minimum": 0 }
      }
    }
  ]
}
```

Frames are stream structure, not execution facts:
- Their schema is closed and carries no execution data, so the telemetry filter does not apply to
  them.
- A host does not ingest them as facts.

### 3.3 Transport binding

The stream travels on the kernel's existing observation channel. For process deliveries
(`--stdin-envelope` and `--resident-envelopes`):
- each record is one line on standard error, prefixed `SFX_OBSERVATION `, written by the channel's
  own writer from a bounded queue (S11);
- the delivery's result stays the only line on standard output, unchanged, and never waits for the
  observation channel.

The frames do not depend on the transport: another channel binding would carry the same records.

## 4. Rules

The rules are declared as language-neutral authority in
`kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json`, and each
runtime is bound to them. "Observation on" means the process was started with observation turned on
(`SIDEFX_OBSERVE=1` today).

| Rule | Statement |
| --- | --- |
| S1 decision | A delivery is sampled when its envelope carries `observation.sample: true`, or when it carries no `observation` member and observation is on. `sample: false` is never sampled. |
| S2 once, at admission | The decision is made once, when the delivery is admitted and before anything executes. It covers every execution root the delivery produces, including request-named nested children. A child never decides again. |
| S3 unsampled costs nothing | An unsampled delivery writes nothing to the observation channel. It resolves no telemetry authority and builds no record. |
| S4 observation changes no execution (A1) | Sampled and unsampled deliveries of the same envelope produce equal result lines: disposition, outcome, testimony and graph digests. Recording an observation never waits on the channel (S11). |
| S5 framing (A1) | A delivery whose envelope carries `observation.sample: true` places exactly one opening frame before its first record and one closing frame after its last, whatever its disposition and when it fails at begin or during execution. The closing frame is not ordered against the result line: a delivery's result never waits for its stream. |
| S6 count (A1) | On the closing frame, `records` is the number of records written between the two frames and `dropped` the number the full queue refused (S11). `records + dropped` is every record the delivery produced. |
| S7 incomplete stream (A1) | A fatal kernel exit, including a delivery timeout, ends the channel without a closing frame, and so does a process end whose drain deadline expires (S11). A stream without its closing frame is incomplete, and nothing in it establishes completion. |
| S8 compatibility | An envelope without the member behaves exactly as today: the same records and no frames. |
| S9 identity | The kernel stamps only what it holds, as the execution-fact envelope's `stamping` rule says. It never stamps `runId`, `recordedAt` or `eventId`, and `ref` appears only on frames. |
| S10 refusal | A malformed member is refused with `DELIVERY_PROTOCOL_REJECTED`, as any other malformed envelope is. Malformed means: not an object, an unknown member, `sample` not a boolean, or `ref` outside its pattern. |
| S11 asynchronous emission (A1) | Each kernel process has one bounded FIFO queue and one independent writer that drains it to the channel in order. Recording an observation appends to the queue and returns. A record the full queue cannot take is dropped and counted against its delivery; frames are always admitted. Execution, the result line and the next envelope never wait for the writer. At process end the writer drains for at most the drain deadline. |
| S12 bounds are host data (A1) | `queueEvents`, `queueBytes` and `drainDeadlineMs` are host configuration: an `observation` object in the kernel's runtime configuration (`sfx-database-memory-runtime.v1`). The defaults are the launcher's: 512 events, 1 MiB, 2000 ms. A member that is not an integer within its range (1–100000, 64–1073741824, 1–60000), or an unknown member, is refused `RUNTIME_CONFIGURATION_REJECTED`. |

## 5. Host binding

What a host does to sample runs. This is the host's own work; it is listed here so the contract can
be checked against a real use.

1. **Request sampling where a subscriber needs it.** A declared capability that composes a run's
   envelope declares `observation: {sample: true, ref: <run reference>}`. The decision is then
   declared data, not host code.
2. **Read the observation channel.** The records between `observation-stream-opened.v1` and
   `observation-stream-closed.v1` that carry the delivery's `ref` belong to that delivery.
3. **Treat the closing frame as the end of the stream**, and compare `records` with what was
   received. The closing frame can arrive after the result line. Never infer completion from the
   result line or from silence; `dropped > 0` is a capture gap to record.
4. **Ingest:** stamp `runId`, `recordedAt` and `eventId`, then publish, fan out and retain.
5. **Send everything else unsampled.** Use `sample: false`, or omit the member on a process with
   observation off. These deliveries need no channel reader.

A host then needs no observing process to sample a delivery, and pays nothing for observation on
deliveries nobody subscribes to.

## 6. Per-language implementation

The mechanic is the same in each language, and parity is measured per rule.

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Admit and validate the member (S10) | `CommandCarrier.Validate` | `command-carrier.mjs`. It already reads `deliveryMembers` from the contract; add the member's shape check | `command_carrier.py` |
| Decide at admission (S1, S2); gate the sink and the telemetry resolution (S3) | `KernelEntry.ExecuteKernelCommandInSessionAsync`; envelope deliveries in `RunKernelEntryAsync` | `entry.mjs`: `executeKernelCommand`, `executeResidentEnvelope` | `entry.py`: `_execute_kernel_command_in_session` |
| Frame and count (S5, S6), one-shot and resident | `KernelEntry` envelope path; `ResidentDelivery.ProcessAsync` | `entry.mjs`; `resident-delivery.mjs` | `entry.py`: `execute_kernel_command`, `run_resident_envelopes` |

A process delivery with observation off creates no observation writer today. An envelope that
requests sampling must still reach one. So the writer exists for every envelope delivery, and S1
decides whether it is used.

## 7. Contract and authority entries

New:
- `kernel/schemas/delivery-observation.v1.schema.json` and
  `kernel/schemas/observation-stream-frame.v1.schema.json` (section 3).
- `kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json`: rules
  S1–S10; producers csharp, node and python.
- `conformance/corpus/delivery-observation-sampling/vectors.v1.json`: the vectors of section 8.

Changed:
- `kernel/contracts/cli/cli-invocation-contract.v1.json`:
  - `deliveryMembers` gains `"observation"`;
  - new `deliveryObservationSchemaId` and `deliveryObservationSchema` beside `requestSchema`.
- `kernel/schemas/cli-invocation-contract.v1.schema.json`: admits the two new contract members.
- `kernel/contracts/cli/cli-application-binding.v1.json`: re-mint the contract digest.
- `conformance/corpus/kernel/cli-invocation-contract.v1.json`: carries the same member.

## 8. Conformance evidence

Shared vectors, each run in csharp, node and python:

| # | Envelope and process | Expected |
| --- | --- | --- |
| V1 | No member; observation off | No records and no frames (today) |
| V2 | No member; observation on | Today's record sequence; no frames |
| V3 | `sample: true`; observation off | Opened, then records, then closed; `records` exact; `ref` echoed |
| V4 | `sample: false`; observation on | Nothing written; telemetry authority resolved 0 times |
| V5 | `sample: true`; fails at begin | Opened, then closed with `records: 0`, both before the failure line |
| V6 | `sample: true`; fails during execution | The failure facts inside the frames |
| V7 | `sample: true`; request-named nested child | The child's facts inside the parent's single pair of frames |
| V8 | One envelope, sampled and unsampled | Equal result lines (S4) |
| V9 | Each malformed member of S10 | `DELIVERY_PROTOCOL_REJECTED` |
| V10 | Resident: sampled, unsampled, sampled on one process | Frames only around the two sampled deliveries; counts exact |
| V11 | `sample: true`; fatal exit during the delivery | No closing frame |

Beyond the vectors:
- the three suites are green in the `SDA native conformance` workflow;
- live acceptance on the installed csharp kernel: a resident process with observation off serves a
  sampled envelope with exact frames, and an unsampled one with nothing on the channel.

## 9. Non-goals

- **Observation profiles and subscriptions:** resolution, signals, overlays and predicates (O5 in
  the protocol-layer plan, §13). They select within a sampled delivery; this request supplies the
  per-delivery switch they need.
- **Selection by rate or chance, and selection after the outcome.** Both belong to the host.
- **Any run identity in the kernel**, or `ref` on execution facts.
- **Concurrent deliveries in one process.** The resident contract serves one envelope at a time, and
  framing relies on it.
- **The CLI argv path** (`--trace`, `--observation-altitude` and the launcher), which is unchanged.
- **The host's binding work** (section 5).

## 10. Exit criteria

- [x] Rules S1–S10 ratified, in particular S8 (no frames without the member) and S3 (an unsampled
      delivery resolves no telemetry authority).
- [x] Contract, schemas, semantic authority and corpus admitted; contract digest re-minted.
- [ ] V1–V11 pass in all three languages (local: yes, section 11); CI green.
- [ ] csharp kernel installed from the admitting revision; live acceptance recorded here.

## 11. Implementation record

**What landed.**

| Artifact | Path |
| --- | --- |
| Member schema | `kernel/schemas/delivery-observation.v1.schema.json` |
| Frame schema | `kernel/schemas/observation-stream-frame.v1.schema.json` |
| Rules | `kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json`. S7 states which exits leave the stream open: a delivery timeout, and in resident delivery any condition after which the process does not serve the next envelope. A one-shot delivery that writes its own failure line closes first. |
| Contract | `cli-invocation-contract.v1.json` admits `observation` in `deliveryMembers` and carries `deliveryObservationSchemaId` and `deliveryObservationSchema`; its schema admits both members. The binding digest in `cli-application-binding.v1.json` is re-minted; it had been stale since `48d7a57`. |
| Vectors | `conformance/corpus/delivery-observation-sampling/vectors.v1.json`: 18 admission vectors (S1, S9, S10) and 11 delivery vectors (V1–V8, V10, V11). The CLI contract corpus gains one admitted and two refused envelopes. |
| csharp | `DeliveryObservation.cs`; `ResidentDelivery`, `KernelEntry` and `CommandCarrier.Validate`. The resident executor delegate receives the delivery's observation. |
| node | `delivery-observation.mjs`; `resident-delivery.mjs`, `entry.mjs`, `command-carrier.mjs`. Validation checks the member against the contract's own `deliveryObservationSchema` (`admitCliDeliveryObservation`), as it does the request. |
| python | `delivery_observation.py`; `entry.py` (`run_resident_envelopes`, the one-shot path) and `command_carrier.py`. |

The telemetry resolution moved into one helper per language, gated by the delivery's sink and
decision instead of the process environment: node `readObservationTelemetry`, python
`_read_observation_telemetry`, csharp in place. Node's resident executor takes it as an injectable
`readTelemetry`, in the style of `readAuthority`, so S3 can be counted.

**Local evidence (2026-11-01).**

| Suite | Result |
| --- | --- |
| csharp: `DeliveryObservationConformanceTests` (5) | Pass. Covers the admission and validation vectors, all delivery vectors, S3 against the real carrier, and the one-shot path through `RunKernelEntryAsync`. The S3 test's counterfactual (no member, process default on) fails as expected. |
| csharp: full suite | 621 passed, 14 failed, 19 skipped. The 14 failures are the existing `WindowsLauncher*` tests. |
| node: `delivery-observation.conformance.test.mjs` (5) | Pass. Frames are validated with Ajv against the frame schema, and the native admission check is pinned to the member schema. |
| node: CI lists | 138 of 138 pass, and 558 pass with 1 skipped. `resident-envelopes.conformance.test.mjs` was not in the CI list; it is now. |
| python: `test_delivery_observation.py` | Pass: 50 cases, including S3 and the one-shot path with seams replaced. |
| python: full suite | 1048 passed, 19 failed, 1 skipped. All 19 failures are `test_windows_launcher.py`: `sfx-utf8.cmd` is not on this machine's PATH. |

**Recorded limits.**

- **V7** (nested child inside one frame pair) holds by construction. A delivery has one sink, and
  the request-named nested invocation observes through `carrier.OnObservation`
  (`RequestNamedCapabilityInvocationProvider.cs:80`, `:131`, `:150`). The vector pins it at the
  framing layer, not through a real nested graph.
- **V8** (equal result lines) is pinned at the delivery layer with a stub executor. A real carrier
  run needs a fixture that serves the telemetry authority.
- **The node one-shot path has no end-to-end test.** Its first failure point after admission is the
  boot credential release, so a test would reach the host vault. The C# and Python one-shot tests
  stand for the mechanic.
- **A delivery without the member keeps the process sink.** An explicitly sampled delivery always
  writes the declared `SFX_OBSERVATION` JSON binding. A delivery without the member keeps the
  process sink, which in node and python without `--json` renders human lines, while C# writes
  JSON. This divergence predates this request; S8 keeps it unchanged.

**SDA's retained contract (corrected 2026-11-01).** The node kernel reads the CLI contract from the
estate's retained AUTHORITY `sda-kernel-cli-invocation-contract.v1` (semantic object 205376,
definition 217008). That authority is SDA's own contract, so republishing it is SDA's work, not the
estate's or the host's; this record first listed it wrongly as an estate follow-up.

- **The retained copy is stale.** Its selected definition retains
  `sha256:bd6d20fe667c67d66d49600b27fd80afc68ce6d64513783a2500bd6addca5f51`, the contract as of
  `c49236a`. A live node kernel has resolved a stale contract since `48d7a57`, not only since this
  request.
- **The fix is authored in sfx-embody.** The migration pair
  `sql/migrations/redeclare-kernel-cli-invocation-contract.{sql,commit.sql}` retains the exact blob
  of this contract at `aa32214` (`sha256:4782062f…`, 10,140 bytes) and re-declares the authority
  through `model.put_semantic_definition`. It verifies the selected bytes inside the transaction.
- **Applying it is not done.** It goes through the estate's mandatory flight process, unless the
  owner tells the agent to take the wheel. Until then, a live node kernel refuses an envelope that
  carries the member (`DELIVERY_PROTOCOL_REJECTED`). csharp and python admit the member from code.
- **Superseded (2026-11-03).** `redeclare-kernel-cli-invocation-contract-admission.{sql,commit.sql}`
  re-declares the contract at `5c3a066`, which keeps the observation member and adds the declared
  admission, telemetry read, transport ground and envelope id (`docs/request-frontdoor-only-host.md`
  section 5). Only that pair is to fly: this older pair re-declares the older bytes, so flying it
  after the new one would revert the contract.

**Follow-ups outside SDA.**
- **Host.** The binding steps of section 5. The declared capability that composes a run's envelope
  declares `observation: {sample: true, ref}`.

## 12. Amendment A1: asynchronous emission (admitted 2026-11-01)

**Defect.** In all three kernels, emitting an observation is synchronous. Each record is filtered,
serialized and written to the channel on the executing thread, and execution continues only after
the write returns:

- csharp: `KernelEntry.cs:750`, the channel writer the delivery's sink calls;
- node: `entry.mjs:506`;
- python: the `channel` writer in `entry.py`.

S5's clause "the closing frame is written before the delivery's result" wrote that coupling into the
contract. Two consequences:

- A slow or stalled channel reader fills the pipe and stops execution. Observation then changes
  execution, which S4 and the protocol layer's Observation-Projection law forbid.
- A delivery's result waits on its observation stream.

SDA already settled this rule for the launcher's leg (`request-asynchronous-launcher-observation-delivery.md`,
finding `LAUNCHER_OBSERVATION_DELIVERY_BLOCKS_PIPE_DRAIN`): "Observation delivery must run
independently of capability execution and output collection." The producer is held to the same rule.

**Amended and added rules.** S1–S3, S8–S10 are unchanged.

| Rule | Statement |
| --- | --- |
| S4 observation changes no execution | Sampled and unsampled deliveries of the same envelope produce equal result lines: disposition, outcome, testimony and graph digests. Recording an observation never waits on the channel (S11). |
| S5 framing | A delivery whose envelope carries `observation.sample: true` places exactly one opening frame before its first record and one closing frame after its last, whatever its disposition and when it fails at begin or during execution. The closing frame is not ordered against the result line: a delivery's result never waits for its stream. |
| S6 count | On the closing frame, `records` is the number of records written between the two frames and `dropped` the number the full queue refused (S11). `records + dropped` is every record the delivery produced. |
| S7 incomplete stream | A fatal kernel exit, including a delivery timeout, ends the channel without a closing frame, and so does a process end whose drain deadline expires (S11). A stream without its closing frame is incomplete, and nothing in it establishes completion. |
| S11 asynchronous emission | Each kernel process has one bounded FIFO queue and one independent writer that drains it to the channel in order. Recording an observation appends to the queue and returns. A record the full queue cannot take is dropped and counted against its delivery; frames are always admitted. Execution, the result line and the next envelope never wait for the writer. At process end the writer drains for at most the drain deadline. |
| S12 bounds are host data | `queueEvents`, `queueBytes` and `drainDeadlineMs` are host configuration: an `observation` object in the kernel's runtime configuration (`sfx-database-memory-runtime.v1`). The defaults are the launcher's: 512 events, 1 MiB, 2000 ms. |

**Contract changes.**

- The closing frame gains a required `dropped` (integer, minimum 0) in
  `observation-stream-frame.v1.schema.json`. No host binds the frame schema yet, so v1 is amended
  in place and the amendment is recorded here, rather than minting v2.
- The runtime configuration gains the optional `observation` bounds object (S12).
- Host binding (section 5) step 3 becomes: the closing frame can arrive after the result line. The
  stream is complete at the closing frame; `dropped > 0` is a capture gap the host records.

**Per-language mechanics.** The queue's head may run the declared filter and serialize the record
(bounded CPU, needed for `queueBytes`); only the channel write leaves the executing thread.

| Language | Writer |
| --- | --- |
| csharp | a bounded queue drained by one background task writing to standard error |
| node | a bounded array queue drained through a non-blocking writer on file descriptor 2, so the event loop never blocks (`process.stderr` writes to a pipe synchronously on Linux) |
| python | a bounded `queue.Queue` drained by one daemon thread |

**Conformance (added vectors).**

- A stalled channel: deliveries complete and their result lines are written while the writer
  cannot write.
- Overflow: a delivery that produces more records than the queue holds while the channel is stalled
  closes with exact `records` and `dropped`.
- Order: frames and records keep their order across consecutive deliveries.
- Drain deadline: a process end with a stalled channel exits within the deadline without a closing
  frame.

**Implementation record (2026-11-01).**

| Language | Channel | Writer | Entry |
| --- | --- | --- | --- |
| csharp | `ObservationChannel.cs`: an unbounded `System.Threading.Channels` queue with counted bounds; implements `IObservationChannel` (`Record` returns false when refused, `Frame` always admits) | one background task writing to standard error | `KernelEntry` creates one channel per process. It drains at process end, and before a direct command's own diagnostics. |
| node | `observation-channel.mjs`: an array queue with counted bounds | `descriptorWriter(2)`: `fs.write` on the libuv threadpool when standard error is not a terminal | `runKernelEntry` drains at process end. A deadline that expires calls `onUndrained`, and the process ends with `process.exit`. |
| python | `observation_channel.py`: a deque under one condition | one daemon thread; `os.write(2, …)` when standard error is not a terminal, so no text-stream lock is held | `run_kernel_entry` drains at process end. |

- `DeliveryObservation` counts `records` and `dropped` from the channel's answer and queues the
  closing frame. The resident loops and the one-shot paths no longer write anything to the channel
  themselves.
- The bounds come from the runtime configuration's `observation` object in all three readers (S12).
- Every queued line counts against the bounds until it has been written, so drops are deterministic
  under a stalled reader.

Local evidence:

| Suite | Result |
| --- | --- |
| csharp: `DeliveryObservationConformanceTests` (7) | Pass. Adds the four channel vectors with a writer that blocks until released, and the bounds parsing. A synchronous write would hang behind the gate and fail the bounded wait. |
| csharp: full suite | 623 passed, 14 failed, 19 skipped. The 14 failures are the existing `WindowsLauncher*` tests. |
| node: `delivery-observation.conformance.test.mjs` (7) | Pass. |
| node: CI lists | 140 of 140 pass, and 558 pass with 1 skipped. |
| python: `test_delivery_observation.py` (55) | Pass. |
| python: full suite | 1053 passed, 19 failed, 1 skipped. All 19 failures are the existing `test_windows_launcher.py` cases. |

One run that overlapped the full C# suite also failed one `test_kernel_bootstrap_entry.py` case. It
did not reproduce alone (30 of 30) or in three parallel runs (30 of 30 each), and the file's timing
matches the pre-amendment commit (42 s before, 36 s after).
