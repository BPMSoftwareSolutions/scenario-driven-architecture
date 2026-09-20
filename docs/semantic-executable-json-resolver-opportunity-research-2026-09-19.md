# Semantic executable JSON and the resolver opportunity

**Status:** Research — for team review
**Date:** 2026-09-19
**Scope:** `languages/*/` resolver homes, `kernel/schemas/`, `kernel/semantic-authority/consumer/`
**Related:** [Kernel domain-leakage remediation strategy](kernel-domain-leakage-remediation-strategy-2026-09-19.md), ADR-0013 §4 (the fractal closure)
**Question:** how much of the kernel is not resolving language, and what would it cost to move that surface into semantic executable JSON?

**Implementation plan:** [SEJ migration plan](semantic-executable-json-migration-plan-2026-09-19.md)
turns this research into a staged extraction, beginning with acceptance decisions,
and distinguishes the current implementation from the historical measurements below.

**2026-09-20 implementation:** the [acceptance pilot](sej-acceptance-pilot-2026-09-20.md)
now executes one decision body in four native resolvers. Its evidence includes
the added interpreter cost as well as the removed native policy. ADR-0015 has
retired the tooling-projection obligation referenced by this historical research.

## Summary of findings

The central finding is not that SDA should adopt semantic executable JSON. It is
that **SDA already has it, already implements it in six languages, and does not
use it where the cost is highest.**

Two complete declarative vocabularies are already canonical kernel schema:

- `semantic-transformation-authority.v1` — **32 operations**, including `if`,
  `map`, `flat-map`, `filter`, `find`, `some`, `every`, `let`, `merge`,
  `canonicalize`, `sha256`. This is not a data-shaping vocabulary with control
  flow bolted on; control flow is in it by construction.
- `execution-pattern.v1` — **10 pattern types**: `sequence`, `selection`,
  `broadcast`, `join`, `recurrence`, `return`, `failure`, `cancellation`,
  `decomposition`, `for-each`.

Between them these cover branching, iteration, selection, aggregation,
composition, fan-out, fan-in, failure propagation and cancellation — the
substance of the twelve forbidden executable mechanics. The pattern schema states
the intent in its own description:

> Each pattern declares its participants, contract references, the decisional
> fields a projection may branch on, and its invariants; **everything else is
> data**. Language projections register one resolver per patternType in their
> mechanic registry, so **pattern semantics are implemented once per language and
> reused by every capability**.

That is the SEJ thesis, already written into the kernel, already proven for
capability execution.

**The resolver home does not sit on that substrate.** It hand-writes, in each
language, the same mechanics that language's own transformation engine already
resolves from data. C# carries 7,073 lines of `bootstrap/` and `Install/` beside
a 635-line engine that can already evaluate `if`, `map` and `filter` from JSON.

Roughly **half the resolver home is not resolving language.** That half is the
opportunity.

## Why this matters for the lagging languages

The framing "Java, Kotlin, Swift and Go are behind on conformance" turns out to
be two different problems that need separating.

### Measured state, 2026-09-19

| Language | Transformation engine | Patterns registered | Resolver home | Execution-vector conformance |
| --- | --- | --- | --- | --- |
| C# | 635 lines | 10 / 10 | 7,073 lines | PASS |
| Node | present | 10 / 10 | 3,761 lines | PASS |
| Python | present | 10 / 10 | 5,476 lines | NOT_READY |
| Go | 1,464 lines | **0 / 10** | **none** | PASS |
| Java | 771 lines | **0 / 10** | **none** | PASS |
| C++ | present | **0 / 10** | **none** | NOT_READY |
| Kotlin | **none** | — | none | no kernel binding |
| Swift | **none** | — | none | no kernel binding |

Sources: `kernel/semantic-authority/consumer/*-mechanic-registry.authority.v1.json`,
`artifacts/conformance/cross-language.conformance-result.json` (generated
2026-09-18), and direct line counts. Note that
`artifacts/conformance/consumer-platform-mechanic-resolutions.json` is stale
(last written 2026-08-10) and reports `kernelAdmission: NOT_ADMITTED` for every
language including C#; it should not be used for this assessment until
regenerated.

### What the table says

