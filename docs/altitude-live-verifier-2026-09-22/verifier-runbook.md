# Lane 5 verifier runbook — eleven live altitude invocations

**Purpose:** the mechanical runway for the NEXT verification of the eleven live altitude model calls. Follow in order; stop at the first NO-GO. Every step is classified **EXISTING PROCEDURE** (estate/SDA practice as written), **DERIVED DML** (read-only SQL derived from a cited migration pattern), or **PROPOSED** (new for this runbook).

**Conventions:** `<run>` = `%TEMP%\opencode\<run-id>\` where `<run-id>` is the new run's directory name (e.g. `lane5-verify`; never reuse `repoint-verify` or `compact-verify`). All `sfx ... --json` capture goes through `cmd /c` because PowerShell 5.1 corrupts native stderr (E:AGENTS.md:100). No raw captures in docs; evidence stays in temp (SDA:docs/compact-altitude-request-plan-2026-09-22.md:60). Evidence vocabulary: **Live** = executed and observed; **Recorded** = retained receipt/doc; **Projected** = not built (E:docs/implementation-plan-capability-demand-flywheel.md:40-43).

---

## (a) GO/NO-GO gates — in this order, BEFORE any observe run

### A1. Create the run directory — PROPOSED

```powershell
New-Item -ItemType Directory -Path "$env:TEMP\opencode\<run>"
```

### A2. Flag check — EXISTING PROCEDURE

Poll for the executor's completion flag. Both prior flags were never written despite long polls (wave 1: every 20 s for 2401 s; wave 2: every ~20 s for ~100 min past the 75-minute bound), so poll on the same cadence and record the outcome either way.

```powershell
Test-Path -LiteralPath "$env:TEMP\opencode\compact-request-applied.done"
Test-Path -LiteralPath "$env:TEMP\opencode\wave-repoint.done"
Test-Path -LiteralPath "$env:TEMP\opencode\compact-request-authored.done"
Get-Item "$env:TEMP\opencode\*.done" | Select-Object Name, LastWriteTime, Length
```

- **GO:** the lane's applied-flag is present with an mtime inside the install window. Save the listing to `<run>\flags.out.txt`.
- **NO-GO:** flag absent → capture the poll log, write the verdict as NO-GO (gate F), stop. (Precedent: SDA:docs/authoring-altitude-model-stubs-2026-09-21/live-model-verification.md:10-11; SDA:docs/compact-altitude-request-verification-2026-09-22.md:10-12.)

### A3. Executor-process check — PROPOSED

```powershell
Get-Process -Name node -ErrorAction SilentlyContinue |
  Where-Object { $_.StartTime -lt (Get-Date) } |
  Select-Object Id, StartTime, ProcessName, @{n='Age_s';e={[int]((Get-Date) - $_.StartTime).TotalSeconds}} |
  Sort-Object StartTime
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*run-migration*' -or $_.CommandLine -like '*run-batches*' -or $_.CommandLine -like '*invoke-from-transaction*' } |
  Select-Object ProcessId, CreationDate, CommandLine
