# SideFX protocol layer — foundations and observer wiring plan (2026-09-24)

**Status:** Proposed. The protocol layer remains **frozen behind D5** (`docs/sidefx-protocol-layer-implementation-plan-2026-09-24.md` §10.4/§12). This document is the unfreeze blueprint and the observer-wiring plan. It commits no protocol code and starts no U4–U7 work. It incorporates the builder's corrected framing: *snapshot determinism, not cross-version identity stability*; *canonicalization decides meaning, encoding decides representation*; and the de-risk sequence **P0 → P1 → U4 → U5 → U6 → U7**.

**Basis:** four read-only research passes (A: snapshot/symbol determinism; B: canonical record + encoding corpus; C: live carrier + dictionary availability; D: observer wiring) against SDA `main`, sfx-embody `62749b4` (installed kernel `8401abab…`), sfx-platform `78c8817`, and the live demo observer on :8787 (instance `2ca4c743057f5c218f550e77`, health ok).

**Governing:** the intent's law (`docs/SideFX protocol layer.intent.md:672`), the plan's §1.1–§1.3 and §7, the strategy's R1–R3 and §2.3 unit protocol, ADR-0013/0015, the rubric/transistor, and D6 (keep the observer demo; no Phase-1 observer edits).

---

## 1. The four laws (frozen)

1. **Global semantic identities are durable; graph-local wire identities only need determinism within a pinned canonical graph.** The address is `(canonicalGraphDigest, cellRef)`.
2. **Canonicalization decides meaning equivalence; encoding decides representation.** The codec shall not decide equivalence.
3. **Unknown values stay unknown; deprecated values decode to their canonical value; no wire ID is ever invented for an undeclared value.**
4. **The graph-local symbol table is derived from the public projection under the pinned canonical graph, in the declared canonical identity order.**

---

## 2. Corrected barrier model and sequence

| Barrier | Restated | Sequence |
| --- | --- | --- |
| **A — canonical graph snapshot identity** | Every runtime derives the same canonical digest **and the same ordered graph-local symbol table** from an admitted graph. Cross-version semantic identity (bookmarks, diffing, evolution) is valuable but not a prerequisite; positional `operation.{n}` hardening is a separate program (**Canonical Architecture Identity Hardening**). | **P0** graph-symbol determinism |
| **B — cross-language canonical byte contract** | One canonical semantic record → identical bytes and identical decode in C#, Node and Python. | **P1** canonical record + encoding corpus v1 first; then U5 |
| **C — declared carrier + lifecycle** | A governed carrier for **live** frames and a **separate** persistence story for archival decoding. Live needs dictionary availability, not persistence. | Declarations land before/with U5; archival is Phase 6 |

```
D5 trigger → P0 → P1 → U4 dictionary → U5 frame → U6 consumers (+observer wiring) → U7 pin/prove/bundle
```

P0 and P1 are provable with **no wire change**, so they can land (if authorized) while D5 stays intact.

---

## 3. Foundation A evidence — P0 graph-symbol determinism