**Go and Java are not behind on the kernel.** Both pass all five canonical
execution-vector fixtures. Both already carry a full semantic transformation
engine — Go's is the largest in the repository at 1,464 lines. Go's declared
kernel boundary is 115 lines, plus 68 lines of execution ports, and it conforms.

What Go and Java lack is (a) the ten pattern resolvers and (b) a resolver home.
Today, giving them a resolver home means hand-authoring somewhere between 3,761
and 7,073 lines each, in the idiom of each language, and then maintaining five
copies of every future change. That is the real barrier, and it is not a
conformance barrier — it is a hand-authoring barrier.

**Kotlin and Swift are a different problem.** Neither has a kernel binding
manifest at all. Both are presentation-only today (`languages/kotlin/presentation/android-compose`,
`languages/swift/presentation/swiftui`). For them the question is not catching up
on conformance but whether a kernel home can be stood up cheaply enough to be
worth standing up. That question is answered entirely by how much of the home is
data.

## The hand-stitching inventory

### What it looks like

The representative case is `InvocationBoot.cs:236-253`, which builds an
`observation-projection-request.v1` envelope:

```csharp
projectionSource["input"] = new JsonObject
{
    ["contractId"] = "observation-projection-request.v1",
    ["payload"] = new JsonObject
    {
        ["capabilityId"] = selection["capabilityId"]?.DeepClone(),
        ["scenarioId"] = selected["scenario_id"]?.DeepClone(),
        ["graphId"] = projectionCanonical?["graphId"]?.DeepClone(),
        ["canonicalGraphDigest"] = projectionPlan?["canonicalGraphDigest"]?.DeepClone()
            ?? outcomeObject?["canonicalGraphDigest"]?.DeepClone(),
        ["observedPathDigest"] = outcomeObject?["observedPathDigest"]?.DeepClone(),
        ["plan"] = new JsonObject { ["canonicalGraph"] = projectionCanonical?.DeepClone() },
        ["scenarios"] = graphSource["scenarios"]?.DeepClone() ?? new JsonArray(),
        ["executionAuthorities"] = graphSource["executionAuthorities"]?.DeepClone() ?? new JsonArray(),
        ["cellTestimony"] = outcomeObject?["cellTestimony"]?.DeepClone() ?? new JsonArray(),
        ["edgeTestimony"] = outcomeObject?["edgeTestimony"]?.DeepClone() ?? new JsonArray()
    }
};
```

Every line is a field name, a source path, and a fallback. There is no decision
here that is not already expressible: the whole block is `object` with ten
`path` expressions, two `if`-or-coalesce chains, and four empty-array defaults.
It is written three times — once per resolver home — and would need to be
written five or eight times to reach the lagging languages.

In `semantic-transformation-authority.v1` it is one declaration, evaluated by an
engine those languages already have.

### Measured density

| Pattern | C# | Python | Node |
| --- | --- | --- | --- |
| Hand-built DTO literals (`new JsonObject` / dict / object literal) | 125 | 156 | 118 |
| Field-copy calls (`DeepClone` and equivalents) | 185 | — | — |
| Conditional field inclusion (`if present then set`) | 13 | 23 | 83 |
| Contract envelope construction sites (`contractId` + `payload`) | 18 across all three homes | | |
| Declared authority read dispatch sites | 33 across all three homes | | |

Concentration, C# resolver home, by `new JsonObject` count:
`InvocationBoot.cs` 25, `CommandCarrier.cs` 19, `KernelInstaller.cs` 16,
`KernelEntry.cs` 11, `KernelAcceptance.cs` 11.

The same two files lead on field-copy density: `InvocationBoot.cs` 51
`DeepClone()` calls, `CommandCarrier.cs` 45. These two files are the
hand-stitching core of the kernel.

### A taxonomy of the stitching

Six shapes account for effectively all of it. Each maps to an existing vocabulary
construct:

| Shape | Occurs in | Already expressible as |
| --- | --- | --- |
| Envelope construction (`contractId` + `payload`) | all homes | `object` with `literal` + `path` fields |
| Field projection with fallback | `InvocationBoot`, `CommandCarrier` | `object` + `path` + `if` |
| Conditional field inclusion | all homes | `merge` of a conditional `object` |
| Field renaming by entity (`subject` → `capabilityId` / `providerId`) | `CommandCarrier` | `selection` pattern over a declared row |
| Receipt / evidence assembly | `KernelAcceptance`, `KernelInstaller` | `object` + `canonicalize` + `sha256` |
| Observation emission templating | `InvocationBoot` (3 status variants) | `for-each` over declared phases |

