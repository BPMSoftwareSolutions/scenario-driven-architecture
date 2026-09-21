# Circuit blueprint, with evidence

**Status:** Blueprint — every element below carries a file:line anchor
**Date:** 2026-09-21
**Rule:** nothing appears in a diagram unless it is backed by an evidence row. Anything
unverified is marked **[UNVERIFIED]** and stated as a question, never as a shape.

Evidence status is one of:
- **[V]** — verified directly at this baseline by reading the named line
- **[DB]** — lives in the estate database; not determinable from this repository

---

## 1. The provider chain

A provider invokes a capability. The consumer that owns the estate is the initial provider.
A capability may itself use a provider, which resolves to another capability — internal or external.
The chain is recursive and has no special first case other than who starts it.

```mermaid
flowchart LR
  CONSUMER["Consumer / owning application<br/><b>initial provider</b>"]
  CAP["Capability"]
  SCEN["Scenario"]
  PROV["Provider<br/>(port)"]
  INNER["another declared Capability"]
  EXT["external floor<br/>API · library · model"]

  CONSUMER -->|invokes| CAP
  CAP -->|declares| SCEN
  SCEN -->|operation: invoke-port| PROV
  SCEN -->|operation: invoke-scenario| INNER
  PROV -->|resolves to| INNER
  PROV -->|resolves to| EXT
  INNER -->|is itself invoked as| CAP
```

| element | evidence |
| --- | --- |
| operation kinds `invoke-port`, `invoke-scenario`, `project-state`, `for-each` | `kernel/schemas/consumer-execution-authorities.v2.schema.json:35` |
| only `invoke-port` + `invoke-scenario` are honoured by the bootstrap carrier | `declared-operation-carrier.mjs:66-92`, else `ESTATE_OPERATION_NOT_SUPPORTED` |
| a provider resolving to another declared capability | `projected-capability-invocation-provider.mjs` (`retain-nested-execution`) |
| a provider resolving to an external floor | `generic-llm-connector-provider.mjs`, `governed-http-exchange-provider.mjs` |

---

## 2. The scenario face

Gherkin maps onto the fractal one-to-one. This is the authored layer.

```mermaid
flowchart LR
  IN["INPUT<br/>@input-contract"]
  EV["EVENT<br/>@event-authority"]
  OUT["OUTCOME<br/>@outcome-contract"]
  EXP["EXPERIENCE<br/>the promised reality"]

  IN -->|GIVEN| EV
  EV -->|WHEN| OUT
  OUT -->|THEN| EXP
```

| element | evidence |
| --- | --- |
| `outcomeId`, `contract`, `experience`, `terminal` | `kernel/schemas/scenario-outcome.schema.json:8-22` |
| experience = "the resulting reality promised by Then" | same file, `experience.description` |
| tag mapping in a real feature | `examples/generic-capability/capability.feature:9-19,28` |

---

## 3. What the compiler builds from that declaration

One scenario cell. One mechanic cell per declared operation. A provider cell only when the
port is an effect port, and a physical cell beneath it.

```mermaid
flowchart TD
  SCELL["<b>scenario</b> cell<br/>input port · outcome port"]
  M1["<b>mechanic</b> cell<br/>operation 1<br/>outcome: semantic-value.v1"]
  M2["<b>mechanic</b> cell<br/>operation 2<br/>outcome: semantic-value.v1"]
  MLAST["<b>mechanic</b> cell<br/><b>LAST operation</b><br/>outcome: the scenario's contract"]
  PCELL["<b>provider</b> cell<br/>effect ports only"]
  PHYS["<b>physical</b> cell"]

  SCELL --> M1
  M1 -->|sequence| M2
  M2 -->|sequence| MLAST
  MLAST -->|<b>return edge</b>| SCELL
  MLAST -.->|if effect port| PCELL
  PCELL --> PHYS
```

| element | evidence **[V]** |
| --- | --- |
| `kind: "scenario"` | `compiler.js:117` |
| `kind: "mechanic"` | `compiler.js:189` |
| provider cell gate `kind === "invoke-port" && effectPortIds.has(...)` | `compiler.js:237` |
| `kind: "provider"` | `compiler.js:251` |
| `kind: "physical"` | `compiler.js:269` |
| scenario outcome port + `terminal` flag | `compiler.js:122-129` |
| **last operation inherits the scenario outcome contract; all others get `semantic-value.v1`** | `compiler.js:155-158` |
| return edge binds last operation → scenario outcome port | `compiler.js:313-321` |
| altitudes `scenario·mechanic·provider·physical`, `junction` | `model.d.ts:7-8` |

**Consequence to read off the diagram:** the thing occupying the OUTCOME position is the
**last declared operation**, by position. There is no distinct outcome-producing cell kind.

---

## 4. What actually selects the final outcome at runtime

This is where the blueprint and the runtime diverge, and it is the finding that matters.

