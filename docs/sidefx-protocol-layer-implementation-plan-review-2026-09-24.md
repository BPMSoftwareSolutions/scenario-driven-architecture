## Review disposition: **APPROVE FOR PHASE 0–1; APPROVE PHASE 2–4 WITH ARCHITECTURAL AMENDMENTS**

This is a strong plan. It correctly refuses to make the binary representation a new source of meaning: numeric IDs remain a projection of canonical semantic identities. That law is exactly the one to protect. 

The sequencing is also disciplined. It does **not** assume that a custom codec is automatically justified; Phase 0 compares gzip, compact JSON, removal of derived fields, evidence separation, existing projections, standard binary formats, and no wire change before permitting custom frame work. 

And the measured basis is compelling: the current corpus says roughly **68.5% of bytes are identity strings and 20.4% property names**, while presentation accounts for another 9.63%. That means the largest opportunity is semantic interning/decomposition, not clever bit-twiddling. 

I would make **seven corrections before we freeze the design**, though.

### 1. Separate the three meanings of “altitude”

This became obvious from our observation-altitude discussion.

The plan currently puts the four runtime cell altitudes and OA0–OA8 observation altitudes into the dictionary together, and Phase 3 proposes “altitude bits” in the header. 

Those are **not one axis**.

```text
SEMANTIC ALTITUDE
Where meaning belongs
Strategic → Product → Capability → Scenario → ...

OBSERVATION ALTITUDE
How far the observer is zoomed
Enterprise → Domain → Assembly → Capability → Scenario → ...

CELL ALTITUDE
What kind of executable cell produced testimony
scenario | mechanic | provider | physical
```

I would therefore prohibit a generic field called merely:

```text
altitude
```

in the protocol.

Use something explicit:

```text
semanticAltitude
observationAltitude
cellAltitude
```

A provider cell can be **observed at capability altitude** without somehow becoming a capability-altitude cell.

That distinction is foundational.

---

### 2. Split the dictionary into **global vocabulary** and **invocation-local identity**

This is probably the most important technical refinement.

There are two totally different categories being compressed.

The first is stable global vocabulary:

```text
disposition
providerProfileId
cellAltitude
httpStatus
transportDisposition
provider-exchange-shape.v1
```

Those belong in the durable protocol dictionary.

But things like:

```text
cell:provider:resolve-equity-market-price-evidence.operation.24
edge:...
execution:...
occurrence:...
```

should generally **not receive enterprise-global wire IDs**.

Use a two-tier scheme:

```text
GLOBAL PROTOCOL DICTIONARY
────────────────────────────
0x0310 = disposition
0x0042 = provider-exchange-shape.v1
0x0003 = rejected-endpoint
...

              +

GRAPH / INVOCATION SYMBOL TABLE
────────────────────────────
cell 0  = cell:scenario:...
cell 1  = cell:mechanic:...
cell 2  = cell:provider:...
edge 0  = ...
provider 0 = ...
```

Then an execution frame only needs:

```text
cellRef = 2
occurrence = 1
```

Because the invocation header already pins the graph.

That avoids building an enormous global registry of every cell in every version of every capability.

The plan already references prior art for **graph-local integer refs**; I would elevate that from prior-art note into the protocol architecture itself. 

---

### 3. `canonicalGraphDigest` stability becomes a Phase 3 prerequisite

The plan correctly identifies the current host-dependence problem with `canonicalGraphDigest`. 

But D7 currently treats it somewhat like something to fix before cross-host digest-pinned decoding becomes important. 

If we use:

```text
graphDigest
+
graph-local cellRef
```

then graph digest stability becomes essential **before Phase 3**, not merely Phase 4.

Otherwise:

```text
host A:
graphDigest = AAA
cellRef 17 = Provider X

host B:
graphDigest = BBB
cellRef 17 = ?
```

We've lost portable addressability.

So I would make:

> **Cross-host canonical graph identity closure is an entry gate to frame encoding.**

The `realizedGraphDigest` can vary physically.

The canonical one cannot if it anchors semantic wire references.

---

### 4. Define a **frame preamble / batch context**, not just individual frames

The highest efficiency comes from transmitting invariant facts once.

Something like:

```text
SFX OBSERVATION STREAM HEADER
────────────────────────────────

magic
protocolVersion
dictionaryDigest
canonicalGraphDigest
executionRef
providerOverlayDigest?
wallClockBase
sequenceBase
```

Then frames become tiny:

```text
Δseq
Δtime
observationKind
cellRef
occurrence
disposition
payload
```

So instead of every frame carrying:

```text
dictionaryDigest
graphDigest
rootExecutionId
executionId
timestamp
```

they inherit those from the pinned stream/batch context.

This is especially important for high-frequency live visualization.

---

### 5. The transport reality needs to be included in the measurements

This is the biggest practical hole in Phase 0.

Both paths today are fundamentally **text transports**:

```text
stderr:
SFX_OBSERVATION {json}

and

SSE
```

The plan accurately identifies both existing pipelines. 