None of these six requires a vocabulary extension. All six are already
implemented, per language, by engines that are already admitted and already
conformance-tested.

## What is irreducible, and what is not

Classifying the 7,073-line C# resolver home by role. Line counts are exact;
the classification is a judgement about each file's dominant character.

### Class A — irreducible native seam (2,317 lines, 33%)

Must be hand-authored per language. These touch the operating system, the
language runtime, or a driver, and no declaration removes that.

| File | Lines | Why irreducible |
| --- | --- | --- |
| `ProcessIsolation.cs` | 947 | Win32 tokens, AppContainer SIDs, P/Invoke |
| `CredentialRealization.cs` | 783 | DPAPI, Keychain, Secret Service |
| `CredentialStore.cs` | 298 | Vault port and key handling |
| `MechanicRegistry.cs` | 231 | Language reflection and type resolution |
| `DatabaseConnectBoundary.cs` | 58 | Driver connect |

### Class B — mixed (1,181 lines, 17%)

A native primitive wrapped around a declared shape. Partially reducible: the
shape moves to SEJ, the primitive stays.

| File | Lines | Native part | Declarative part |
| --- | --- | --- | --- |
| `KernelInstaller.cs` | 459 | file copy, digest | manifest shape, receipt |
| `DatabaseReadSession.cs` | 428 | driver calls | statements, canonical digest |
| `KernelInstallContract.cs` | 148 | stable-JSON, SHA-256 | contract constants |
| `DataAccess.cs` | 146 | the one ground read | declared read dispatch |

### Class C — declarative (3,575 lines, 50%)

Orchestration, validation, DTO stitching, rendering, arg grammar. This is the
half that is not resolving language.

`KernelEntry.cs` 670, `InvocationBoot.cs` 578, `CommandCarrier.cs` 577,
`KernelAcceptance.cs` 443, `DisplayOutput.cs` 337, `KernelInstallCommand.cs` 199,
`KernelProvision.cs` 135, `DeclaredOperationCarrier.cs` 126,
`KernelObservation.cs` 105, `RuntimeConfiguration.cs` 104, `EstateSwitch.cs` 94,
`AuthorityRead.cs` 85, `BootCredential.cs` 77, `DeliveryRead.cs` 45.

**The headline: 50% Class C, 17% partially reducible Class B, 33% irreducible.**

Two existing files show the target state is reachable rather than theoretical.
`DisplayOutput.cs` is already a generic emitter over a declared block vocabulary
and says so in its own doc comment — it holds no capability identity and no
command-specific string. `MechanicRegistry.cs` already resolves every provider
from a declared registry and only reads it. The idiom exists in the codebase; it
was simply not applied to the carrier and boot path.

## The cost model

### Today, per new language

```
transformation engine        ~700–1,500 lines   (Go, Java, C++ already have one)
10 pattern resolvers         not yet sized      (C#, Node, Python have them)
resolver home                 3,761–7,073 lines  hand-authored, per language
                                                 maintained in parallel forever
```

### On the SEJ substrate

```
transformation engine        already present in 6 of 8 languages
10 pattern resolvers         one per pattern, reused by every capability
Class A native seams         ~2,300 lines, genuinely per-language
Class B primitives           ~400 lines, the native half only
Class C                      0 lines — one SEJ declaration, shared by all languages
```

The per-language marginal cost drops from "a resolver home" to "the native seams
plus the pattern resolvers." For Go and Java, which already carry the engine,
the remaining gap is the ten pattern registrations and the native seams — not
four to seven thousand lines of hand-stitched carrier.

The shared half is written once, in JSON, and every language that gains a
conforming interpreter gains the whole carrier at the same moment. That is the
conformance-overhead reduction being sought: **Class C stops being per-language
work at all.**

## Migration path

Order by proof value, not by size. Each step should produce cross-language
equivalence evidence before the next opens.

