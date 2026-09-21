# Output experience: a shared SEJ flywheel

The default `observe --display` experience stays the complete declared
GIVEN/WHEN/THEN reading, provider notes, actual operation durations, status,
and domain result. For equity observations that includes the populated price,
symbol, currency, market time, market state, exchange, and attribution.
Diagnostic timing lines are quiet by default. Execution testimony is still
produced and complete command timing is retained by the Windows launcher.

The user-selected rule is: **build full projections on request; keep execution
testimony and timing**. Human display no longer pays for an unused full
planned/observed overlay and story. This removes work from the default path;
it does not make the full SQL projection itself faster.

## One declared experience, separate responsibilities

The pinned [command-output authority](../kernel/semantic-authority/consumer/command-output.sej.v1.json)
resolves the following independently:

| Concern | Declared decision | Native responsibility |
| --- | --- | --- |
| Result | Canonical JSON protocol or declared display | Write the selected representation to stdout |
| Diagnostics | Quiet, summary, detail, or machine timing | Clocks, spans, streams, process boundaries |
| Capture | Preserve timing and execution testimony | Produce testimony; capture spans through final cleanup/output |
| Materialization | Whether the full observation projection is required | Execute the existing declared projection when required |

The estate's existing display transformation owns the scenario's labels,
sections, values, provider notes, status, and timing selections. Generic display
emitters still perform terminal formatting. The new authority owns profile
selection, precedence, refusal, and projection demand; it contains no ticker,
provider, capability, or language-specific rule. These are ordinary admitted
SEJ expressions, using existing primitives and the shared pure profile.

```text
 estate setting + environment + command facts + declared display availability
                                      |
                                      v
                       pinned command-output SEJ
                                      |
                    command-output-experience.v1
                 /              |             \
                v               v              v
       stdout representation  diagnostics   projection demand
                |               |              |
                +---------------+--------------+
                                |
                     native clocks / I/O / effects
                                |
             complete result + testimony + measured timing
```

`evidence.outputExperience` records the decision, selected profile and reason
in the delivery. It is policy evidence, not authorization for execution or
estate writes. Model pins, effect admission, provider semantics and guard
restoration remain unchanged.

## Configuration and precedence

Merge these fields into the estate's existing `sfx.config.json`:

```json
{
  "cli": {
    "output": { "profile": "human" },
    "timing": { "console": "quiet" },
    "input": { "cmdSingleQuotes": "unwrap" }
  }
}
```

`SFX_OUTPUT_PROFILE` overrides `cli.output.profile`; an absent/empty profile
resolves to `human`. The launcher binds settings as facts; SEJ decides their
meaning. Unknown profile names refuse with `COMMAND_OUTPUT_PROFILE_INVALID`
before the capability graph executes.

| Request | Result presentation | Full overlay/story |
| --- | --- | --- |
| `human` + `--display` with a declared display transformation | Complete declared display | Deferred |
| The same request with `--trace` | Declared display with requested observation altitudes | Deferred; trace is diagnostic demand |
| `evidence` + `--display` | Same declared display | Built |
| `--json` or a closed delivery envelope | Canonical JSON | Built |
| Explicit named format, no display request, or no known display transformation | Existing declared rendering rules | Built conservatively |

The last row preserves existing rendering/refusal behavior. It does not invent
a display or silently substitute raw JSON. A capability without a usable human
display still refuses human rendering with `DISPLAY_DOCUMENT_NOT_DECLARED`;
`--json` explicitly requests canonical output. A legacy display selection can
still render, but does not qualify for projection deferral in this first slice.

Timing presentation precedence is `--json` > `--trace` > `SFX_TIMING` >
`cli.timing.console` > default. Without an explicit setting, `SIDEFX_OBSERVE=1`
selects detail; otherwise the default is quiet. `summary` and `detail` remain
available. Invalid timing settings refuse with
`COMMAND_TIMING_PRESENTATION_INVALID`. Errors remain visible in quiet mode.

For an occasional full projection without changing the human display:

```powershell
$env:SFX_OUTPUT_PROFILE = 'evidence'
sfx capability observe resolve-equity-market-price-evidence --display --input 'AVGO'
Remove-Item Env:SFX_OUTPUT_PROFILE
```

Use `--json` to receive the full machine-readable result. The `evidence` profile
materializes that data in the delivery; it does not automatically persist it.

## What is retained, and what is deferred

```text
 execution ----------------> domain result + cell/edge testimony
                                      |
                         +------------+-------------+
                         |                          |
                         v                          v
                 declared human display     full overlay / story
                 always when requested      only when required

 launcher entry -> startup -> selection -> SQL -> graph -> display -> exit
       |                                                        |
       +---------------- full timing capture -------------------+
                                |
               observations/command-<id>.ndjson
```

Cell/edge testimony, observed path digests, and domain outcomes are still
produced in memory. JSON/envelope delivery exposes them as before. This change
does **not** add a durable testimony store or persist provider response bodies.
The capture flags require preservation of existing testimony and timing;
command-timing's existing observe/trace/environment activation remains in force
for kernel instrumentation on other commands.
The Windows launcher retains timing records under
`%LOCALAPPDATA%\sfx\observations`, configurable with `cli.timing.directory` or
`SFX_TIMING_DIRECTORY`. Quiet affects the console, not this capture. Direct
native-host execution needs a caller-owned capture sink for durable timing.

A deferred projection has an explicit `observation-projection:deferred` span.
Full work retains `observation-projection`. C# additionally separates driver
execution from recordset materialization beneath the existing database span.
Inclusive parent and child times must not be summed. The terminal output
contains measured durations, not the historical tiny sample numbers.

