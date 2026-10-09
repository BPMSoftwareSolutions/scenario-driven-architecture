# Request: asynchronous launcher observation delivery

Date: 2026-10-08. Status: implemented and installed locally; healthy installed
execution passes, but stalled-collector process shutdown exceeds the declared
drain deadline. Full installed acceptance remains open; staging applicability
is unproven. See the installed follow-up in section 8 and
[evidence-asynchronous-launcher-observation-delivery.md](evidence-asynchronous-launcher-observation-delivery.md).
Finding: `LAUNCHER_OBSERVATION_DELIVERY_BLOCKS_PIPE_DRAIN`.
Owner: SDA installation/launcher maintainers. C# Windows is the observed live
path; Node and Python host delivery require an explicit parity disposition.

## 1. Problem and scope

The Windows launcher reads the kernel's stdout and stderr asynchronously, but
delivers observation batches with synchronous HTTP calls on the same processing
thread. A slow or unavailable collector therefore pauses pipe draining. Enough
pending kernel output can fill a pipe and stall the producer. Observation
delivery must run independently of capability execution and output collection.

Repair the host transport in
[`languages/csharp/src/ScenarioKernel/Install/WindowsLauncher/sfx.ps1`](../languages/csharp/src/ScenarioKernel/Install/WindowsLauncher/sfx.ps1).
This is an SDA launcher implementation request, not a capability declaration or
SQL-query repair. The declaration selects the observation destination; it cannot
make these synchronous calls execute on an independent sender.

The investigation began during a staging objective invocation, but **this
defect is established in the local Windows launcher only**. It is not yet
established that the staging execution host uses this transport, or that this
defect caused any part of its latency. Do not attribute the staging wall time
to this finding without tracing its actual host path.

## 2. Evidence

### Source and installed implementation

The source inspected on 2026-10-08 has this call chain:

1. Lines 200-201 start `ReadLineAsync()` on stdout and stderr.
2. Lines 211-222 consume stderr observations/timings and call
   `Add-ObservationPayload` on that same thread.
3. Lines 82-92 accumulate ten records, then synchronously call
   `Flush-ObservationBatch` -> `Send-ObservationPayload`.
4. Lines 76-78 call `GetRequestStream()`, `Stream.Write()`, and `GetResponse()`.
   `Timeout` and `ReadWriteTimeout` are each 800 ms. Exceptions are swallowed.
5. The same sender is called for run-start before the pipe-read loop, on an idle
   loop iteration, for the final batch, and for run-end.

The line-65 comment says a declared sink "never blocks"; the calls below it
contradict that assertion. `ReadLineAsync()` does not make the HTTP delivery
asynchronous. Nor would awaiting an HTTP task inside the only pipe-consumption
loop separate delivery from collection.

| Evidence | Identity |
| --- | --- |
| Canonical source SHA-256 | `9c15009ed318cbc6ea626f9f98e35154eab2560aaf86dbab559f38461beca796` |
| Latest commit touching that source at inspection | `20a39c7eb1150795048a53c429c898bd10d82590` |
| Installed launcher SHA-256 | `2c29d2fb321c2b0ecb9990a3d181f126a8f83040b0396cfd4ae48301b2d16706` |
| Installed launcher | `C:/Users/Sidney Jones/AppData/Local/sfx/api-client/local-2c29d2fb321c2b0ecb9990a3d181f126a8f83040b0396cfd4ae48301b2d16706.ps1` |

The source and installed files have different complete hashes; both contain
the synchronous sender and inline flush described above. Do not claim byte
identity between them.

### Local execution evidence and limits

The local estate configuration enabled the collector at
`http://localhost:8787/events`. A direct connection attempt failed. A successful
observation-only diagnostic invoked `prepare-objective-capability-selection`
with `--json --trace`; it prepared the request without calling Gemini.

Retained local evidence in the adjacent `sfx-embody` workspace:

- Input: `evidence/objective-agent-discovery/broadcom-objective-input.json`.
- Result: `evidence/objective-agent-discovery/discovery-latency-trace-result.json`.
- Timing: `evidence/objective-agent-discovery/discovery-latency-trace/command-401a3699932e409a96d12b9f802188e8.ndjson`.
- Timing SHA-256: `3e1fa9017aa2022fad1dc523809bb97c902935fa514a804a3c4f2e6d8cb49f15`.

That capture has 222 timing records. The launcher completed in 22,208.460 ms
and the kernel-command span in 18,384.305 ms. The target graph's declared-read
`database-execute-and-read` span was 39.778 ms, while its enclosing graph-execute
span was 1,612.081 ms. Numerous enclosing/materialization/canonicalization spans
contain approximately 0.8 or 1.6 seconds that are consistent with blocked
observation transport.

