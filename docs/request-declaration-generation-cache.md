# Request — resolve capability declarations once per declared generation

Cross-language request: a resident kernel resolves each capability's declared authority once per
declared generation instead of once per envelope. The service-level agreement in section 3 sets
out what the kernel commits to and how each commitment is measured.
Date: 2026-10-31. Status: proposed. The route is approved: the cache belongs to the resolver, not
the resident session. The SLO targets in section 3.4 await ratification. No code or database
changes yet.
Owners: SDA language maintainers (csharp is the live kernel; node and python complete parity); the
estate (E1, E2); the host (H1, H2).
Source citations are at SDA revision `a978472`.

## 1. Evidence

**What prompted this.** This is the sfx-api host report of 2026-10-31. It is not yet in rows. A
warm resident request takes about 3.9 s:

- about 1.0 s passes before the kernel's first step and is unexplained;
- about 1.8 s goes on re-reading the definitions of the 5 capabilities the request involves;
- about 0.7 s goes on two SQL reads through host providers, each opening the vault and a new
  connection;
- about 1.1 s goes on running the steps.

**What the source shows.** Every envelope re-reads every definition it touches:

- The carrier context is created per invocation, and its `Declarations` map starts empty
  (`InvocationBoot.cs:291`, `DeclaredOperationCarrier.cs:15`). Node (`invocation-boot.mjs:229`,
  `command-carrier.mjs:405`) and Python (`invocation_boot.py:630`,
  `declared_operation_carrier.py:48`) scope theirs the same way.
- Definitions are resolved at:
  - the invoked capability (`InvocationBoot.cs:98`);
  - the command's reader (`CommandCarrier.cs:399`);
  - each nested capability (`DeclaredOperationCarrier.cs:124`);
  - the observation reader (`InvocationBoot.cs:354`);
  - the request-named nested invocation, which builds its own carrier.
- Each resolution makes two to four declared reads and parses the graph source
  (`AuthorityRead.cs:53-83`). The reads are `capability-authority`, `capability-closure`, an
  optional `scenario-resolver-map`, and `mechanic-definitions`, which is shared after the first.

**What the kernel's evidence cannot show yet.** Only the invoked capability's reads are timed
(`InvocationBoot.cs:95-100`, `timings.queries`). Nested resolutions pass no timings
(`DeclaredOperationCarrier.cs:124`), so the kernel's own evidence cannot split the reported 1.8 s.

**A declared generation already exists.** The resident session reuses its ground authority while
the declared `reuse-generation` read returns an unchanged `reuse_key`
(`DatabaseResidentSession.cs:115-134`, `:187-203`; node `resident-read-session.mjs:52-57`; python
`resident_session.py:70-83`).

- The key is the newest `model.semantic_object_definition` key joined with the newest
  `sys.objects.modify_date` over the declared schemas
  (`request-resident-kernel-delivery.md:129-138`).
- The read was measured at 17.5 ms. It was "stable on reads, shifts on definition mint" (`:209`).

**Why that generation is not enough on its own.** The estate states the invariant: the digest
trio does not change on in-place `INSERT`/`UPDATE`, so a cache needs a row-generation key bumped
by every authoring write (sfx-embody `docs/performance-optimization.md:177-183`).

- The existing key is shown to move when a definition is minted. It is not shown to move when an
  installed writer updates rows in place.
- This is why the kernel introduced no process cache (`InvocationBoot.cs:392-394`).
- It is why this request keys on a separate generation that the estate declares and proves (E1).

Classification under ADR-0019:

- the generation is declared estate data (1);
- caching by it is resolver (0) work;
- the new evidence block changes the envelope, so it owes three-language conformance.

No capability, provider, engine or SQL identity enters runtime code.

## 2. Declared change

