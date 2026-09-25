There is one precision we will lock down immediately because it makes the whole thing even cleaner:

> **Schema governs admissible shape. Declared transformations govern deterministic reshaping. Language resolvers perform only the irreducible native mechanics required to interpret those declarations.**

That distinction keeps us from accidentally turning JSON Schema into an execution language.

JSON Schema can deterministically tell us whether a state is admissible—required fields, types, nullability, enums, object structure, constraints, and so forth. But standard JSON Schema does **not** inherently mutate data, apply defaults, coerce values, map one object to another, or execute fallback behavior. If we want those things to be deterministic across C#, Node, Python, Java, etc., they should be explicit transformation/selection authority rather than hidden validator behavior.

So I think the architecture you just described reduces to this:

```text
                DETERMINISTIC EXECUTION

        INPUT STATE
             │
             ▼
      INPUT CONTRACT
       "may this exist?"
             │
             ▼
   DECLARED EXECUTION GRAPH
             │
      ┌──────┼────────┐
      │      │        │
      ▼      ▼        ▼
    map    select   invoke
      │      │        │
      └──────┼────────┘
             ▼
     INTERMEDIATE STATE
             │
             ▼
      NEXT CONTRACT
             │
             ▼
           ...
             │
             ▼
      OUTPUT CONTRACT
             │
             ▼
     CANONICAL RESULT
             │
             ▼
   EXPERIENCE / EVIDENCE
```

That fits the kernel geometry we already established: the canonical object model stays extremely small—`Scenario = Input + Event + Outcome`. 

## The killer rule for this refactor

Every piece of existing executable logic gets asked one question:

> **Why is this code?**

And there are only a few legitimate answers.

```text
1. CONTRACT
   This determines whether a data state is admissible.
   → schema

2. TRANSFORMATION
   This deterministically maps admitted state A to state B.
   → executable semantic data

3. SELECTION
   This chooses a declared route/variant from data.
   → declared selection/transition authority

4. EFFECT
   This crosses a physical boundary.
   → declared port/provider binding

5. NATIVE MECHANIC
   A programming language must physically implement this primitive.
   → language resolver

6. NONE OF THE ABOVE
   → technical debt
```

That last bucket is where a **lot** of current application code is going to die.

And that is already consistent with the resolver law you have established. The durable kernel architecture says the hand-authored executable surface belongs only inside admitted language-resolver bodies; projection, CLI, compatibility tooling, document generation, and capability-scenario tooling are specifically **not** resolver bodies. 

So we should be ruthless about this:

```text
if (...)
switch (...)
for (...)
while (...)
try/catch
normalize(...)
construct-object(...)
fallback(...)
retry(...)
```

does **not** automatically mean language code.

It means:

> What declared semantic mechanic is this code currently impersonating?

---

# Start exactly where you said: the CLI

The CLI is a fantastic first boundary because it is the front door to the entire execution path.

And the target experience already says something very useful: invocation and observation currently share the same deterministic path, and capability resolution is data-driven rather than per-capability dispatch. 

So the ideal CLI should become almost embarrassingly thin.

Conceptually:

```text
CLI
│
├── acquire physical arguments
│
├── resolve declared interface
│
├── construct canonical invocation request
│
├── invoke installed language kernel
│
└── deliver declared representation
```

Not:

```text
CLI
│
├── figure out what capability means
├── branch by capability
├── interpret contracts
├── reshape domain data
├── choose providers
├── decide fallback
├── classify outcomes
├── understand scenario topology
└── invent output formatting
```

That second list belongs in authority.

The estate has already moved dramatically in this direction: its durable shape is declared authority stored as rows interpreted by the installed kernel, with the per-language resolver bodies owning the actual native mechanics. 

So our first concrete refactoring target becomes:

```text
RAW CLI INPUT
     ↓
CLI INPUT CONTRACT
     ↓
DECLARED INTERFACE BINDING
     ↓
CANONICAL CAPABILITY INVOCATION
     ↓
LANGUAGE KERNEL
     ↓
DECLARED EXECUTION GRAPH
     ↓
CANONICAL RESULT
     ↓
DECLARED DISPLAY/DELIVERY
     ↓
TERMINAL
```

### At the actual code boundary

Eventually I want the CLI-side executable code to conceptually look this stupid:

```text
request = acquire(arguments)

invocation =
    resolveDeclaredInvocation(request)

result =
    kernel.execute(invocation)

return
    deliverDeclaredResult(result)
```

And even `resolveDeclaredInvocation` should ideally be a generic kernel/platform capability rather than CLI-owned interpretation.

No capability-specific knowledge.

No domain-specific branching.

No secret fallback graph.

No one-off formatter deciding semantics.

---

# Then we walk the beltway

Your phrase **“walk through the boundaries”** is exactly right.

For every boundary, we identify four things:

```text
┌────────────────────────────────────────┐
│ BOUNDARY                               │
├────────────────────────────────────────┤
│ Input contract                         │
│                                        │
│ Declared transformation / event        │
│                                        │
│ Output contract                        │
│                                        │
│ Native mechanic, if genuinely required │
└────────────────────────────────────────┘
```

