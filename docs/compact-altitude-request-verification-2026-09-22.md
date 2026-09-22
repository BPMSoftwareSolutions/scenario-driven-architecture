# Compact altitude requests — independent verification

**Date:** 2026-09-22. **Verifier:** independent lane (read-only; one file written — this report; no DB
writes, no installs, no commits; captures in `%TEMP%\opencode\compact-verify\`). **Scope:** the compact
request wave for `authoring-altitude-model-stubs` against
`docs/compact-altitude-request-plan-2026-09-22.md` §5 acceptance.

## 1. Signal — the completion flag never appeared

- `%TEMP%\opencode\compact-request-applied.done` was **never written**. Polled every ~20 s from ~13:45 to
  ~15:20 EDT (~100 min, past the 75-minute bound because the executor was verifiably mid-install), with a
  final check at 15:50 — still absent.
- The executor lane did install part of L1 and then stalled on the all-eleven re-point:
  - L1 objects are installed (see §4); `compact-request-authored.done` (14:21) closed the authoring lane.
  - `repoint-altitude-live-model-to-compact-request.sql` (15:12) is a **ROLLBACK dry-run** twin; there is no
    committed copy.
  - A scratch root-only preflight timed out at the 600 s request bound (14:59). The full dry-run
    (`repoint-compact.dry`) timed out at 600 s (15:12/15:22). At report time the executor was running the
    same dry-run file through `run-batches.mjs` (PID 75260, started 15:22:35) with a 1-hour request timeout:
    one `GO` batch per altitude inside a single transaction. Its log has shown only `BATCH 1 OK`;
    DB session 86 held `open_transaction_count = 2`, `PAGEIOLATCH_EX`, executing the graph-source carriage
    batch for ~19+ min at 15:41.
- **Consequence:** the eleven-port compact re-point is not installed, so no post-install acceptance can run.

## 2. Invocation (`sfx capability observe authoring-altitude-model-stubs --input '{}' --json`)

- Run window 19:41:45–19:42:16Z. **exit 4; stdout 0 B; stderr 77 B**:
  `{"error":{"code":"SIDEFX_FAILURE","message":"Cannot pin inspection model"}}`.
- Kernel timing (SSE seq 8056–8079, 24 records): `database-connect` ended 475 ms; then
  `session-setup-pin-and-reader` **failed after 30,263 ms**, teardown, `kernel-command status=failed`
  dur 31,018 ms. The graph never executed.
- SSE lane `?run=last` captured (1,353,085 B). The running observer replays its whole ring (2000 records,
  71 runs) regardless of the selector, so the run was isolated by its run-start/run-end boundaries.
  **Zero scenario cells, zero edges, zero provider exchanges, zero model responses** in this run.
- **CLI surface law:** on this failure path stdout carried nothing and only the native diagnostic rode
  stderr; the success path (stdout = scenario output only, stderr empty) was not exercised.
- **Traces:** `%LOCALAPPDATA%\sfx\observations` held 1 file before and 1 after (a pre-existing 08:21 file);
  no `--trace` was used and no trace file was created.

## 3. Request sizes and live-call counts

- **Per-altitude request-size assertion: could not be made.** No `provider-exchange-shape` or
  `model-response-shape` event was emitted, so no lane `requestBytes`/`requestShape.byteLength` exists.
  The executor's authored dry-run evidence claims the adapter composes a 623-byte request from a
  1,536,913-byte carrier, but that is the executor's capture, not independently observed.
- **Live calls: 0 of 11 altitudes.** No altitude made a live model call or an honest provider refusal; the
  invocation failed pre-graph. Per altitude: exchange events 0, model-response events 0.
- **No `DELIVERY_TIMEOUT`** literal in this run. Separately, the visible ring contains one kernel-command
  failure of 600,314 ms (seq 7998, a different run) — a delivery-budget exhaustion without the literal
  code — plus the ~31 s pin failure for this run.

## 4. DB state (read-only probes)

Committed state at 15:35–15:48, base tables plus the selected-definition view:

- **Two new contracts present.** `altitude-model-request.v1` (definition digest `9b3378a8…`) and
  `altitude-model-response.v1` (`520007a0…`); contract count 859. The request schema in the migration
  declares `x-sidefx-requestCapBytes = 262144` with the two refusal codes and the cap capability id.
- **L1 artifacts installed:** transformation `compose-altitude-request.v1` in the altitude namespace
  (`61613160…`) and in `probe-compose-altitude-request` (`ef5bd1c1…`); the `enforce-altitude-request-cap`
  capability, document, contracts, execution authority, port and transform; the boot authority now
  declares **23 reads** (was 22).
- **11 ports carry the compact request transformation: NO — 2 of 11.** Committed compact versions exist
  only for `altitude-2-capability-meaning` (live-model port version 3600) and `altitude-3-scenario-io`
  (version 3603): `requestPath = "."`, `invocationCondition` dropped, binding digest, authority digest,
  `lineageMode`, `resultMode bind-outcome`, `resultPath primaryModelEvidence` and the declared application
  retained. Their compose ports (versions 3598/3601) bind `compose-altitude-request.v1`. The root and the
  other nine altitudes keep `requestPath = currentInvocationRequest` with the preserved-carrier condition.
- **11 operations relinked: NO — 2 of 11.** Operation links show `altitude-2`/`altitude-3` with
  `.compose` → compose port `.stub` → compact live-model port; the other nine scenarios link only
  `.stub` → their live-model port (versions 3545, 3548–3555).
- **Prior port versions retained: YES.** Each re-pointed port keeps its earlier envelope versions
  (3546/3599 and 3547/3602) beside the compact version; no version deletion is visible.
- **Contracts unchanged except the two new: only partially verified.** The two new rows are present; no
  pre-wave contract digest baseline was captured in-session, so "all 857 others byte-identical" rests on
  the row count and the executor's migration-side digest guards rather than an independent diff.
- **Unrelated graph digests unchanged: not verified.** `analysis.capability_graph_source` and the
  namespace-scoped PORT reads did not complete (60–300 s request timeouts) while the executor's open
  transaction held the model-write application/X locks; no pre-wave digest baseline exists for comparison.

## 5. C# suite

`dotnet test languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj
--nologo -v quiet` → exit 0: **Passed 99, Failed 0, Skipped 0, Total 99** (6 s).

## 6. Verdict

**Partial — the compact re-point did not land.** The compact layer is authored and its L1 rows are
installed (contracts, adapter transformation, cap capability, boot context read), and a two-altitude pilot
is committed; but only 2 of 11 altitudes carry the compact request transformation and only 2 of 11
operations are relinked. The required observation run fails pre-graph (`Cannot pin inspection model`,
~30 s) because the executor's still-open, still-running eleven-altitude dry-run transaction
(session 86 / PID 75260) holds the estate — the same failure mode as the previous wave. No altitude made a
live call, so request sizes ≤ 256 KB and `provider-exchange-shape`/`model-response-shape` counts are
unobservable from the lane. The C# suite is green; no trace files were created.

**Not verified:** live-call behavior and request sizes for any altitude; the all-eleven re-point (only a
dry run exists and it is in flight); full contract-diff and unrelated-graph-digest invariance; the
success-path CLI surface law; whether the executor's batched dry run will complete or time out again.

*Captures (temp only):* `%TEMP%\opencode\compact-verify\` — `authoring-altitude-model-stubs.{stdout.json,
stderr.txt,live.sse.txt,runlast.sse.txt,meta.json}`, `*.runlast.sizes.json`, `my-run.records.txt`,
`db-state-batches.out.txt`, `basetables.out.txt`, `links.out.txt`, `alt2b.out.txt`, `flags.out.txt`,
`csharp-suite.txt`. Executor evidence under `%TEMP%\opencode\lane3\`.
