# Runtime-facts conformance corpus

TARGET conformance vectors for the runtime-facts request
(`sfx-embody/docs/request-sda-estate-observability-runtime-facts.md`, R1-R8,
section 5(b) acceptance list). The vectors are language-neutral: each language
producer (C#, Node, Python, then every projected language) and the admitting
host (sda-api) reads them verbatim and must satisfy them. They are the
specification; they are not per-language copies and no suite may fork or edit
them to fit an implementation.

This tree authors fixtures only. No runtime behaviour lives here.

## Vectors

| File | Request fixture | Requirement | Proves |
| --- | --- | --- | --- |
| `concurrency.v1.json` | concurrency | R2, G1 | Two concurrent invocations of one capability are two `(runId, rootExecutionId)` instances, counted once each, never merged by capability identity, each individually inspectable while live. |
| `nested-call.v1.json` | nested call | R2, G2 | A child root `nested:<invokingCellExecutionId>` plus real flat parent facts (`parentRootExecutionId`, `invokingCellId`, `invokingCellExecutionId`); the child graph is retained side by side; partial parent facts stay a provenance gap with no synthesized edge. |
| `two-ingress-surfaces.v1.json` | two ingress surfaces | R3, G2 | Fresh independent calls from two captured surfaces retain their `execution-ingress.v1` members flat on the admission payload; classification is authored from the capture (the same surface classifies differently for different captures); caller-supplied labels never surface as authoritative; UNKNOWN is never upgraded to root-kind proof. |
| `same-session-independent-roots.v1.json` | same-session independent roots | R4, G3 | Captured `correlationRef` facts with each instance's own root; two same-session roots group without a derived causal edge; a captured interaction emits an interaction fact and a local action emits nothing. |
| `duplicate-and-reordered-facts.v1.json` | duplicate and reordered facts | R1, R6 | Equal `eventId` with identical content is one fact; divergent content is withheld and surfaced as a conflict (never merged/renumbered/overwritten); retained order follows availability `max(occurredAt, recordedAt)`, never `occurredAt`. |
| `late-return.v1.json` | late return | R6, G5 | A return recorded after it occurred is invisible at earlier retained instants; it appears only from its availability instant, orders by availability, and a resume read returns it once with explicit coverage. |
| `missing-return.v1.json` | missing return | R8, G8 | No declared result captured and process exit emit no return and no failure fact; the instance renders as the explicit `OUTCOME_UNCONFIRMED` state; exit and idle time are not outcomes. |
| `disconnection.v1.json` | disconnection | R8, G8 | A reader disconnecting emits no fact and changes nothing; a capture path disconnecting before outcome evidence emits a gap fact and the explicit `CAPTURE_UNAVAILABLE` state, never FAILED/RETURNED/inactivity. |
| `capture-gap.v1.json` | capture gap | R6, G5 | Retention eviction returns the declared page gap `{requestedAfter, oldestCursor, reason, evictedCount}` with `retainedFrom`/`evictedCount`/`partial`; a stale cursor is an explicit `ESTATE_CURSOR_GAP`; a known producer shortfall is a gap fact, never silence. |
| `reconciled-unknown-response.v1.json` | reconciled unknown response | R5, G4 | One execution, not two: the request key maps to its `admissionRef`, reconciliation reads the one admitted instance, a same-key retry replays with `replayed=true`, a divergent same-key retry refuses `IDEMPOTENCY_KEY_CONFLICT`, and nothing resubmits automatically. |
| `inspection-only-session.v1.json` | inspection-only session | R7, G7 | Nine declared reads (including the compile-only graph read) emit zero admissions; one explicit command emits exactly one. |

`execution-fact-kinds.v1.json` is the one shared record-type-to-kind mapping
consumed by producers and host; see "Mapping status" below.

## Vector shape

Every file is one vector with:

- `conformanceType`, `corpusId`, `status` (`TARGET`), `vectorId`,
  `requirementRef`, `purpose`, `authority` - the identity and the cited
  authority (kernel envelope, kind mapping, interface authority, estate
  contracts, request document);
- `inputs` - what the suite must drive the producer with (invocations, nested
  invocations, ingress captures, correlation refs, timelines, reads);
- `expected` - `facts` (retained/emitted facts with their members and kinds)
  and `outcomes` (instance states, counts, coverage, gap objects, diagnostics,
  conflicts);
- `open` - everything in this vector not yet pinned by evidence. An open item
  is a fact about the corpus, not a grant: no suite may close one by guessing,
  and a mapping gap is recorded as a finding per the mapping's own rule.

## Consumption contract (per-language suites)

1. **Read verbatim.** Suites locate vectors by repo-root-relative path under
   `conformance/corpus/runtime-facts/` (the same pattern as the other corpora,
   e.g. `languages/csharp/tests/ScenarioKernel.ConformanceTests/`), parse the
   JSON, and select vectors by `vectorId`. No suite edits, annotates or forks a
   vector.
2. **Drive.** Perform the `inputs` against the language's own producer (and the
   host lane it admits through): explicit invocations, nested invocations with
   the given invoking identities, ingress capture attachment, correlation
   references, timelines with the given `occurredAt`/`recordedAt`, and the
   declared reads.
