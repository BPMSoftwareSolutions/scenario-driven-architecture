# Capability CLI consistency audit

**Status:** Audit findings — for team review
**Date:** 2026-09-19
**Subject:** `capability` command surface as published, exercised live against the `sfx-embody` estate
**Method:** 3 parallel agents (command matrix, design-reference extraction, refusal surface) plus direct verification of every consequential claim
**Related:** `sfx-embody/docs/capability-command-surface.md`, `CommandCarrier.cs`, `KernelEntry.cs`

## Scope and caveat

Everything below was run against the **published** kernel at
`%LOCALAPPDATA%\sfx\kernel\fdaabec8…\KernelEntry.exe`, through the
`sfx-embody` estate, against the live database. 323 capabilities resolved;
vault credentials resolved; no writes were performed.

**This is the published binary, not the working tree.** The rebuilt kernel
carrying the declared-change work is a pending release step, so anything fixed
in the tree since the last publish will not appear here.

Claims are marked **[verified]** where I reproduced them myself and
**[agent-reported]** where they come from an agent run I did not independently
repeat. Three agent-flagged "issues" turned out to be design-correct and are
recorded as such rather than as defects.

## Verdict

The command surface is in better shape than the defect list suggests. The
**refusal vocabulary is excellent** — every rejection names its exact condition,
with no generic catch-alls anywhere in 21 negative cases. Operation and option
behaviour is **consistent across capabilities**: `say-hello-world` and
`request-capability-from-objective` respond identically in shape to the same
verbs and flags.

One defect is serious and systemic: **the published exit-code contract is not
honoured**. Everything else is cosmetic, declaration-level, or a documentation
gap.

## Confirmed defects

### 1. The exit-code contract is broken — every refusal returns 4 [verified]

`--help` publishes:

> Exit 0 means delivery completed; inspect the returned domain disposition.
> Exit 2: usage/input. Exit 3: not offered by the estate. Exit 4: delivery/integrity.

Observed:

```text
capability catalogue --as meaning       exit=4   OPTION_NOT_APPLICABLE
capability list --format circuit        exit=4   OPTION_NOT_APPLICABLE
capability reveal <id> --as bogus       exit=4   CAPABILITY_VIEW_NOT_OFFERED
capability observe <id> --format bogus  exit=4   CAPABILITY_FORMAT_NOT_OFFERED
capability observe <id>                 exit=4   CAPABILITY_INPUT_REQUIRED
capability observe not-a-capability     exit=4   CAPABILITY_NOT_FOUND
capability list --input AVGO            exit=4   OPERATION_INPUT_NOT_OFFERED
```

Passing a flag an operation does not offer is a **usage** error. A capability
that does not exist, or an option the estate does not offer, is **not offered by
the estate**. Neither is a delivery or integrity failure. All return 4.

**Exit 3 appears to be dead.** Every condition whose error code literally says
"NOT_OFFERED" returns 4 instead of 3.

**Consequence:** a script cannot distinguish *"you typed the wrong flag"* from
*"the database connection failed."* Both are exit 4. This defeats the entire
purpose of a tiered exit contract, and it is the one finding here that would
break an automation caller.

Only the pre-carrier parse layer honours the contract — `USAGE_ERROR` and
`COMMAND_REJECTED` correctly return 2. The break is at the boundary where the
declared-operation carrier takes over: everything `CommandCarrier` refuses
becomes 4.

### 2. Error messages are doubled and carry no information [verified]

```text
OPTION_NOT_APPLICABLE: OPTION_NOT_APPLICABLE
CAPABILITY_FORMAT_NOT_OFFERED: CAPABILITY_FORMAT_NOT_OFFERED
```

The code and the message are the same string. The message adds nothing — it does
not say *which* option, *which* operation, or what the legal values are.

Compare the one refusal that does it right, from the parse layer:

```text
USAGE_ERROR: --input-type must be json, text, number or boolean.
```

That is the standard the carrier refusals should meet. The carrier already knows
the offending option name and the declared spec; it simply does not put them in
the message.

