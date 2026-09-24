Yes. The next round should **not** be “Protocol Wave 2.” The most efficient move is to treat the protocol work as **closed through Phase 1** and run a short **Execution Integrity + Observation Truthfulness wave**.

Wave 1 already closed the high-value work: U1 reduced the lane, U2 aligned the three kernel filters, U3 made the canonical graph digest host-invariant, and the new corpus/consumer fixtures reproduce cleanly.  The execution strategy also explicitly records D5 as “stop after Phase 1,” with U4–U7 deferred. 

## First: freeze what we are **not** doing

Do **not** spend another cycle on:

```text
U4 protocol dictionary
U5 frame codec
U6 consumers
U7 offline bundle
Phase 5 subscriptions
Phase 6 durability
```

The measurements justified stopping: after gzip, the custom frame only forecast about another **35 KB per equity trace**, while adding a three-language codec, dictionary, and consumer decoders. 

That architecture is ready when the trigger arrives. Leave it alone.

---

# I would make the next round four lanes

```text
                    NEXT ROUND
        EXECUTION INTEGRITY + OBSERVATION TRUTH

       ┌────────────┬────────────┬────────────┐
       ▼            ▼            ▼            ▼
   RELEASE       OBSERVATION   CONFORMANCE   HYGIENE
   INTEGRITY       TRUTH        INTEGRITY     / DOCS
       │            │            │            │
       ▼            ▼            ▼            ▼
   ACL defect     retention    digest gaps   runner/docs
```

## Lane A — **P0: Fix the `appcontainer` install-root poisoning**

This is first because it sits on **every future kernel release**.

The current implementation adds a package-SID ACE that leaves the installation root unusable for subsequent default-profile low-integrity executions; Wave 1 had to repair the installed root manually. 

Make this one isolated kernel unit:

```text
U8 — process-isolation ACL lifecycle

default execution
    ↓
appcontainer execution
    ↓
default execution again
    ↓
appcontainer again
    ↓
off profile
    ↓
ALL PASS
    ↓
filesystem ACL returns to admitted state
```

### Efficiency refinement

**Do not automatically spawn three language agents for this.**

Your current unit protocol assumes three language lanes for kernel units.  But this looks like a Windows/C# physical isolation defect.

The better rule going forward is:

> **Cross-language fan-out only when shared semantic/kernel law changes. A target-specific physical-provider defect gets one target owner + a fresh verifier.**

That will save a lot of unnecessary agent work.

---

# Lane B — **P0: Fix truthful live observation**

There are two high-value items here.

### U9 — retention behavior

The plan says the host retains only 1,000 events and therefore loses early events from an equity trace for late viewers. 

But **reconcile the counts before touching code**.

Right now the documents contain:

```text
1,078 observations     — Wave 1 invocation proof
1,080 host events      — §10.5
1,180 events           — §11.3 summary
```

The first two could legitimately differ by two host-level events.

**1,180 does not reconcile.**

So make the first output of U9:

```text
kernelObservationCount =
hostEventCount =
retainedEventCount =
evictedEventCount =
```

No generic word `events`.

Then solve the actual contract.

And don't simply change:

```text
1000 → 1200
```

because the next capability may emit 1,400.

The requirement should be explicit:

> **A viewer must never mistake a partial retained execution for a complete execution.**

Whether the immediate solution is larger declared retention, explicit truncation/gap testimony, or another bounded policy can then follow that law.

Durable replay remains Phase 6. Don't accidentally build it here.

---

### U10 — `SFX_TIMING` policy

This is potentially a cheap win.

The capture showed `SFX_TIMING` as **79% of hello's stderr**, while the host discards it. The plan explicitly records unconditional timing emission as an unresolved finding. 

That is precisely the kind of thing we should eliminate before inventing compression.

Research first:

```text
Is SFX_TIMING:
  required testimony?
  trace-only?
  debug-only?
  redundant with declared observation timing?
```

If redundant/unrequested:

```text
default
→ no SFX_TIMING

observe --trace
→ declared timing testimony
```

Potentially a very inexpensive reduction in execution noise.

---

# Lane C — **P1: Close semantic/conformance cracks**

I would combine the related cheap items carefully.

### U11 — digest parity hardening

Bundle:

