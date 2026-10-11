# Evidence — asynchronous launcher observation delivery

Date: 2026-10-08. Status: implemented in the canonical launcher and parity
hosts (working tree); the subsequent installed check passes healthy delivery
but exposes a stalled-collector shutdown-bound failure. See
[installed acceptance](evidence-asynchronous-launcher-installed-acceptance.md).
Full installed acceptance and staging improvement are not claimed. Closes the code-level
`LAUNCHER_OBSERVATION_DELIVERY_BLOCKS_PIPE_DRAIN` finding of
[request-asynchronous-launcher-observation-delivery.md](request-asynchronous-launcher-observation-delivery.md).

This evidence describes the working-tree implementation identified by the
digests below. Its documentation commit does not publish the runtime changes.
The source-suite JSON is an implementation-time receipt; the installed
follow-up supersedes its installation status and shutdown-bound conclusion.

## 1. Canonical launcher change

`languages/csharp/src/ScenarioKernel/Install/WindowsLauncher/sfx.ps1` no longer
posts observations from the pipe-consumption thread. The collection loop
classifies `SFX_OBSERVATION`/`SFX_TIMING` records and enqueues them into a
bounded FIFO queue; a sender runspace owns serialization, batching and HTTP.

- **Queue** — `BlockingCollection` bounded by `queueEvents` plus a reserved byte
  bound (`queueBytes`). `Add-ObservationRecord` uses `TryAdd` and a
  monitor-guarded byte reservation: it never waits, retries or performs I/O.
  A refused record increments `dropped` and is reported, never silently lost.
- **Sender** — a `Runspace`/`PowerShell` pipeline drains the queue at up to
  `batchSize` records, posts the same JSON array envelope the synchronous
  sender produced, and counts `delivered`/`failed` with a bounded last-error
  message. It never re-sends a failed batch through the failing channel.
- **Ordering and run boundary** — one FIFO consumer; `run-start` is enqueued
  before the read loop and `run-end` after the final launcher timing, so
  `run-end` cannot overtake queued observations.
- **Shutdown** — `CompleteAdding` then one `drainDeadlineMs` wait. When the
  deadline expires the in-flight `HttpWebRequest` is aborted and incomplete
  delivery is recorded. The function has a bounded wait/abort window, but the
  installed test found that actual process exit can exceed it; shutdown
  acceptance remains open.
- **Outcome preservation** — stdout bytes, stderr native diagnostics, exit code
  and the enabled/disabled/trace-only surfaces are unchanged; delivery failure
  never rewrites the domain outcome.
- **Receipt** — `SFX_OBSERVATION_DELIVERY_INCOMPLETE: {delivered, failed,
  dropped, queueDelayMs, deliveryMs, drainMs, drainTimedOut, lastError}` on
  stderr, plus an `observation-transport.v1` record (`clockDomain:
  launcher-observation`) in the opt-in trace file. The transport phases are
  therefore separate from execution and cannot masquerade as SQL/provider time.

Documented host configuration (`sfx.config.json` `observability`), validated in
the launcher with `SFX_OBSERVABILITY_CONFIGURATION_INVALID`:

| Member | Default | Range |
| --- | ---: | --- |
| `batchSize` | 10 | 1–1000 |
| `requestTimeoutMs` | 800 | 1–60000 |
| `drainDeadlineMs` | 2000 | 1–60000 |
| `queueEvents` | 512 | 1–100000 |
| `queueBytes` | 1048576 | 64–1073741824 |

Canonical source digest (LF-normalized): `sha256:228cf963cbfcab759e523b324d5aa0a45496894298c8d045dd59cedab40dca28`
(raw `sha256:060ee907ecddac2b4bcf38ef82a790a5525b54af40edc0ce2e1e855981207812`).

## 2. Conformance and performance acceptance

Deterministic `cmd.exe` child emitting interleaved `SFX_OBSERVATION` records
(up to 300/5000 records, above pipe capacity) with a controlled collector:
healthy, delayed, connection-refused, and accepts-but-never-responds.

