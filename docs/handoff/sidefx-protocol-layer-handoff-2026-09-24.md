# SideFX protocol layer: handoff (2026-09-24)

**Read this first in the next session.** It records what is done, what is waiting on the builder, and where the next round starts.

## 1. Documents and where they live

| Document | Role |
| --- | --- |
| `docs/SideFX protocol layer.intent.md` | The builder's intent |
| `docs/sidefx-protocol-layer-implementation-plan-2026-09-24.md` | The design. **§10 holds the Phase 0 evidence and the A1–A7 disposition.** §3.8 was corrected: the launcher is in SDA. |
| `docs/sidefx-protocol-layer-implementation-plan-review-2026-09-24.md` | The first review: two blocking amendments, now folded into the plan |
| `docs/sidefx-protocol-layer-execution-strategy-2026-09-24.md` | Review pass 2 (R1–R9, graded against the rubric, target architecture and transistor model) and the multi-agent operating model: roles, single-writer locks, unit protocol, waves, agent brief |
| `docs/handoff/sidefx-protocol-layer-wave0/` | Wave 0 evidence (§3 below) |
| This file | Where to resume |

The law pack for every step is the rubric, target architecture and transistor model (all in `sfx-embody/docs/`), plus ADR-0013 and ADR-0015.

Builder instruction on database access (also saved to memory): **never write inefficient queries that use pre-existing views or database functions.** Query base tables only, and gate every query with `sfx-embody/sql/tools/verify-query-columns.mjs`. `query-db-schemas.sql` is the schema lookup. Read the authored migration in git before querying live.

## 2. What was achieved

1. **Plan reviewed a second time (R1–R9).** The findings that change the work:
   - **R1:** there is no new estate publish script; invoke the declared read instead.
   - **R2:** the decoder is one resolver per language, and consumers import the Node one.
   - **R3:** the observer's `glyph/cls/text` come from hand-written code, not the kernel. Moving them into consumers would only move the defect.
   - **R4:** Phase 0 had no target, and the rubric forbids inventing one.

   R7 has been corrected with W0.4's evidence.
2. **Wave 0 is complete.** Four read-only agents ran; no repo code was changed. Results:
   - **W0.1/2, measurer:** a live equity capture and a live hello capture, plus M1–M6. Numbers are in plan §10.
   - **W0.3, member-reader inventory:**
     - The U1 estate change is rows only.
     - `providerEvidence` becomes `[]` and keeps its key; the contract and all three filters require it.
     - `shapes` is dropped.
     - `occurrenceId` is dropped from the lane. It is identical to `cellExecutionId` in all three schedulers, and 529 of 529 captured records agree.
     - `observationKey` stays until D6 is decided.
     - `display` is deferred.
   - **W0.4, G2 design:**
     - One declaration on one host yields three canonical digests today.
     - Fix (a): C# and Node stop expanding the vault locator at boot, and every language expands it at realization instead.
     - The fix also pins Node's normalizer to root collation (`"und"`) and makes Python's string-array sort ordinal.
     - Simulated, no recorded conformance digest changes. Eight capabilities are re-baselined.
     - Draft vectors are saved.
   - **W0.5, D6 brief:**
     - The launcher is in SDA.
     - The host feed plus `fractal-lab-providers/sda-telemetry` already replace the 8787 observer.
     - 98% of the 8787 hop's bytes are the graph record, and that hop relays evidence into Fractal Lab's experience feed.
3. **Phase 0 conclusion (agent proposal, D5): stop after Phase 1.**
   - A codec would save about 35 KB per equity trace run on the host→consumer hop, beyond what gzip plus G8 plus A3 already achieve (76 KB → 41 KB, FORECAST). That is 2.4% of today's raw SSE.
   - The scratch codec shows no CPU advantage.
   - Every consumer currently reads the host on the same machine.

## 3. Wave 0 evidence (durable copies)

`docs/handoff/sidefx-protocol-layer-wave0/`:

| File | Content |
| --- | --- |
| `wave0-brief.md` | The shared agent brief: law pack, read-only locks, database rules, report format. Reuse it as the template for Wave 1 briefs. |
| `w0.1-2-measurement-tables.md`, `w0.1-2-results/*.json` | Full M1–M5 tables and the raw numbers |
| `w0.3-member-reader-inventory.md` | Per-member verdicts with file:line |
| `w0.4-g2-digest-fix-design.md` | G2 locus per language, fix (a) by file:line, what must NOT change, re-baseline list |
| `w0.4-vector-draft/*.json` | The U3 vector (`canonical-graph-host-invariance.v1.json`) and two fixtures, drafted for `conformance/execution-graph/` and `conformance/execution-graph/fixtures/` |
| `w0.5-d6-observer-classification.md` | 0/1 classification of the launcher, observer, bridge and host; the D6 proposal |