But raw binary doesn't naturally ride SSE or the current stderr prefix.

If we do:

```text
binary
→ hexadecimal
```

we approximately **double** the payload.

If we do:

```text
binary
→ base64
```

we add roughly one-third.

It may still be substantially smaller than JSON, but the measurement must use the **actual transport representation**, not merely the raw encoded frame.

So M4 should become something closer to:

```text
raw canonical JSON bytes
compact JSON bytes
gzip JSON bytes

raw SFX frame bytes
base64-framed SSE bytes
stderr framed bytes

encode CPU
decode CPU
allocations
end-to-end observer latency
```

The current M1–M5 measurement plan is already good; this would make it honest end-to-end. 

It may even tell us:

```text
kernel → host
keep JSON initially

observer → high-volume bridge
binary worthwhile
```

Which is exactly why D1 exists.

---

### 6. Freeze a stronger **wire-ID lifecycle law**

D3 correctly leaves allocator/collision/deprecation policy open. 

Before Phase 2, I would make it normative:

> **Once a wire ID has been published under a protocol major version, it is never reassigned to different semantic meaning.**

So:

```text
0x0312
introduced v1.3
semantic = transport-disposition

later deprecated
```

remains:

```text
0x0312
transport-disposition
DEPRECATED
```

forever within that major line.

Never:

```text
0x0312
formerly transport-disposition
now token-count
```

And the allocator should not be:

```text
IDENTITY column
insertion order
row PK
```

because those are physical database accidents.

It should be an admitted allocation authority with deterministic identity binding and collision proof.

---

### 7. Tighten the evidence rule

The non-goal says:

> “No evidence/receipts on the experience channel.” 

I agree strongly.

But execution observation itself **can become evidence**.

So I'd distinguish:

```text
LIVE EXPERIENCE CHANNEL
────────────────────────
small state-change frames
node state
timing
disposition
summary metrics

EVIDENCE PLANE
────────────────────────
providerEvidence body
receipts
large external testimony
artifacts
request/response evidence
chain of custody
```

And the frame carries:

```text
evidenceRef
```

when necessary.

Not:

```text
providerEvidence: {
  ... potentially huge thing ...
}
```

That resolves G8 cleanly and preserves live circuit performance.

---

# The overall architecture after those corrections

I think the plan wants to become this:

```text
               CANONICAL SEMANTIC AUTHORITY
                          │
                          ▼
                  OBSERVATION AUTHORITY
                          │
                          ▼
                 PROTOCOL DICTIONARY
                  stable vocabulary
                          │
                          ▼
                    GRAPH CONTEXT
              local identity / symbol table
                          │
                          ▼
                   STREAM PREAMBLE
         dictionary + graph + invocation pins
                          │
                          ▼
                     TINY FRAMES
                  Δtime / seq / ref
                          │
             ┌────────────┼────────────┐
             ▼            ▼            ▼
            Host        Observer     Archive
             │            │            │
             ▼            ▼            ▼
          Website     Fractal Lab    Replay
                          │
                          ▼
                  CIRCUIT VISUALIZATION
```

And then:

```text
Blueprint
=
what exists

Protocol dictionary
=
what the symbols mean

Observation stream
=
what is changing

Evidence
=
what actually happened
```

That is incredibly clean.

---

## Phase sequencing

I would keep almost all of the proposed sequence.

| Phase                                | Disposition                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| **0 — alternatives gate**            | **Keep exactly.** Excellent architectural discipline.                            |
| **1 — remove derivable wire weight** | **Do it regardless of codec.** Probably the highest immediate ROI.               |
| **2 — protocol dictionary**          | **Proceed after altitude separation + wire-ID lifecycle law.**                   |
| **3 — codec**                        | **Require canonical graph identity closure + two-tier dictionary first.**        |
| **4 — pin/prove/adopt**              | **Strong. Add stream preamble/offline bundle semantics.**                        |
| **5 — filters/subscriptions**        | **Keep later. This is where observation altitude becomes exceptionally useful.** |
| **6 — durability**                   | **Correctly deferred.**                                                          |

The plan is especially good in refusing to drag replay persistence and subscriptions into the first delivery. 

## Bottom line

This isn't over-engineered **provided Phase 0 is real**.

The plan has actually done something unusual and healthy: it has designed the larger architecture while explicitly allowing the result of the first experiment to be:

> **“Don't build the codec yet.”**

That's excellent.

If A2/A3 give us most of the gain:

```text
remove derived fields
+
decompose identities
+
compact representation
```

we stop.

If measurements show the live execution/telemetry volume justifies it, the architecture is ready to advance cleanly into the semantic wire protocol.

The two pieces I would treat as **blocking design amendments** are:

> **Observation altitude, semantic altitude, and executable cell altitude must remain separate axes.**

and

> **Stable protocol vocabulary IDs and graph-local execution identity refs must be separate dictionaries.**

With those two corrections, this becomes a very credible protocol architecture for the SideFX Capability Data Center.