These timings include instrumentation and collection effects. They are not an
isolated SQL benchmark or a controlled before/after proof of how much latency
the sender introduced. The code proves the blocking path; controlled transport
tests below must establish its causal performance impact and close the repair.
The raw captures are local evidence, not tracked acceptance artifacts in this
repository.

Reproduction through the installed launcher, from the adjacent estate:

```powershell
sfx capability observe prepare-objective-capability-selection --input '@C:\lab\repos\sfx-embody\evidence\objective-agent-discovery\broadcom-objective-input.json' --json --trace
```

## 3. Required behavior and authority boundary

Preserve the existing observation envelopes, run attribution, configured
destination, stdout result, stderr diagnostics, and kernel exit code. No new
capability, event port, mechanic, or registry entry is proposed by this request.
Any new configurable delivery limits must follow the existing host-configuration
authority and be documented and validated; do not hard-code business identities.

Required transport behavior:

- The pipe-consumption loop only classifies records and enqueues observation
  delivery work. It never performs or waits for network I/O, network retries,
  or a queue-capacity wait.
- An independent sender owns serialization/batching and HTTP delivery. A
  stalled request must not stop stdout/stderr collection. Starting an async
  request and immediately awaiting it in the collection loop is insufficient.
- Preserve event ordering and run boundaries for successfully delivered
  records. A final run-end record must not overtake queued observations.
- Bound memory by event count and/or bytes. Define explicit overflow and
  collector-failure behavior. If delivery is incomplete, retain/report that
  fact through an independent bounded diagnostic or receipt; never silently
  represent an incomplete trace as complete, and never recursively send the
  failure through the failing channel. Durable delivery, if required by the
  selected policy, needs an appropriate bounded spool rather than an unbounded
  queue or a synchronous wait on execution.
- Bound cancellation and shutdown draining with a documented deadline. Once
  that deadline expires, terminate sender work and record incomplete delivery.
  Shutdown cost must not grow as one timeout per remaining batch. Observation
  delivery failure must not rewrite the capability's domain outcome or exit code.
- Preserve opt-in trace-file behavior and separate execution time, queue delay,
  delivery time, and shutdown-drain time so delivery cannot masquerade as SQL or
  provider execution in the performance explanation.

This repair concerns observation transport. It does not change authoritative
execution checks, evidence semantics, discovery SQL, MCP eligibility, or model
request behavior. The existing
[resident kernel delivery request](request-resident-kernel-delivery.md) addresses
the separate cost of starting a process and database session per invocation.

## 4. Implementations, installation, and parity

| Target | Required disposition |
| --- | --- |
| C# Windows installed launcher | Repair the canonical launcher, add transport conformance, regenerate/reinstall through the supported installation path, and verify the selected installed launcher contains the fix. |
| Node host/launcher delivery | Identify the corresponding observation transport and run equivalent fault/ordering/bounds checks; repair if it blocks collection. Record evidence if already conformant or if a particular Windows-launcher path is not applicable. |
| Python host/launcher delivery | The same explicit transport review and conformance disposition as Node. |
| Staging host | Trace its actual launch and observation path separately. Reuse the applicable conformance tests if it shares this defect; otherwise record non-applicability instead of claiming the Windows repair fixed staging. |

Do not manually patch the digest-addressed installed copy. Acceptance must
identify canonical source revision, generated launcher digest, selected install,
and any dispatch wrapper that delegates to it. C# Windows unblocks the observed
path; record the remaining parity work rather than implying it passed.

## 5. Conformance and performance acceptance

Use a deterministic child-process fixture that writes a known stdout result,
exit code, and enough interleaved stderr observation records to exceed pipe
buffer capacity. Use a controlled HTTP collector with healthy, delayed,
connection-refused, and accepts-but-never-responds modes. No model call is needed.

Required checks:

1. Healthy collector: exact result bytes and exit code; ordered observations;
   correct attribution; run-start before observations and run-end after them.
2. Stalled collector: prove the child can finish and the collection loop can
   drain both streams while the HTTP request remains unresolved. Release the
   collector only after observing those conditions. This detects pipe
   backpressure without relying solely on a timing threshold.
3. Multiple batch counts: demonstrate execution/output progress does not incur
   `batch count x HTTP timeout` latency. Capture external wall time separately
   from child execution and the bounded shutdown drain.
4. Queue saturation: enforce the configured memory bound, exercise the explicit
   incomplete-delivery policy, and verify no collection-loop capacity wait,
   silent completeness claim, deadlock, or orphaned sender.
5. Cancellation and shutdown: enforce the declared drain deadline, preserve the
   execution/cancellation result, and prevent sender work from surviving
   unintentionally after the launcher exits.