**What exists.** The public projection already carries cells, edges, ports and edge `groupId`s (`kernel/schemas/execution-graph-captured.v1.schema.json:18-58`; builders: Node `execution-graph-captured.js:80-128`, C# `SemanticExecutionGraphScheduler.cs:1768-1808`, Python `execution_graph_captured.py:100-162`). The U3 canonical digest is host/locale-invariant in all three languages (`normalizer.js:3`, `SemanticExecutionGraphCompiler.cs:1153-1278`, `semantic_execution_graph_compiler.py:22-185`), and the string-array order everywhere is **UTF-16 code units** (Node default sort, C# `StringComparer.Ordinal`, Python `encode("utf-16-be")`).

**What is missing.** No table definition, derivation, digest, or vector exists anywhere (grep finds prose only). `providerSlotId` is **not in the projection** (the schema strips provider slots; 831 slots in the equity graph), group attributes are absent, and edge ids share the `cell:` prefix, so the table must be typed.

**Probe results (scratch, read-only).** A candidate table `{canonicalGraphDigest, cells[], edges[], ports[], groups[]}` (0-based indices, deduped ports/group links, `sha256` of canonical JSON) was derived from the same projections in Node, Python and C#:

| Fixture | Digest | cells/edges/ports/groups | tableDigest | Cross-language |
| --- | --- | --- | --- | --- |
| hostLocator | `9fe05958…` | 7/6/14/0 | `daf2a04409c088e33442f4733cb429ca95b75c643414e1f7b4a31ede2b1f57a4` | Node = Python = C# |
| stringOrder | `85d65af7…` | 4/3/8/0 | `b102a46bf8e510ecd6b3a3ccf439ffa61c1894bc8da23aa12a5bb878b186b939` | Node = Python = C# |
| equity corpus | `f3056461…` | 873/920/1746/48 | `ad9246d65a2c979959f7a73321b0da0b73bee85deab5c07475011522e6af7b27` | Node = Python (C# spot-checked) |

**The order that bites.** The projection arrives in the graph's *collation* order, which differs from every candidate identity order at hundreds of positions in the equity projection (639 cells / 848 edges). **Index-order into the projection is not a valid derivation**; the derivation must re-sort explicitly. All three candidate orders coincide on the declared id alphabets (`projectionId`/`semanticId`, ASCII) — 3,628 identities checked, 0 outside the alphabet — but the law must still state one order (recommend **UTF-16 code units**) because Python's default `sorted()` is code-point order.

**Decisions (see §8):** provider-slot scope (recommend keying provider identities by `cellId`; no projection change in P0); table = identity-only (no group attributes); typed tables; 0-based, deduped; document that entity collation order ≠ identity order.

---

## 4. Foundation B evidence — P1 canonical record + encoding corpus

**The risk is real today.** The three live canonicalizers disagree on one semantic record; through the real observation filters with a `payload`/`payloadRef` shape:

| Record | C# | Node | Python |
| --- | --- | --- | --- |
| payload keys `{U+10000, U+E000, b}` | `sha256:012ecd02…` / 35 B | `sha256:6282ac4a…` / 24 B | `sha256:d4ff852d…` / 24 B |
| `{"s":"😀café\u2028/<>"}` | `sha256:655b512b…` / 34 B | `sha256:82cd9985…` / 23 B | `sha256:82cd9985…` / 23 B |

Probed divergences: number form (`1.0`, `1e21`, `-0`, uint64/int64 beyond 2^53), key order for astral keys (UTF-16 vs code points), C# escaping astral/U+2028/29/DEL even under `UnsafeRelaxedJsonEscaping`, duplicate keys (C# keeps both, Node/Python last-wins), lone surrogates (C# refuses, Node/Python differ), and timestamps already live in testimony (`.fff`, `.fffffff`, 6f `+00:00`). The doctrine already names RFC 8785/JCS (`docs/architecture-at-scale-and-enterprise-evolution.md:495,793`).

**What is missing.** No canonical record definition, no encoder/decoder, no value dictionary rows, no cross-language canonicalization test, and no host/consumer decode seam.

**Corpus v1 skeleton** (mirrors the U2 vector conventions; ~172 cases):

```
conformance/corpus/kernel/canonical-encoding.v1.json
kernel/schemas/kernel-canonical-encoding-conformance.v1.schema.json
languages/csharp/tests/ScenarioKernel.ConformanceTests/CanonicalEncodingConformanceTests.cs
languages/typescript/test/conformance/canonical-encoding.conformance.test.mjs
languages/python/tests/conformance/test_canonical_encoding_vectors.py
```

Vector families: `normalize` (canonical form), `roundtrip` (canonical record ↔ CE1 bytes), `decode` (unknown/deprecated/undeclared IDs). Categories: presence (12), primitives (16), number boundaries (20), Unicode/escapes (28), key order (14), nested/arrays (14), enums (20), timestamps (12), round-trip/bounds (20), non-wire guards (16).

**Minimal CE1 value codec (not the wire):** `0x00 null, 0x01 false, 0x02 true, 0x03 int (zigzag+LEB128), 0x04 double (IEEE-754 BE), 0x05 string (uvarint len + UTF-8), 0x06 array, 0x07 map (sorted keys), 0x50 enum (uvarint ID), 0x51 unknown enum, 0x60 timestamp (epoch-ms)`. Laws: `decode(encode(x)) = x`; `encode(decode(b)) = b`; equal records → identical bytes; no invented IDs; deprecated ID → canonical value; undeclared ID fails closed. CE1 carries **no preamble, no `dictionaryDigest`, no graph ref, no frames** — it does not touch D5.

**Decisions (see §8):** key-order standard (recommend JCS), number domain and `-0`, string/escaping policy (recommend raw UTF-8, no normalization, lone surrogates and duplicate keys refused — requires a custom C# writer), timestamp form (recommend `.sssZ`), unknown-value policy (recommend preserve with the unknown tag).

---

## 5. Foundation C evidence — declared live carrier + dictionary availability

**Hop table (compressed).**

| Hop | Framing | Owner | Notes |
| --- | --- | --- | --- |
| Kernel stderr | `SFX_OBSERVATION <json>` (C# `KernelEntry.cs:637-646`, Node `entry.mjs:409-423`, Python `entry.py:613-619`); `SFX_TIMING` only under capture (`CommandTimeline.cs:85`) | Resolver (0), filtered by the declared 43-field authority | capture is env (`SFX_TIMING_CAPTURE`), not declared authority |
| Launcher | batch ≤10 / 250 ms, POST array, best-effort; sink from `sfx-embody/sfx.config.json:26-29`; capture bound on `--trace` or sink in the **source** (`sfx.ps1:169-172`) | Hand-authored; installed copies are pre-U10 (`2C29D2FB…` vs source `9C15009E…`) | governance digest stale |
| Observer :8787 | `POST /events` → `{seq, observationKey, receivedAt, kind, glyph, cls, text, payload}`; SSE `data:` only; ring 2000 | Hand-authored demo; D6 keep; R3 defect recorded | port contested; no decoder allowed |
| Bridge | validates `seq`/`observationKey`, batch 32, POST external observations | Hand-authored consumer; R2: must import the Node decoder | — |
| Fractal Lab intake/observer | key-preserving publish, SSE out | Consumer repo | — |
| sda-api host | parse/rebuild/bound; pages + SSE; U9 disclosure (`partial`/`evictedCount`) | Hand-authored, G14; R2 allows one import+dispatch | evidence resolver 501 |
| Website / sda-telemetry | server-side decode / page drain | Consumers | browser gets decoded objects |

**Measured (equity, one run):** stderr 2,641,927 B; graph record 1,283,249 (48.6%); testimony 1,293,514 (49.0%); timing 65,164 (2.5%); host SSE 1,462,266 raw; gzip −93% (98,326); frames forecast 49,009 raw / 75,460 base64 / **40,998** base64+flush (≈35 KB/run better than A1+G8+A3).

**Recommendation when the trigger trips.** First live frame hop = **host→consumer** (the only hop the trigger can make remote; single fan-out decode point), carried as an SSE media-type/event variant with base64 inside (B3+B1). Kernel→host keeps JSON (local pipe). Observer hop carries frames opaquely (no protocol work there). A declared carrier can land **with zero codec**: declare record kind/prefix and carrier policy as rows/schema with a JSON payload.

**Dictionary availability without persistence:** the declared read (`sfx capability invoke read-protocol-dictionary --json`) plus a digest-pinned published artifact (precedent `sfx-platform/scripts/publish-circuit-presentation.mjs:44-105`) is enough for live decode. Archival decode (finished runs, replay, chain-of-custody) needs Phase 6 durability (in-memory 200 runs / 1,000 events, no run list, 501 evidence).

**Consumer decode map (R2):** one decoder per language; the host grows G14 by exactly one import+dispatch; the bridge, website server and `sda-telemetry` import the Node decoder; the browser only if it ever receives frames. No decoder, dictionary, or second authority in the observer.

---

## 6. Observer wiring (Foundation D) — the target end state

**Current wiring:** launcher (sink) → `observe-server.mjs` :8787 → `demo/circuit/app.js` and `fractal-lab-providers/telemetry/bridge-sfx-observer.mjs` → Fractal Lab intake/observer. Live proof this session: one hello run produced 21 records (run-start 1, delivery-phase 11, graph 1, observation 2, launcher `command-timing.v1` 5, run-end 1), unique `observationKey`s `sfx-observer:2ca4c743…:51…71`.

**Frame carriage at the observer (proven by probe):**
- `payload.frame` (base64 or hex) rides **verbatim**; the observer never decodes it and only the summary degrades to a generic hint (its `glyph/cls/text` read named members only). Sibling members of `payload` are dropped, so the frame must be inside `payload` (or the whole payload of a `kind:'frame'` envelope, also proven).
- The observer stays a dumb relay — **no observer edits**, satisfying D6/R3. A launcher-side `SFX_FRAME` prefix is the later kernel-hop option (governed launcher edit + digest update).

**Decode placement:** the bridge imports the Node decoder (R2) and reproduces the canonical record, preserving `seq`/`observationKey` continuity and pinned preamble digests across batch/reconnect. The demo page stays JSON-only until a D6-gated served-file change; alternatively the bridge's decoded records flow to Fractal Lab.

**Launcher prerequisite:** reinstall `sfx.ps1`/`sfx.cmd` from the source (three-line U10 capture-binding diff) to both install locations, update `governance/sej-migrations/operator-surface-law-2026-09-21.json` launcher digest, and re-run the launcher tests. Without it, sink runs carry testimony but no kernel timing spans.

**Proof plan (commands):** `node demo/dispatch-pair/verify-run-scoped-sse.mjs`; hash check of both launcher copies; one launcher run with an SSE recorder on `/events?run=next` (assert `seq` continuity, unique keys, zero operator stderr, latency); a scratch bridge intake stub with a scratch frame encoder/decoder proving byte equality at the observer and canonical decode at the bridge; the demo page opened before the run (live-only).

---

## 7. Lane plan — how many lanes

**Observer-wired minimum: 21 lane-tasks across 5 waves.** Full protocol layer adds 6 more (U6 host/site + U7) = **27**.

| Wave | Lane | Role | Writes (exclusive) | Parallel group |
| --- | --- | --- | --- | --- |
| **F0** (P0) | F0-V | vector/contract author | `kernel/schemas/graph-symbol-table.v1.schema.json`, `conformance/execution-graph/graph-symbol-table.v1.json` | 1 |
| | F0-C# / F0-Node / F0-Py | language lanes ×3 | each own `languages/<lang>/` tree (derivation + one vector test) | 2 (parallel, disjoint) |
| | F0-Ver | verifier | none | 3 |
| **F1** (P1) | F1-V | corpus author | `conformance/corpus/kernel/canonical-encoding.v1.json` + schema | 1 (after builder rulings R2–R4/R7) |
| | F1-C# / F1-Node / F1-Py | language lanes ×3 | own `languages/<lang>/` tree (canonical record + CE1 codec + corpus reader) | 2 |
| | F1-Ver | verifier | none | 3 |
| **F2** (U4) | U4-E | estate author | `sfx-embody/sql/migrations/` pair | 1 |
| | U4-Ver | verifier | none | 2 |
| **F3** (U5) | U5-V | frame spec/vector author | `kernel/schemas/`, `conformance/` frame vectors | 1 |
| | U5-C# / U5-Node / U5-Py | language lanes ×3 | own `languages/<lang>/` tree (frame encoder/decoder) | 2 |
| | U5-Ver | verifier | none | 3 |
| | U5-Rel | orchestrator release | kernel build/install/switch + launcher reinstall | 4 (serial) |
| **F4** (U6 + observer) | U6-Obs | observer lane | launcher reinstall + governance digest; bridge import of the Node decoder; scratch proof harness (bridge/demo files where needed) | 1 |
| | U6-Host | host lane | `services/sda-api/**` (one import + dispatch; preserve lane/U9 rules) | 1 (parallel with U6-Obs) |
| | U6-Site | consumer lane | sfx-platform **worktree only** (server-side decode) | 1 (parallel) |
| | U6-Ver | verifier | none | 2 |
| | U6-Rel | orchestrator release | host rebuild; observer/bridge restart; end-to-end proof | 3 (serial) |
| **F5** (U7) | U7-A | pin/prove lane | preamble enforcement + consumer parity proofs | 1 |
| | U7-B | bundle lane | offline bundle semantics (preamble + dictionary + frames) | 1 (parallel) |
| | U7-Ver | verifier | none | 2 |

**Cross-wave rules:** F0 and F1 may run concurrently only in separate worktrees (they touch different files but the same resolver trees); default is F0 → F1. F2 is estate-only and can overlap F1. F3 needs U4 installed and the P0/P1 vectors green. F4 has the 8787 lock (nobody binds it; scratch servers use ephemeral ports) and the sfx-platform dirty-tree rule (worktrees). One writer per resource: estate DB (U4-E), installed kernel/launcher (orchestrator releases), `main` (orchestrator commits only). Every language lane runs its native suite; every unit gets a fresh verifier and one commit.

**Critical path:** F0-V → F0 languages → F0-Ver → (F1-V → F1 languages → F1-Ver) → U4 → U5 → U5-Rel → U6-Obs/U6-Ver/U6-Rel → U7. The observer wiring finishes in F4; U6-Host/U6-Site and all of F5 are not on the observer path.

---

## 8. Decisions required (builder)

| # | Decision | Recommendation |
| --- | --- | --- |
| DP0-a | `providerSlotId` scope in the symbol table | Key provider identities by `cellId` in P0; extending the projection is a separate change |
| DP0-b | Table shape/order/indexing | Identity-only, typed tables, 0-based, deduped ports/group links, **UTF-16 code-unit order**, `sha256(canonical JSON)` digest; entity collation order documented separately |
| DP1-a | Canonical JSON standard | Adopt **RFC 8785/JCS** key order and number grammar; raw UTF-8 strings, no normalization, lone surrogates and duplicate keys refused; C# gains a custom writer to match Node/Python |
| DP1-b | Number domain | Exact ints within ±(2^53−1); finite IEEE-754 doubles; `-0` canonicalized or refused; NaN/Inf refused |
| DP1-c | Timestamps | One form `YYYY-MM-DDTHH:MM:SS.sssZ`; other accepted inputs normalize or refuse |
| DP1-d | Unknown/deprecated values | Unknown preserved via the unknown tag; deprecated decodes canonical; undeclared ID fails closed (`UNRESOLVED`) |
| DP1-e | Re-baseline if canonicalization is unified | Sign off the digest re-baseline list before F1 lands |
| DC-a | D5 gate | Reaffirm the trigger or explicitly waive it before F3 |
| DC-b | Carrier text encoding | Base64 for live frames (hex only for debugging) |
| DC-c | First frame hop | Host→consumer (B3+B1); kernel→host keeps JSON |
| DC-d | Demo page decode | Keep the page JSON-only initially; bridge carries decoded records; a served decoder is a later D6-gated change |
| DC-e | Launcher reinstall | Approve the reinstall + governance digest update as part of F4 |
| DC-f | D3 allocator (U4) | Estate declared read, append-only rows, guard trigger refusing reassignment, binding by semantic address + version |

---

## 9. Acceptance and proofs

- **P0:** the three derivations reproduce the table byte-identically from the same projection under alpha/beta/redirected hosts (probe values above); U12 both-input case gives one table digest; zero recorded-digest drift; no `execution-graph-captured.v1` byte change.
- **P1:** every corpus vector green in C#/Node/Python; identical bytes for identical canonical records; identical decode; unknown/deprecated/undeclared handled per law; malformed refused; pre-existing suites green; CE1 explicitly not the wire.
- **U4:** read returns the dictionary; replay UNCHANGED; published artifact verifies; no graph-minted identity; ID reuse refused; covers the reduced 43-field set.
- **U5:** same bytes decode digest-equal in three languages; malformed/wrong-digest fail closed; size target measured in actual transport framing; frame ↔ canonical equality.
- **U6 + observer:** one live run through the refreshed launcher shows frames at :8787 byte-equal to what was emitted (observer opaque), the bridge decodes to the canonical record, `seq`/`observationKey` continuity holds, and the standalone proof runs without binding :8787.
- **U7:** archived bundle decodes with no estate access; frame and JSON paths render identically on both consumer stacks.

Production commands remain plan §8 (C# conformance, Node test entries, Python conformance, host suite, cross-language harness).

---

## 10. Risks and what prolongs it

1. **Unifying canonicalization changes digests** (equity `f3056461…`, hello `8b859397…`, host-invariance `9fe05958…`) and timestamp forms already differ in live testimony. The re-baseline list and sign-off are a wave of their own.
2. **C# cannot emit Node/Python-identical bytes** for astral/U+2028/29/DEL under the built-in writer; a custom writer is owed, and Node's int53 ceiling constrains the number domain.
3. **Three-language parity is where the bugs live** — proven twice (G2, U12) — so P1 is vector-first and F1 language lanes run concurrently only on disjoint trees.
4. **Observer wiring is constrained** (D6 keep, R3, contested :8787, closed file map). Frames ride `payload.frame` opaquely; any decoder/demo change is gated.
5. **Launcher drift:** installed `2C29D2FB…` vs source `9C15009E…`; sink runs lose kernel timing until F4 reinstalls and updates governance.
6. **Dictionary lifetime** (`introduced_at`/`deprecated_at`) must exist in U4 or U7 bundles go undecodable after drift; archival decode remains Phase 6.
7. **U8 residuals** (hard-kill ACE; concurrent appcontainer runs) sit on every kernel release in F3/F4.

## 11. Non-goals

- No protocol code before the D5 gate is reaffirmed or waived.
- No cross-version semantic identity work (operation-ID hardening) in these foundations.
- No decoder, dictionary, summarizer or second authority inside the observer or any hand-authored surface.
- No frames on the canonical wire without P0+P1 green; no derived/presentation members on the wire.
- No archival/replay persistence in this plan (Phase 6).
- No new hand-authored executable surface outside resolver bodies; consumers import the one decoder per language.

---

## 12. Execution record

### 12.1 Rulings adopted at the start of wave F (2026-09-24)

The builder directed "spin some agents and get this done". The §8 recommendations for the foundations (F0/F1) are adopted as stated:

- **DP0-a:** provider identities are keyed by `cellId`. No `providerSlotId` table, and no projection change in P0.
- **DP0-b:** identity-only, typed tables (`cells`, `edges`, `ports`, `groups`); 0-based; ports and group links deduped. Order is **UTF-16 code units**. The table is derived from the public projection and **explicitly re-sorted**; projection (collation) order is never used as index order. `tableDigest = sha256` over the canonical JSON the kernel already uses for `canonicalGraphDigest`, so F0 does not depend on F1.
- **DP1-a:** RFC 8785 / JCS key order and number grammar. Strings are raw UTF-8 with no normalization. Lone surrogates and duplicate keys are refused. The C# canonical-record writer is custom.
- **DP1-b:** integers are exact within ±(2^53−1); doubles must be finite IEEE-754; `-0` canonicalizes to `0`; NaN and Infinity are refused.
- **DP1-c:** canonical timestamps take one form, `YYYY-MM-DDTHH:MM:SS.sssZ`. Other accepted inputs are normalized; anything else is refused.
- **DP1-d:** an unknown value is preserved under the unknown tag; a deprecated value decodes to its canonical value; an undeclared ID fails closed (`UNRESOLVED`).
- **DP1-e:** F1 adds the canonical-record encoder and CE1 as **new** resolver functions. It does not change the existing graph canonicalizer or the live observation filters, so there is **zero recorded-digest drift**. F1 also produces the re-baseline list that a later unification would trigger, for sign-off at that time.

**Still open:**
- **DC-a — answered per slice:** O1/O2 were consumer-only; **O3 authorized** (builder, 2026-09-24, "proceed"): declared value IDs at the source, thin wire, decoded at the bridge boundary. The F2/F3 horizontal gates are retired by §13.
- **DC-b–f:** ruled when the corresponding slice starts.
- Recorded divergence: the authority contract (`observation-telemetry-authority.v1`) declares `objectFields.additionalProperties=false` without `valueDictionaries`/`valueProjections`; the estate follow-up migration declares them.

### 12.2 Lanes

| Wave | Worktree / branch | Status |
| --- | --- | --- |
| F0 (P0) | `../sda-wt-f0` / `sfx-f0-symbol-table` | **Complete — SDA `1861547`** (merged to main and pushed). 16-vector corpus + schema, C#/Node/Python derivations in UTF-16 code-unit order under the pinned digest, refusal laws, zero recorded-digest drift. Fresh verification passed: C# 218/218 (16 new), Node 60/60 + `test:sej` 277/277 (18 new), Python 591 (16 new); sensitivity proven in all three languages (arrival order and locale substitutions fail the corpus); no emitter/host/estate change. |
| F1 (P1) | `../sda-wt-f1` / `sfx-f1-canonical-encoding` | **Complete — SDA `2baecfd` (corpus) and `bf0c2e1` (implementation)** (merged to main and pushed). 172-vector corpus + schema (two independent scratch cross-checks, RFC 8785 Appendix B anchors) and JCS-conformant canonical record + CE1 codec in C#/Node/Python. Fresh verification passed: C# 391/391 (173 new), Node `test:sej` 450/450 (173 new) + main entry 60/60, Python 764 (173 new); 18/18 cross-language vectors byte-identical; three independent sensitivity breaks caught; DP1-e additive with zero recorded-digest drift. |
| F2 (U4) | not started | Gated by **DC-a** (D5 reaffirm/waive); DC-b–e ruled when F2/F3 start. P0 and P1 landed with D5 intact. |

### 12.3 Vertical re-cut (2026-09-24)

The horizontal F-waves put the observer last, so turns had no observer impact until F4. The builder required end-to-end slices: **every slice ends at the 8787 observer with a visible feed delta and a one-run proof**, and the foundations are consumed inside slices rather than gating integration.

| Slice | End-to-end content | Proof | Wire/D5 | Status |
| --- | --- | --- | --- | --- |
| **S1** symbol identity live | Bridge imports P0, derives the symbol table from the captured-graph payload, attaches `payload.derived` (`symbolTableDigest`, `cellRef`, `edgeRef`) to forwarded records; records preserved verbatim | Live launcher run → real observer feed + bridge record; digest equals an independent recompute; refs resolve | none (consumer-only) | **Done — fractal-lab-providers `62497c2`**, verified live: hello graph `68cc2252…`, `cellRef 6`, `edgeRef 5`, 21/21 records preserved; tests 2/2 + 38/38; sensitivity proven |
| **S2** canonical event identity live | Bridge imports P1, attaches the JCS canonical `sha256` per record (content-addressed event identity); optional CE1 hex for one family | Live run → stable per-record canonical hash, identical bytes across the three encoders | none (consumer-only) | Ready |
| **S3** first numeric value IDs | Dictionary rows for one family (`disposition`) + additive `dispositionId` on testimony in three languages; bridge decodes via the published dictionary | Live run shows ID ↔ string agreement; unknown/deprecated fixture | thin — per-slice go | Not started |
| **S4** first frame family | Preamble + CE1 frame for `delivery-phase`, riding `payload.frame`; bridge decodes; observer opaque | Live run: frame bytes equal JSON semantics | thin — per-slice go | Not started |
| **S5** expand + consumers | More families, host/website decode, pin/offline bundle | Per-family run proofs | per-slice go | Not started |

U4/U5 are pulled forward inside S3/S4 field-by-field and family-by-family; F2/F3 as horizontal gates are retired.

---

## 13. Output-boundary slice ladder (adopted 2026-09-24)

Governing: `docs/deterministic improvement that crosses the observability-telemetry boundary.md` ("the output-boundary directive"). It supersedes the S1–S5 naming in §12.3; the observer-first principle stands, the ladder is now O0–O6.

**Laws (added to the law pack):**

- **Observation-Projection:** observation profile determines what testimony is projected, not what execution occurs.
- **Output-Boundary Convergence:** every slice terminates in a deterministic change observable across the consumer boundary; internal artifacts (tables, encoders, resolvers, dictionaries, migrations) are supporting work and do not constitute slice completion.
- **Monotonic Output-Shape:** each accepted slice preserves previously proven observation semantics while moving the emitted shape toward `[ADDRESS][SIGNAL][VALUE][ΔTIME]`; breaking changes require versioned authority.
- **Shared Slice Outcome:** lanes may own bounded internal work, but all lanes converge on one output-boundary proof.

**Target:** an Observation Profile (`profileId`, scope, resolution OA0–OA8, signals, overlays, predicates, sampling) selects the projection of the same testimony; Executive, Architect, Debugger, Security, SRE, FinOps and Model-Evaluator are declared profiles, not code paths.

**Ledger:**

| Step | Output-shape delta | Status |
| --- | --- | --- |
| O0 | verbose semantic strings + JSON (host `eventId`) | baseline |
| O1 | + observation altitude class (OA3 graph; OA5 scenario; OA6 execution/edge/lifecycle/timing; OA7 mechanic; OA8 provider/physical) as `payload.derived.observationAltitude` | **landed — fractal-lab-providers `a740d14`**; verified live 24/24 on a real hello run (graph OA3, edge OA6, cell(scenario) OA5); tests 3/3 + repo 39/39; mapping pinned to `observation-altitudes.md` §2; residual: no behavioral unknown-family relay test |
| O2 | + stable addressed node (numeric `cellRef`/`edgeRef`) | **landed** (bridge `62497c2`); content-identity `canonicalDigest` from P1 is available but not on the bridge yet |
| O3 | + numeric signal/value projection (dictionary IDs decode to node/signal/value) | **landed 2026-09-24** — SDA `3c01f2c`, sfx-embody `640178d` (migration `e600a3c`), providers `005cea6`; kernel `21388c36…` from SDA `3c01f2c`. Live proof: the raw observer feed carries the source-assigned `dispositionId: 1` beside `disposition: "completed"`, the bridge decodes it to `payload.derived.projection = {signal:"disposition", id:1, value:"completed"}` beside `symbolTableDigest`/`cellRef`/`observationAltitude`, 23/23 hello and 30/30 equity records verbatim, artifact ↔ live read cross-check passed. Residual: numeric **signal** identity is not yet declared (only value IDs), IDs 2–6 are unit-tested but not observed live, and malformed-declaration behavior is three-way divergent (unpinned). |
| O4 | + overlays on addressed nodes (latency, tokens, cost, health, …) | **landed 2026-09-24** — SDA `7c9fb2b`, sfx-embody `089f889`/`eec87e1`, providers `5754d4e`; kernel `5884498b…` from SDA `7c9fb2b`. Live proof (hello + one equity): the raw feed carries source-assigned `durationMillisecondsId: 1` on 6 records per run, the bridge decodes `payload.derived.overlays = [{signal:"latency-ms", id:1, unit:"ms", value:<duration>}]` with exact value equality beside the O3 `projection`, refs and altitude; 21/21 and 28/28 records verbatim; artifact ↔ live read cross-check passed. Residual: launcher `command-timing.v1` records and provider-exchange records carry no projected signal ID (outside the kernel filter / no duration field), so no overlay rides them; live negative paths (`UNRESOLVED`, `overlayError`) are unit-tested only; malformed-declaration corners remain three-way divergent. |
| O5 | + configurable resolution (declared profiles/subscriptions) | not started |
| O6 | + compact frame (`[ADDRESS][SIGNAL][VALUE][ΔTIME]`) | not started |

**Boundary designation (decided 2026-09-24):** O1–O3 cross the **bridge → telemetry-consumer** boundary (`payload.derived`, visible in the Fractal Lab telemetry entry and the forwarded records). The raw 8787 SSE and demo page remain unchanged per D6/R3; producer-side emission to the raw feed stays a future option if the directive later requires it.

Every slice pins four things before a lane starts: deterministic goal; starting output shape; required ending output shape with its decoded meaning; proof command (an actual invocation, not only tests).

**Slice O1 pinned:**

- **Goal:** every forwarded observer record surfaces its observation altitude class as `payload.derived.observationAltitude`, deterministically derived from declared testimony fields.
- **Starting shape:** `derived = {symbolTableDigest?, cellRef?/edgeRef?, canonicalDigest, canonicalByteLength}`.
- **Ending shape:** `derived` gains `observationAltitude` — cell testimony by `cellAltitude` (scenario→OA5, mechanic→OA7, provider→OA8, physical→OA8); edge testimony and run lifecycle/delivery/timing→OA6; captured graph→OA3; provider/model shapes→OA8. The exact table is pinned in the bridge and its test, cited to `sfx-platform/docs/observation-altitudes.md` §2 and the directive's Slice 1 examples.
- **Proof:** one launcher run against the real observer with a scratch bridge; assert each record's class; `node --test` green.