```mermaid
flowchart TD
  CELL["cell completes"]
  ADMIT{"admit(outcome.contractId, value)"}
  RELABEL["variant := OUTCOME_REJECTED<br/>disposition := rejected<br/><b>value still travels</b>"]
  EDGES{"any outgoing edge selected?"}
  FINAL["final := this cell's completion"]
  NEXT["continue to next cell"]
  RESULT["result(disposition, outcome, …)"]

  CELL --> ADMIT
  ADMIT -->|false| RELABEL
  ADMIT -->|true| EDGES
  RELABEL --> EDGES
  EDGES -->|yes| NEXT
  EDGES -->|no| FINAL
  NEXT --> CELL
  FINAL --> RESULT
```

| element | evidence **[V]** |
| --- | --- |
| the only outcome-side admission in the kernel | `scheduler.js:241-242` |
| a failed admission **relabels, does not throw or block** | same line — value stays in `completed.value` |
| `admit()` defaults to **true** when no `admitContract` supplied | `scheduler.js:331-333` |
| final = last cell with **no selected outgoing edge** | `scheduler.js:252-254` |
| `terminal` is **never read by the scheduler** | `grep -c terminal scheduler.js` → **0** |
| `terminal` is only checked structurally at compile | `validator.js:63-65` |

### Is admission armed on the live CLI path?

```mermaid
flowchart LR
  RCA["resolveContractAdmission(plan, context)"]
  CTX{"context.admitContract?"}
  CAT{"plan.contractCatalog?"}
  UNDEF["returns undefined<br/>→ admit() === true for everything"]
  ARMED["schema admission runs"]

  RCA --> CTX
  CTX -->|"0 occurrences in command-carrier,<br/>invocation-boot, declared-operation-carrier"| CAT
  CTX -->|supplied| ARMED
  CAT -->|"compilation provider emits none<br/>(0 occurrences)"| UNDEF
  CAT -->|populated| ARMED
```

| element | evidence **[V]** |
| --- | --- |
| the resolution order | `semantic-execution-graph-execution-provider.mjs:125-131` |
| `admitContract` absent from the bootstrap path | `grep -c admitContract` → **0** in all three bootstrap files |
| compiler forwards no `contractCatalog` / `contractAuthorities` | `grep -c` → **0** in `semantic-execution-graph-compilation-provider.mjs`; forwarded list at `:20-33` |

**[UNVERIFIED — open question, not a claim]** `run-declared-graph` is declared **[DB]** only.
If its execute-port binding injects a `contractCatalog` into the carrier between compile and
execute, admission arms. One query settles it.

---

## 5. Attribution — how a value proves which provider produced it

A provider **cannot** attribute itself. The scheduler attributes it, in a record the provider
never touches, keyed by a digest the scheduler computes.

```mermaid
flowchart LR
  PROVIDER["provider returns<br/>{ outcomeValue, outcomeVariant?, disposition? }<br/><b>no identity field accepted</b>"]
  VALUE["outcome value"]
  SHA["sha256(value)"]
  TEST["cell-execution-testimony.v1<br/>cellExecutionId · semanticAddress<br/><b>providerProfileId</b> · providerProfileDigest<br/>authorityDigest · outcomeContractId<br/><b>outcomeDigest</b> · outcomeVariant"]
  RESULT["result = { outcome, cellTestimony,<br/>edgeTestimony, observedPathDigest }"]

  PROVIDER -->|providerOutcome unwraps<br/>only 3 fields| VALUE
  VALUE --> SHA
  SHA -->|"equals"| TEST
  VALUE --> RESULT
  TEST --> RESULT
```

| element | evidence **[V]** |
| --- | --- |
| provider envelope accepts only `outcomeValue`, `outcomeVariant`, `disposition` | `scheduler.js:27-38` |
| testimony carries `providerProfileId`, `providerProfileDigest`, `semanticAddress`, `authorityDigest` | `scheduler.js:458-471` |
| `outcomeDigest: sha256(completed.value)` computed by the scheduler | `scheduler.js:465` |
| value **and** testimony returned together | `scheduler.js:475-476` |
| `providerEvidence` is a closed scalar whitelist — no bodies, headers, credentials | `scheduler.js:5-26` |

**Read off the diagram:** attribution is a **join, not a field** — `sha256(outcome)` matches exactly
one `testimony.outcomeDigest`, and that record names the provider profile. Because the provider
supplies only three fields and never the digest, it cannot forge its own attribution. The absence
of a `providerId` on the value is the design, not a gap.

A declared contract *may* still carry a self-described attribution field — e.g.
`"sourceAttribution": "Nasdaq Real Time Price"` observed live in `equity-market-price-evidence.v1`.
That field is written by the provider's own mapping and is exactly as trustworthy as the mapping.
It is not the same thing as the scheduler's digest attribution, and the two should not be confused.

---

## 6. What this blueprint says is true, and what it leaves open

**Backed by evidence, verified at this baseline:**
1. The outcome position is held by the last declared operation, by position — not a distinct kind.
2. The scheduler never reads `terminal`; the final outcome is topological.
3. Outcome-contract admission exists at exactly one line and defaults to admitting everything.
4. A failed admission relabels but does not block emission.
5. Attribution is a scheduler-computed digest join the provider cannot forge.

**Open, and stated as questions:**
- Does the estate's `run-declared-graph` arm contract admission? **[DB]**
- Do all model-using capabilities place the model cell off the terminal position, as
  `request-capability-from-objective` does? **[DB]**