3. **Read through declared surfaces.** Assert on what the declared surfaces
   return: retained run events (with the declared cursor/`after` semantics,
   `retainedFrom`/`evictedCount`/`partial`), the run resource, the run graph
   projection by root execution, and the estate activity result
   (`estate-activity-result.v1`: states, counts, coverage, diagnostics,
   conflict handling, `asOf`).
4. **Assert.** Every expected fact's kind follows
   `execution-fact-kinds.v1.json`; every expected member in the envelope's
   vocabulary is checked; expected outcomes are checked at the estate-read
   layer. A fact whose record type is not mapped is a mapping gap: record the
   finding, never guess a kind.
5. **Substitutions.** `{symbol}` members are suite-bound, not literals: `{run:x}`
   is the host-assigned run identity for the run the vector labels `x`;
   `{authorityRevision}`, `{*Digest}`, `{*EventKind}`, `{*RecordType}`,
   `{admissionReceipt}` and the read/command names are bound by the suite to
   real values. Substitutions assert identity, presence and stability, never
   specific bytes.
6. **Parity report.** One row per mechanic x language; a vector passes only when
   its expected facts and outcomes hold. Before a mechanic is admitted, a suite
   may run its vectors in reporting mode and record the finding; it may not
   weaken the vector.
7. **TARGET.** These vectors are the specification until the mechanics are
   admitted and evidence replaces TARGET with byte-pinned fixtures. Never
   invent final bytes, digests or shapes the authorities do not pin; extend the
   vector's `open` only through a declared change.

## Fact reading conventions

- Host lane fields: `eventId` (declared urn form
  `urn:sda-api:run-event:<runId>:<cursor>`), `cursor` (monotonic >= 1, `after`
  exclusive), `laneKind` (the lane event's own kind: `run.admitted`,
  `run.started`, `run.exited`, `graph.captured`, or the observation record's
  type), `payloadKind` (the execution-fact kind per the shared mapping, i.e.
  the lane lifecycle mapping or the payload's `kind` member beside the record's
  `observationType`/`testimonyType`).
- Envelope members ride flat on expected facts: `runId`, `rootExecutionId`,
  `admissionRef`, `authorityRevision`, `correlationRef`, `parentRootExecutionId`,
  `invokingCellId`, `invokingCellExecutionId`, `occurredAt`, `recordedAt`.
  The `execution-ingress.v1` capture members (`surface`, `receiptRef`,
  `authenticatedClientRef`, `classification`, `classificationBasis`,
  `callerSuppliedLabel`) ride flat as top-level scalars on the admission
  payload - the landed host-lane placement (`services/sda-api/src/supervisor.ts`;
  `interfaces/sda-api/sda-api-v1.authority.json` executionFacts doctrine), which
  the two-ingress-surfaces vector asserts; there is no nested `capture` block on
  the lane. Availability is `max(occurredAt, recordedAt)`.
- `recordType` names the record's own type identity where one exists
  (`observationType` or `testimonyType`); host lifecycle events have none.