```text
Node host-invariance test
+ authorityDigest assertion

U2 divergence metadata
+ update to current reality
```

The first is a genuine proof gap; the second is stale bookkeeping discovered after the fix. 

Then investigate the separately mentioned:

```text
latent authorityDigest leak
for capability:{…}-shaped graph source
```

**Do not fold the leak fix blindly into U11.**

First establish:

```text
reproduction
→ cause
→ affected digests
→ smallest semantic fix
```

If real, it becomes U12.

That's the same discipline that made U3 clean.

---

# Lane D — **P2: clear the cheap debt in parallel**

These don't deserve separate orchestration cycles.

### One tooling/docs hygiene unit

Bundle compatible no-behavior items:

```text
benchmark capture README gap
documented --trace command correction
U2 divergences metadata if not in U11
```

The capture gap and wrong proof command are already identified. 

### One tooling bug unit

```text
run-mechanic-conformance.mjs
space-in-path URI decoding
```

This is small but real. Fix and prove from a path containing a space.

### The withheld sfx-platform annotation

Don't have an agent touch the builder's dirty file.

The prepared annotation is already recorded verbatim in the plan. 

Apply it only after the builder's local changes are resolved. No additional research is necessary.

### Glyph mismatch

Small enough to handle once ownership is clear:

```text
kernel projection: —
declared authority: –
```

The declared projection should win; don't create another display convention.

---

# I would keep `hello` JSON binding separate

This:

```text
--input {"name":"Sidney"} --input-type json
→ Hello null!
```

is not protocol hygiene.

It is an **input-binding correctness defect**. 

Give it its own unit:

```text
U13 — host-style input binding

CLI host carrier
   ↓
declared input contract
   ↓
same graph
   ↓
Hello Sidney!
```

That lets us diagnose it without contaminating observation work.

---

# The next-round critical path

I would run it like this:

```text
                        START
                          │
             ┌────────────┼──────────────┐
             ▼            ▼              ▼
        U8 ACL FIX    U9 RETENTION    U11 DIGEST TEST
             │            │              │
             │         U10 TIMING      U12? only if
             │            │           leak reproduced
             │            │              │
             └────────────┼──────────────┘
                          ▼
                 CLEAN KERNEL/HOST
                          │
                          ▼
                   INVOCATION PROOF
                          │
                          ▼
                    ROUND CLOSED
```

Meanwhile, independently:

```text
docs/tooling hygiene
runner path fix
hello JSON binding
annotation after builder clears file
```

---

## What I would **not** put on the critical path

```text
D3 allocator ratification
U4 dictionary
codec design
SSE subscriptions
durable event store
observer redesign
```

They have no current consumer pulling them forward.

The D5 trigger explicitly requires a named non-colocated consumer whose live trace exceeds a builder-set bytes/sec or latency target **after A1**. 

Until that becomes true, protocol work is architectural inventory, not current work.

---

# One improvement to the agent operating model

The previous wave's structure was excellent:

```text
vector
→ bounded implementation lanes
→ fresh verifier
→ orchestrator commit
→ release
→ real invocation proof
```

Keep that. 

But change one thing:

```text
OLD
every kernel unit
→ 3 language agents

NEW
shared semantic change
→ all applicable languages

target-specific physical defect
→ target owner only

host defect
→ host owner only

rows-only authority change
→ estate author only

docs/tooling
→ single bounded owner
```

That is a meaningful throughput improvement.

**Parallelize by actual authority boundary, not by habit.**

---

# My recommended next mission

Call it something like:

## **Wave 2 — Execution Integrity and Observation Truth**

Success would be:

```text
✓ kernel switching no longer poisons install roots
✓ retained observation never masquerades as complete
✓ unrequested timing noise resolved
✓ host-invariance proof includes authorityDigest
✓ stale divergence metadata eliminated
✓ latent authorityDigest issue either disproven or closed
✓ host JSON input binds correctly
✓ conformance runner works from paths containing spaces
✓ documentation matches actual commands and captures
✓ no U4–U7 work started
```

That leaves us with a **clean, trustworthy observation substrate**.

Then when the real remote/high-volume consumer eventually trips D5, we won't be compressing defects—we'll be compressing **clean semantic testimony**.

That's the highest-leverage next round.
