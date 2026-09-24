# CLI results and configurable timing

**Current output contract:** [Shared SEJ output experience](sej-output-experience-2026-09-20.md)
defines the default complete human display, quiet timing console, and full
overlay/story projections on request. The installed verification below is
historical; current configuration and precedence are documented here.

**Performance follow-up:** [One command, one pinned session](cli-performance-2026-09-20.md)
records the newer accepted artifact, repeated before/after measurements, and
the remaining observation SQL cost. Install identifiers below describe this
earlier presentation verification.

The equity command must return its declared data visibly. Timing capture must
not replace that data or bury it in diagnostics. This follow-up to
[command observability](sej-command-observability-2026-09-20.md) separates capture
from console presentation and corrects the Windows input regression.

## Configuration

Optional host settings in the estate's existing `sfx.config.json`:

```json
{
  "cli": {
    "output": { "profile": "human" },
    "timing": {
      "console": "quiet"
    },
    "input": {
      "cmdSingleQuotes": "unwrap"
    }
  }
}
```

Merge `cli` into the existing configuration; keep the selected deliveries.

| Console setting | Behavior for an observed command |
| --- | --- |
| `summary` | Declared result/display, kernel duration, launcher total, trace path |
| `detail` | Declared result/display plus each native timing event |
| `quiet` (default) | Declared result/display; no timing lines; full trace still retained |

Errors remain visible in every mode. These settings control timing output,
not the capability's declared display blocks or domain success/failure. They
do not disable capture, omit slow phases, or change provider semantics.

Override the console default from **cmd.exe**:

```cmd
set "SFX_TIMING=detail"
sfx capability observe resolve-equity-market-price-evidence --display --input 'SPY'
set "SFX_TIMING="
```

Precedence is `--json` > `--trace` > `SFX_TIMING` > `cli.timing.console` > default.
Without an explicit timing setting, `SIDEFX_OBSERVE=1` selects detail; otherwise
the default is quiet. Unknown console values are refused with
`COMMAND_TIMING_PRESENTATION_INVALID`. `--trace` also retains its existing
meaning of selecting every observation altitude.

`--json` leaves canonical result JSON on stdout and never mixes a timing stream
into it. Machine presentation alone does not emit timing: structured
`SFX_TIMING` records are capture-gated by `SFX_TIMING_CAPTURE=1`, which the
Windows launcher binds for an explicit `--trace` and for an enabled
observability sink; a direct native host binds it explicitly from its
environment.

The Windows launcher writes a unique `command-<id>.ndjson` file under
`%LOCALAPPDATA%\sfx\observations`. Set `cli.timing.directory` to choose another
directory, or override it with `SFX_TIMING_DIRECTORY`. Relative directories
resolve against the estate working directory. Startup and selection records are
buffered until that sink opens; subsequent records flush as they arrive. The
trace includes rendering, cleanup, and the final launcher sample, necessarily
later than the result snapshot. No argv, credentials, provider bodies, or SQL
text are added to timing records. This change adds no automatic deletion policy.

For cmd.exe, the command starts at the wrapper's entry sample and includes the
PowerShell launch. Direct PowerShell uses `powershell-script-entry`: an existing
interactive shell's age is excluded. Time before script entry is unmeasured in
that mode. Earlier traces labelled `powershell-process-creation` can overstate
the total by including time spent in the shell before the command was entered.

A file-sink failure is reported without replacing the result or exit status.
Direct C#/Node/Python hosts honor `SFX_TIMING` for the console selection; bind
`SFX_TIMING_CAPTURE=1` explicitly to retain complete structured timing when
bypassing the Windows launcher. Kernel timing activation remains the
observe/trace/environment policy. A console setting alone does not add kernel
spans to other commands; their launcher boundaries remain recorded.

## cmd.exe input compatibility

This exact command is supported:

```cmd
sfx capability observe resolve-equity-market-price-evidence --display --input 'SPY'
```

cmd.exe passes apostrophes as literal characters. The carrier removes one
enclosing apostrophe pair from a single `--input` argument entered through
`sfx.cmd`. Internal apostrophes remain intact. This rule contains no capability
names, ticker symbols, or provider-specific behavior. It is not a general POSIX
shell parser: use double quotes to group arguments containing spaces in cmd.exe,
and prefer `@file.json` for structured input.

Set `cli.input.cmdSingleQuotes` to `literal`, or override it with
`SFX_CMD_INPUT_QUOTES=literal`, to preserve enclosing apostrophes. Direct
PowerShell invocation does not apply this compatibility rule. File and stdin
contents remain exact. The estate's rejection of empty provider quotes remains
in force: HTTP 200 alone cannot establish a resolved equity price.

## Shared policy and native work

```text
 estate default + environment + parsed command options
                         |
                         v
       pinned command-output + command-timing SEJ
       output demand / activation / mode / formatting
                         |
              C# / Node / Python clocks
                         |
              structured timing records
                         |
          +--------------+----------------+
          |                               |
          v                               v
  full launcher trace file       configured console detail
  startup through completion     independent of result stdout
```

The [output authority](../kernel/semantic-authority/consumer/command-output.sej.v1.json)
owns profile and presentation selection, precedence, validation and projection
demand. The [timing authority](../kernel/semantic-authority/consumer/command-timing.sej.v1.json)
owns activation and event formatting. Their pinned bundles and shared corpora
(26 output cases and 16 timing cases) resolve in all five languages without new
interpreter primitives. C#, Node, and
Python bind clocks/streams. Go/Java corpus parity does not claim native CLI-host
parity. Process creation, argv transport, trace-file I/O, and launcher framing
remain platform work.

Regression checks cover all console levels without lost spans, startup/self-time
accounting, Unicode output, original errors and exit codes, option precedence,
cmd apostrophes, native argument escaping, and unavailable trace directories.
Installed acceptance and live verification are recorded separately from fixtures.

## Installed verification, 2026-09-20

The published C# artifact is
`4db19fb0f48d63aeea6f6d4ae719a0c47780bea8a9f0bd9b5f47ef1922e546cb`;
acceptance matched all three live invocations. Estate commit `835234f` selects it
and records the summary/unwrap defaults. The installed launcher matches the
tested source. The [verification receipt](../governance/sej-migrations/command-timing.presentation-evidence-2026-09-20.json)
retains the authority/launcher digests, acceptance matches, exact command result,
configuration checks, and all timing records.

The exact single-quoted cmd command returned **SPY 761.69 USD**, `CLOSED`, with
`Delayed Quote` attribution. It printed three timing lines and retained 72
records. The measured kernel interval was 6,393.777 ms; launcher total 7,191.431
ms; independent subprocess wall 7,420.069 ms. Self times reconcile within 0.001
ms inside each clock domain. These are one run's observations, not a performance
claim. The price is a retained provider observation, not a current-price promise.

Installed `quiet` produced no timing stderr; `detail` exposed native phases;
`--json` overrode quiet and retained parseable canonical stdout. Focused checks
passed: C# 20, Python timing/entry 45, Windows launcher 20, Node
timing/acceptance/command 173, Java SEJ 161, and the full Go suite. All five targets
resolved the same 27 timing vectors. These counts describe this verification
scope, not full native lifecycle parity across languages.