- Identity conventions reused from declared authority:
  `execution:<graphId>` for a run's default root,
  `nested:<invokingCellExecutionId>` for a request-named child, and
  cellExecutionId composed as `<rootExecutionId>:<cellId>:<ordinal>` (the
  convention of `nested-invocation.v1.json`). Scenario literals (surface names,
  receipt refs, client refs, correlation refs, request keys, failure codes,
  basis wording) are vector data, not declared vocabularies.

## Mapping status

`execution-fact-kinds.v1.json` maps lane lifecycle events and observation
record types to the envelope's kind vocabulary. This corpus extended its
`recordTypes` on 2026-10-14 with two evidence-backed entries:

- `edge-execution-testimony.v1` -> `testimony`, grounded in the declared
  `kernel/schemas/edge-execution-testimony.schema.json` and its emission beside
  cell testimony on the observation channel.
- `execution-failure-testimony.v1` -> `failure`, grounded in the kernel's
  declared failure testimony observation (observationType const, disposition
  `failed`, `failureCode`/`failureMessage`) admitted at every altitude.

The mapping still has no evidence-backed record type for the kinds `return`,
`correlation`, `interaction` and `gap`. Vectors that need those facts carry
suite-bound carrier symbols and assert the kind and members, never an invented
record type. Candidates deliberately not added: `command-timing.v1` (a timing
record, no established fact kind), `model-response-shape.v1` and
`provider-exchange-shape.v1` (declared evidence record kinds, separated from the
lane by interfaces/sda-api), and `scenario-execution-observation.v1/.v2`
(consumer emulation observations, not established as run-lane execution facts).

## Open points

The vectors carry per-fixture `open` members. Consolidated, these are the
unpinned areas:

- **Identity bytes**: the host-assigned `runId` form; the producer-side
  `admissionRef` form (lane eventId vs a separate receipt identity);
  `admissionReceipt`; authority revisions; graph digests; read/command
  spellings. Symbolic in the vectors; assert presence, identity and stability.
- **Mapping gaps**: `interaction` and `gap` still have no evidence-backed
  record types; `correlation` now maps `execution-correlation-capture.v1`, the
  process-ingress admission maps `execution-ingress-capture.v1`, and `return`
  maps `execution-outcome-returned.v1`. No declared interaction evidence shape.
  The remaining gaps are the next mapping/design units, not guesswork targets.
- **Member placement**: the host-lane placement is landed and pinned - the six
  `execution-ingress.v1` members ride flat as top-level scalars on the
  `run.admitted` admission payload (no nested `capture`; `services/sda-api/src/supervisor.ts`,
  `interfaces/sda-api/sda-api-v1.authority.json` executionFacts doctrine, host
  suite), and `two-ingress-surfaces.v1.json` asserts it. Landed: the estate
  observation-telemetry allowlist admits all eleven new members (five envelope
  + six flat ingress; read-back 58 fields; installed by
  `extend-observation-telemetry-execution-fact-envelope{,.commit}.sql`,
  verification run `995241ef-e189-49a2-bc2d-683c1b861dca`). Still open: the
  producer-side capture members (no language producer carries them yet); where
  lifecycle states and
  `counts` members sit inside `estate-activity-result.v1` (its schema leaves
  `instances`/`counts` unconstrained); `asOf` is described but not
  schema-declared.
- **State semantics**: ACTIVE vs OUTCOME_UNCONFIRMED for an instance with no
  outcome evidence mid-interval; the mapping from a known capture gap to
  `CAPTURE_UNAVAILABLE`; how the host's transport terminal state (`completed`
  on exit) reconciles with the estate law that a missing return establishes
  nothing. The vectors assert the non-terminal exclusion at minimum.
- **Dedup arithmetic**: whether a re-delivered duplicate consumes a cursor or
  is deduped before cursoring; the canonical comparison form for "divergent
  content"; conflict diagnostic shape.
- **Per-language assurance content**: R3 capture mechanics and R7 read-path
  no-execution assurance declarations are registry/parity content, not pinned
  by this corpus.