**Captures, untracked, in the repo:**
- `conformance/corpus/performance/equity-observation.post-shape.v1.json.gz` + `.metadata.json`
- `conformance/corpus/performance/hello-observation.post-shape.v1.json.gz` + `.metadata.json`

Their format is `observation-lane-capture.v1`. Their metadata says `digestBasis: pre-U3, host-expanded`.

**Scratch-only measurement scripts** were deliberately not copied: they are hand-written executable instruments, which ADR-0013 keeps out of the repo. They may already be gone from the session temp directory. Nothing depends on them, because the tables and JSON above carry the results.

## 4. Waiting on the builder (the next round starts here)

| # | Decision | Recommendation | Unblocks |
| --- | --- | --- | --- |
| **D5** | Stop after Phase 1? | **Yes.** Defer Phases 2–4. Revisit trigger: a consumer that is not co-located with the host, whose live trace exceeds a bytes-per-second or latency target the builder sets, after A1. | Closes the protocol question |
| **D6** | Retire the 8787 path? Live observation would cover only runs that go through the host. | **Yes.** Steps: set `observability.enabled=false` in `sfx-embody/sfx.config.json`; stop the observer and the bridge; delete the observer, subscriber, bridge and demo code (about 2,160 lines); remove the launcher's sink lines and their tests in SDA. | Removes the plan's observer-hop (O) rows; settles R3 |
| **Wave 1 go** | Authority to run migrations on the live `sidefx` database, switch the kernel twice, and commit to SDA and sfx-embody | **Go** | U1, U2, U3 |

**Builder answers (2026-09-24):** D5 — stop after Phase 1; Phases 2–4 deferred with the plan §10.4 trigger. D6 — keep the 8787 observer demo; no deletion, no Phase 1 observer edits, `observationKey` stays. Wave 1 — go, full authority (live `sidefx` migration, two kernel switches with rollback kept, commits to SDA and sfx-embody). The documentation set was committed first; Wave 1 then started with U1 and U2 in parallel and U3 in its own worktree.

## 5. Wave 1: ready to launch (strategy §2.3 unit protocol, §3 Wave 1)

