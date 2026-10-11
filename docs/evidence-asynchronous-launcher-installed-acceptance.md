# Installed asynchronous launcher acceptance

Recorded 2026-10-08 America/New_York / 2026-10-09 UTC. Healthy installed
execution passes; stalled-collector process shutdown fails the declared bound.
This supplements the source-suite evidence without replacing its receipts.
This is an installed-path fault-path measurement outside the repository's
native conformance suites, which remain green; its open status is recorded as
`LAUNCHER_OBSERVATION_SHUTDOWN_EXCEEDS_DRAIN_DEADLINE` and is not a conformance
failure.

## Installation provenance

The platform's `tools/sfx-api/install-login.mjs` was updated to copy explicit
launcher inputs into content-addressed installations, retain the prior copy,
and record the delegate digest. Its Windows reinstall/upgrade test passes,
including removal of the source input and repeated wrapper reinstalls.
The installed authentication client and credentials were unchanged.

- Canonical source: `languages/csharp/src/ScenarioKernel/Install/WindowsLauncher/sfx.ps1`.
- Normalized LF SHA-256: `228cf963cbfcab759e523b324d5aa0a45496894298c8d045dd59cedab40dca28`.
- Raw source/installed SHA-256: `060ee907ecddac2b4bcf38ef82a790a5525b54af40edc0ce2e1e855981207812`.
- Selected delegate: `%LOCALAPPDATA%/sfx/api-client/local-060ee907ecddac2b4bcf38ef82a790a5525b54af40edc0ce2e1e855981207812.ps1`.
- Dispatch: `C:/nvm4w/nodejs/sfx.cmd` → `sfx.ps1` auth wrapper → selected delegate.
- Previous delegate retained: `local-2c29d2fb321c2b0ecb9990a3d181f126a8f83040b0396cfd4ae48301b2d16706.ps1`.

The canonical source was an installation input, not a runtime dependency.
Running `sfx login` alone does not download a new local delegate. No installed
digest-addressed file was hand-patched. The updated delegate remains selected
following the user's successful normal local test.

## Installed command and controlled collector

From an isolated temporary directory containing a copy of the normal host
configuration with only `observability` replaced:

```powershell
C:/nvm4w/nodejs/sfx.cmd capability observe discover-agent-capabilities --input @C:/lab/repos/sfx-embody/sql/inspect/objective-agent-discovery/mcp-discovery-input.json --json --trace
```

The normal `sfx-embody/sfx.config.json` was not changed. The healthy loopback
HTTP collector consumes each body and returns 204. The stalled collector
consumes the body and never responds. Both use `batchSize: 10`,
`drainDeadlineMs: 1000`, `queueEvents: 4096`, `queueBytes: 8388608`.
Request timeout is 30000 ms healthy / 10000 ms stalled. No Gemini calls occur.

| Measurement | Healthy | Stalled |
| --- | ---: | ---: |
| Kernel command duration | 2398.558 ms | 2349.844 ms |
| First stdout from external command start | 3298.546 ms | 3068.578 ms |
| External command start to process close | 3395.157 ms | 14634.663 ms |
| Trace-reported drain | 2.346 ms | 1515.503 ms |
| Collector requests / responses | 229 / 229 | 17 / 0 |
| Trace delivered / failed / dropped | 239 / 0 / 0 | 0 / 153 / 0 |
| Exit code / result / catalog count | 0 / READ / 4 | 0 / READ / 4 |

Both stdout byte digests are
`cfc9de4c32a4b02cba9beac5f3138ce54259162fcf43177fb6a388a0b37baa17`.
Healthy delivery retained FIFO order and `run-end` last. Stalled delivery
reported `SFX_OBSERVATION_DELIVERY_INCOMPLETE` and `drainTimedOut: true`.
The stalled transport counters are the emitted snapshot, not a claim that all
queued records were accounted for after the sender stopped.

The process stayed open about 11.57 seconds after stdout under the stalled
collector, exceeding both the 1-second drain allowance and its 500 ms abort
loop. A preceding campaign with a 30-second request timeout also exceeded
30 seconds externally. These are fault-path measurements, not normal latency.

Source inspection suggests the sender can continue consuming after the abort
loop: its loop has no cancellation condition, and incomplete sender/runspace
handles are cleared without stopping the pipeline. This is a diagnosis to
confirm in SDA; the external shutdown-bound failure is measured directly.
The next conformance check must assert actual process close under the drain
deadline plus explicit bounded cleanup, not only child output or the trace's
`drainMs` field.

Machine-readable receipt: [installed acceptance JSON](evidence-asynchronous-launcher-installed-acceptance.json).
Local reproduction harness: `C:/lab/repos/sfx-platform/artifacts/async-launcher/verify-installed.mjs`.
Raw local traces are identified and hashed in the JSON. Temporary host
configuration files can contain existing host credentials and must not be
committed as evidence.

## User confirmation and staging boundary

The user confirmed normal local `sfx` execution works and linked
[run 989366d4-a172-4dfd-a8c1-b9cbb44af477](http://localhost:8788/circuit/explorer?capability=request-capability-from-objective-v3&view=linear&namespace=sidefx%3Acapabilities&run=989366d4-a172-4dfd-a8c1-b9cbb44af477).
After sign-in, the existing Chrome run receipt was inspected without executing
another objective. It reports `RETURNED`, completed, exit 0, and the child
`resolve-equity-market-price-evidence` returned
`EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED` for `MU` / `US`; summary status is
`AVAILABLE`. The outer `objectiveFulfillment` remains `NOT_ESTABLISHED`.

| Captured interval | Duration |
| --- | ---: |
| Whole invocation | 20.90 s |
| Capability-selection model operation | 5.242 s |
| Request-construction model operation | 5.240 s |
| Capability invocation operation | 1.226 s |
| Summary model operation | 5.911 s |
| `readExecutionDelivery` | 55 ms |
| `readAuthority` | 323 ms |
| `executeDeclaredGraph` (includes the operations above) | 18.36 s |
| Delivery finalization / session teardown | 9 ms / 53 ms |
| Unattributed gaps outside timed phases | approximately 2.11 s |

The three model operations total 16.394 s. Subtracting those operations and
the capability invocation from the rounded total leaves about 3.28 s for
other work and gaps. Provider exchange timings are not captured, so these
are owning-operation durations, not pure external-service latency. The
2.11-second gap cannot be assigned to SQL, startup, or observation delivery
from this receipt alone. Input is not retained; the visible objective field
is a draft, not historical request evidence.

The receipt identifies an API-hosted local run. The platform local stack
(`tools/live-circuit/api-host.mjs`) uses the SDA `RunSupervisor`; the link by
itself is not evidence that the Windows `sfx.ps1` delegate carried this run.
Keep this successful objective receipt separate from the installed-command
transport tests above. Evidence persistence for this run is `not-configured`,
and trust has not been evaluated. The observed timing summary is retained in
the accompanying JSON as `objectiveRunReceipt`.

The staging gateway launches the Node host (`sfx-platform/deploy/sda-kernel/api.mjs`)
and its SDA supervisor directly; this is distinct from the local Windows
launcher. No staging deployment or claim of staging performance improvement
is made by this installed-path acceptance. Node's source parity work still
needs its own deployed acceptance.