Then connect them:

```text
Contract A
    │
    ▼
Execution Cell A
    │
    ▼
Contract B
    │
    ▼
Execution Cell B
    │
    ▼
Contract C
    │
    ▼
Execution Cell C
    │
    ▼
Contract D
```

And **Contract B is both the output boundary of A and the admitted input boundary of B**.

That's where this gets beautiful.

You stop programming control flow and start connecting valid states.

---

# Branches become data

This is one of the most important consequences.

Today you might see:

```javascript
if (result.status === "success") {
    return shapeSuccess(result);
}

if (result.status === "not_found") {
    return fallback(...);
}

throw ...
```

Under the deterministic model:

```text
Provider Result Contract
        ↓
classify-result
        ↓
Result Variant
        │
        ├── SUCCESS
        │      ↓
        │   success mapping
        │
        ├── NOT_FOUND
        │      ↓
        │   declared route
        │
        └── FAILURE
               ↓
            declared disposition
```

The conditionality has not disappeared.

**Its authority moved from code into data.**

That's the whole game.

Same with loops.

Instead of a random `for` loop buried in a body:

```text
Collection Input
      ↓
map.v1
      ↓
Item Transformation Authority
      ↓
Mapped Collection
```

Same with filtering:

```text
Collection
   ↓
filter.v1
   ↓
Declared Predicate
   ↓
Selected Collection
```

Same with composition:

```text
State A
   ↓
path / bind / select / aggregate
   ↓
State B
```

The product flywheel document already describes a new capability primarily as **contracts + scenarios/execution authority + transformations + port bindings + interfaces + routing rows**, rather than new runtime code. 

That's precisely what you're describing now, taken to its logical conclusion.

---

# This becomes an incredible technical-debt detector

I would actually use the refactor as an **executable archaeology process**.

For every existing method/function we encounter, we produce something like:

| Existing construct           | Real meaning                       | Destination                   |
| ---------------------------- | ---------------------------------- | ----------------------------- |
| null guard                   | input admissibility                | schema                        |
| DTO validation               | contract                           | schema                        |
| property copying             | transformation                     | declared map                  |
| if/switch                    | outcome/route selection            | declared variant              |
| loop                         | collection mechanic                | declared map/filter/aggregate |
| HTTP call                    | physical effect                    | provider port                 |
| SQL query                    | declared read + native DB mechanic | authority + resolver          |
| retry                        | execution policy/mechanic          | declared policy               |
| JSON serialization           | native mechanic                    | resolver                      |
| capability dispatch          | identity resolution                | authority                     |
| output formatting            | interface projection               | declared delivery             |
| domain-specific helper       | semantic behavior                  | capability authority          |
| duplicated convenience logic | nothing authoritative              | delete                        |

That gives us a **measurable technical-debt burn-down**.

Not:

> We refactored 12,000 lines.

But:

```text
Before
────────────────────────
312 executable decisions
147 branch sites
 63 normalization sites
 44 object-shaping sites
 19 capability dispatch sites

After
────────────────────────
  8 native resolver mechanics
304 declared semantic decisions
  0 capability-specific CLI decisions
  0 domain semantics in language bodies
```

That is architectural progress we can actually prove.

---

# And this gives us the critical boundary law

I would freeze this for the session:

> **Every state crossing a semantic boundary must be contract-addressable. Every deterministic movement between states must be authority-addressable. Every physical effect must be provider-addressable. Every hand-authored executable body must be justifiable as an irreducible language resolver.**

Which compresses to:

```text
STATE
  ↓ governed by
SCHEMA

MOVEMENT
  ↓ governed by
DECLARED EXECUTION

PHYSICAL EFFECT
  ↓ governed by
PROVIDER BINDING

NATIVE IMPLEMENTATION
  ↓ confined to
LANGUAGE RESOLVER
```

And the output/experience distinction remains important: mechanically, the execution terminates in an output contract, while semantically that data represents/evidences the outcome that has become true. 

So the final chain is really:

```text
INPUT DATA
   ↓
INPUT CONTRACT
   ↓
DECLARED EVENT
   ↓
DETERMINISTIC STATE TRANSITIONS
   ↓
OUTPUT CONTRACT
   ↓
OUTPUT DATA / EVIDENCE
   ↓
OUTCOME / EXPERIENCE
```

## Where I would begin the actual repo walk

**Boundary 1 is the CLI entry point.**

We take the real executable path and, line by line, classify **every decision** as:

```text
SCHEMA
TRANSFORMATION
SELECTION
PROVIDER
RESOLVER
TECHNICAL DEBT
```

Then we move inward exactly one boundary at a time.

We don't redesign the whole repository.

We don't create another giant abstraction.

We don't speculate about where everything eventually lands.

We take:

```text
CLI INPUT
   ↓
first boundary
   ↓
second boundary
   ↓
kernel
   ↓
declared graph
```

and **keep squeezing executable interpretation out of the path until we hit the first piece of behavior that truly cannot exist as language-neutral declaration.**

That point is the resolver.

And then we ask the same question again one level down.

That is a brutally clean way to refactor this architecture.