```

- **GO:** no executor runner process, or any such process is younger than the verification window with no open transaction in A4.
- **NO-GO (advisory):** a runner PID older than the window exists (wave-1 PID 65688 held the estate from 11:17:34; wave-2 PID 75260 from 15:22:35). Proceed to A4 for the binding verdict; PIDs alone do not decide.

### A4. Lock + state probes — DERIVED DML

Run `inspection.sql` from this folder through the migration runner (no outer transaction; the file rolls back):

```powershell
node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\run-migration.mjs docs\altitude-live-verifier-2026-09-22\inspection.sql > "$env:TEMP\opencode\<run>\gate-probes.out.txt" 2> "$env:TEMP\opencode\<run>\gate-probes.err.txt"
```

(Workdir: `C:\lab\repos\sfx-embody`. Runner: E:AGENTS.md:111.)

Read the verdict off the probes:

| Probe | GO | NO-GO |
|---|---|---|
| 1 open transactions | 0 rows | ≥ 1 row (wave-1 session 52 `open_transaction_count=1`; wave-2 session 86 `=2`) |
| 2 model-write locks | 0 rows | any Exclusive `sidefx:model-write` applock or X on `source.content_object` |
| 3/3b compact ports | 11/11 `requestPath='.'` + condition REMOVED | 2/11 (alt2 v3600 + alt3 v3603 pilot) → full-live NO-GO; hedge (§H) only with waiver |
| 4/4b relinks | 11/11 (compose, live-model) pairs | 2/11 |
| 5 versions | 11 live-model ports, none deleted vs baseline | any port missing / count decreased |
| 6/6b contracts | 14/14, cap 262144 + both refusals + guard id | any absence or drift |
| 7 boot reads | `read_count=23` with `context-ref` present, `kind_count=11` | `read_count=22` (L1 not installed) or kind drift |
| 8 graph digests | all four digests captured (gate-time baseline) | probe timeout (itself NO-GO evidence of a held estate) |

- **GO:** probes 1+2 zero rows AND 3+4 at 11/11 (or waiver, §H) AND 5–8 at GO values. The probe-8 output is the gate-time baseline for the post-run compare.
- **NO-GO:** any probe at NO-GO → capture output, write verdict as NO-GO naming the probe, stop. Do not observe into a held estate.

### A5. Surface smoke: `say-hello-world` — EXISTING PROCEDURE (command) + PROPOSED (as gate)

The three canary capabilities are the unrelated-graph baseline in every migration; `say-hello-world` is the cheapest pin-path proof.

```powershell
cmd /c "sfx capability observe say-hello-world --input '{}' --json > ""$env:TEMP\opencode\<run>\smoke.say-hello-world.stdout.json"" 2> ""$env:TEMP\opencode\<run>\smoke.say-hello-world.stderr.txt"""
$smoke = Get-Item "$env:TEMP\opencode\<run>\smoke.say-hello-world.*"
$smoke | Select-Object Name, Length
Get-Content "$env:TEMP\opencode\<run>\smoke.say-hello-world.stderr.txt"
```

- **GO:** exit 0, stdout > 0 B (scenario output only), stderr 0 B — the success-path law proven by the wave-1 11:07 control run (438 B stdout, 0 B stderr).
- **NO-GO:** exit 4 with the 77-byte `SIDEFX_FAILURE: Cannot pin inspection model` after ~30 s (the §2.1 signature of `analysis.md`) → the pin path is still blocked; stop, re-run A4, name the blocker.

---

## (b) The eleven-altitude observation

Run only on GO from (a). One invocation executes all 11 scenarios and ports (the root chains altitudes 2–11), so there is exactly one observation command, not eleven.

### B1. Pre-observation trace-directory census — EXISTING PROCEDURE

```powershell
(Get-ChildItem "$env:LOCALAPPDATA\sfx\observations" -ErrorAction SilentlyContinue | Measure-Object).Count
Get-ChildItem "$env:LOCALAPPDATA\sfx\observations" -ErrorAction SilentlyContinue | Select-Object Name, LastWriteTime, Length
```

Record the count (both prior waves: 1 file before and after; no `--trace` used). Save to `<run>\trace-census-before.txt`.

### B2. The observation command — EXISTING PROCEDURE

Exact invocation (as both prior verifiers ran it), captured through `cmd /c`:

```powershell
$run = "$env:TEMP\opencode\<run>"
$started = Get-Date -Format o
cmd /c "sfx capability observe authoring-altitude-model-stubs --input '{}' --json > ""$run\authoring-altitude-model-stubs.stdout.json"" 2> ""$run\authoring-altitude-model-stubs.stderr.txt"""
$exit = $LASTEXITCODE
$ended = Get-Date -Format o
[pscustomobject]@{ started=$started; ended=$ended; exit=$exit } | ConvertTo-Json | Set-Content "$run\authoring-altitude-model-stubs.meta.json"
Get-Item "$run\authoring-altitude-model-stubs.stdout.json", "$run\authoring-altitude-model-stubs.stderr.txt" | Select-Object Name, Length
```

Record pid/start/end/exit/stdout-bytes/stderr-bytes in `meta.json`. Expected failure signature (if gates leaked): exit 4, stdout 0 B, stderr 77 B. Expected success: exit 0, stdout = the altitude-11 outcome object, stderr empty.

### B3. SSE capture (live + runlast) — EXISTING PROCEDURE

The observability sink replays its whole ring (~2000 records) to any client regardless of selector, so capture both lanes and slice in B4. (Sink: `http://localhost:8787/events?run=last`; unscoped captures over-report.)

```powershell
$run = "$env:TEMP\opencode\<run>"
curl.exe -sS --max-time 60 "http://localhost:8787/events" -o "$run\authoring-altitude-model-stubs.live.sse.txt"
curl.exe -sS --max-time 60 "http://localhost:8787/events?run=last" -o "$run\authoring-altitude-model-stubs.runlast.sse.txt"
Get-Item "$run\*.sse.txt" | Select-Object Name, Length
```

(Wave-2 `runlast` was 1,353,085 B; size alone proves nothing — slicing does.)

### B4. Slice the run by run-start/run-end — PROPOSED

Isolate this run's records by its `run-start`/`run-end` boundaries (matched on the run's pid/start window from `meta.json`); the seq range must be present in both captures. Write:

- `<run>\authoring-altitude-model-stubs.run-<pid>.sse.txt` (the sliced records)
- `<run>\my-run.records.txt` (one-line summary: seq range, record count, run-start/run-end lines)