C# `WindowsLauncherObservationTransportTests` (8 tests) reported passing the
following source-suite checks. The later installed-path shutdown failure
limits the generality of the shutdown claims:

1. healthy collector — exact stdout document, exit 0, ordered sequence 1..N,
   `run-start` before observations and `run-end` last;
2. stalled collector — child reaches its sentinel, stdout exact, exit 0,
   launcher exits < 15 s with a 10 s request timeout, incomplete receipt
   present; a per-batch synchronous sender would need `batch count × timeout`;
3. refused collector — execution and output preserved, incomplete receipt;
4. queue saturation (`queueEvents: 2`, `batchSize: 1`) — child completes,
   bounded queue reports `dropped > 0`;
5. shutdown — `drainDeadlineMs: 1000` with a 30 s request timeout bounds exit
   and records `drainTimedOut: true`;
6. delayed collector (150 ms/batch) — every record delivered, no drops, no
   collection delay;
7. trace file separates transport phases (`queueDelayMs`, `deliveryMs`,
   `drainMs`) from execution;
8. disabled collector — never contacted, stderr stays empty.

Receipts (2026-10-08): C# 504/504; Python `test_windows_launcher.py` 21/21
including the stalled-collector receipt; `services/sda-api` 45/45 including the
stalled-subscriber test. Full digests in
`governance/sej-migrations/async-observation-delivery.evidence-2026-10-08.json`.

## 3. Node host parity disposition

`sda-api` consumes child stdout/stderr data events only to classify and append
to the bounded `RunBuffer` (`src/supervisor.ts:247-279`); no network I/O or
capacity wait is on the collection path, and retention is bounded by
`maxEvents` with `partial`/`evictedCount`/`gap` reporting. Delivery is the
event-stream poll in `src/server.ts`, which is repaired to pause when
`res.write` signals backpressure and resume on `drain`, so a stalled subscriber
holds at most the last page plus the socket buffer instead of an unbounded
queue. `test/observation-transport.test.ts` drives a stalled raw subscriber
against a 5,000-observation child: the run completes, output is exact,
retention is bounded, and the retention gap is reported; a normal subscriber
still receives `event: end`.

## 4. Python parity disposition

The Python binding ships no host launcher or observation transport. Its
conformance suite exercises the shared Windows carrier
(`languages/python/tests/conformance/test_windows_launcher.py`), which now also
covers the stalled collector from the Python-run launcher path; the shared
carrier repair is the Python-relevant delivery.

## 5. Installation and staging

The following records the implementation-time state. The later supported
installation selected `local-060ee907…ps1`; its healthy and failed fault-path
results are retained in the [installed follow-up](evidence-asynchronous-launcher-installed-acceptance.md).
Correction: `sfx login` alone does not update the delegate; the platform
installer accepts canonical source explicitly and copies it into the install.

The installed `local-2c29d2fb…ps1` is placed by the staging `sfx login` install
(`%LOCALAPPDATA%\sfx\api-client\login-install.json`) from the platform
endpoint; SDA contains no installer for the digest-addressed copy, and the copy
was not hand-patched. The dispatch wrapper `C:\nvm4w\nodejs\sfx.ps1` still
delegates to the older installed digest. Supported installation must repackage
the corrected canonical source through that governed path; installed-path
acceptance is therefore open.

Staging applicability remains explicitly unproven: the staging execution host
path was not traced, and this repair must not be attributed to staging latency.

## 6. Not yet claimed

Neither item below is a native conformance-suite failure: the repository's
designated suites (C#, Python, Node, Go, Java) are green, and CI does not cover
the installed-path/fault-path measurements here. They are recorded limits, not
conformance repairs.

- Full installed-path acceptance (request exit criterion 5): installation and
  healthy delivery now pass; actual process shutdown with a stalled collector
  still exceeds the configured drain deadline.
- Staging host tracing (request exit criterion 7).
