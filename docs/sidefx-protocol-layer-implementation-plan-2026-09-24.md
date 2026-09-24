# SideFX protocol layer — implementation plan (2026-09-24)

**Status:** Revised per review `docs/sidefx-protocol-layer-implementation-plan-review-2026-09-24.md` ("the review"): approved for Phase 0–1, and Phases 2–4 approved with architectural amendments. All seven corrections are incorporated; the two blocking amendments (three altitude axes, two-tier identity) are normative in §1.1–§1.2, and the review's phase entry gates are enforced in §5. Phase 0 remains a decision gate; this plan commits no code. No protocol exists today outside the intent. **Wave 1 complete (2026-09-24) — see §11 for the close-out.**

**Intent:** `docs/SideFX protocol layer.intent.md` ("the intent"). Its law: *the binary protocol does not become a second semantic authority; numeric IDs are a compact projection of canonical semantic identities* (intent:672).

**Review disposition:** `APPROVE FOR PHASE 0–1; APPROVE PHASE 2–4 WITH ARCHITECTURAL AMENDMENTS`. Blocking amendments: the three altitude axes must stay separate; stable protocol vocabulary IDs and graph-local execution identity refs must be separate dictionaries. Both are normative below.

**Decisions (builder, 2026-09-24):** D5 — **stop after Phase 1**; Phases 2–4 are deferred with the §10.4 trigger. D6 — **keep the 8787 observer demo**; no deletion, and no Phase 1 observer edits; the observer defect stays recorded. Wave 1 — **authorized** (U1 live migration, U2/U3 kernel work, two kernel switches, commits to SDA and sfx-embody).

**Basis.** Four read-only research passes, evidence quoted against these revisions:

| Repo | Revision |
| --- | --- |
| scenario-driven-architecture (SDA) | `3a036c1` |
| sfx-embody (estate) | `47e96e0`; installed kernel `a2cf7f55…` (`sfx-embody/sfx.config.json:7`) |
| sfx-platform | `fa8d685` |
| fractal-lab / fractal-lab-providers | `bb40576`/`83b9f2a` and `4b50ce7`/`e45ec42` |

**Governing:** ADR-0013 (serialization is resolver-only), ADR-0015 (`languages/` and `kernel/` are the repository), `transistor-model.md:44-49, 87-89`, `sidefx-architecture-decision-rubric.md:91-107` (necessity and smallest-alternative tests), `sfx-platform/docs/observation-altitudes.md:421-426` (obs change control).

---

## 1. What the protocol layer is, and where it lands

The intent proposes, for observation telemetry: a property registry with stable numeric IDs addressed by canonical semantic address (semantic altitude + object + property + version); value dictionaries (`rejected-endpoint` → `0x03`); compressed semantic identities (`cellRef`, `executionRef`, occurrence); no derived keys or presentation strings (`observationKey`, `glyph`, `cls`, `text`); altitude-partitioned filtering; digest-pinned decoding (`protocolDictionaryDigest`); and subscriptions filtered at wire level.

Two observation pipelines exist today, and the intent's examples match the second:

1. **Kernel → host (SDA run API).** Kernel writes `SFX_OBSERVATION {json}` on stderr (`KernelEntry.cs:637-646`), the host parses it (`services/sda-api/src/observation.ts:9-24`), rebuilds every event with identity and evidence rules (`buffer.ts:70-96`) and serves pages + SSE (`server.ts:181-241`).
2. **Launcher → observer (8787) → consumer.** The installed `sfx.ps1` (outside every repo) batches kernel observations to `observability.url`; `sfx-embody/demo/dispatch-pair/observe-server.mjs` admits them and serves SSE with `seq`, `x-observer-instance` and `observationKey` (`:27-28, 173-196, 311-318`); the bridge relays them into Fractal Lab (`fractal-lab-providers/telemetry/bridge-sfx-observer.mjs:10-16, 64-103`), whose runtime intake is committed (`fractal-lab/src/http.mjs:173-195`).

The frame should be defined once, at the canonical observation record, and carried opaquely by both pipelines. Which hop deploys first is decision D1; Phase 0 may conclude per-hop (for example, keep JSON at kernel→host and adopt a frame at the high-volume observer hop).

### 1.1 Three separate altitude axes (blocking amendment)

The intent's altitude-partitioned address space, the runtime's cell altitude and the authoring altitude are **not one axis**. The protocol never carries a field named merely `altitude`; decoders must be able to tell the three apart without context.

```text
SEMANTIC ALTITUDE      where meaning belongs (authoring)       shared, altitude-1…11 (nearest declared axis)
OBSERVATION ALTITUDE   how far the observer is zoomed         OA0–OA8
CELL ALTITUDE          what executable cell produced testimony scenario | mechanic | provider | physical
```

| Axis | Vocabulary today | Home |
| --- | --- | --- |
| `semanticAltitude` | authoring altitudes `shared`, `altitude-1…11` | `kernel/schemas/model-tool-catalog.v1.schema.json:49-64`; the intent's adjacent formula is a separate naming decision if the protocol carries it |
| `observationAltitude` | nine levels OA0–OA8 | `sfx-platform/docs/observation-altitudes.md:3-5, 61-71` |
| `cellAltitude` | four values | `cell-execution-testimony.schema.json:14`; declared readings `declare-observation-readings.sql:52` |