Count the sliced run: `command-timing.v1` records, `delivery-phase` records, cells, edges, provider exchanges, model responses. Zero cells/edges/exchanges/responses with only teardown phases = the pre-graph failure (wave-1 seq 7830–7851, 22 records; wave-2 seq 8056–8079, 24 records).

### B5. Per-altitude extraction — PROPOSED

From the sliced run, attribute to each altitude's live-model operation cell and fill the §4 table of `analysis.md`:

- `provider-exchange-shape` count and `model-response-shape` count per altitude (full-live PASS: ≥ 1 + ≥ 1 per altitude, i.e. 11 + 11);
- `requestBytes` max per altitude (PASS: ≤ 262144; read `requestBytes` off the `altitude-model-response.v1` wrapper and `requestShape.byteLength` off the exchange shape; report both, judge the max);
- `providerExecution` per altitude (`model` = live call; `stub` + `HELD:<code>` = honest refusal);
- disposition per altitude (`LIVE` / `HELD:<code>` / `NOT_OBSERVED`; hedge adds `SHAPE-PROVED`).

Write `<run>\authoring-altitude-model-stubs.altitudes.json` (machine table) and `<run>\authoring-altitude-model-stubs.runlast.sizes.json` (per-altitude size detail). If exchanges appear without model-responses, record that shape honestly (known kernel-shape question; see `analysis.md` §8.4) rather than forcing the 11+11 frame.

### B6. Post-observation probes — DERIVED DML

Re-run `inspection.sql` to `<run>\post-probes.out.txt` and diff probes 6 (contract digests) and 8 (graph digests) against the gate-time baseline:

- **PASS:** 14/14 contract digests identical; three canary graphs UNCHANGED.
- **FAIL:** any drift outside the subject, or (as in wave 2) no baseline to compare against.

### B7. Post-observation trace census — EXISTING PROCEDURE

Repeat B1 to `<run>\trace-census-after.txt`. No new files expected (no `--trace`).

---

## (c) Capture layout and promotion

### C1. Exact filenames under `%TEMP%\opencode\<run>\` — PROPOSED (layout), EXISTING PROCEDURE (naming precedent)

| File | Produced by | Precedent |
|---|---|---|
| `flags.out.txt` | A2 | `flags.out.txt` (wave 2) |
| `gate-probes.out.txt` / `gate-probes.err.txt` | A4 | `lock-probe.txt`, `placement-state.txt`, `db-state-batches.out.txt`, `basetables.out.txt`, `links.out.txt` |
| `smoke.say-hello-world.stdout.json` / `.stderr.txt` | A5 | control-run practice (wave-1 11:07 run) |
| `trace-census-before.txt` / `trace-census-after.txt` | B1/B7 | `%LOCALAPPDATA%\sfx\observations` census (both waves) |
| `authoring-altitude-model-stubs.stdout.json` | B2 | both waves |
| `authoring-altitude-model-stubs.stderr.txt` | B2 | both waves |
| `authoring-altitude-model-stubs.meta.json` | B2 | both waves |
| `authoring-altitude-model-stubs.live.sse.txt` | B3 | both waves |
| `authoring-altitude-model-stubs.runlast.sse.txt` | B3 | both waves |
| `authoring-altitude-model-stubs.run-<pid>.sse.txt` | B4 | `*.run-56684.sse.txt` (wave 1) |
| `my-run.records.txt` | B4 | wave 2 |
| `authoring-altitude-model-stubs.altitudes.json` | B5 | `*.altitudes.json` (wave 1) |
| `authoring-altitude-model-stubs.runlast.sizes.json` | B5 | wave 2 |
| `post-probes.out.txt` | B6 | `contracts-after.txt`, `state-inspection.txt` |
| `csharp-suite.txt` | D1 | both waves |
| `sfx-providers-tests.txt` | D2 | plan bridge-test requirement |

### C2. Promotion rules to `E:evidence/` — PROPOSED (rule), EXISTING PROCEDURE (destination)

The estate lifecycle's working generation is a readable bundle under `evidence/<capability>/` (E:AGENTS.md:75-77); the declared acceptance authority is `read-invocation-timing` plus receipts under `evidence/` (E:AGENTS.md:123-128). Promote only:

1. the verdict report (in `SDA:docs/`, not `E:evidence/`) with its Live/Recorded/Projected labels;
2. the committed §4 per-altitude table (values, not raw SSE);
3. the gate-time baseline digests (probe 6 + probe 8 outputs);
4. the redacted lane summary (counts, sizes, dispositions per altitude).

Never promote raw SSE, raw stdout blobs, or anything containing a secret value.

### C3. Redaction rules — PROPOSED (rule), EXISTING PROCEDURE (precedents)