| Member | Value |
| --- | --- |
| Owner | The resolver in each language. Memory only, for the life of the process; no SQL, session, provider or filesystem concept. |
| Key | The generation and pin are shared by every entry. Each entry is keyed by a selection: the declaration generation, the envelope's snapshot pin (`snapshotId`, `projectionDigest`), the canonical selection and the read options. |
| Selection | Stable JSON of the selection, with members sorted, so an equal selection hits whatever its member order (C# keys by raw `ToJsonString` today, `DeclaredOperationCarrier.cs:121`). The read options (`documents`, `resolution`, `retainObjects`) are part of the key, as node's are today (`command-carrier.mjs:407-408`). Once resolved, a bundle is also entered under its resolved selection, including its `scenarioId`, as node does today (`:417-419`). |
| Generation source (interim) | The existing `reuse-generation` read returns one more column, `declaration_generation`. No new read id. At KV-001 step 1 the source moves to the host provider's result envelope, and the cache does not change. |
| No generation, no cache | One-shot delivery, a fixture source, or a statement without the column: every resolution reads, as today. |
| One generation at a time | A changed generation or pin drops every entry before the envelope resolves anything. |
| Scope | Every `AuthorityRead` resolution listed in section 1, the mechanic definitions they share, and the execution delivery read. |
| Served value | Entries are never mutated. A hit serves a copy, so a caller's change cannot reach the cache (conformance case 6). Today node copies on a hit (`invocation-boot.mjs:233`) and python returns the stored bundle itself (`declared_operation_carrier.py:111`). |
| Evidence | A new `outcome.evidence.declarations` block on every delivery: `generationDigest` (sha256 of the stable generation, or null), `generationReused` (true, false or null), `resolved`, `reused`, `read` (counts, with `resolved = reused + read`) and `resolveMilliseconds`. `generationReused` says the generation held. `read` counts the selections resolved for the first time under the current generation and pin. A warm generation does not imply warm selections. |
| Unchanged | One pin per envelope. Every performed read keeps its `DATABASE_AUTHORITY_NOT_COHERENT` check. Reader identity, outcomes, testimony and digests stay the same. |

## 3. Service-level agreement

### 3.1 Parties and boundary

- **Provider:** the SDA kernel in resident delivery (`--resident-envelopes`) — C#, Node and
  Python.
- **Consumers:** the host (sfx-api, the circuit host) and the estate.
- **Kernel window:** from the kernel beginning an envelope to writing that envelope's result
  line.
  - **Kernel-owned** time within the window: delivery boot, definition resolution, compile,
    scheduling, pure mechanics and result assembly.
  - **Host-owned** time within the window: host provider operations (SQL, vault, HTTP, model
    inference).
  - **Carried as debt:** session setup (`timings.processSetup`). It is host-family data access
    (ADR-0016) that sits inside the kernel until KV-001 removes it. It has its own objective
    (SLO-7) and leaves this agreement when it moves.
- **Outside the window (host):** HTTP admission, waiting for a free kernel, transport, retries and
  persisting evidence.
  - The host's end-to-end SLA combines these with the kernel's objectives.
  - The estate's proposed end-to-end targets are the budget the kernel must fit inside: a
    deterministic estate read at p50 100–500 ms and p95 under 1 s, and SideFX's own overhead at
    300–500 ms median excluding provider work (sfx-embody `docs/SideFX response-time
    targets.md:23`, `:60`).

### 3.2 Populations

| Population | Rule (from the envelope's own evidence) |
| --- | --- |
| Warm | `readSession.connections == 0` (not the session's first envelope), `declarations.generationReused == true` and `declarations.read == 0`. Every selection was already resolved under this generation. |
| New selection | `declarations.generationReused == true` and `declarations.read > 0`. The generation held, but the envelope needed a selection this process had not resolved under it. |
| Refresh | `declarations.generationReused == false` (the generation changed, or this is the first envelope on the process) |
| Uncached | `declarations.generationDigest == null` |

A failure the capability declares (a disposition) counts as a served envelope. Kernel failures are
SLI-8.

Populations are assigned from each envelope's evidence, not from its position in a sample. A
worker pool, a worker restart or a first-time selection only moves an envelope into another
population. SLI-9 reports the split. The cache lives in each worker's memory, so how often workers
start determines how much of the traffic is warm. That process model belongs to the host. This
agreement only makes it visible.

### 3.3 Indicators

| ID | Indicator | Definition | Source |
| --- | --- | --- | --- |
| SLI-1 | Kernel envelope overhead | `processTotal` minus host provider time. Host provider time is the sum of `durationMilliseconds` over cells whose provider profile is classified `effect` in the registry that resolved it, built-in or host authority. Cells whose profile invokes a capability are excluded and their children counted instead; those profiles are listed in `conformance/corpus/request-named-capability-invocation/identities.v1.json`. | `evidence.timings.processTotal`; cell testimony `durationMilliseconds` and `providerProfileId`; registry `effectClassification` |
| SLI-2 | Definition resolution time | `declarations.resolveMilliseconds` | new (section 2) |
| SLI-3 | Definition reads | `declarations.read` | new (section 2) |
| SLI-4 | Freshness | For each installed writer: an envelope begun after the writer's commit resolves the written definition | estate acceptance (E1) |
| SLI-5 | Equivalence | Cached and uncached delivery of the same envelope produce equal disposition, outcome, cell and edge testimony, and equal `canonicalGraphDigest`, `realizedGraphDigest` and `observedPathDigest` | conformance; live pair |
| SLI-6 | Unaccounted overhead | `unaccountedOverheadMilliseconds` of the timing reading | existing oracle `conformance/timing-coherence/timing-coherence.mjs:151-195`; declared `read-invocation-timing` |
| SLI-7 | Session setup | `evidence.timings.processSetup` | existing (`ResidentDelivery.cs:131-133`) |
| SLI-8 | Kernel failure | An envelope whose result line is a kernel failure record, or whose kernel process ends without writing one | result line; host observation |
| SLI-9 | Warm share | The share of sampled envelopes in each population of section 3.2. Reported, with no objective: the host's process model drives it | the populations of section 3.2 |

### 3.4 Objectives (proposed — ratify)

| ID | Objective | Population | Target | Error budget | Basis | Met by this request |
| --- | --- | --- | --- | --- | --- | --- |
| SLO-1 | SLI-1 | warm | p50 ≤ 200 ms, p95 ≤ 400 ms | the percentile | Fits inside the estate's 300–500 ms SideFX overhead budget and leaves the host a share | No. The unexplained ~1.0 s must be attributed and removed first; this request makes it measurable |
| SLO-2a | No selection already resolved under the same generation and pin is read again | every resolution | 100% | 0 | Reported ~1.8 s re-read. Proved in CI by an independent read counter (section 5). Proved live by the protocol: the same workload repeated on a worker under an unchanged generation must read 0 after its first envelope | Yes |
| SLO-2b | SLI-2 p95 ≤ 25 ms | warm | p95 | the percentile | Same | Yes |
| SLO-3 | SLI-2 p95 ≤ 1.10 × the uncached baseline on the same pin | refresh and new selection | p95 | the percentile | The cache must not slow a cold resolution | Yes |
| SLO-4 | SLI-4 | every installed writer | 100% | 0 | A stale definition is a wrong answer, not a slow one | Yes, with E1 |
| SLO-5 | SLI-5 | every envelope | 100% | 0 | The resident-delivery parity obligation (`request-resident-kernel-delivery.md:139-142`) | Yes |
| SLO-6 | \|SLI-6\| ≤ 5 ms | every sampled envelope | 100% | 0 | The existing acceptance noise (`TIMING_NOISE_MILLISECONDS`) | Existing |
| SLO-7 | SLI-7 p95 ≤ 300 ms | warm | p95 | the percentile | Inherited exit criterion (`request-resident-kernel-delivery.md:173-177`) | Unchanged; leaves with KV-001 |
| SLO-8 | SLI-8 = 0 | 200-envelope sample, per language, per workload | 0 failures | 0 | Staging C# measured 1 in 40 (sfx-embody `docs/request-sda-resident-session-impersonation.md:51-55`) | Unchanged; KV-001 |

### 3.5 Measurement protocol

- **Where:** the staging API host on resident delivery, once per kernel (C# by default;
  `--target node`, `--target python`).
- **Workloads:**
  - W1, a single-definition declared read: `read-run-evidence`, the read used for the earlier
    staging measurement.
  - W2, an invocation that resolves five or more definitions: the host's reported request. The
    host names it in the receipt.
- **Warm sample:** discard 5 warm-up envelopes, then run 200 sequential envelopes per language per
  workload. Report p50, p95, p99, max and count, using nearest-rank percentiles.
- **Refresh sample:** 20 envelopes, each the first after a committed declared change that moves
  the declaration generation. The estate chooses the change.
- **Baseline:** the same protocol on the same pin with no generation reported.
  - The kernel ships in that state until E1 lands, so the baseline needs no special build.
  - SLO-3's multiplier and SLI-1's attribution are read against it.
- **Retention:** receipts (run ids, `declarations` and timing blocks, the timing reading) go into
  the estate's evidence lane. The API keeps only its newest 200 runs.
- **Cadence:** on every SDA pin the platform takes, and before any target changes.

#### 3.5.1 First results

The first receipts run the protocol above unchanged. They report four numbers per language per
workload; everything else in section 3.4 rides the same receipts as secondary results.

| # | Metric | Desired evidence | From |
| --- | --- | --- | --- |
| 1 | Warm declaration reads | Zero for already-cached selections | SLO-2a: `declarations.read` on a worker's repeats of the same workload under an unchanged generation |
| 2 | Warm declaration resolution | p95 ≤ 25 ms (proposed) | SLO-2b: `declarations.resolveMilliseconds`, warm population |
| 3 | Cached versus uncached behavior | 100% semantic and digest equivalence | SLO-5: disposition, outcome, cell and edge testimony, `canonicalGraphDigest`, `realizedGraphDigest` and `observedPathDigest` |
| 4 | Entire warm envelope | Measured p50, p95 and p99, with physical provider costs separated | Warm population. Three series, each at p50, p95 and p99: the whole kernel window (`processSetup + processTotal`), host provider time (SLI-1's rule), and the rest, split into session setup (SLI-7) and kernel overhead (SLI-1) |

Number 4 is a measurement, not a verdict. SLO-1's target is judged only once the unexplained
pre-step time has been attributed against this measurement.

### 3.6 Obligations

| ID | Owner | Obligation |
| --- | --- | --- |
| S1 | SDA | Emit `declarations` and the existing timing fields, shape-identical in all three languages and conformance-tested |
| S2 | SDA | Hold SLO-2's read count, SLO-4's refresh rule and SLO-5 as CI conformance in all three languages (section 5) |
| E1 | estate | Re-declare `reuse-generation` so it returns `declaration_generation`, a value that changes on every committed write that can change a declaration read's result. Prove the four properties of section 3.6.1 |
| E2 | estate | Compute SLI-1 to SLI-3, SLI-6 and SLI-7 from retained runs, by extending `read-invocation-timing` or with a numbered inspect set |
| H1 | host | Run section 3.5 and retain the receipts |
| H2 | host | Own the end-to-end SLA. Report kernel failures the host observes, including the no-response case of SLI-8 |

#### 3.6.1 What E1 must prove

A cache keyed on an untrustworthy generation turns a performance change into a correctness
defect. E1 is accepted when the estate's rows show all four of these:

1. **A committed write moves the generation, and later envelopes see it.**
   - Each writer's preflight shows the generation differing before and after, inside the
     transaction.
   - Its commit twin shows the same.
   - The next envelope reports `generationReused == false` and resolves the written definition
     (SLI-4).
2. **A rolled-back write leaves the committed generation alone.** After a preflight's `ROLLBACK`,
   the generation reads its committed value. The next envelope reports
   `generationReused == true` and serves the committed definitions.
3. **No envelope can assemble a mix of generations.**
   - The kernel's side: it reads the generation and every declaration in one envelope, under one
     pin, while holding `sidefx:model-write` Shared for the transaction (`DatabaseReadSession.cs:19-22`).
     It also drops every entry when the generation or pin changes (section 2).
   - The estate's side: every writer that can change a declaration read holds `sidefx:model-write`
     Exclusive for its whole transaction, so it cannot interleave with an envelope. Otherwise the
     generation and declaration reads must run at read-committed.
   - This matters most if the 2026-10-12 NOLOCK ruling (sfx-embody
     `docs/performance-optimization.md:208-251`) reaches these reads. Without the cache, a dirty
     read spoils one envelope. With the cache, a dirty definition stored under a clean generation
     would be served until the next write.
4. **Every path that can change a declaration read participates.** That covers every installed
   writer, retirements and deletions, and any migration that writes rows directly. A generation
   derived from the rows themselves is preferred over a counter each writer must remember to
   bump. Whichever the estate chooses, a deletion must move it too.

### 3.7 Breach

- **A deterministic objective fails:** CI is red and the change is not admitted.
- **A live objective is missed:** the miss is recorded here as a finding, with its run ids and
  the reading. SDA repairs or reverts the cause. The host decides its own release.
- **Targets change:** each change is ratified first and recorded here. On ratification, this
  table is declared as data on the timing-coherence ground (`conformance/timing-coherence/`), so
  the harness and the estate's reading consume one declaration rather than prose.

## 4. Required per-language implementation

| Language | Cache (new, resolver) | Call sites | Generation source (interim, KV-001 surface) |
| --- | --- | --- | --- |
| csharp | `ScenarioKernel/bootstrap/DeclarationCache.cs` | `InvocationBoot.cs:98`, `:354`; `CommandCarrier.cs:399`; `DeclaredOperationCarrier.cs:122-133`; `RequestNamedCapabilityInvocationProvider.cs:142`; `DeliveryRead` | `DatabaseResidentSession.cs:187-203` reads `declaration_generation` beside `reuse_key`; the lease carries it with the pin |
| node | `src/kernel/bootstrap/declaration-cache.mjs` | `invocation-boot.mjs:229-242`; `command-carrier.mjs:405-419`; `declared-operation-carrier.mjs:58`; the request-named provider; `delivery-read.mjs` | `resident-read-session.mjs:52-57` |
| python | `kernel/bootstrap/declaration_cache.py` | `invocation_boot.py:430-439`, `:677`; `command_carrier.py:431`; `declared_operation_carrier.py:101-111`; the request-named provider; `delivery_read.py` | `resident_session.py:70-83` |

The nested resolutions get timed as part of the same change. `resolveMilliseconds` covers every
resolution, not only the invoked capability's.

## 5. Conformance

All three languages run these cases against a counting authority source double:

1. With an unchanged generation and pin, the second envelope reads nothing, and
   `resolved == reused`.
2. A changed generation re-reads every resolution, and no entry from the old generation is
   served.
3. A changed snapshot pin with an unchanged generation refreshes in the same way.
4. With no generation, every envelope reads, and `generationDigest` and `generationReused` are
   null.
5. Cached and uncached runs of the execution-graph conformance fixtures are equal in outcome,
   testimony and the three digests.
6. Mutating a served bundle leaves the cached entry unchanged.
7. The `declarations` block has identical keys and types in all three languages, and
   `resolved = reused + read`.
8. Under an unchanged generation, a selection not seen before reads once, and the envelope reports
   `generationReused == true` with `read == 1`. The next envelope that needs it reads nothing.
9. A selection with its members in a different order, or entered through its resolved
   `scenarioId`, hits the same entry. Different read options do not.

## 6. Exit criteria

- [ ] S1 and S2 are green in `SDA native conformance` (C#, Node, Python).
- [ ] Baseline receipts (cache off) exist on staging for W1 and W2 in all three languages.
- [ ] E1 is proven for every installed writer.
- [ ] The first results (section 3.5.1) are reported on staging for all three languages: numbers
      1 to 3 met, and number 4 measured. SLO-3, SLO-4 (with E1), SLO-6, SLO-7 and SLO-8 are
      reported in the same receipts, met or recorded as findings.
- [ ] The KV-001 ledger records the generation column as interim KV-001 surface that moves at
      step 1. The cache module is not KV-001.

## 7. Not in this request

- **The ~1.0 s before the first step:** it is attributed first, through SLI-1, SLI-6 and the
  existing phase observations, and then becomes its own unit.
- **The host's own problems:** the vault and connection cost of the host providers' reads, pool
  sizing, abandoned clients and the no-response failures.
- **KV-001:** session setup cost and the impersonation failures.
- **Caching compiled graphs by digest:** a follow-on, if SLI-2 shows that compile cost dominates
  resolution on warm envelopes.