### 3. `list` and `catalogue` are the same operation [verified]

```text
capability list       -> 22,401 bytes
capability catalogue  -> 22,401 bytes   byte-identical
```

`--json` shows why: both resolve to `capabilityId: "list-capabilities"`,
`scenarioId: "list-capabilities"`.

The estate declares them as distinct verbs with distinct descriptions —
`catalogue` is documented as listing capabilities *"with retained circuit
availability"*, which `list` does not claim. The observed output has no circuit
availability column.

This is a **declaration-level** defect, not a code bug: the two operation rows
point at the same reader. The fix is a change to
`sda-kernel-command-operations.v1` — precisely the kind of change the
declared-change conveyor now installs.

### 4. An unroutable objective returns exit 0 with a null outcome [agent-reported]

```text
capability observe request-capability-from-objective \
  --input "Run Hello World for Sidney"              -> exit 0, output: null   (~73s)
capability observe request-capability-from-objective \
  --input "Generate a circuit blueprint for …"      -> exit 0, output: null   (~81s)
capability invoke  request-capability-from-objective \
  --input "Generate a circuit blueprint for …"      -> exit 0, output: null   (~36s)
```

while the same capability with a different objective resolves normally:

```text
capability observe request-capability-from-objective \
  --input "What is Broadcom's current market price?" -> exit 0, JSON payload  (~130s)
```

I did not reproduce these myself — each run costs 30–130 seconds and one calls a
paid model. Treat the exact outputs as agent-reported.

If accurate, this is the second-most serious finding: the agent lane spends up to
80 seconds, reports success, and returns nothing. There is no disposition, no
reason code, and no hold variant to distinguish "no capability matched this
objective" from "something failed silently." The equity path has a declared
`PROVIDER_UNAVAILABLE` hold for exactly this purpose; the objective path appears
to have no equivalent.

**Recommended follow-up:** re-run these three under `--json` and inspect
`disposition` / `outcomeVariant`. If the canonical outcome carries a hold that
the display projection renders as `null`, this is a presentation defect. If the
outcome genuinely is null, it is a missing declared hold.

## Reported but design-correct

Three agent-flagged issues are not defects. Recording them so they are not
"fixed" into regressions.

### `--display` on `observe` is redundant by design [verified]

`observe --display` and `observe` produce structurally identical output — same
byte count, differing only in per-run timing values.

This is correct. `KernelEntry.cs` sets it deliberately:

```csharp
// Observation always asks for the declared display; a human
// invocation asks for the capability's declared display document too…
if (isObservation && !effective.ContainsKey("display"))
    effective["display"] = true;
```

`observe` always implies display unless `--json` is passed. The flag is accepted
and harmless, not ignored. Worth a help-text note; not a code change.

### `--as meaning` equals omitting it [verified by design reading]

`meaning` is the documented default view. Identical output is the contract, not a
bug.

### `capability reveal as meaning <id>` correctly fails [agent-reported, exit 2]

```text
USAGE_ERROR: Supply one capability identity for capability reveal.  (exit 2)
```

The command as written in the test list is malformed — bare `as` with no dashes
is a positional operand, so `reveal` received three identities. The parser
rejected it in ~2 seconds with exit 2, which is the correct code and the correct
layer. `--as meaning` works.

The only criticism that survives is message quality: it says an identity is
required without noting that `as` was consumed as one. A hint would help.

### `reveal --input AVGO` is accepted by declaration [verified]

Exit 0, input ignored. The estate config declares `reveal: input=true`, so the
carrier is honouring the declaration. Whether `reveal` *should* declare an input
it does not use is a declaration question, not a carrier defect.

## What is consistent — the positive result

This was the actual question, and the answer is mostly reassuring.

