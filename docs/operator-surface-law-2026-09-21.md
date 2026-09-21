# Operator surface law: the CLI carries the scenario output only

One `--json` observation of a real capability emitted about 2.1 MB of
pretty-printed JSON: full cell/edge testimony, the evidence block, and the
unconditionally materialized planned-versus-observed `overlay` and `story`.
Every run also retained a `command-*.ndjson` launcher trace under
`%LOCALAPPDATA%\sfx\observations`, and the launcher printed hundreds of
`SFX_TIMING` and `SFX_OBSERVATION` lines to operator stderr. Thousands of
developer runs a week made both costs accidental, and both surfaces dishonest:
the operator CLI was narrating kernel internals instead of the capability's
declared output.

The binding surface law replaces that:

- `sfx capability invoke|observe`, human and `--json`, returns **only the
  capability's declared scenario output**: the outcome contract document
  (`contractId` plus `payload`, plus `disposition`/`variant` when the declared
  contract carries them).
- No evidence, executions, observations, overlay, story, observed path digest,
  cell/edge testimony, timings, snapshots or digests appear on any CLI stream
  (stdout or stderr).
- Evidence, testimony and timing travel **only on the observation channel**:
  the kernel's `SFX_OBSERVATION`/`SFX_TIMING` stream is forwarded by the
  launcher, in memory, to the declared observability sink. It is never printed.
- `--stdin-envelope` is the kernel process/wire protocol (acceptance and
  kernel-to-kernel delivery). Its envelope shape is unchanged and it keeps full
  materialization; acceptance is unaffected.

## Configuration

The estate's `sfx.config.json` keeps only the compact behavior:

```json
{
  "developer": {
    "compactOutput": true
  }
}
```

An absent section is compact. `"compactOutput": false` indents the same
declared scenario output document; it never materializes evidence. The Windows
launcher binds the fact as `SFX_DEVELOPER_COMPACT`; there is no evidence
binding, no evidence file, and no `--full`/`--evidence` flag. Evidence has no
CLI path.

## What the kernel does

| Request | stdout | stderr |
| --- | --- | --- |
| `--json` | The declared scenario output document, compact | Nothing |
| `--json --trace` | The declared scenario output document, compact | Nothing (observations stream to the sink) |
| human `invoke`/`observe` | The declared display document of the scenario output | Nothing (native diagnostics only on failure) |
| `--stdin-envelope` (wire protocol) | The full delivery envelope, unchanged | Observation/timing wire lines |

The launcher's only outputs are the child's stdout (the declared output) and,
on failure, the child's native diagnostic lines. Launcher and kernel timing
records are written to the observation channel and, only for an explicit
`--trace`, to `command-<id>.ndjson`.

## Scenario output materialization

The declared command-output experience still owns materialization decisions; it
is always told `developerEvidence: false` on the operator surface, so the
observation projection and execution testimony are never built and the display
projection is built only for the human reading. The kernel extracts the
terminal scenario's outcome as the declared output; the estate declares that
outcome's contract, its join projection, and its display document. Nothing is
wrapped, summarized or decorated by the kernel.