- **Secrets:** the live-port configuration carries only the credential *reference* `LOC_GEMINI_API_KEY` plus the endpoint *digest* — never a secret value. Any capture containing a secret value is a finding, not evidence: purge it, note the purge in the report. Presence checks assert the reference string and the digest `57ab352b...c04` only.
- **Timings kept:** `elapsedMs`, `requestBytes`, kernel `command-timing.v1` durations, and wall-clock start/end are measurements, not secrets — retain them; they are the quota account (§H) and the budget proof (acceptance item 2).
- **Paths:** rewrite `%TEMP%\opencode\<run>\` as `<run>\` and machine user names as `<user>` in any promoted text. Precedent for the digest-over-verbatim habit: verbatim text confined to the narrowest surface with digests wider; identity keys are digests (E:docs/implementation-plan-capability-demand-flywheel.md:389,394).

---

## (d) Suite-green

### D1. C# conformance suite — EXISTING PROCEDURE

```powershell
dotnet test languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj --nologo -v quiet > "$env:TEMP\opencode\<run>\csharp-suite.txt" 2>&1
```

(Workdir: `C:\lab\repos\scenario-driven-architecture`.) **PASS:** exit 0, Passed 99 / Failed 0 / Skipped 0 / Total 99 (both prior waves). Save output to `csharp-suite.txt`.

### D2. `sfx-providers` tests — EXISTING PROCEDURE

Run the provider test command the bridge declares (per-provider request-shape test plus size-limit test; SDA:docs/compact-altitude-request-plan-2026-09-22.md:40-49) and save to `sfx-providers-tests.txt`. **PASS:** green. (Neither prior wave reports this lane; its absence is a gap this runbook closes.)

---

## (e) Report template

Mirror the two prior verifications' verdict sections. Title: `<Wave> — independent verification`. Header line: **Date / Verifier / Scope / Method** (read-only; N files written; no DB writes/installs/commits; captures in `<run>`).

```markdown
## 1. Signal
- Flag status (present with mtime / never written with poll cadence + window).
- Gate table: L1/L2/L3/F/S/C with GO/NO-GO each and the evidence file per gate.
- If NO-GO: the blocking gate, the PID/session/lock or state evidence, stop line.

## 2. Observation run
- Exact command, pid, start/end (UTC), exit, stdout/stderr bytes, stderr document.
- Kernel timing (database-connect, session-setup-pin-and-reader, kernel-command).
- SSE slice: seq range, record counts by class, cells/edges/exchanges/responses.

## 3. Per-altitude live-call counts
- The §4 table as observed (counts, requestBytes max, providerExecution, disposition).
- Request-size assertion per altitude (≤ 256 KB PASS/FAIL/unobservable).
- DELIVERY_TIMEOUT literal present/absent; any ~600 s kernel-command failure noted.

## 4. CLI surface law and traces
- Success path (stdout = scenario output only, stderr empty) or failure path (0 B + diagnostic).
- Trace census before/after; --trace flags used or not.

## 5. C# suite (+ sfx-providers tests)
- Exact commands, exits, Passed/Failed/Skipped/Total, durations.

## 6. DB cross-check (read-only)
- Operations relinked n/11; placements present; compact ports n/11 with requestPath/invocationCondition.
- Contracts (14/14 digests vs baseline); port history retained; canary graphs UNCHANGED / subject CHANGED|UNCHANGED.
- Boot reads/kinds; adapter/guard transformation presence.

## 7. Could not verify
- Every load-bearing unknown, each with the reason (no lane events / no baseline / held estate / out of scope).

## 8. Verdict
- One of: FULLY LIVE (11/11, all five acceptance items PASS) / PARTIAL (state what landed, counts) / NOT LIVE (wave did not land) / NO-GO (gates blocked the run; name the gate).
- The single most load-bearing fact for the next lane.
- *Artifacts (temp only):* `<run>\` file list; executor evidence dir if any.
```

---

## (h) Quota-hedge annex — PROPOSED

Enter only when gates L/F/S are GO, gate C is NO-GO at 2/11, and a written waiver names the quota rationale.

1. **Live pair:** altitudes 2 (`meaning.author`) and 3 (`scenario.author`) — the only committed compact state. Observe per §(b); stop model spend after the second live call. Record per live altitude: `requestBytes`, `elapsedMs`, exchange status/body bytes.
2. **Shape proofs (zero model calls each) for altitudes 1, 4–11:** (i) adapter drops unknown members by construction (fixed object literal); (ii) guard probes (oversize + embedded-context + unknown-id) pass; (iii) the altitude's live-model port preserves credential reference + endpoint digest (probe 3 row).
3. **Claim:** "compact path viable end-to-end (2/11 live, requests ≤ 256 KB, `providerExecution=model`); 9/11 structurally ready pending the mechanical re-point; no altitude observed to violate the cap or embed context." Mark the nine `SHAPE-PROVED` in §4; assert acceptance items 2–5 in full and item 1 as 2-live + 9-shape-proved.