PowerShell timing correction: direct invocation now starts at script entry,
not the creation of a potentially long-running interactive shell. A captured
trace had incorrectly charged 17,503.356 ms of shell age to a command whose
native process took 5,386.926 ms. The cmd wrapper still supplies its earlier
entry boundary, including shell launch. This is a generic host-clock correction;
SEJ output policy, capability selection and provider behavior are unchanged.
The [correction receipt](../governance/sej-migrations/powershell-clock.evidence-2026-09-20.json)
records the failing regression, 23 passing launcher tests, and an installed SPY
run in a deliberately aged PowerShell session. That run returned a populated
price with exit 0; the reported SPY execution failure was not reproduced.

## The accelerating flywheel

The reusable unit is an admitted output profile and shared conformance cases.
A new capability reuses the profile and declares its domain display; it does
not grow a per-language output decision tree.

```text
       +---------------------------------------------------------+
       |                                                         |
       v                                                         |
  Declare profile / display requirements                         |
       |                                                         |
       v                                                         |
  Add shared success, refusal and preservation cases             |
       |                                                         |
       v                                                         |
  Resolve unchanged SEJ in C# / Node / Python / Go / Java          |
       |                                                         |
       v                                                         |
  Bind native mechanisms; retire duplicated policy               |
       |                                                         |
       v                                                         |
  Verify installed output + testimony + startup-to-exit timing    |
       |                                                         |
       v                                                         |
  Retain receipts; measure unnecessary work removed -------------+
                         |
                         v
              Next capability reuses the profile
```

Each turn must preserve result visibility, error/exit behavior, execution
testimony and accounting. Add the new decision to the shared authority and
corpus first, then bind any necessary native mechanism. A new string or branch
copied into five hosts is evidence that the semantic boundary needs review.
Only generic mechanisms belong in those hosts.

This slice moves timing presentation selection out of `command-timing` into
`command-output`, rather than maintaining two copies. The timing authority
continues to own activation and event/console rendering. Additional output
profiles require authority/corpus changes and native verification before
selection; arbitrary environment strings are not executable policy.

All five resolvers run the same 26 output cases and 16 remaining timing cases.
C#, Node and Python bind the policy into their existing CLI lifecycle. Go and
Java prove semantic resolution; native CLI/installer/effect parity is still
owed and is not implied by a green corpus. The existing generic display
emitters and launcher formatting remain native surfaces for subsequent,
separately proved migration slices.

## Verification and performance

The installed C# human command improved from **8.684 s to 5.274 s median
external wall time**, approximately **39%**, across five fresh processes before
and five after. Both batches used quiet diagnostics and the human profile.

| External wall, milliseconds | Before | After |
| --- | ---: | ---: |
| Run 1 | 8,555.298 | 6,117.583 |
| Run 2 | 8,519.073 | 4,856.070 |
| Run 3 | 8,683.802 | 4,888.568 |
| Run 4 | 10,456.005 | 5,273.872 |
| Run 5 | 10,052.549 | 5,304.639 |
| Median | **8,683.802** | **5,273.872** |
| Observation projection median | **3,585.433** | **Deferred: 0.052** |

The batches were sequential with normal caches, not randomized or cold-machine
trials. Provider, database and workstation time vary. This is an installed C#
measurement, not a speed comparison between languages or a production latency
guarantee. The full projection's earlier approximately 2.1-second sample and
this batch's 3.59-second median illustrate that variability. No driver upgrade
or packet-size change demonstrated an improvement, so neither was retained.

After replacing measured durations with a marker, the stdout of all ten runs
was identical. Default display retained 122 timing records per command. Before,
there were 136; after, skipped projection child spans disappear and the deferred
marker is present. C# also adds finer database subspans. Recorded self times
reconcile with each clock-domain total within 0.004 ms of rounding.

The exact default PowerShell AVGO command returned **357.61 USD**, `CLOSED`,
`NMS`, and `Nasdaq Real Time Price` attribution, with no stderr. The exact cmd
SPY command returned **761.69 USD**, also without stderr. These are the retained
provider observations verified by these runs. Canonical JSON retained the full
overlay/story, **245 cell testimonies and 244 edge testimonies**. Its installed
run took 7.277 s; an AVGO `evidence` display run took 8.127 s. Full projection
still costs time when explicitly requested. `--trace` retained projection
deferral; an unknown profile exited 4 before graph execution and closed the
pinned session.

The selected artifact is
`84608bac530113b03d2d0d121c354b9d0634e171ae9e01d5fb18a9d479e83b09`.
Installed acceptance matched all three invocations. Estate commit `f6c7863`
selects it and records `human`/`quiet`; the global Windows launcher matches the
tested source. No estate SQL changed.

Focused verification passed: C# 21; Python 87; Node 57; Java SEJ 176; and Go's
output-policy suite. Final shared-authority checks were rerun in all five
targets. Native tests cover projection demand, preserved testimony/path
identity, full JSON, cleanup, configuration forwarding, and console-independent
timing capture. These are scoped results; they do not claim full native
lifecycle parity in Go and Java.

The [output evidence receipt](../governance/sej-migrations/command-output.evidence-2026-09-20.json)
records the accepted artifact, exact commands, five before/after samples,
projection demand, visible result, timing capture and native test scope.
See also the earlier [one-session performance work](cli-performance-2026-09-20.md)
and [configuration history](cli-output-and-timing-configuration-2026-09-20.md).