6. Observation disabled and trace-only modes: preserve output behavior and
   opt-in file persistence; do not contact a disabled collector.
7. Installed-path acceptance: repeat with the selected installed C# launcher
   using a simple SQL-reading capability, no Gemini calls, and an isolated
   temporary host configuration. Record healthy versus faulty collector runs,
   configured limits, event counts, digests, and timing boundaries.

## 6. Exit criteria

- [x] Independent bounded delivery is implemented in canonical launcher source.
- [ ] The blocking call path is absent from pipe collection, run-start handling,
      idle handling, and unbounded per-batch shutdown handling. Collection now
      passes; installed process shutdown remains open (section 8).
- [ ] Full fault/shutdown acceptance passes. Source-suite receipts pass, but
      the installed stalled-collector process-exit check fails (section 8).
- [x] Controlled measurements establish that collector delay does not throttle
      child execution or pipe draining (stalled/delayed collector conformance:
      the child reaches its sentinel and both pipes drain while the request is
      unresolved).
- [ ] Supported installation selects the corrected launcher; source/install
      digests and installed-path acceptance are retained.
- [x] Node and Python parity dispositions are explicit, with evidence.
- [ ] Staging applicability is separately established or explicitly left unproven.

This request changes documentation only. No launcher, kernel, declaration,
installed file, or staging deployment was changed when it was written.

## 7. Implementation landed (2026-10-08, working tree)

- Canonical `sfx.ps1` gains a bounded FIFO queue and an independent sender
  runspace; the collection loop only classifies and enqueues. Shutdown is one
  `drainDeadlineMs` wait with in-flight `HttpWebRequest.Abort()`; incomplete
  delivery is reported via a bounded `SFX_OBSERVATION_DELIVERY_INCOMPLETE`
  stderr receipt and an `observation-transport.v1` trace record. New
  `observability` limits are validated (`batchSize`, `requestTimeoutMs`,
  `drainDeadlineMs`, `queueEvents`, `queueBytes`).
- Node `sda-api`: the collection path already only classified and appended to
  the bounded buffer; event-stream delivery now pauses on socket backpressure
  and resumes on drain, so a stalled subscriber holds at most the last page
  plus the socket buffer.
- Python: no host transport exists; the shared Windows carrier is exercised by
  the Python launcher suite, which now includes the stalled-collector receipt.
- Evidence: `WindowsLauncherObservationTransportTests` (8), Python
  `test_windows_launcher.py` (21), `services/sda-api` (45); digests in
  `governance/sej-migrations/async-observation-delivery.evidence-2026-10-08.json`.
  The installed `local-2c29d2fb…ps1` was not hand-patched. The subsequent
  supported installer update and installed-path results are recorded below.

## 8. Installed follow-up (2026-10-08 local / 2026-10-09 UTC)

The platform installer now copies an explicitly supplied canonical launcher
into a digest-addressed installation and records its SHA-256. Running
`sfx login` alone does not update that delegate. The selected launcher is
`local-060ee907ecddac2b4bcf38ef82a790a5525b54af40edc0ce2e1e855981207812.ps1`;
its normalized LF digest matches the canonical conformance receipt. The old
copy is retained. No digest-addressed file was edited in place.

Installed discovery returned the same four-capability result with both a
healthy collector and one that accepts requests but never responds. Healthy
execution exited in 3.40 seconds with all 239 observation envelopes delivered. With
`requestTimeoutMs: 10000` and `drainDeadlineMs: 1000`, stalled execution
produced stdout in 3.07 seconds, but the process closed only after 14.63
seconds. The trace reported a 1.52-second drain and incomplete delivery;
that receipt therefore does not bound the external process lifetime.

Follow-up finding: `LAUNCHER_OBSERVATION_SHUTDOWN_EXCEEDS_DRAIN_DEADLINE`.
Ensure expiry cancels further sender work and accounts for queued/in-flight
records within a bounded cleanup period. Conformance must measure actual
launcher process exit, separately from child completion and the drain trace.
Preserve the successful asynchronous collection behavior and domain output.
Review the shared Windows carrier's C# and Python tests; retain the separate
Node disposition unless evidence establishes the same defect there.

The user independently confirmed successful normal execution through local
`sfx` and supplied run `989366d4-a172-4dfd-a8c1-b9cbb44af477`. After sign-in,
its Explorer receipt was inspected: completed, exit 0, 20.90 seconds overall,
16.39 seconds in three model operations and 1.23 seconds in the capability
invocation. This is an API-hosted local run; it does not itself establish
Windows launcher transport timing. Keep the updated local launcher selected; no rollback or
staging deployment was performed. Detailed reproduction, hashes, and receipt:
[installed acceptance evidence](evidence-asynchronous-launcher-installed-acceptance.md).