A provider cell observed at capability altitude stays a provider cell: the frame carries `cellAltitude = provider`, and the subscription/header carries `observationAltitude = capability`. Hashing the axes into one numeric partition (the intent's `0x1…`–`0x9…` sketch) is therefore not admissible as-is; the address space may partition by `observationAltitude`, but each axis keeps its own named member.

### 1.2 Two-tier identity: global vocabulary vs graph-local symbol table (blocking amendment)

Two different categories are being compressed and must not share one registry:

```text
GLOBAL PROTOCOL DICTIONARY          GRAPH / INVOCATION SYMBOL TABLE
stable vocabulary                   context-local identity
  property names                      cellId, edgeId, portId, providerSlotId
  value enums                         executionRef, occurrence
  observation kinds                   valid only under the preamble's canonicalGraphDigest
  cellAltitude / observationAltitude  sorted by canonical identity; never enterprise-global
```

Frames therefore carry `cellRef = 2` + `occurrence = 1`, not an enterprise-global ID for a graph-minted cell. This elevates the prior-art graph-local integer refs (`docs/execution-plan-encoding-remediation-strategy-2026-08-17.md:164-234`) from a note into the architecture, and avoids building a global registry of every cell in every version of every capability. The prior-art law stands: integer refs never escape into bookmarks, testimony, queries, diffs or external evidence; where a durable reference is needed, the canonical `cellId` is reconstructed.

### 1.3 Stream preamble and batch context

Invariant facts are transmitted once per stream/batch, not per frame:

```text
magic | protocolVersion | dictionaryDigest | canonicalGraphDigest
executionRef | providerOverlayDigest? | wallClockBase | sequenceBase
```

Frames then carry only `Δseq`, `Δtime`, `observationKind`, `cellRef`, `occurrence`, `disposition`, `payload` (with `evidenceRef` where needed), inheriting the pinned facts. This is what makes high-frequency live visualization cheap.

---

## 2. Leverage: what exists today that makes this simple

### 2.1 The declared-authority seam is the hard part, and it is already built

Observation behaviour is declared as data and read at boot by the kernel — the exact shape a protocol dictionary needs.

| Fact | Evidence |
| --- | --- |
| Telemetry authority is a declared read: 44 `observationFields`, 5 `entryFields`, `objectFields.providerEvidence/display/shapes`, 20 `deniedMembers`, budgets `payloadByteBound 4096`, `eventByteBudget 65536`, `invocationByteBudget 524288` | `sfx-embody/sql/migrations/extend-observation-failure-testimony.sql:55-57`; live values at `docs/dynamic-execution-graph-trace-plan-review-2026-09-23.md:280` |
| The kernel reads it at boot and wraps its sink with the declared filter | `KernelEntry.cs:528-552`; `KernelObservation.cs:129-211`; Node `entry.mjs:330-340`; Python `entry.py:458-489` |
| Altitude selection is declared readings (`default` → `["scenario"]`, `trace` → all four) | `declare-observation-readings.sql:52`; consumed at `InvocationBoot.cs:98-128` |
| The display projection is declared as a contract + transformation | `declare-observation-display-projection.sql:61-98` |
| A new read/policy is a migration pair (ROLLBACK verify, `.commit.sql` install), content-addressed and idempotent | `sfx-embody/sql/README.md:40-63`; runner `run-migration.mjs:24-52`; recent pair `extend-circuit-presentation-materials.sql` + `.commit.sql` (`31a95ad`) |

**Consequence:** both dictionary tiers can be delivered as declared reads + rows, in the same idiom as the observation authority — no new mechanism. Phase 2 below is this table applied.

### 2.2 Exact-key declared maps already exist as precedent

The presentation policy already carries closed, exact-key maps — the nearest existing analog to a value dictionary: `materials.boundary` (3), `materials.byAuthority` (72 authorities), `materials.byEdgeKind` (7), with a closed 15-token vocabulary and "no fallback, no substring" doctrine (`extend-circuit-presentation-materials.sql:22-23, 105-198, 386-420`). A protocol dictionary is the same pattern with `wire_id` columns.

### 2.3 Canonical identity and digests already exist

| Identity | Evidence | Property |
| --- | --- | --- |
| `graphId = graph:<capabilityId>` | compiler `SemanticExecutionGraphCompiler.cs:466` | capability-scoped, host-stable |
| `cellId`/`edgeId`/`portId` = graph-minted `projectionId` | `kernel/schemas/semantic-primitives.schema.json:13-19`; compiler `:648-650, 96, 138-139, 254-255` | deterministic per graph; pointer-derived; local symbol-table keys |
| `execution.authorityId` (`operation:`, `provider:`, `physical:`, `mechanic:`, `junction:`) | compiler `:117, 186, 256-257, 671, 760, 779` | estate semantic identity |
| `canonicalGraphDigest` / `realizedGraphDigest` / `observedPathDigest` | normalizer/scheduler; `SemanticExecutionGraphScheduler.cs:1863-1884` | content-addressed (canonical must be host-stable before Phase 3 — §5) |
| Run identities `cellExecutionId`, `occurrenceId`, `iterationId`, `rootExecutionId` | `cell-execution-testimony.schema.json:15-19`; scheduler `${rootExecutionId}:${cellId}:${occurrence}` | run-scoped, decomposable into preamble + refs |
| Host `eventId = urn:sda-api:run-event:<runId>:<cursor>` | commit `3a036c1`; `services/sda-api/src/buffer.ts:154-156` | already source-assigned, shared by all listeners |
| Estate definitions are content-addressed (`definition_digest`, `content_digest`) with one-current-definition selection | `sql/schema/declare-scenario.sql:20-31`; `sql/schema/select-one-definition-per-declared-id.sql:23-38` | portable digest identities for dictionary rows |

### 2.4 The value vocabularies are already declared; only their wire IDs are missing

`disposition` (6), `admissionDisposition` (4), `outcomeClassification` (2), display status (3), `cellAltitude` (4) are JSON-Schema enums (`cell-execution-testimony.schema.json:14, 41-42`; `edge-execution-testimony.schema.json:22`); outcome variants and classifications are DB rows (`classify-equity-outcome-variants.sql:59-105`); observation altitudes OA0–OA8 are a governed document (`sfx-platform/docs/observation-altitudes.md`). A dictionary migration adds `wire_id`, version and deprecation columns to vocabularies that already exist — kept on separate axes per §1.1.

### 2.5 Most of the byte win does not need a codec

Measured over 17,073 recorded cell testimonies (pre-shapes; re-walk of the §7.2 corpus):

| Component | Share of bytes | Removable by declaration? |
| --- | ---: | --- |
| Identity strings (`cellExecutionId`, `occurrenceId`, `parentCellExecutionId`, `selectedEdgeIds`, `cellId`, `semanticAddress`, `rootExecutionId`, `iterationId`, `providerProfileId`) | ~68.5% | Yes — dedupe today (two members carry the same run identity); interning/decomposition at Phase 3 |
| Property names | ~20.4% | Yes — numeric tags |
| Presentation (`display`) | 9.63% | Yes — derivable (intent:432-466) |
| Enumeration values (`disposition`, `cellAltitude`, `outcomeVariant`, `outcomeClassification`) | 1.95% | Small but the cleanest dictionary |
| `testimonyType`, timestamps, `logicalOrder`, duration | ~12% combined | Partly derivable/pinnable (preamble `Δtime`/`sequenceBase`) |

A 2.0 MB observation corpus already compresses 20.2× with gzip (`conformance/corpus/performance/equity-observation.v1.metadata.json:2-7`), and compact JSON alone removed 22.6% in the prior plan-encoding evaluation (`execution-plan-encoding-remediation-strategy-2026-08-17.md:60`).

### 2.6 Transport, consumers and verification already plumbed

- Kernel stderr prefix + launcher batching + observer SSE (`sfx.ps1:64-93`; `observe-server.mjs:173-196`) carry opaque payloads; a frame can ride the same channel — but the transport is text, so framing cost is measured, not assumed (§4 M4).
- Fractal Lab already ingests external observations with sequence/instance/gap validation and broadcasts to provider frontends (`bridge-sfx-observer.mjs:34-38, 71-84`; `fractal-lab/src/observer.mjs:40-53`).
- The host already has lane rules — key preservation (12 fields), evidence separation (6 members, 2 kinds), evidence refs, publication bound, cursors, ETag digests (`sda-api-v1.authority.json:33-57`; `buffer.ts:78-88, 133-167`).
- Conformance harnesses exist per language and per consumer, with recorded counts: C# 139–147, Node 247–254, Python ~220–506, host 27. A frame adds vectors to these, not a new harness.
- Prior art now elevated into §1.2: `docs/execution-plan-encoding-remediation-strategy-2026-08-17.md:164-234` (identifier tables sorted by canonical identity, graph-local integer refs, the "never escapes" law, −59.7% size forecast).

---

## 3. What truly prolongs this beyond one turn

Ranked; each names the evidence and why a single turn cannot close it.

1. **The necessity gate has not been passed.** The rubric requires "the smallest feasible alternative that delivers the same intended experience" (`sidefx-architecture-decision-rubric.md:91-107`), and the alternatives (§4) are cheap and partly proven. Starting the codec first would violate the governing test; resolving it is its own turn.
2. **Three-language emission plus an estate allowlist migration plus shared vectors.** A frame is a new observation record: it lands in all three kernels together (`transistor-model.md:44-49`; `dynamic-execution-graph-trace-plan-review-2026-09-23.md:350`), each with its own filter seam (`KernelObservation.cs:129`, `command-carrier.mjs:274`, `observation.py:50`), schema change (`cell-execution-testimony.schema.json:7`), and estate `observationFields` migration (`review:290`). The seams are also mid-change: CR7's `providerEvidence` pass-through is open and G8 supersedes it (`transistor-model.md:488-525`; `review:385-392`). One turn cannot land three kernels + estate + vectors and re-run ~600 tests.
3. **The hand-authored host has no declarative seam (G14).** `services/sda-api` is outside `languages/`/`kernel/` (`review:405-408`) and encodes the wire by hand in the parser (`observation.ts:9-24`), event rebuild/truncation (`buffer.ts:70-96, 133-167`), graph interception (`graph.ts:4-5, 49-63`), literal routes/scopes (`server.ts:57-112`, `auth.ts:4-12`) and 28 tests. The first decision there — fix the defect or duplicate it — is itself owner work (`review:370, 619`).
4. **Evidence/experience separation (G8) is unresolved and resizes the same payload.** The lane still carries `providerEvidence` and shapes; the intended fix is removal plus an evidence plane — a three-language change (`review:387-392, 443`). A frame designed before it is sized against a moving contract. Note the tightened rule (§7): execution observation itself can become evidence, so the frame must carry `evidenceRef` first-class, never the evidence body.
5. **Dictionary pinning lacks persistence.** There is no run list (9 operations, none lists runs, `sda-api-v1.authority.json:211-374`), retention is in-memory (200 runs / 1,000 events; `config.ts:49,51`), the evidence resolver is stubbed 501 (`server.ts:323-330`), and there is no replay store (`sda-api-live-platform-integration-2026-09-22.md:45,102`). Replay, anomaly analysis and chain-of-custody need durable events, a dictionary lifecycle (`introduced_at`/`deprecated_at`), and a decode-time lookup policy — independent workstreams.
6. **Numeric identity is not yet stable — and is now a Phase 3 entry gate.** `canonicalGraphDigest` varies by host/profile while credential locators expand into configuration (`review:362-366`). Because frames carry `canonicalGraphDigest` + graph-local `cellRef` (§1.2), portable addressability requires the canonical digest to be host-stable **before frame encoding**, not merely before cross-host decoding: otherwise the same `cellRef` resolves against different graphs per host. Graph-minted camelCase `projectionId`s were only just declared (1,184 distinct offending strings in one capture; normalizing them would change the digest and break testimony joins — commit `a55fa92`), so the closure must cover both.
7. **Two consumer stacks plus a browser have no decoder.** The website decodes server-side with zod (`sfx-platform/lib/sda-api.ts:97-130`; `contracts/sda-api.ts:34-126`) and the browser runs on decoded objects (`live-run.tsx:124-207`); Fractal Lab is a Node JSON parser (`bridge-sfx-observer.mjs:69-80`). Each needs a decoder; the browser additionally needs a bundle-safe dictionary.
8. **The 8787 observer path lives outside the repos.** *(Corrected by Wave 0 W0.5, §10: the launcher is in SDA. The installed `sfx.ps1`/`.cmd` are byte-identical to `languages/csharp/src/ScenarioKernel/Install/WindowsLauncher/`, sha256 `2c29d2fb…`.)* The launcher `sfx.ps1` is installed (not in any repo), the observer is a demo file (`sfx-embody/demo/dispatch-pair/observe-server.mjs`), port 8787 is contested by an incompatible `subscriber.mjs:17`, and SDA's own "external observation" providers are a different concept (governed execution, `external-observation-provider.mjs:3-18`). Encoding there first requires a home/classification decision.
9. **Governance train per version.** Authority digest recompute (`sda-api-v1.authority.json:392-393`; precedent commit `3a036c1`), schema + estate migration, conformance vectors, kernel build/install/switch with recorded digests (`KernelEntry.cs:170`; `kernel-install.mjs:131-140`; commits `462f48a`, `6b0e3b0`), host rebuild, obs §9 revision. Each step has precedent and is recorded, but it is a sequence, not an edit.

---

## 4. Phase 0 — the alternatives gate (rubric-required, no code)

Evaluate in this order; only if none delivers the target does Phase 3's codec proceed. The review keeps this phase "exactly" and makes the transport measurement mandatory.

| # | Alternative | Existing evidence | Status |
| --- | --- | --- | --- |
| A1 | Transport gzip/brotli over the current HTTP/JSON lane | 2,639,410 → 130,879 B (20.2×) with sha256 fixture; C# `GZipStream` replay (`observation-benchmark/Program.cs:71-73`); Node `zlib`, Python stdlib | Available today; opacity trade must be argued (prior plan rejected compression-first for plan files, `execution-plan-encoding-remediation-strategy-2026-08-17.md:60`) |
| A2 | Compact / implicit-key JSON (names off, positional arrays) | Property names 20.4% and identity 68.5% of measured bytes; compact JSON −22.6% precedent | Never evaluated; keeps `JSON.parse` everywhere |
| A3 | Remove derived members by declaration (`observationKey`, `glyph`, `cls`, `text`, duplicated run identity, redundant port ids) | intent:393-466; `display` 9.63%; `cellExecutionId`+`occurrenceId` 23.45% | Schema/allowlist edits; no codec; **do regardless of codec** |
| A4 | Evidence/experience separation (G8) before protocol work | `review:385-392`; oversize proof 206 refs, 4,514 B event, resolver 501 (`review:671-674`) | Owed independently; resizes the lane |
| A5 | Reuse declared projections (G1): declared compile-only view, collapsed declared grain | `review:357-361`; declared view already 39 nodes for equity (`observation-altitudes.md:391`) | Already partly delivered by the phase 2-6 work |
| A6 | Standard binary projections (CBOR/MessagePack/protobuf) only with round-trip proof | No product dependency exists; doctrine: protobuf "must not become a competing semantic source" (`architecture-at-scale-and-enterprise-evolution.md:535-537`; `sda-api-and-polyglot-sdk-projection-research.md:365`) | Allowed later as a projection |
| A7 | No wire change; server-side projections only | Host serves graph/output/evidence separately (`server.ts:57-112`) | Baseline |

**Measurements to record before the gate closes (all machine-local, reproducible).** M4 and M5 are transport-honest: both pipelines are text transports, hex framing roughly doubles a binary payload and base64 adds about a third, so the comparison is end-to-end, not raw frame size.

- **M1** Largest post-shape lane event and per-event distribution on a current `--trace` equity run (the pre-shape corpus is measured; post-shape is not — `review:33, 165`).
- **M2** Lane bytes after G8 evidence separation alone (A4).
- **M3** Savings from A2/A3 alone on the same capture (identity/name shares already computed).
- **M4** Representation comparison on the same capture: raw canonical JSON, compact JSON, gzip JSON, raw frame bytes, base64-framed SSE bytes, stderr-framed bytes (`SFX_OBSERVATION ` prefix); round-trip digest equality for every encoding.
- **M5** Per-hop envelope cost — kernel→host and observer→bridge — with and without A3, plus encode/decode CPU, allocations and end-to-end observer latency for each representation.
- **M6** Per-hop disposition recorded (for example: kernel→host keep JSON initially while observer→bridge binary is worthwhile), feeding D1.

**Acceptance:** a written disposition for A1–A7 with M1–M6; then either stop (A1/A2/A3 sufficient) or proceed with Phase 1 → 3 and record why.

---

## 5. Phases

Every phase commits its own evidence and leaves all existing suites green. Layers:
**E** estate (sfx-embody rows/migrations), **K** SDA kernel/resolvers (three languages), **H** SDA host (`services/sda-api`), **O** observer path (launcher/observer/bridge; classification decision first), **C** consumers (sfx-platform, fractal-lab, CLI).

### Phase 1 — Dice the wire by declaration (no codec)
Delivers most of the measured win and is useful even if the codec never lands. Do it regardless of the codec decision.

| Layer | Change |
| --- | --- |
| E | Extend the telemetry authority: remove presentation/derived members from the canonical field set (A3); deduplicate the repeated run identity (`cellExecutionId` and `occurrenceId` carry the same value, 23.45% combined); keep display as a consumer derivation (intent:432-466) |
| K | Align the three filters first — canonical scalar type set (Python currently admits booleans, `observation.py:31-32` vs `KernelObservation.cs:37`), and Node/Python shape/budget parity (`command-carrier.mjs:274-296`) |
| H | Keep key preservation/evidence separation; no new route |
| O | Stop wrapping derived keys where the observer/bridge can derive them; keep `seq`/instance for continuity |
| C | Move `glyph/cls/text` derivation consumer-side; delete duplicate fields from intake records |

**Acceptance:** M1–M3 recorded; decoded records are semantically identical to today's; all suites green; the equity lane shrinks by the identity/name/display share actually removed.

### Phase 2 — Declare the global protocol dictionary
**Entry gate (review):** the three altitude axes separated (§1.1) and the wire-ID lifecycle law normative.

| Layer | Change |
| --- | --- |
| E | New declared read `read-protocol-dictionary` (`protocol-dictionary-request.v1` → `protocol-dictionary.v1`) covering the **global vocabulary only** (§1.2): property rows (`semantic_id`, `wire_id`, axis, object kind, property id, value type, version, introduced/deprecated) and value rows. The axes are separate row families: `cellAltitude` (four values) and `observationAltitude` (OA0–OA8); no generic `altitude` column. Graph-minted identities receive no global wire IDs. Behavioral self-test with counts. Pattern: `declare-observation-telemetry-authority.sql:50-87`; value-row DDL precedent `classify-equity-outcome-variants.sql:59-105` |
| E | Publish path: `publish-protocol-dictionary.mjs` writing `generated/protocol-dictionary.json` with its digest, following `sfx-platform/scripts/publish-circuit-presentation.mjs:44-105` so offline decode needs no estate |
| K/H/O/C | None |

**Wire-ID lifecycle law (normative, enforced by the migration and its tests):**
- A published wire ID is **never reassigned** to different semantic meaning within a protocol major version. It may be deprecated, never repurposed.
- The allocator is an **admitted allocation authority with deterministic identity binding and collision proof** — never a physical `IDENTITY` column, insertion order or row PK (those are database accidents).
- `introduced_at`, `deprecated_at` are dictionary columns; deprecation is recorded, not deleted.

**Acceptance:** the read returns the dictionary; replay answers UNCHANGED; the published artifact verifies against its digest; property/value counts are asserted in the migration; no graph-minted identity appears in the global dictionary; the lifecycle law is covered by a test (ID reuse is refused); the dictionary covers every member the observation authority allows (cross-check count = the reduced Phase 1 set).

### Phase 3 — Frame codec and shared conformance vectors
**Entry gates (review):** cross-host canonical graph identity closure (G2 fixed: the canonical digest does not include host-expanded configuration; a cross-host digest vector exists) **and** the two-tier dictionary in place. Without these, `canonicalGraphDigest` + `cellRef` is not portable addressability.

| Layer | Change |
| --- | --- |
| K | Stream preamble/batch context (§1.3): magic, protocolVersion, `dictionaryDigest`, `canonicalGraphDigest`, `executionRef`, `providerOverlayDigest?`, `wallClockBase`, `sequenceBase`. Frames: `Δseq`, `Δtime`, `observationKind`, `cellRef` (graph-local), `occurrence`, `disposition`, `evidenceRef?`, `payload`. Dictionary-relative property tags with scoped local tags, varints. Canonical decode guaranteed. Three languages together with one shared vector (`review:350`) |
| K | One conformance vector set: frame bytes → canonical record per language, digest-equal; malformed frames fail closed; `observationAltitude`/`cellAltitude` round-trip as separate axes; a frame under the wrong `dictionaryDigest`/`canonicalGraphDigest` fails closed |
| H | Binary branch in the parser if the kernel lane carries frames; otherwise frames ride the observer hop opaquely |
| O | Carry frames opaquely; the bridge decodes with the published dictionary (needs the classification decision from D6) |
| C | Decoder in the bridge; website server-side decoder; browser decoder only if the browser receives frames (it currently does not — server actions ship decoded objects, `actions.ts:57-95`) |

**Acceptance:** M4 recorded; same bytes decode in C#/Node/Python to digest-equal records; frame size target met on the equity and hello captures end-to-end in the actual transport framing; all pre-existing vectors green; round-trip rule applied (frame ↔ canonical authority equality).

### Phase 4 — Pin, prove and adopt
| Layer | Change |
| --- | --- |
| K/H | Preamble pins `canonicalGraphDigest` + `protocolDictionaryDigest` per stream/batch; decode-time miss renders UNRESOLVED, never a guess |
| E | Dictionary lifecycle: version, `introduced_at`, `deprecated_at`, retirement policy |
| E/C | **Offline bundle semantics:** a preamble + published dictionary + frame stream is self-contained and decodable after the run (archive/replay), with the bundle's digest recorded |
| C | Consumer rendering proven identical from frames vs JSON (fractal-lab telemetry page; website live trace) |

**Acceptance:** an archived bundle decodes offline from the published dictionary with no estate access; both consumer stacks show the same state as the JSON path; the preamble digests are recorded on every batch.

### Phase 5 — Filters and subscriptions (intent's bigger side effect)
Wire-level filter by `observationAltitude` and graph-local address (intent:510-567). Depends on Phase 3's preamble and a subscription surface that does not exist on either SSE feed today (`server.ts:181-241`; `observe-server.mjs:296-333`). **Owner decision required; not first delivery.**

### Phase 6 — Durability prerequisites (explicitly multi-turn)
Persistence for replay/anomaly/chain-of-custody: durable event store, run list, evidence plane provider (501 today), dictionary lifetime beyond the run. Trigger: the first consumer that needs to decode a finished run (`review:352` already names this trigger). Out of scope for the first delivery.

---

## 6. Decisions needed

| # | Decision | Recommendation basis |
| --- | --- | --- |
| D1 | First deployment hop, per hop: kernel→host lane, observer→bridge hop, or both with one frame | One canonical frame definition; the observer hop is Node-only but outside the repos (§3.8); the kernel hop is the one authority but carries the three-language cost (§3.2). Phase 0/M6 may conclude split (JSON one hop, frame the other) |
| D2 | Name: SFX-SWP vs SFX-OP | Cosmetic; record in the estate dictionary contract |
| D3 | Allocator design **within the normative lifecycle law**: allocation authority, binding rule (semantic address + version), collision proof | Estate declared read + published artifact; IDs never reassigned within a major version; never `IDENTITY`/insertion order/PK; numeric IDs never escape into testimony or evidence (§1.2) |
| D4 | Language scope: C#/Node/Python only, or Java/Go/C++ too | Java/Go/C++ have schedulers but no `SFX_OBSERVATION` bootstrap; the transistor minimum is three languages |
| D5 | Phase 0 gate outcome | If A1–A3 suffice, stop after Phase 1 |
| D6 | Home/classification of the 8787 launcher and observer | Hand-authored surfaces outside `languages/`/`kernel/`; record the defect and decide before encoding there |
| D7 | Scope of the G2 closure that gates Phase 3: canonical digest must exclude host-expanded configuration, and a cross-host digest vector must pass | `review:362-366`; Phase 3 entry gate (§5) |

---

## 7. Non-goals

- No second semantic authority: wire IDs are assigned by the estate dictionary only, never by emitters.
- No generic `altitude` field: `semanticAltitude`, `observationAltitude` and `cellAltitude` stay separate axes.
- No graph-minted identity in the global dictionary: graph-local refs live only under the preamble's canonical digest.
- No wire-ID reassignment within a major version; deprecate, never repurpose.
- No derived/presentation strings on the canonical wire (once Phase 1 lands).
- **Evidence plane stays off the live experience channel:** the live channel carries small state-change frames (node state, timing, disposition, summary metrics); the evidence plane carries `providerEvidence` bodies, receipts, large external testimony, artifacts, request/response evidence and chain of custody. The frame carries `evidenceRef` only. Execution observation itself can become evidence, so references are first-class and resolvable through the evidence plane.
- No new hand-authored executable surface outside resolver bodies; the observer/bridge home must be decided, not created ad hoc.
- No replay/persistence work in the first delivery (Phase 6).
- No consumer-invented vocabulary: decoders use the published dictionary or fail visibly.

## 8. Verification commands (existing, for every phase)

```text
dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests      # C#
npm --prefix languages/typescript test                                  # Node (test:sej subset)
python -m pytest languages/python/tests/conformance -q                  # Python
npm --prefix services/sda-api test                                      # host
node --test                                                             # fractal-lab / providers
node conformance/projected-performance/projected-performance.mjs        # cross-language harness
```

Plus per-phase measurements M1–M6, recorded with the capture path and command in the phase's commit or the plan's evidence section.

---

## 9. Review amendments (2026-09-24)

| # | Review correction | Disposition in this revision |
| --- | --- | --- |
| 1 | Separate observation, semantic and cell altitude; prohibit a generic `altitude` field | Normative: §1.1 table; non-goal; Phase 2 keeps separate row families; Phase 3 round-trips both axes |
| 2 | Split global vocabulary from invocation-local identity (two-tier dictionary) | Normative: §1.2; prior art elevated; Phase 2 covers global vocabulary only; graph symbol table derived from the pinned graph at Phase 3 |
| 3 | `canonicalGraphDigest` stability as a Phase 3 prerequisite, not a Phase 4 concern | Phase 3 entry gate added (§5); D7 reframed; §3.6 updated |
| 4 | Frame preamble / batch context, not individual frames only | Added §1.3; Phase 3 preamble list; Phase 4 offline bundle semantics |
| 5 | Transport-honest measurements (hex/base64/stderr framing plus CPU, allocations, latency) | M4/M5 rewritten; M6 per-hop disposition added; §2.6 and Phase 0 notes |
| 6 | Wire-ID lifecycle law before Phase 2 (never reassign; not IDENTITY/PK/insertion order; admitted allocator) | Normative in Phase 2 with a test; D3 reframed within the law; non-goal |
| 7 | Tighten the evidence rule: experience channel vs evidence plane; frame carries `evidenceRef` only | §7 non-goal rewritten; §3.4 tightened; Phase 1 and Phase 3 aligned |

**Review phase disposition:** Phase 0 kept exactly; Phase 1 do regardless of codec; Phase 2 after altitude separation and the lifecycle law; Phase 3 requires canonical graph identity closure and the two-tier dictionary first; Phase 4 strengthened with preamble/offline bundle semantics; Phase 5 kept later (observation altitude becomes useful there); Phase 6 correctly deferred.

---

## 10. Phase 0 evidence and disposition (Wave 0, 2026-09-24)

Four read-only agents did the Wave 0 work, as set out in `docs/sidefx-protocol-layer-execution-strategy-2026-09-24.md` §3. Rows labelled FORECAST come from a scratch sizing model: it is not a codec, and it is not resolver code. No numeric target is proposed (rubric §5).

### 10.1 Captures

| Fixture | Bytes (gz → raw) | sha256 (raw) | Run |
| --- | --- | --- | --- |
| `conformance/corpus/performance/equity-observation.post-shape.v1.json.gz` | 102,199 → 2,800,765 | `57f43109…5b3a` | `capability observe resolve-equity-market-price-evidence --input QQQ --trace`. Exit 0, `EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED`. 1,078 observations and 207 timing lines. |
| `conformance/corpus/performance/hello-observation.post-shape.v1.json.gz` | 7,387 → 118,620 | `52ba1a35…481c` | `capability observe hello-world-sql --input Sidney --trace`. Exit 0. 26 observations and 267 timing lines. |

- **Format:** `observation-lane-capture.v1`, the verbatim stderr lines.
- **Kernel:** the installed C# kernel `a2cf7f55…`, built from SDA `ed97d67`. The later commits change no C# lane bytes.
- **Digest basis:** the metadata records `digestBasis: pre-U3, host-expanded` (G2).

### 10.2 Where the bytes are (equity `--trace`, one run)

| Hop / item | Bytes | Note |
| --- | ---: | --- |
| Kernel stderr, total | 2,641,927 | Local pipe |
| `execution-graph-captured.v1` | 1,283,249 (48.6%) | One record per run. The host moves it to `GET /graph`. A frame would not touch it. |
| Testimony lane (1,077 events) | 1,293,514 (49.0%) | Per event: p50 1,179 B, p99 2,322 B, max 3,283 B. None exceeds the 4,096 B host bound. |
| `SFX_TIMING` lines | 65,164 (2.5%) | The host drops them. They are 79% of hello's stderr. |
| **Host → consumer SSE** (the experience channel) | **1,462,266** | Not compressed today (`server.ts:220`) |
| 8787 ring (one default run) | 1,309,719 | 98.0% is the graph record. Observer-added members are 22.6% of the remainder. p90 latency of 493 ms comes from launcher batching, not from bytes. |

**Measured byte breakdown of the lane.** It differs from §2.5, which used a pre-shape corpus:

| Category | Share | §2.5 figure |
| --- | ---: | ---: |
| Identity | 48.3% | 68.5% (`selectedEdgeIds` never reaches the lane) |
| Property names | 20.8% | |
| Presentation (`display`) | 11.8% | |
| Kind / time / order | 10.3% | |
| Evidence | 4.9% | |
| Enums | 1.7% | |

### 10.3 Alternatives on the equity lane (M2–M4; all round trips 1077/1077, digest-equal)

| Step | Lane bytes | Incremental | Host SSE, gzip with a flush per event |
| --- | ---: | ---: | ---: |
| As emitted | 1,275,205 | | 98,326 (vs 1,462,266 raw: −93%) |
| + G8 (evidence members removed) | 1,206,469 | −68,686 (5.4%; capped by the invocation budget) | |
| + drop `occurrenceId` (529/529 equal `cellExecutionId`) | 1,115,371 | −91,098 | |
| + drop `display` (re-derivable, but see R3) | 953,790 | −161,581 | 76,081 |
| + positional JSON (A2) | 688,783 | −265,007 | ~39,557 (one-shot gzip stream) |
| FORECAST frames after G8+A3, raw / base64-SSE / base64-SSE with a flush per event | 49,009 / 75,460 / **40,998** | | |

**What a codec would add beyond A1 + G8 + A3 on the experience hop:** about 35 KB per equity trace run (76,081 → 40,998 B, flushed per event). That is 2.4% of today's raw SSE. The cost would be:
- a codec in three languages;
- a dictionary;
- a decoder in every consumer.

The FORECAST scratch codec shows no CPU advantage either:

| Operation | Frames (ms per 1,077 events) | JSON (ms) |
| --- | ---: | ---: |
| Encode | 10.6 | 2.7 (`stringify`) |
| Decode | 4.5 | 1.6 (`parse`) |

Consumers that render the circuit fetch the graph (gzip 42.6 KB) either way.

### 10.4 Disposition of A1–A7

| # | Disposition | Basis |
| --- | --- | --- |
| A1 transport gzip | **Defer.** Revisit when a consumer of the host feed is not co-located with the host. | It is the biggest lever on the only hop that could be remote (−93%, no schema change). But today the website server and `sda-telemetry` read the host locally, and turning compression on is new behaviour in the hand-authored host (G14). |
| A2 positional JSON | **Defer** | −27.8% raw, but only about 6% once gzipped (52,124 vs 55,333). It is a consumer contract change with most of a codec's burden. |
| A3 remove derived members | **`occurrenceId`: needed now** (rows only, U1). **`display`: defer** (R3). **Observer members:** covered by D6. | W0.3: `occurrenceId` has no reader on the lane. `display` is required by its contract and by the filters, and a consumer must evaluate the declared transformation before it can be removed. |
| A4 G8 evidence separation | **Needed now** (rows only, U1) | Builder rule 2026-09-23. Set `providerEvidence` to `[]` and keep the key; drop `shapes`. |
| A5 declared projections | **Defer** | The per-run 1.28 MB graph record could be served per version by the declared compile-only verb (`ed97d67`). Only the local pipe gains. Revisit when the stderr hop is measured as a cost. |
| A6 CBOR / MessagePack / protobuf | **Defer** (not measured) | After A1, the remaining gap to frames is about 35 KB per run. |
| A7 no wire change | Baseline | |

**M6 per hop:**
- **Kernel→host:** keep JSON. It is a local pipe, and the host rebuilds JSON immediately.
- **Host→consumer:** A1 is enough if the hop ever becomes remote.
- **Observer hop:** no protocol work in this plan. D6 keeps the demo (builder, 2026-09-24); the observer's hand-written members remain a recorded defect and no Phase 1 observer edits land.

**D5 (builder, 2026-09-24): stop after Phase 1 — ratified.** Phases 2–4 are deferred. Revisit trigger: *a named consumer that is not co-located with the host, whose live trace exceeds a bytes-per-second or latency target the builder sets, after A1.* §1.1–§1.3 and the Phase 2–4 design remain the ready architecture for that trigger. **D6 (builder, 2026-09-24): keep the 8787 observer demo — retirement declined.** `observationKey` stays; Phase 1 O edits remain gated. **Wave 1: go**, full authority (U1 live migration, two kernel switches, commits).

### 10.5 Findings outside this plan's scope (surfaced by Wave 0)

- **Retention evicts events during the run.** An equity trace produces 1,080 host events; the host retains 1,000 (`sda-api-v1.authority.json:34`, restated at `config.ts:49`). 80 events are evicted during the run. A client that connects afterwards gets a gap starting at cursor 81. Neither G8 nor A3 changes the event count. This is a truthful-reporting failure for late viewers. **(Wave 2 correction — see §12.2: the live convention includes `run.admitted`; for this capture it is 1,081 host records / 81 evicted / `retainedFrom` 82, and the disclosure fields now ride every page and the run resource.)**
- **Host-style JSON input does not bind for hello.** Run with the host's argv (`--input {"name":"Sidney"} --input-type json --json`), hello prints `Hello null!`. Not investigated.
- **The kernel emits `SFX_TIMING` without being asked.** It does so under the host's environment (205 lines for hello), and the host discards every line.
- **The documented proof command is wrong.** `--trace` is valid only on `capability observe`, not on `invoke` (`KernelEntry.cs:372`).
- **Kernel and declared glyphs differ.** `display-output.mjs:8` renders `unobserved` as `—`; the declared presentation uses `–`.

---

## 11. Wave 1 close-out (2026-09-24)

**Status:** Wave 1 complete. Phase 1 closes; Phases 2–4 are **Defer** with the §10.4 trigger; Phases 5–6 unscheduled. D5 and D6 were answered by the builder and are recorded in the header and strategy §5.

### 11.1 Units, commits and releases

| Unit | Commit(s) | Result |
| --- | --- | --- |
| **U1** estate allowlist (rows only) | sfx-embody `494af5e` | `read-observation-telemetry-authority` re-declared: `providerEvidence []` (key kept), `shapes` removed, `occurrenceId` removed from `observationFields`; installed definition digest `37afde35e08e1277d7a0bd7a2e1681d61d7207c6efce8d80b1b72855c3ea3e92`; dry run + from-transaction preflight + install + declared-read verification all green |
| **U2** kernel filter parity | SDA `68c7c41` | 40-vector corpus `conformance/corpus/kernel/observation-filter.v1.json` + schema; C# reference verified 40/40 (no production change); Node and Python gained shapes, recursive deny, payloadRef, `failureMessage` clipping and the event/invocation budgets; Python top-level bool rejected |
| **U3** G2 closure | SDA `e398cd5` (branch `sidefx-u3`, rebased onto U2, fast-forwarded) | Declared vault locator stays canonical and expands only at realization (C#/Node boot expansion removed); Node normalizer pinned to root collation; Python string-array sort ordinal; host-invariance vector green in all three languages |
| Kernel release #1 | sfx-embody `6b5570d` | installed `a4d42641…` from SDA `68c7c41`; rollbacks `a2cf7f55` and earlier retained |
| Kernel release #2 | sfx-embody `8993713` | installed `3224b653…` from SDA `e398cd5`; rollbacks retained |
| Corpus re-capture | SDA `df1b42b` | `equity-observation.v1` re-captured on the U3 kernel (6,520,651 B raw, digest `f3056461…`, no user-profile paths, 873 cells/920 edges); benchmark replay 5/5 |
| Consumer fixtures | sfx-platform `78c8817` (pushed `7ac170c..78c8817`) | `run-resolve-equity-market-price-evidence.json` (4,797,776 B, 36 pages) and `equity-rejected-trace.sse` (2,975,976 B) re-captured on `f3056461…`; mapping outputs regenerate byte-identically; 57/57 fixture tests green |

### 11.2 Proofs

- **U1 lane (equity, kernel `a2cf7f55` + U1 rows):** total stderr 2,641,927 → 2,482,127 B (−159,800). Attribution: `occurrenceId` −91,098 B, evidence/shapes −68,736 B; residual +52 B is run-variable values. Zero removed members remain on the lane; `cellExecutionId` unchanged.
- **U2/U3 suites (post-rebase):** C# 189/189; Node 52/52 + `test:sej` 257/257; Python 558 passed.
- **U3 digest invariance:** equity `canonicalGraphDigest = sha256:f3056461…` byte-identical under the default and `SIDEFX_PROCESS_ISOLATION=appcontainer` profiles; the vector fixture digest `sha256:9fe05958…` identical on alpha/beta/redirected hosts in C#, Node and Python; string-order `sha256:85d65af7…` (Python was `01cba438…`).
- **Invocation proof (released kernel):** equity `observe --trace` exit 0, `EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED`, 1,078 observations, no `providerEvidence`/`occurrenceId`/shape members, graph record digest equals the compile digest, no host path anywhere in the record.

### 11.3 Findings surfaced by Wave 1 (candidates for their own units)

1. **`appcontainer` isolation poisons the install root for later low-integrity runs.** `ProcessIsolation.cs:592-612` adds a package-SID `(OI)(CI)(RX)` ACE to the kernel entry directory; subsequent default-profile invocations fail with `0x80008085` (apphost cannot resolve the executable path). The orchestration repaired the installed root by removing the ACE (`icacls ... /remove:g "*S-1-15-2-…"`); `appcontainer` and `off` still run. **Needs a kernel unit.**
2. **Observation-benchmark capture gap:** the CLI `--json` delivery has no top-level `capabilityId`, which `capture` requires (`Program.cs:30`); the re-capture composed it manually. README fix owed.
3. **Annotation withheld:** the sfx-platform re-capture worktree prepared the post-U3 note for `docs/circuit-event-material-baseline-2026-09-23.md:37` but it was **not** committed because the builder holds uncommitted edits to that same file. Text to apply:

   > Re-capture basis (2026-09-24, post-U3): the equity fixtures were re-captured on the host-invariant U3 kernel (SDA `e398cd5`, installed kernel `3224b653…`); both equity captures now report `sha256:f3056461b869139d9dbb673793409b4698612f75abadb734cccd2261a52cef1f` (was `sha256:b7772ac1…`); hello-world is unchanged (`sha256:8b859397…`); mapping outputs regenerate byte for byte.

4. **Node U3 test coverage gap:** the Node host-invariance test does not assert `authorityDigest` (C# and Python do).
5. **Vector bookkeeping:** the U2 vector's `divergences` field still records the pre-fix Node/Python state.
6. **Runner path bug (pre-existing):** `conformance/execution-graph/run-mechanic-conformance.mjs:15` does not URI-decode its path, so it fails in any repo path containing a space.
7. **Earlier findings — Wave 2 status:** retention disclosure is implemented (U9; the true convention is §12.2 — the "1,180" here was a transcription slip and the "1,080/80/81" came from a harness that omitted `run.admitted`); hello host-style JSON input binds and admits (U13/U13b); `SFX_TIMING` is capture-gated (U10); the unobserved glyph follows the declared presentation; the latent `authorityDigest` leak is closed in C#/Node/Python (U12; Java/Go/C++ owed); CR8 status in the transistor doc still stands. See §12 for the close-out.

---

## 12. Wave 2 close-out — Execution Integrity and Observation Truth (2026-09-24)

**Status:** complete. `docs/next-wave-focus.md` is the directive this wave executed. The D5 trigger remains unmet and **no U4–U7 work started**.

### 12.1 Units, commits, releases

| Unit | Commit(s) | Result |
| --- | --- | --- |
| **U8** process-isolation ACL lifecycle | SDA `903b8fa` | The appcontainer package-SID grant is retired on every in-process exit and made idempotent; default → appcontainer → default → appcontainer → off green with the admitted ACL restored; the test fails with retirement disabled |
| **U9** retention truthfulness | SDA `10115a1` | Pages and the run resource carry `retainedFrom`/`evictedCount`/`partial`; the gap carries `reason: "retention"` + `evictedCount`; authority digest `ae6071b3… → 3baa0f98…`; host suite 29/29 |
| **U11** digest parity hardening | SDA `b6922ed` | The Node host-invariance test asserts `authorityDigest` on every host; the U2 divergence metadata now records `reference` for C#/Node/Python |
| **D1** docs hygiene | SDA `82552f9` | Benchmark capture README documents the identity composition; `CAPTURE_CAPABILITY_ID_MISSING` fails fast; no editable `invoke --trace` occurrence existed |
| **D2** runner path | SDA `4fe6647` | `fileURLToPath`; 157/157 vectors from a spaced path, no regression |
| **glyph parity** | SDA `754ecda` | `unobserved` is the declared en dash U+2013 in the Node, Python and C# renderers |
| **U10** capture-gated timing | SDA `20a39c7` | Emission is `capture` only in the three kernels; the launcher binds capture on `--trace` or an enabled observability sink; docs updated; 0 lines without capture, 113 with |
| **U12** authorityDigest hardening | SDA `6ef0f9e` | Capability-shaped fast path normalized to the declared sources; the three compilers hash the declared set only; the new vector proves input-independent digests (before `a8bbbb7e…`/`d0f7527c…`, after `a059f799…`/`9fe05958…`); Java/Go/C++ owed |
| **U13** input binding | SDA `984388a` | Bind + admit: `Hello Sidney!`; wrong shapes refuse `CAPABILITY_INPUT_JSON_REJECTED`; JSON-string double-parse fixed; Node catalog digest parity aligned |
| **U13b** compile-only admission | SDA `89eb86c` | Compile-only skips binding/admission; `capability compile --input {}` and `GET /v1/capabilities/{id}/graph` return the graph again (proof: exit 0, `f3056461…`, host 200) |
| **Kernel releases** | sfx-embody `e87e25c`, `62749b4` | `bb575b86…` from SDA `984388a`, then `8401abab…` from SDA `89eb86c`; rollbacks `bb575b86`, `3224b653`, `a4d42641`, `a2cf7f55` retained |

### 12.2 Retention convention (corrects §10.5 and §11.3)

The live host appends exactly: each parsed observation + one `graph.captured` fold + `run.admitted` + `run.started` + `run.exited`. Measured (U9): kernelObservationCount **1,076**; hostEventCount **1,079**; retainedEventCount **1,000**; evictedEventCount **79**; retainedFrom **80**. For the §10.5 capture (1,078 observations) the same convention gives 1,081 host records / 81 evicted / `retainedFrom` 82; the §10.5 "1,080/80/81" came from a Wave 0 harness that omitted `run.admitted`, and §11.3's "1,180" was a transcription slip. Retention size stays 1,000: the disclosure is the invariant; a fixed bound cannot satisfy the law.

### 12.3 Proofs (installed build `8401abab…`, SDA `89eb86c`)

- **U8:** copy of the installed root: default → appcontainer → default → appcontainer → off all exit 0; `icacls` shows no `S-1-15-2-*` ACE after every step and the exact admitted DACL; the real install root's default run is clean.
- **U13/U13b:** `{"name":"Sidney"}` → `Hello Sidney!`; `"Sidney"` → `Hello Sidney!`; `{"nome":"Sidney"}` → exit 4 `CAPABILITY_INPUT_JSON_REJECTED` with no greeting; `capability compile … --input {}` → exit 0, `f3056461…`, identical for wrong/no input; host `GET /v1/capabilities/{id}/graph` → 200 (equity `f3056461…`, hello `8b859397…`).
- **U10:** `--json --trace` without capture → 0 `SFX_TIMING`, 0 B stderr; `SFX_TIMING_CAPTURE=1` → 113 lines (35,571 B).
- **U12:** vector both inputs `authorityDigest=a059f799…`, `canonicalGraphDigest=9fe05958…`; equity compile digest input-independent `f3056461…`; zero recorded-digest drift across all fixtures.
- **U9:** one host equity run: 1,079 host records, retained 1,000, evicted 79, every page `partial: true`; a bounded-retention hello run proved `gap {requestedAfter:0, oldestCursor:22, reason:"retention", evictedCount:21}` and the run resource `{retainedFrom:22, evictedCount:21, partial:true}`.
- **Suites (merged main):** C# 202/202; Node 60/60 + `test:sej` 259/259; Python 575 passed; mechanic runner 157/157 from a spaced path.

### 12.4 Residuals and candidates

1. **U8 residuals:** a hard kill between grant and retirement leaves the ACE; recovery requires the next appcontainer launch or manual `icacls` (a default run dies in the apphost first); concurrent appcontainer runs sharing one entry root can race the retirement. The comment at `ProcessIsolation.cs:648-649` overstates self-heal.
2. **U9 residual:** SSE-only clients that connect inside the retained window see no gap; the paged endpoint and run resource carry `partial`. Pre-existing CRLF/autocrlf digest hazard on `sda-api-v1.authority.json`.
3. **U10 governance:** capture intent is still the `SFX_TIMING_CAPTURE` env binding, not declared observation authority (recorded future seam); C# has no human `render-console` line (pre-existing).
4. **U12 owed:** Java `SemanticExecutionGraphCompilationProvider.java:21` + `SemanticExecutionGraphCompiler.java:28-29`; Go `graph_compilation_provider.go:14` + `graph_compiler.go:73-75`; C++ `execution_graph_compilation_provider.cpp:31` + `execution_graph_compiler.cpp:239`.
5. **U13 residuals:** an already-parsed JSON string whose content is itself valid JSON is double-parsed then refused (fails closed, all three, identical); no-declaration input stays verbatim and is not admitted; scalar/text binding does not admit; Node's schema-admission provider no longer treats an absent `schemaDigest` as a mismatch (behavior change aligned with the other languages).
6. **Still owed from §11.3:** the withheld sfx-platform baseline annotation (apply after the builder's local changes are resolved); CR8 status in the transistor doc.
7. **Wave 2 checklist:** all ten success items verified in the proof report, including "no U4–U7 work started".