| Axis | Result |
| --- | --- |
| Refusal specificity | **Pass.** 21/21 negative cases named their exact condition. No generic catch-alls. |
| Same verb across capabilities | **Pass.** `observe` / `reveal` produce identical structure on `say-hello-world` and `request-capability-from-objective`. |
| `--json` across verbs | **Pass.** `list`, `reveal`, `observe` all return JSON rooted on `capabilityId` / `scenarioId`. |
| `--format circuit` | **Pass.** Works on both a 6-cell capability and an ~1,100-cell one. |
| `--format text` / `markdown` | **Pass.** Accepted on `reveal` and `observe`; markdown emits headers, text does not. |
| Exit codes | **Fail.** See defect 1. |
| Error message content | **Fail.** See defect 2. |

`--input-type` deserves specific credit: it is the only refusal that enumerates
its legal values in the message.

## Incidental finding: the declared fallback chain works

Worth recording because it is the system doing exactly what it claims. On a live
`resolve-equity-market-price-evidence --input AVGO`:

```text
observe-equity-price-exchange     provider yahoo-finance166        http 429  retained-non-success
observe-fallback-price-exchange   provider yahoo-finance-real-time1 http 429  retained-non-success
observe-finance15-price-exchange  provider finance15               http 200  completed
select-finance15-price-route
THEN equity-market-price-evidence (equity-market-price-evidence.v1)
STATUS EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED  ->  AVGO 357.61 USD
```

Two providers rate-limited, each non-success **retained as testimony rather than
hidden**, the third route answered, and the declared outcome variant resolved
honestly. Nothing was fabricated and nothing was swallowed.

One legibility note: the `✓` glyph on a cell reporting `http 429` means *the
declared step completed* (it successfully observed a non-success), not *the call
succeeded*. That is honest but reads as contradictory at a glance. A distinct
glyph for "completed with retained non-success" would remove the ambiguity.

## Design-versus-behaviour gaps

**`--help` under-describes `--format`.** It says *"Declared presentation: text
(default) or markdown"*. In fact `CommandCarrier.ApplyObservationPresentationAsync`
resolves **any declared presentation operation** by name, which is why
`--format circuit` works on `observe`. The help documents two values; the
implementation supports an open declared set.

**`--as` and `--format` are genuinely different axes**, and the surface handles
this correctly — `--as` selects the view (data source), `--format` selects the
presentation. `circuit` is reachable three ways: as the `circuit` verb, as
`--as circuit` on `reveal`, and as `--format circuit` on `observe`. All three
worked. Whether three routes to one concept is desirable is a design question
worth asking; it is not currently a bug.

**`reveal --as circuit` fails with `CIRCUIT_PUBLICATION_UNAVAILABLE`** on
`say-hello-world` — a specific, correct refusal meaning the retained publication
does not exist for that capability, distinct from "the view is not offered."
Good error design.

## Recommendations

1. **Fix the exit-code mapping.** Map `CommandCarrier` refusals to their declared
   tiers: `OPTION_NOT_APPLICABLE`, `OPERATION_INPUT_NOT_OFFERED`,
   `CAPABILITY_INPUT_REQUIRED`, `CAPABILITY_INPUT_JSON_REJECTED` → exit 2;
   `CAPABILITY_NOT_FOUND`, `CAPABILITY_VIEW_NOT_OFFERED`,
   `CAPABILITY_FORMAT_NOT_OFFERED`, `CIRCUIT_PUBLICATION_UNAVAILABLE` → exit 3;
   reserve 4 for genuine delivery and integrity failure. This is the only finding
   that breaks automation callers.
2. **Put the offending detail in refusal messages.** The carrier already holds the
   option name and the declared spec. Match the `--input-type` standard.
3. **Resolve `list` vs `catalogue`** in the authority row — either give
   `catalogue` the circuit-availability reader its description promises, or
   retire one verb.
4. **Re-run the three null cases under `--json`** to determine whether the
   objective path is missing a declared hold or merely failing to render one.
5. **Correct the `--format` help text** to say that any declared presentation name
   is accepted.
6. **Consider a distinct glyph** for a cell that completed by retaining a
   non-success.

Items 1 and 2 are kernel changes. Item 3 is a change document. Items 4–6 are
small and independent.