| Unit | Content | Lanes | Proof |
| --- | --- | --- | --- |
| **U1** estate allowlist (sfx-embody, rows only) | One migration pair (ROLLBACK, then `.commit.sql`) re-declaring `read-observation-telemetry-authority`: `providerEvidence: []`, key kept, contract unchanged; `objectFields.shapes` removed; `occurrenceId` removed from `observationFields`; the self-test expects `provider_evidence_fields=0`. **First confirm which authority version is live.** `declare-model-tool-registry.sql:122` says the failure-testimony extension was not installed as of 2026-09-21. Confirm with a base-table query only. | Estate author, then the verifier | `sfx capability observe resolve-equity-market-price-evidence --input QQQ --trace`. Lane bytes are compared with the W0.1 capture; expect about −68.7 KB for G8 and −91.1 KB for `occurrenceId`. Suites green. |
| **U2** kernel filter parity (SDA; C#, Node, Python) | One canonical scalar-type set. Python admits `bool` through its `int` subclass (`observation.py:31-32`; nested at `:35-36`), while C# rejects it (`KernelObservation.cs:37`). Node/Python shape and budget parity (`command-carrier.mjs:274-296`). The vector states the top-level and nested rules. | Vector author, then three language agents in parallel on disjoint trees, then the verifier | Unit protocol, then the kernel release, then invocation |
| **U3** G2 closure (SDA; C#, Node, Python) | Fix (a) exactly as in `w0.4-g2-digest-fix-design.md`. Commit the drafts from `w0.4-vector-draft/`. Includes the Node `"und"` pin and the Python ordinal `_sorted_strings`. | Vector author, then three language agents, then the verifier. **Separate worktree:** it overlaps U2 in `command-carrier.mjs`. Its release is rebased onto U2 and happens after it. | The vector is green in all three languages; every existing `expectedGraphDigest` is unchanged; `capability compile` gives one digest under the default and `appcontainer` isolation profiles |
| **After U3** | Re-capture `equity-observation.v1` (it carries 9 user-profile paths) and the sfx-platform fixtures `run-resolve-equity-market-price-evidence.json` and `equity-rejected-trace.sse`, **in an sfx-platform worktree**. Annotate `sfx-platform/docs/circuit-event-material-baseline-2026-09-23.md:39`. | Measurer, consumer agent | Digests recorded |

**Locks** (strategy §2.2):
- The `sidefx` database and the installed kernel each have a single writer.
- The **`sfx-platform` working tree holds the builder's uncommitted work**, so consumer agents use a worktree there.
- Port 8787 is contested.
- Only the orchestrator commits.

**Proof command:** use `capability observe … --trace`, not `invoke --trace`; the latter exits 2 with `OPTION_NOT_APPLICABLE`. The capture ran the launcher's exact child process (`KernelEntry.exe --config kernel-host.json capability observe …`, cwd set to the kernel directory, env `SIDEFX_OBSERVE=1`) so that nothing posted to 8787. Until D6 is decided, prefer that over `sfx`.

## 6. Found outside this plan (candidates for their own units)

1. **Host retention evicts events during a run.**
   - An equity trace produces 1,080 host events; the host retains 1,000 (`sda-api-v1.authority.json:34`, restated at `config.ts:49`).
   - 80 events are evicted during the run, so a late client gets a gap starting at cursor 81.
   - This is the most visible truthful-reporting failure Wave 0 found, and neither G8 nor A3 fixes it.
2. **Hello does not bind host-style JSON input.** With `--input {"name":"Sidney"} --input-type json --json`, it prints `Hello null!`. Not investigated.
3. **The kernel emits `SFX_TIMING` without being asked** (205 lines for hello under the host's environment), and the host discards them all.
4. **Kernel and declared glyphs differ.** `display-output.mjs:8` uses `—` for `unobserved`; the declared presentation uses `–`.
5. **A latent leak into `authorityDigest`.** A `capability:{…}`-shaped graph source would put the invocation input into `authorityDigest`; the estate shape does not. Recorded as a defect; not in U3.
6. **Open realization-parity questions** (recorded in the U3 vector):
   - Node resolves `%LOCALAPPDATA%` through `os.homedir()`, while C# and Python read the environment variable.
   - Only Node honours `credentialVaultLocatorBindings`.
   - The declared vault locator is Windows-specific. Defer until the first non-Windows host realizes a vault credential.
7. **The C# kernel CR8 status** in `sfx-embody/docs/transistor-model.md` is still recorded as wrong (trace review G7). No action has been taken on it.

## 7. Repository state at handoff

Nothing is committed. Untracked or modified in SDA:
- `docs/SideFX protocol layer.intent.md`
- the plan (with §10 added and §3.8 corrected)
- the review
- the strategy
- this handoff and `docs/handoff/sidefx-protocol-layer-wave0/`
- the four capture files under `conformance/corpus/performance/`

sfx-embody, sfx-platform, fractal-lab and fractal-lab-providers are unchanged by this work; sfx-platform's own uncommitted changes belong to the builder. The installed kernel is still `a2cf7f55…`. The 8787 observer, bridge, host, `sda-telemetry` and Fractal Lab processes were left running, untouched.

**First action next session:** get D5, D6 and the Wave 1 go from the builder. Then launch U1 and U2 in parallel, with U3 in its own worktree, using `docs/handoff/sidefx-protocol-layer-wave0/wave0-brief.md` as the brief template, updated with the unit's write paths.

---

## Addendum (2026-09-24, Wave 1 complete)

Wave 1 ran to completion after this handoff: U1 installed; U2 and U3 committed and released (kernels `a4d42641…` → `3224b653…`, rollbacks retained); SDA corpus and sfx-platform fixtures re-captured. **Read plan §11 for the close-out**, the commits, the proofs, the U1 lane measurement (−159,800 B) and the new findings — notably the `appcontainer` ACL defect that breaks later low-integrity runs from an install root, repaired for the installed root.

The builder answered D5 (stop after Phase 1; Phases 2–4 Defer with the §10.4 trigger) and D6 (keep the 8787 observer demo; no deletion, no Phase 1 observer edits). Both are recorded in the plan header, plan §11 and strategy §5.

Repository state after Wave 1 (all pushed):
- SDA `main`: U2 `68c7c41`, U3 `e398cd5` (branch `sidefx-u3` fast-forwarded), corpus re-capture `df1b42b`; docs at `bd078e9` plus this close-out.
- sfx-embody `main`: U1 `494af5e`, kernel switches `6b5570d` and `8993713`.
- sfx-platform `main`: fixture re-capture `78c8817`; the builder's uncommitted work is untouched, and the baseline-doc annotation is still owed (plan §11.3 item 3).
- fractal-lab / fractal-lab-providers: untouched by Wave 1.

Next session: no Wave 1 work remains; candidate units are plan §11.3 and the earlier §10.5 findings.

---

## Wave 2 addendum (2026-09-24, Execution Integrity and Observation Truth)

Wave 2 executed `docs/next-wave-focus.md` and completed: U8 ACL lifecycle, U9 retention truthfulness, U10 capture-gated timing, U11 digest parity, U12 authorityDigest hardening (C#/Node/Python; Java/Go/C++ owed), U13 input binding and U13b compile-only admission, plus D1/D2/glyph. **Read plan §12 for the close-out** — commits, kernel releases (`bb575b86…` → `8401abab…`), proofs, the corrected retention convention, and the residuals. The protocol work (U4–U7) remains frozen behind the D5 trigger; candidate units are plan §12.4 and §11.3.
