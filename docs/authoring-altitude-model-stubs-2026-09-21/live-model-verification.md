# Live-model re-point wave — independent verification

**Date:** 2026-09-22 (~11:28 EDT). **Verifier:** independent lane. **Scope:** the live-model re-point of
`authoring-altitude-model-stubs` (11 altitude stubs -> live model placements). **Method:** read-only; one
file written (this report). No DB writes, no installs, no commits, no process intervention. Captures are in
`%TEMP%\opencode\repoint-verify\`; the executor lane's captures are in `%TEMP%\opencode\wave-repoint\`.

## 1. Signal

- `%TEMP%\opencode\wave-repoint.done` **was never written**. Polled every 20 s for **2401 s (~40 min)**
  starting ~10:43:44 EDT; final check at 11:27:04 — still absent.
- The executor lane wrote prerequisites and then stalled. Its own logs show dry-run/install/replay cycles
  `w1-01`..`w1-08` finishing 10:39–11:00, a clean pre-observe at 11:07:32 (exit 0, 438 B canned output), and
  then `w2-repoint-dryrun` started 11:17:34 with **0-byte stdout/stderr**.
- No re-point install happened: only `sql/migrations/repoint-altitude-stubs-to-live-model.sql` exists (ends
  `ROLLBACK`); there is no `.commit.sql` copy.
- **The executor's dry-run process (PID 65688) is still running at report time** (since 11:17:34), holding an
  open transaction: DB session 52, `host_process_id = 65688`, `node-mssql`, `status = running`,
  `open_transaction_count = 1`, X locks on `source.content_object`, current batch age ~570 s. This is the
  likely cause of the invocation failure below.

## 2. Observation run

`sfx capability observe authoring-altitude-model-stubs --input '{}' --json` (run pid 56684, started
15:24:17Z, ended 15:24:50Z):

- **exit 4; stdout 0 B; stderr 77 B**: `{"error":{"code":"SIDEFX_FAILURE","message":"Cannot pin inspection model"}}`
- Kernel timing: `database-connect` 459 ms, `session-setup-pin-and-reader` **30,146 ms**, then rollback/close;
  `kernel-command status=failed dur=30,850 ms`. Run ended before `readExecutionDelivery`, `readAuthority` or
  `executeDeclaredGraph` ever ran.
- SSE lane: my run is seq **7830–7851**, 22 records — run-start 1, `command-timing.v1` 18,
  `delivery-phase` 2 (session-teardown started/completed only), run-end 1. **Zero cells, zero edges, zero
  provider exchanges, zero model responses.**
- Note: the running observer (PID 19120, started 2026-09-21 17:23:38) replays the ring (~2000 records, 66
  runs) to any client regardless of the `run` selector, so the run was isolated by run-start/run-end
  boundaries; seq 7830–7851 is present in both the live and `?run=last` captures.
- Pre-wave control: the executor's own 11:07:32 observe succeeded (438 B canned altitude-11 output) — the
  surface worked, and the stub placements were unchanged, until the 11:17 stall.

## 3. Per-altitude live-call counts (independent count)

| # | Altitude scenario | `provider-exchange-shape` | `model-response-shape` | Outcome |
|---:|---|---:|---:|---|
| 1 | `altitude-1-feature-parse` (root) | 0 | 0 | no live call — invocation failed pre-graph |
| 2 | `altitude-2-capability-meaning` | 0 | 0 | no live call — invocation failed pre-graph |
| 3 | `altitude-3-scenario-io` | 0 | 0 | no live call — invocation failed pre-graph |
| 4 | `altitude-4-contracts-schemas` | 0 | 0 | no live call — invocation failed pre-graph |
| 5 | `altitude-5-semantic-authority-envelope` | 0 | 0 | no live call — invocation failed pre-graph |
| 6 | `altitude-6-transformation-ast` | 0 | 0 | no live call — invocation failed pre-graph |
| 7 | `altitude-7-execution-authorities-ports` | 0 | 0 | no live call — invocation failed pre-graph |
| 8 | `altitude-8-providers-bindings-overlays` | 0 | 0 | no live call — invocation failed pre-graph |
| 9 | `altitude-9-interface-cli-display` | 0 | 0 | no live call — invocation failed pre-graph |
| 10 | `altitude-10-fixtures-proof` | 0 | 0 | no live call — invocation failed pre-graph |
| 11 | `altitude-11-alignment-evaluation` | 0 | 0 | no live call — invocation failed pre-graph |

Failure reason for all 11 is the same single pre-graph refusal (`SIDEFX_FAILURE: Cannot pin inspection
model`, 30 s blocked session setup). Independently of that failure, at verification time all 11 altitudes
still carried `sda-authority-transformation-port.v1` stub placements, so none had a live model route
installed. **Live altitudes: 0 of 11.**

## 4. CLI surface law and traces

- Stdout carried nothing (0 B — no scenario output because the kernel failed before delivery); stderr
  carried the 77-byte error document. The success-path law (stdout = scenario output only, stderr empty)
  was already proven by the executor's 11:07 run (438 B stdout, 0 B stderr).
- No trace files were created: `%LOCALAPPDATA%\sfx\observations` held 1 file before and 1 after; the only
  file predates the run (08:21:55). No `--trace` flags were used.

## 5. C# suite

`dotnet test languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj
--nologo -v quiet` -> exit 0: **Passed 99, Failed 0, Skipped 0, Total 99** (7 s).

## 6. DB cross-check (read-only)

- **11 operations relinked: NO.** All 11 altitudes keep their original stub port versions; selected
  `platformCapabilityId = sda-authority-transformation-port.v1`, `bindingDigest`/`capabilityAuthorityDigest`
  null, transformation refs intact. Each stub port has 2 operation links, all to stub versions — no live C
  placement links were created.
- **11 placements present: NO (not re-pointed).** No port digest changed from the pre-wave baseline; the
  graph source digest is still `a7d4d6984a37a19561c7e445fd78d16532cd61654c8f5677df7bdf32bd12fa80`
  (11 scenarios / 11 authorities / 11 port bindings / 11 transformations / 12 contract authorities; root 11
  operations, 10 `invoke-scenario`).
- **Contracts unchanged: YES.** All 14 contract rows (12 altitude contracts + 2 shell placeholders) are
  byte-identical to the pre-wave baseline, same version pks and definition/schema digests.
- Prerequisites: the eight `w1-*` migrations did install (final one re-minted
  `sda-kernel-boot-data-access.v1`, `kind_count 11`, read_count 22) and the three comparison capabilities'
  graph digests were UNCHANGED by them.

## 7. Could not verify

- Whether any altitude makes a live model call: the graph never executed; the re-point was never installed.
- The intended effect of the re-point migration (it exists only as a dry-run file, and that dry run is still
  hanging); its prerequisite set could only be inferred from the executor's own captures.
- Whether the `SIDEFX_FAILURE` is caused solely by PID 65688's transaction: timing, session id and held X
  locks make it the strong explanation, but no alternative path was exercised (fault injection is out of
  scope for a read-only verification).

## 8. Verdict

**Not live — the wave did not land.** 0 of 11 altitudes made live calls; the re-point migration has no
installed form; contracts are unchanged and the C# suite is green. The observation surface is currently
**broken** (every `sfx` invocation fails `SIDEFX_FAILURE: Cannot pin inspection model` after ~30 s), almost
certainly because the executor's abandoned re-point dry-run (PID 65688, open transaction, X locks on
`source.content_object`) is still holding the estate. Re-running this verification after that transaction is
resolved and a `.commit.sql` re-point is actually installed is required before any "fully live" claim.

*Artifacts (temp only):* `%TEMP%\opencode\repoint-verify\` — `authoring-altitude-model-stubs.{stdout.json,
stderr.txt,live.sse.txt,runlast.sse.txt,meta.json}`, `*.run-56684.sse.txt`, `*.altitudes.json`, baseline and
post state/contract captures, lock probes, `csharp-suite.txt`; executor evidence under
`%TEMP%\opencode\wave-repoint\`.