1. **Pick the narrowest complete slice as the pilot.** The acceptance evaluator is
   the natural candidate: it has just been converted to a declared suite with a
   condition vocabulary (`equals`, `present`, `number-greater-than`, `empty`,
   `one-of`), so the data half already exists. Converting its *evaluator* from
   three hand-authored bodies to one SEJ declaration plus the existing engines
   proves the whole thesis on a bounded surface.

2. **Convert the envelope-construction sites.** The 18 `contractId` + `payload`
   sites are the purest hand-stitching in the repository and carry the least
   risk. They also produce the clearest before/after measurement.

3. **Convert `InvocationBoot` and `CommandCarrier` field projection.** These two
   files hold 96 of the field-copy calls and 44 of the DTO literals. This is where
   the line-count reduction is actually realised.

4. **Register the ten patterns for Go and Java.** They have the engine; the
   registration and resolvers are what is missing. This is the step that converts
   Go and Java from "passes the vector" to "can host a carrier."

5. **Stand up Kotlin and Swift on the substrate, not beside it.** These should
   never receive a hand-authored resolver home. They are the test of whether the
   substrate is real: a new language should arrive as an engine, ten resolvers,
   and its native seams.

6. **Render the arg grammar and help text from the declared vocabulary.**
   `KernelEntry.cs` is 670 lines, much of it a hand-maintained restatement of an
   authority document. It is also the last shadow vocabulary identified in the
   domain-leakage review.

### The equivalence obligation

Every step must carry the same evidence ADR-0014 requires of the bootstrap
compiler's replacement: digest parity across the admitted corpus. A converted
site is closed when all implementing languages produce byte-identical canonical
output from the shared declaration and the hand-authored bodies are deleted —
not when the declaration exists alongside them.

## Interaction with the domain-leakage remediation

These two efforts converge and should be sequenced together.

The leakage strategy drives toward "one ground literal per resolver home." The
SEJ opportunity drives toward "half the resolver home is not a resolver body."
They reinforce: **a Class C body that becomes SEJ cannot leak domain vocabulary,
because it is no longer executable surface at all.** It becomes a declaration
governed as authority, where domain-specific content is legitimate and expected.

The order matters. Converting a body to SEJ while it still carries domain
literals migrates the leakage into JSON rather than removing it. Remove the
literals first — that work is nearly complete — then convert the body.

There is also a governance consequence worth stating early. As Class C shrinks,
the declared-literal budget proposed in the leakage strategy gets easier to hold
for the wrong reason: literals disappear from code because the code disappeared.
The budget should therefore be measured per home **and** the SEJ declarations
held to their own vocabulary admission, or leakage simply changes address.

## Open questions

**Does the transformation vocabulary actually cover the carrier?** The 32 ops
cover the six stitching shapes identified here. They were designed for capability
transformation, not for carrier orchestration. Sequencing, cancellation and
timeout are pattern-level concerns; `recurrence` and `cancellation` exist as
pattern types but their sufficiency for the carrier's delivery loop is unproven.
The pilot must answer this, and the honest outcome may be a small, argued
vocabulary extension.

**What governs an SEJ declaration's own sterility?** K016 forbids projected
consumer source from carrying mechanics. SEJ is neither projected source nor a
resolver body — it is authored data that *encodes* mechanics deliberately.
`governance/projected-tool-capability.policy.v1.json` already admits
`semantic-executable-json` as an authored artifact kind, so the category exists,
but the rules that apply to it inside the kernel boundary are not stated.

**Is there a performance floor?** The carrier runs per invocation, inside a pinned
database session, and the timing-coherence acceptance already measures
unattributed overhead to the millisecond. An interpreted carrier will be slower
than a compiled one. The `mode: codegen` option in the pattern registration
schema exists precisely for this, but no one has measured whether interpretation
is fast enough to skip codegen for the carrier path.

**How much of Class B is really reducible?** The 17% was classified by dominant
character, not measured line by line. `DatabaseReadSession` in particular may be
more native than the classification suggests once the driver seam is separated
honestly. Treat the 50/17/33 split as a well-founded estimate, not a survey.

**Does this contradict the one-bootstrap rule?** ADR-0014 §5 permits exactly one
bootstrap compiler and resolves future circularity by extending its projection
obligation. An SEJ interpreter in each resolver home is not a second bootstrap —
it is a resolver body doing what ADR-0013 §1 says resolver bodies are for. That
reading should be confirmed rather than assumed before the pilot starts.
