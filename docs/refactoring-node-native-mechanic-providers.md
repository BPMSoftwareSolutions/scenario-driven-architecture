C:\lab\repos\scenario-driven-architecture\languages\typescript\runtimes\node\node-native-mechanic-providers.mjs

**Yes. Under the boundary you just defined, that Node file is misplaced.** And the clean answer to your question is:

> **The behavior in that file is declarable.**
>
> Therefore it should not be handwritten Node kernel/runtime authority.
>
> It should be canonical capability/mechanic authority that is projected into Node, C#, Python, Java, Go, or any other admitted language embodiment.

That is the distinction I should have made more sharply before.

The file you showed is currently allowing **Node to become a semantic interpretation site**. It defines what repository observation means, what governed HTTP means, what serial execution means, what authority transformation means, what target execution means, what artifact materialization means, and even which platform capability IDs exist in the registry. 

Under your architecture, **that is exactly what cannot happen.**

## Your kernel boundary

In your model:

```text
CANONICAL SDA KERNEL CONTRACT
             │
     ┌───────┼────────┬────────┬────────┐
     ▼       ▼        ▼        ▼        ▼
    Node     C#     Python    Java      Go
   Kernel  Kernel    Kernel   Kernel   Kernel
```

Those kernels are **language embodiments of the same kernel law**.

Therefore:

```text
Node Kernel Semantics
=
C# Kernel Semantics
=
Python Kernel Semantics
=
Java Kernel Semantics
=
Go Kernel Semantics
```

If Node suddenly knows how to:

```text
observe-governed-repository
perform-governed-http-exchange
invoke-generic-llm
shape-filesystem
execute-tooling-migration
evaluate-authority-transformation
```

while the other kernels do not, then Node has accumulated **platform capability semantics inside its language embodiment**.

That's precisely the drift your cross-apply architecture is supposed to expose.

---

# The decisive question: is the behavior declarable?

Yes.

Take `observeGovernedRepository()`.

It is not mysterious native Node behavior. It has an explicit semantic contract:

```text
INPUT
bounded-governed-repository-observation-context.v1

EVENT
observe-governed-repository

RULES
- only admitted root
- only declared resources
- stable observation order
- reject traversal
- reject unauthorized symlinks
- optionally collect bytes
- optionally collect digest
- report attributable findings

OUTCOME
governed-repository-observation.v1
```

The Node code is merely one implementation of those rules. 

Therefore:

```text
observe-governed-repository
        =
CAPABILITY AUTHORITY
```

and the physical Node embodiment can be projected.

Same with governed HTTP:

```text
INPUT
governed-http-exchange request

EVENT
perform governed HTTP exchange

RULES
endpoint admission
method admission
header admission
credential binding
timeout
response bounding
redirection policy
cancellation
evidence hashing

OUTCOME
governed-http-exchange-evidence.v1
```

Again, completely declarable. 

The fact that Node physically uses:

```javascript
fetch(...)
AbortController
Buffer
```

does **not** make `governed-http-exchange` a Node semantic.

Those are merely the Node projection of physical mechanics.

---

# And this is the crucial correction

Earlier I separated “projected capabilities” from “irreducible native providers.”

That's still useful physically, but **it must not become an excuse for hand-authoring capability meaning per language.**

The correct topology in your model is:

```text
CANONICAL CAPABILITY AUTHORITY
              │
              ▼
      EXECUTION PLAN / MECHANICS
              │
       language projection
              │
    ┌─────────┼─────────┬─────────┐
    ▼         ▼         ▼         ▼
   Node       C#      Python     Java
    │         │         │         │
 fs/fetch   IO/HTTP   pathlib   Files/HTTP
 crypto     SHA       hashlib   MessageDigest
 spawn      Process   subprocess ProcessBuilder
    │         │         │         │
    └─────────┴─────────┴─────────┘
              │
       SAME CAPABILITY
```

So, yes:

> **The physical primitives vary. The capability does not.**

That's Cross-Apply.

---

# Even `evaluateExpression()` is declarable

This may be the clearest example in the file.

Right now Node contains:

```javascript
switch (expression.op) {
  case "literal":
  case "path":
  case "object":
  case "array":
  case "merge":
  case "map":
  case "flat-map":
  case "filter":
  ...
}
```



That means Node is currently defining the execution semantics of the transformation vocabulary.

But you've already got the answer architecturally.

Declare:

```text
SEMANTIC TRANSFORMATION OPERATIONS

literal
path
object
array
merge
map
flat-map
filter
find
some
every
includes
intersects
equals
length
greater-than
if
unique
join
format
escape-html
sha256
base64-decode-utf8
json-stringify
parse-json
let
```

Then the execution plan contains those mechanics.

The projector lowers them.

```text
                  TRANSFORMATION AUTHORITY
                           │
             ┌─────────────┼─────────────┐
             ▼             ▼             ▼
           Node            C#          Python
             │             │             │
           .map()        Select()    comprehension
           .filter()     Where()     filter/list
           crypto        SHA256      hashlib
```

Same semantic operation.

Different syntax.

**No language gets to independently define what `map`, `filter`, `sha256`, or `let` mean.**

---

# Even the “native” mechanics are declarable

This is where I think your point goes farther than my previous response.

Consider:

```javascript
fs.readFileSync(...)
fs.writeFileSync(...)
crypto.createHash(...)
fetch(...)
spawn(...)
new Date()
crypto.randomUUID()
```

Those certainly require physical implementation.

But that doesn't mean we need a hand-maintained:

```text
node-native-mechanic-providers.mjs
```

containing their semantic compositions.

We can declare primitive mechanics:

```text
read-file-bytes
write-file-atomically
resolve-real-path
inspect-file-type
compute-sha256
perform-http-request
spawn-bounded-process
read-clock
generate-random-identity
read-environment-credential
```

Then project those primitives into each language.

For example:

```text
compute-sha256.v1
        │
        ├── Node
        │    crypto.createHash("sha256")
        │
        ├── C#
        │    SHA256.HashData(...)
        │
        ├── Python
        │    hashlib.sha256(...)
        │
        ├── Java
        │    MessageDigest.getInstance("SHA-256")
        │
        └── Go
             sha256.Sum256(...)
```

**That's exactly what a language projector is for.**

So even at the lowest level, the thing being authored should be:

```text
MECHANIC AUTHORITY
```

not:

```text
NODE IMPLEMENTATION
```

The latter is generated.

---

# The only real floor is the language projector

And I think this is the cleanest way to draw your boundary.

Something somewhere has to know:

```text
sha256.v1
→ Node crypto.createHash

sha256.v1
→ C# SHA256

sha256.v1
→ Python hashlib

sha256.v1
→ Java MessageDigest
```

But that knowledge belongs in the **language projection system**, not in the Scenario Kernel and not in capability-specific runtime code.

So:

```text
                     SDA AUTHORITY

Capability meaning
Scenario meaning
Execution mechanics
Primitive mechanic references
Provider requirements
        │
        ▼
                  EXECUTION PLAN
        │
        ▼
             LANGUAGE PROJECTOR
        │
    ┌───┼────┬────┬────┐
    ▼   ▼    ▼    ▼    ▼
 Node  C#   Py   Java   Go
        │
        ▼
 projected executable bodies
```

The **kernel resolves the language embodiment**.

The **projector knows how the canonical mechanics are expressed in that language**.

The capability does not care.

---

# So let's classify your file correctly

Almost the whole file is one of two things:

| Current Node source          | Correct canonical home                                 |
| ---------------------------- | ------------------------------------------------------ |
| `valueAt`                    | semantic value-path mechanic                           |
| `canonicalizeValue`          | canonicalization mechanic                              |
| `canonicalDigest`            | canonical-digest mechanic                              |
| feature parsing/resolution   | canonical-feature-resolution capability                |
| tooling binding transaction  | governed-binding-transaction capability                |
| tooling migration invocation | tooling-migration capability                           |
| filesystem shaper invocation | filesystem-shaping capability                          |
| generic LLM connector        | governed-model-invocation capability                   |
| `bindValueAt`                | semantic value-binding mechanic                        |
| `evaluateExpression`         | semantic transformation execution capability           |
| schema admission             | contract-admission capability                          |
| artifact storage             | artifact-materialization capability                    |
| repository observation       | repository-observation capability                      |
| target execution observation | target-execution-observation capability                |
| external observation         | external-resource-observation capability               |
| credential binding           | credential-binding capability                          |
| HTTP exchange                | governed-http-exchange capability                      |
| serial execution             | governed-serial-execution capability                   |
| expected execution evaluator | execution-proof capability                             |
| artifact evidence evaluator  | artifact-proof capability                              |
| projected-origin evaluator   | projection-origin-proof capability                     |
| `createNodeMechanicRegistry` | **projection output from capability/provider catalog** |
| `matchesSchema`              | bounded-schema-evaluation capability/mechanic          |



That means the file isn't just “a little too big.”

**It's essentially an undeclared platform capability catalog implemented as Node code.**

---

# And `createNodeMechanicRegistry()` is the smoking gun

Today it manually says:

```text
sda-authority-transformation-port.v1
    →
Node function

sda-governed-http-exchange-port.v1
    →
Node function

sda-governed-repository-observation-port.v1
    →
Node function
```



That relationship itself is data.

So it should be:

```json
{
  "language": "node",
  "bindings": [
    {
      "capabilityId": "sda-governed-http-exchange.v1",
      "projectionProfileId": "node-governed-http-exchange.v1"
    }
  ]
}
```

Conceptually.

Then projection generates:

```text
node-mechanic-registry.generated.mjs
```

C# generates:

```text
CSharpMechanicRegistry.generated.cs
```

Python generates:

```text
mechanic_registry.generated.py
```

Java generates:

```text
MechanicRegistryGenerated.java
```

Same authority.

No separate human interpretation.

---

# Which gives you a brutal conformance rule

I would enforce this:

> **No executable platform mechanic may exist in only one kernel language unless the capability authority explicitly declares that mechanic as target-specific.**

And for universal SDA mechanics:

```text
Declared universal mechanic
        ↓
required target languages
        ↓

Node      REQUIRED
C#        REQUIRED
Python    REQUIRED
Java      REQUIRED
Go        REQUIRED

missing target projection
        =
CROSS_APPLY_INCOMPLETE
```

That would have exposed this file immediately.

You could query:

```text
Mechanics embodied in Node
MINUS
Mechanics projected in C#
```

Expected:

```text
∅
```

Same Node vs Python.

Node vs Java.

Node vs Go.

If not:

```text
LANGUAGE_MECHANIC_PARITY_FAILURE
```

---

# And that's why this matters economically

Otherwise every platform capability creates this nightmare:

```text
implement repository observation in Node
implement repository observation in C#
implement repository observation in Python
implement repository observation in Java
implement repository observation in Go

implement HTTP governance in Node
implement HTTP governance in C#
...
```

You have recreated conventional software development five times.

That completely destroys the value proposition.

Instead:

```text
AUTHOR ONCE

observe-governed-repository
        ↓
execution mechanics
        ↓
project 5 languages
```

Now adding the capability once expands the **entire language estate**.

That's what the architecture is supposed to buy you.

---

# So the answer is unambiguous

**You're not missing something.**

The rule should be:

```text
IF
behavior can be expressed as

Input contract
+
Event responsibility
+
Outcome contract
+
semantic operations
+
required physical mechanics

THEN
it is declarable capability authority.
```

The file you showed satisfies that test again and again. 

And if projection doesn't currently know how to lower some primitive into every language, the correct result is:

```text
MISSING_LANGUAGE_PROJECTION_MECHANIC
```

or:

```text
CROSS_APPLY_INCOMPLETE
```

**not:**

```text
"Fine, put it into the Node kernel."
```

That latter move is exactly how semantic drift gets back in.

The clean law I would freeze is:

> **The kernel resolves the canonical execution law in a language. Capabilities declare what must be done. Execution plans declare how admitted mechanics compose. Language projectors lower those mechanics into target-language bodies. No language kernel may become the private home of a platform capability.**

And for this particular file:

> **`node-native-mechanic-providers.mjs` should be treated as migration evidence—a catalog of mechanics that need to be promoted into canonical capability/mechanic authority and then reprojected across the supported languages.**

Once that migration closes, this file should either **vanish** or become entirely generated.

# ################################################################

Yes. **This is the right next move.** And I want to draw the boundary tightly so we don't accidentally turn every helper function into a “capability.”

The file contains two different things today:

1. **Bounded SDA responsibilities** — these become canonical capabilities with Feature/Gherkin, contracts, semantic execution authority, fixtures, and projected embodiments.
2. **Reusable execution mechanics** — these become canonical mechanic authority consumed by execution plans and lowered by each language projector.

Nothing in the file needs to remain **Node-owned semantic meaning**. The current module is implementing feature resolution, transformations, contract admission, repository observation, HTTP governance, credentials, LLM invocation, filesystem shaping, tooling migration, nested capability execution, evidence evaluation, and manual mechanic registration in Node source. 

## Canonical replacement surface

I would migrate the file into these capabilities:

| Current responsibility            | Canonical capability                           |
| --------------------------------- | ---------------------------------------------- |
| Feature parsing/resolution        | `resolve-canonical-capability-feature`         |
| Schema admission                  | `admit-contract-value`                         |
| Expression execution              | `execute-authority-transformation`             |
| Artifact storage                  | `materialize-governed-artifact`                |
| Repository observation            | `observe-governed-repository`                  |
| Target execution                  | `observe-governed-target-execution`            |
| External representation retrieval | `observe-external-representation`              |
| Credential binding                | `bind-external-credential-reference`           |
| Governed HTTP                     | `execute-governed-http-exchange`               |
| Generic LLM connector             | `invoke-governed-model`                        |
| Filesystem shaping                | `shape-file-system-batch`                      |
| Tooling binding transaction       | `transact-governed-tooling-binding`            |
| Tooling migration operation       | `execute-governed-tooling-migration-operation` |
| Nested projected capability       | `invoke-projected-capability`                  |
| Serial execution                  | `execute-governed-capability-sequence`         |
| Expected trace evaluator          | `verify-expected-execution-trace`              |
| Artifact evaluator                | `verify-artifact-materialization`              |
| Origin evaluator                  | `verify-projected-executable-origin`           |
| Manual Node mechanic registry     | `project-language-mechanic-registry`           |
| Small bounded schema matcher      | `evaluate-bounded-schema`                      |

Then the helpers such as `valueAt`, `bindValueAt`, hashing, mapping, filtering, safe path operations, process execution, HTTP transport, clock, UUID, etc. become **mechanic vocabulary**, not kernel capabilities.

---

# 1. Resolve Canonical Capability Feature

```gherkin
@capability:resolve-canonical-capability-feature
@root-scenario:resolve-canonical-capability-feature
@authoring-profile:sda-platform-capability.v1
Feature: Resolve a canonical capability feature

  @scenario:resolve-canonical-capability-feature
  @input:capability-feature-authoring-request
  @input-contract:capability-feature-authoring-request.v1
  @event:resolve-canonical-capability-feature
  @event-authority:resolve-canonical-capability-feature.v1
  @outcome:canonical-capability-feature
  @outcome-contract:canonical-capability-feature.v1
  Scenario: Resolve a canonical capability feature
    Given a governed reference to a capability feature
    When the canonical capability feature is resolved
    Then one bounded canonical capability feature is available
```

Its semantic authority owns:

```text
resolve admitted roots
→ resolve referenced feature
→ reject out-of-root resolution
→ reject symbolic-link redirection
→ extract canonical semantic addresses
→ verify one feature identity
→ verify one root scenario
→ produce canonical feature product
```

The `@capability`, `@root-scenario`, `@scenario`, `@input`, `@event`, `@outcome`, and contract identities currently interpreted directly by the Node source therefore become the governed semantics of this capability. 

---

# 2. Admit Contract Value

```gherkin
@capability:admit-contract-value
@root-scenario:admit-contract-value
@authoring-profile:sda-platform-capability.v1
Feature: Admit a value against its declared contract

  @scenario:admit-contract-value
  @input:contract-admission-request
  @input-contract:contract-admission-request.v1
  @event:admit-contract-value
  @event-authority:admit-contract-value.v1
  @outcome:contract-admission-disposition
  @outcome-contract:contract-admission-disposition.v1
  Scenario: Admit a value against its declared contract
    Given a candidate value and an admitted contract authority
    When contract admission is evaluated
    Then one contract admission disposition is established
```

This replaces `createSchemaAdmission()` as capability meaning.

AJV is merely one projected Node realization.

```text
admit-contract-value
        ↓
Node     → AJV
C#       → admitted JSON Schema provider
Python   → admitted JSON Schema provider
Java     → admitted JSON Schema provider
Go       → admitted JSON Schema provider
```

---

# 3. Execute Authority Transformation

This is the big one.

```gherkin
@capability:execute-authority-transformation
@root-scenario:execute-authority-transformation
@authoring-profile:sda-platform-capability.v1
Feature: Execute an authority-driven transformation

  @scenario:execute-authority-transformation
  @input:authority-transformation-request
  @input-contract:authority-transformation-request.v1
  @event:execute-authority-transformation
  @event-authority:execute-authority-transformation.v1
  @outcome:authority-transformation-result
  @outcome-contract:authority-transformation-result.v1
  Scenario: Execute an authority-driven transformation
    Given admitted input and semantic transformation authority
    When the transformation authority is executed
    Then one contract-bounded transformed value is available
```

The current Node `switch` should disappear as semantic authority. Its operation vocabulary becomes data. 

Canonical operation authority:

```text
semantic-transformation-operations.v1

literal
path
bind-path
object
array
merge
map
flat-map
filter
find
some
every
includes
intersects
equals
length
greater-than
if
unique
join
format
escape-html
sha256
base64-decode-utf8
json-stringify
parse-json
let
```

Then:

```text
Execution Plan
     ↓
operation: filter
     ↓
language projector
 ┌──────┼────────┬────────┐
 ▼      ▼        ▼        ▼
Node    C#     Python    Java
```

No language redefines `filter`.

---

# 4. Materialize Governed Artifact

```gherkin
@capability:materialize-governed-artifact
@root-scenario:materialize-governed-artifact
@authoring-profile:sda-platform-capability.v1
Feature: Materialize a governed artifact

  @scenario:materialize-governed-artifact
  @input:governed-artifact-materialization-request
  @input-contract:governed-artifact-materialization-request.v1
  @event:materialize-governed-artifact
  @event-authority:materialize-governed-artifact.v1
  @outcome:governed-artifact-reference
  @outcome-contract:governed-artifact-reference.v1
  Scenario: Materialize a governed artifact
    Given admitted artifact content and a bounded destination authority
    When the artifact is materialized
    Then one content-addressed governed artifact is available
```

Semantic mechanics include:

```text
validate bounded destination
reject traversal
reject unauthorized symlink
create admitted directory
write temporary artifact
atomically promote artifact
compute SHA-256
bind root execution identity
```

`fs.writeFileSync()` and `fs.renameSync()` are Node lowering details.

---

# 5. Observe Governed Repository

```gherkin
@capability:observe-governed-repository
@root-scenario:observe-governed-repository
@authoring-profile:sda-platform-capability.v1
Feature: Observe a governed repository

  @scenario:observe-governed-repository
  @input:bounded-governed-repository-observation-context
  @input-contract:bounded-governed-repository-observation-context.v1
  @event:observe-governed-repository
  @event-authority:observe-governed-repository.v1
  @outcome:governed-repository-observation
  @outcome-contract:governed-repository-observation.v1
  Scenario: Observe declared repository resources
    Given a governed repository root and declared resource identities
    When the declared repository resources are observed
    Then one bounded attributable repository observation is available
```

The current code already gives us the semantic laws:

```text
declared resources only
stable identity order
no traversal outside root
no unauthorized symlinks
presence is observable
bytes optionally observable
digest optionally observable
digest mismatch is attributable
repository remains unchanged
interpretation is not observation
```



---

# 6. Observe Governed Target Execution

```gherkin
@capability:observe-governed-target-execution
@root-scenario:observe-governed-target-execution
@authoring-profile:sda-platform-capability.v1
Feature: Observe execution of projected targets

  @scenario:observe-governed-target-execution
  @input:bounded-projected-target-execution-context
  @input-contract:bounded-projected-target-execution-context.v1
  @event:observe-governed-target-execution
  @event-authority:observe-governed-target-execution.v1
  @outcome:projected-target-execution-observation
  @outcome-contract:projected-target-execution-observation.v1
  Scenario: Observe governed projected target execution
    Given admitted projected targets and fixture authority
    When the declared target executions are exercised
    Then one bounded cross-target execution observation is available
```

That capability owns:

```text
target admission
fixture admission
stable execution order
bounded command policy
timeout
stdout/stderr evidence
exit disposition
artifact before digest
artifact after digest
generated-artifact drift detection
```

Not Node.

---

# 7. Observe External Representation

```gherkin
@capability:observe-external-representation
@root-scenario:observe-external-representation
@authoring-profile:sda-platform-capability.v1
Feature: Observe an admitted external representation

  @scenario:observe-external-representation
  @input:external-representation-observation-request
  @input-contract:external-representation-observation-request.v1
  @event:observe-external-representation
  @event-authority:observe-external-representation.v1
  @outcome:external-representation-observation
  @outcome-contract:external-representation-observation.v1
  Scenario: Observe an admitted external representation
    Given an admitted external reference and source authority
    When the external representation is observed
    Then one attributable external representation observation is available
```

---

# 8. Bind External Credential Reference

```gherkin
@capability:bind-external-credential-reference
@root-scenario:bind-external-credential-reference
@authoring-profile:sda-platform-capability.v1
Feature: Bind an external credential reference

  @scenario:bind-external-credential-reference
  @input:bind-external-credential-reference-input
  @input-contract:bind-external-credential-reference-input.v1
  @event:bind-external-credential-reference
  @event-authority:bind-external-credential-reference.v1
  @outcome:external-credential-binding-evidence
  @outcome-contract:external-credential-binding-evidence.v1
  Scenario: Bind an admitted external credential reference
    Given credential authority and an authorized invocation identity
    When the external credential reference is bound
    Then one opaque time-bounded credential binding is available
```

The capability authority should preserve the existing laws:

```text
credential itself never becomes testimony
requesting capability must be admitted
endpoint digest must match
effect scope must match
binding is opaque
binding expires
binding is one-use
non-disclosure must be evidenced
```

Those rules currently live in the Node function. 

---

# 9. Execute Governed HTTP Exchange

```gherkin
@capability:execute-governed-http-exchange
@root-scenario:execute-governed-http-exchange
@authoring-profile:sda-platform-capability.v1
Feature: Execute a governed HTTP exchange

  @scenario:execute-governed-http-exchange
  @input:observe-governed-http-exchange-input
  @input-contract:observe-governed-http-exchange-input.v1
  @event:execute-governed-http-exchange
  @event-authority:execute-governed-http-exchange.v1
  @outcome:governed-http-exchange-evidence
  @outcome-contract:governed-http-exchange-evidence.v1
  Scenario: Execute an admitted bounded HTTP exchange
    Given endpoint authority and an opaque credential binding
    When the governed HTTP exchange is executed
    Then one bounded redacted HTTP exchange testimony is available
```

Its semantic authority declares:

```text
endpoint admission
HTTPS requirement
method admission
request-header admission
credential-header protection
credential injection rule
request body digest
timeout
cancellation
response byte bound
response-header allowlist
redirect disposition
transport disposition
response digest
effect lineage
```

Again: `fetch()` is just a Node projection mechanic. 

---

# 10. Invoke Governed Model

```gherkin
@capability:invoke-governed-model
@root-scenario:invoke-governed-model
@authoring-profile:sda-platform-capability.v1
Feature: Invoke a governed model provider

  @scenario:invoke-governed-model
  @input:governed-model-invocation-request
  @input-contract:governed-model-invocation-request.v1
  @event:invoke-governed-model
  @event-authority:invoke-governed-model.v1
  @outcome:governed-model-response-evidence
  @outcome-contract:governed-model-response-evidence.v1
  Scenario: Invoke a governed model provider
    Given an admitted model request and provider authority
    When the governed model is invoked
    Then one attributable model response testimony is available
```

Keep the laws already embedded in the code:

```text
provider authority externalized
credentials external-reference-only
external execution lineage retained
request identity retained
provider/model resolution evidenced
request hash retained
response hash retained
model result does not claim admission
```



---

# 11. Shape File System Batch

```gherkin
@capability:shape-file-system-batch
@root-scenario:shape-file-system-batch
@authoring-profile:sda-platform-capability.v1
Feature: Shape a bounded file-system target

  @scenario:shape-file-system-batch
  @input:batch-file-system-shape-request
  @input-contract:batch-file-system-shape-request.v1
  @event:shape-file-system-batch
  @event-authority:shape-file-system-batch.v1
  @outcome:batch-file-system-shape-evidence
  @outcome-contract:batch-file-system-shape-evidence.v1
  Scenario: Shape a bounded file-system target
    Given admitted shape authority and source and target roots
    When the file-system shape is applied
    Then one attributable file-system shaping receipt is available
```

---

# 12. Transact Governed Tooling Binding

This deserves supporting scenario authority because the existing implementation already has explicit semantic phases.

```gherkin
@capability:transact-governed-tooling-binding
@root-scenario:transact-governed-tooling-binding
@authoring-profile:sda-platform-capability.v1
Feature: Transact a governed tooling provider binding

  @scenario:transact-governed-tooling-binding
  @input:governed-tooling-binding-transaction-request
  @input-contract:governed-tooling-binding-transaction-request.v1
  @event:transact-governed-tooling-binding
  @event-authority:transact-governed-tooling-binding.v1
  @outcome:governed-tooling-binding-transaction-evidence
  @outcome-contract:governed-tooling-binding-transaction-evidence.v1
  Scenario: Transact a governed tooling provider binding
    Given an admitted provider-binding change request and retained prior bytes
    When the governed binding transaction is executed
    Then one retained-or-restored transaction disposition is established
```

The semantic graph underneath it is:

```text
request
  ↓
bounded transaction context
  ↓
stage replacement
  ↓
gate observation
  ↓
retain | restore
  ↓
transaction evidence
```

That entire state machine is data today, even though it is written procedurally in Node. 

---

# 13. Execute Governed Tooling Migration Operation

```gherkin
@capability:execute-governed-tooling-migration-operation
@root-scenario:execute-governed-tooling-migration-operation
@authoring-profile:sda-platform-capability.v1
Feature: Execute a governed tooling migration operation

  @scenario:execute-governed-tooling-migration-operation
  @input:governed-tooling-migration-operation-request
  @input-contract:governed-tooling-migration-operation-request.v1
  @event:execute-governed-tooling-migration-operation
  @event-authority:execute-governed-tooling-migration-operation.v1
  @outcome:governed-tooling-migration-operation-result
  @outcome-contract:governed-tooling-migration-operation-result.v1
  Scenario: Execute a governed tooling migration operation
    Given an admitted tooling migration authority and operation
    When the tooling migration operation is executed
    Then one lineage-bound migration operation result is available
```

Allowed operation identities remain authority:

```text
inventory
verify
promote
run
```

not Node literals.

---

# 14. Invoke Projected Capability

This replaces both v1/v2 handwritten invocation paths with one capability and versioned profiles.

```gherkin
@capability:invoke-projected-capability
@root-scenario:invoke-projected-capability
@authoring-profile:sda-platform-capability.v1
Feature: Invoke an admitted projected capability

  @scenario:invoke-projected-capability
  @input:projected-capability-invocation-request
  @input-contract:projected-capability-invocation-request.v1
  @event:invoke-projected-capability
  @event-authority:invoke-projected-capability.v1
  @outcome:projected-capability-invocation-result
  @outcome-contract:projected-capability-invocation-result.v1
  Scenario: Invoke an admitted projected capability
    Given a lineage-bound capability binding and request
    When the projected capability is invoked
    Then one lineage-preserving nested capability result is available
```

Semantic authority carries:

```text
binding digest
capability authority digest
request projection
optional invocation condition
nested root identity
execution testimony
completion disposition
replace-carrier | bind-outcome
result binding
```

No Node-specific duplicate implementation.

---

# 15. Execute Governed Capability Sequence

```gherkin
@capability:execute-governed-capability-sequence
@root-scenario:execute-governed-capability-sequence
@authoring-profile:sda-platform-capability.v1
Feature: Execute an authority-ordered capability sequence

  @scenario:execute-governed-capability-sequence
  @input:governed-capability-sequence-request
  @input-contract:governed-capability-sequence-request.v1
  @event:execute-governed-capability-sequence
  @event-authority:execute-governed-capability-sequence.v1
  @outcome:governed-capability-sequence-result
  @outcome-contract:governed-capability-sequence-result.v1
  Scenario: Execute a governed capability sequence
    Given an ordered set of admitted capability transactions and continuation authority
    When the capability sequence is executed
    Then one lineage-preserving sequence result is available
```

The current JavaScript `for` loop is not authority.

The authority says:

```text
transactions
stable identity
child binding
request binding
invoke child
verify child lineage
collect outcome
resolve continuation decision
continue | stop
```

The projector decides whether that becomes a JS loop, C# loop, Python loop, Java loop, etc. 

---

# 16. Verify Expected Execution Trace

```gherkin
@capability:verify-expected-execution-trace
@root-scenario:verify-expected-execution-trace
@authoring-profile:sda-platform-capability.v1
Feature: Verify an observed execution against its expected semantic trace

  @scenario:verify-expected-execution-trace
  @input:expected-and-observed-execution
  @input-contract:expected-and-observed-execution.v1
  @event:verify-expected-execution-trace
  @event-authority:verify-expected-execution-trace.v1
  @outcome:execution-trace-conformance
  @outcome-contract:execution-trace-conformance.v1
  Scenario: Verify an expected execution trace
    Given expected semantic telemetry and observed execution testimony
    When execution trace conformance is evaluated
    Then one attributable execution-trace conformance disposition is established
```

It checks:

```text
expected scenarios
expected ordered steps
root identity
parent identity
scenario identity
unauthorized execution
unexplained telemetry
lineage gaps
```

That currently lives in the Node evidence evaluator. 

---

# 17. Verify Artifact Materialization

```gherkin
@capability:verify-artifact-materialization
@root-scenario:verify-artifact-materialization
@authoring-profile:sda-platform-capability.v1
Feature: Verify artifact materialization evidence

  @scenario:verify-artifact-materialization
  @input:artifact-materialization-verification-request
  @input-contract:artifact-materialization-verification-request.v1
  @event:verify-artifact-materialization
  @event-authority:verify-artifact-materialization.v1
  @outcome:artifact-materialization-conformance
  @outcome-contract:artifact-materialization-conformance.v1
  Scenario: Verify artifact materialization
    Given observed execution and declared artifact reference paths
    When artifact materialization is evaluated
    Then one artifact materialization conformance disposition is established
```

---

# 18. Verify Projected Executable Origin

```gherkin
@capability:verify-projected-executable-origin
@root-scenario:verify-projected-executable-origin
@authoring-profile:sda-platform-capability.v1
Feature: Verify projected executable origin

  @scenario:verify-projected-executable-origin
  @input:projected-executable-origin-verification-request
  @input-contract:projected-executable-origin-verification-request.v1
  @event:verify-projected-executable-origin
  @event-authority:verify-projected-executable-origin.v1
  @outcome:projected-executable-origin-conformance
  @outcome-contract:projected-executable-origin-conformance.v1
  Scenario: Verify projected executable origin
    Given executable-origin testimony and the required sterility disposition
    When projected executable origin is verified
    Then one executable-origin conformance disposition is established
```

This is how the replacement ultimately proves:

```text
PROJECTED_ONLY
```

rather than merely asserting it.

---

# 19. Evaluate Bounded Schema

The small `matchesSchema()` implementation is a different semantic responsibility from full JSON Schema admission and should not hide inside Node.

```gherkin
@capability:evaluate-bounded-schema
@root-scenario:evaluate-bounded-schema
@authoring-profile:sda-platform-capability.v1
Feature: Evaluate a value against a bounded schema vocabulary

  @scenario:evaluate-bounded-schema
  @input:bounded-schema-evaluation-request
  @input-contract:bounded-schema-evaluation-request.v1
  @event:evaluate-bounded-schema
  @event-authority:evaluate-bounded-schema.v1
  @outcome:bounded-schema-evaluation
  @outcome-contract:bounded-schema-evaluation.v1
  Scenario: Evaluate a bounded schema
    Given a value and a schema using the admitted bounded vocabulary
    When bounded schema evaluation is performed
    Then one deterministic schema-match disposition is established
```

The supported vocabulary itself becomes authority:

```text
type
required
properties
additionalProperties
minLength
```

An unsupported keyword produces:

```text
MISSING_SDA_PLATFORM_CAPABILITY
```

instead of silently adding more runtime behavior.

---

# 20. Project Language Mechanic Registry

This replaces the most problematic part of the file: the handwritten Node registry.

```gherkin
@capability:project-language-mechanic-registry
@root-scenario:project-language-mechanic-registry
@authoring-profile:sda-platform-capability.v1
Feature: Project a language mechanic registry

  @scenario:project-language-mechanic-registry
  @input:language-mechanic-registry-projection-request
  @input-contract:language-mechanic-registry-projection-request.v1
  @event:project-language-mechanic-registry
  @event-authority:project-language-mechanic-registry.v1
  @outcome:projected-language-mechanic-registry
  @outcome-contract:projected-language-mechanic-registry.v1
  Scenario: Project a language mechanic registry
    Given admitted platform capabilities and a target language profile
    When the target mechanic registry is projected
    Then one authority-derived language mechanic registry is available
```

Then:

```text
Platform mechanic catalog
             │
             ▼
project-language-mechanic-registry
             │
    ┌────────┼────────┬────────┬────────┐
    ▼        ▼        ▼        ▼        ▼
   Node      C#     Python    Java      Go
 registry registry registry registry registry
```

All projected.

The current manual `Map([...])` in `createNodeMechanicRegistry()` disappears. 

---

# The execution-mechanic authority underneath all of them

This is important because **not every helper should become its own feature**.

I would define two canonical mechanic families.

### Pure semantic mechanics

```text
semantic-value-mechanics.v1

path
bind-path
literal
object
array
merge

map
flat-map
filter
find
some
every

includes
intersects
equals
length
greater-than

if
let

unique
join
format

escape-html
base64-decode-utf8
json-stringify
parse-json

canonicalize
sha256
```

### Physical effect mechanics

```text
platform-effect-mechanics.v1

read-file-bytes
write-file-bytes
write-file-atomically
rename-file
create-directory
list-directory
file-exists
file-stat
file-lstat
realpath

read-environment-credential

perform-http-exchange

execute-bounded-process

read-clock
generate-random-identity
```

These are **language-neutral semantic mechanic IDs**.

The projector contains lowering authority such as:

```text
read-file-bytes.v1

Node
→ fs.readFileSync

C#
→ File.ReadAllBytes

Python
→ Path.read_bytes

Java
→ Files.readAllBytes

Go
→ os.ReadFile
```

That is the only place where language-specific knowledge belongs.

---

# The resulting workspace

I would expect the migration to produce roughly:

```text
capabilities/
└── sda-platform/
    ├── resolve-canonical-capability-feature/
    ├── admit-contract-value/
    ├── execute-authority-transformation/
    ├── materialize-governed-artifact/
    ├── observe-governed-repository/
    ├── observe-governed-target-execution/
    ├── observe-external-representation/
    ├── bind-external-credential-reference/
    ├── execute-governed-http-exchange/
    ├── invoke-governed-model/
    ├── shape-file-system-batch/
    ├── transact-governed-tooling-binding/
    ├── execute-governed-tooling-migration-operation/
    ├── invoke-projected-capability/
    ├── execute-governed-capability-sequence/
    ├── verify-expected-execution-trace/
    ├── verify-artifact-materialization/
    ├── verify-projected-executable-origin/
    ├── evaluate-bounded-schema/
    └── project-language-mechanic-registry/
```

Each capability:

```text
capability.feature
capability.authority.json

contracts/
semantic-graph.authority.json
execution-authorities.authority.json
fixtures.authority.json
interfaces.authority.json
projection-authorities.authority.json

projected/
├── node/
├── csharp/
├── python/
├── java/
└── go/
```

And the governing acceptance rule is:

```text
ONE CAPABILITY AUTHORITY
        ↓
ONE EXECUTION PLAN
        ↓
FIVE LANGUAGE PROJECTIONS
        ↓
SAME FIXTURE CORPUS
        ↓
SAME CANONICAL OUTCOMES
        ↓
ZERO HAND-AUTHORED PLATFORM BODIES
```

That is the replacement.

And I would use the existing `node-native-mechanic-providers.mjs` as the **frozen behavioral oracle during migration**, not as something we “clean up” manually. Its current behaviors become fixtures, contracts, and expected testimony. Then each capability is projected across the language estate, cross-applied against those fixtures, and only after equivalence closes do we delete the corresponding Node body. 

The target is not a smaller version of that file.

**The target is that the file has nothing left to know.**


# ###################################################################

Yes. **The previous 20-capability decomposition was too atomized.** Looking at the code as a whole, there are really **two cohesive responsibilities**, each expressed through multiple atomic scenarios.

The helper operations beneath them are **not capabilities**. They're execution mechanics that scenarios compose through execution authority.

The split I would freeze is:

```text
CAPABILITY 1
REALIZE SDA EXECUTION-PLAN MECHANICS

        +

CAPABILITY 2
VERIFY SDA EXECUTION-PLAN REALIZATION
```

That gives us a much cleaner model.

The current Node file actually reinforces this separation. Most of it performs governed mechanics—contract admission, transformations, artifact effects, HTTP, credentials, model invocation, repository observation, nested capability invocation, filesystem shaping, migration operations—while another portion evaluates evidence such as expected traces, artifact materialization, and projected origin. 

# 1. Capability: Realize SDA Execution-Plan Mechanics

This is the big one.

Its responsibility is **not** “do HTTP” or “read files” or “invoke an LLM.”

Its responsibility is:

> **Realize the mechanics declared by an admitted SDA execution plan in a target language without allowing the target language to invent capability meaning.**

That's cohesive.

```gherkin
@capability:realize-sda-execution-plan-mechanics
@root-scenario:realize-sda-execution-plan-mechanics
@authoring-profile:sda-platform-capability.v1
Feature: Realize SDA execution-plan mechanics

  As the SDA execution platform
  I want admitted execution-plan mechanics realized through a target language
  So that capabilities can execute without language-specific semantic re-authoring

  @scenario:realize-sda-execution-plan-mechanics
  @input:sda-execution-plan-realization-request
  @input-contract:sda-execution-plan-realization-request.v1
  @event:realize-sda-execution-plan-mechanics
  @event-authority:realize-sda-execution-plan-mechanics.v1
  @outcome:sda-execution-plan-realization
  @outcome-contract:sda-execution-plan-realization.v1
  Scenario: Realize the mechanics required by an execution plan
    Given an admitted execution plan and target-language projection profile
    When the required execution mechanics are realized
    Then one authority-derived execution-plan realization is available
```

That is the **root capability**.

Everything we're taking out of Node becomes a scenario underneath it.

---

## Scenario family A — Semantic data mechanics

These scenarios operate on data without introducing external effects.

### Admit contract value

```gherkin
@scenario:admit-contract-value
@input:contract-admission-request
@input-contract:contract-admission-request.v1
@event:admit-contract-value
@event-authority:admit-contract-value.v1
@outcome:contract-admission-disposition
@outcome-contract:contract-admission-disposition.v1
Scenario: Admit a value against its declared contract
  Given a candidate value and admitted contract authority
  When contract admission is evaluated
  Then one contract admission disposition is established
```

### Execute authority transformation

```gherkin
@scenario:execute-authority-transformation
@input:authority-transformation-request
@input-contract:authority-transformation-request.v1
@event:execute-authority-transformation
@event-authority:execute-authority-transformation.v1
@outcome:authority-transformation-result
@outcome-contract:authority-transformation-result.v1
Scenario: Execute an authority-driven transformation
  Given admitted input and semantic transformation authority
  When the declared transformation is executed
  Then one transformed value satisfying the declared outcome contract is available
```

### Evaluate bounded schema

```gherkin
@scenario:evaluate-bounded-schema
@input:bounded-schema-evaluation-request
@input-contract:bounded-schema-evaluation-request.v1
@event:evaluate-bounded-schema
@event-authority:evaluate-bounded-schema.v1
@outcome:bounded-schema-evaluation
@outcome-contract:bounded-schema-evaluation.v1
Scenario: Evaluate a bounded schema
  Given a candidate value and an admitted bounded schema
  When bounded schema evaluation is performed
  Then one deterministic schema-match disposition is established
```

And **this** is where `valueAt`, `bindValueAt`, `map`, `filter`, `let`, `sha256`, `json-stringify`, etc. live conceptually.

They are **operations used inside these scenarios**, not scenarios themselves.

So:

```text
Capability
  ↓
Scenario
  ↓
Execution Authority
  ↓
Operations

map
filter
path
bind-path
sha256
...
```

No explosion into fifty tiny capabilities.

---

# Scenario family B — Governed physical effects

These scenarios establish effects outside the current semantic value.

### Materialize governed artifact

```gherkin
@scenario:materialize-governed-artifact
@input:governed-artifact-materialization-request
@input-contract:governed-artifact-materialization-request.v1
@event:materialize-governed-artifact
@event-authority:materialize-governed-artifact.v1
@outcome:governed-artifact-reference
@outcome-contract:governed-artifact-reference.v1
Scenario: Materialize a governed artifact
  Given admitted artifact content and bounded destination authority
  When the governed artifact is materialized
  Then one content-addressed artifact reference is available
```

### Observe governed repository

```gherkin
@scenario:observe-governed-repository
@input:bounded-governed-repository-observation-context
@input-contract:bounded-governed-repository-observation-context.v1
@event:observe-governed-repository
@event-authority:observe-governed-repository.v1
@outcome:governed-repository-observation
@outcome-contract:governed-repository-observation.v1
Scenario: Observe declared governed repository resources
  Given an admitted repository root and declared resource identities
  When the governed repository is observed
  Then one bounded attributable repository observation is available
```

### Observe external representation

```gherkin
@scenario:observe-external-representation
@input:external-representation-observation-request
@input-contract:external-representation-observation-request.v1
@event:observe-external-representation
@event-authority:observe-external-representation.v1
@outcome:external-representation-observation
@outcome-contract:external-representation-observation.v1
Scenario: Observe an admitted external representation
  Given an admitted external reference and source authority
  When the external representation is observed
  Then one attributable external representation observation is available
```

### Bind external credential reference

```gherkin
@scenario:bind-external-credential-reference
@input:bind-external-credential-reference-input
@input-contract:bind-external-credential-reference-input.v1
@event:bind-external-credential-reference
@event-authority:bind-external-credential-reference.v1
@outcome:external-credential-binding-evidence
@outcome-contract:external-credential-binding-evidence.v1
Scenario: Bind an authorized external credential reference
  Given credential authority and an authorized invocation identity
  When the external credential reference is bound
  Then one opaque bounded credential binding is available
```

### Execute governed HTTP exchange

```gherkin
@scenario:execute-governed-http-exchange
@input:governed-http-exchange-request
@input-contract:governed-http-exchange-request.v1
@event:execute-governed-http-exchange
@event-authority:execute-governed-http-exchange.v1
@outcome:governed-http-exchange-evidence
@outcome-contract:governed-http-exchange-evidence.v1
Scenario: Execute a governed HTTP exchange
  Given admitted endpoint authority and an authorized credential binding
  When the governed HTTP exchange is executed
  Then one bounded attributable HTTP exchange testimony is available
```

### Invoke governed model

```gherkin
@scenario:invoke-governed-model
@input:governed-model-invocation-request
@input-contract:governed-model-invocation-request.v1
@event:invoke-governed-model
@event-authority:invoke-governed-model.v1
@outcome:governed-model-response-evidence
@outcome-contract:governed-model-response-evidence.v1
Scenario: Invoke a governed model provider
  Given an admitted model request and provider authority
  When the governed model is invoked
  Then one attributable model-response testimony is available
```

Those all belong together because they're different **execution-plan effects**.

---

# Scenario family C — Capability composition

These are also part of realization.

### Invoke projected capability

```gherkin
@scenario:invoke-projected-capability
@input:projected-capability-invocation-request
@input-contract:projected-capability-invocation-request.v1
@event:invoke-projected-capability
@event-authority:invoke-projected-capability.v1
@outcome:projected-capability-invocation-result
@outcome-contract:projected-capability-invocation-result.v1
Scenario: Invoke an admitted projected capability
  Given a lineage-bound projected capability request
  When the projected capability is invoked
  Then one lineage-preserving nested capability result is available
```

### Execute governed capability sequence

```gherkin
@scenario:execute-governed-capability-sequence
@input:governed-capability-sequence-request
@input-contract:governed-capability-sequence-request.v1
@event:execute-governed-capability-sequence
@event-authority:execute-governed-capability-sequence.v1
@outcome:governed-capability-sequence-result
@outcome-contract:governed-capability-sequence-result.v1
Scenario: Execute an authority-ordered capability sequence
  Given admitted capability transactions and continuation authority
  When the governed sequence is executed
  Then one lineage-preserving sequence result is available
```

The JavaScript `for` loop in the present implementation is just the Node projection of this semantic responsibility. 

---

# Scenario family D — Platform/tooling effects

I would **still keep these in the same capability**, because they're just more execution-plan mechanics.

```text
resolve-canonical-capability-feature
shape-file-system-batch
transact-governed-tooling-binding
execute-governed-tooling-migration-operation
```

They are not separate product domains.

They're platform mechanics used by SDA's own tooling.

So, for example:

```gherkin
@scenario:resolve-canonical-capability-feature
@input:capability-feature-authoring-request
@input-contract:capability-feature-authoring-request.v1
@event:resolve-canonical-capability-feature
@event-authority:resolve-canonical-capability-feature.v1
@outcome:canonical-capability-feature
@outcome-contract:canonical-capability-feature.v1
Scenario: Resolve a canonical capability feature
  Given a governed capability feature reference
  When the canonical capability feature is resolved
  Then one bounded canonical feature representation is available
```

And:

```gherkin
@scenario:transact-governed-tooling-binding
@input:governed-tooling-binding-transaction-request
@input-contract:governed-tooling-binding-transaction-request.v1
@event:transact-governed-tooling-binding
@event-authority:transact-governed-tooling-binding.v1
@outcome:governed-tooling-binding-transaction-evidence
@outcome-contract:governed-tooling-binding-transaction-evidence.v1
Scenario: Transact a governed tooling binding
  Given an admitted provider-binding change request
  When the governed binding transaction is executed
  Then one retained-or-restored transaction disposition is established
```

---

# And `project-language-mechanic-registry` belongs here too

I would not make registry projection a standalone capability.

It's one scenario establishing the **language realization** of the overall capability:

```gherkin
@scenario:project-language-mechanic-registry
@input:language-mechanic-registry-projection-request
@input-contract:language-mechanic-registry-projection-request.v1
@event:project-language-mechanic-registry
@event-authority:project-language-mechanic-registry.v1
@outcome:projected-language-mechanic-registry
@outcome-contract:projected-language-mechanic-registry.v1
Scenario: Project a target-language mechanic registry
  Given admitted mechanic authority and a target-language profile
  When the mechanic registry is projected
  Then one authority-derived target-language registry is available
```

That directly replaces the handwritten `createNodeMechanicRegistry()` mapping currently living in the file. 

---

# 2. Capability: Verify SDA Execution-Plan Realization

**This should be separate.**

Why?

Because it has a different responsibility:

```text
REALIZE
=
make the required effect happen

VERIFY
=
determine whether the realization
actually conformed to authority
```

That's an important boundary.

Provider and verifier should not become the same responsibility.

Root capability:

```gherkin
@capability:verify-sda-execution-plan-realization
@root-scenario:verify-sda-execution-plan-realization
@authoring-profile:sda-platform-capability.v1
Feature: Verify SDA execution-plan realization

  As the SDA conformance system
  I want observed execution compared with its canonical execution plan
  So that language realization can be admitted only when semantic execution ties out

  @scenario:verify-sda-execution-plan-realization
  @input:execution-plan-realization-verification-request
  @input-contract:execution-plan-realization-verification-request.v1
  @event:verify-sda-execution-plan-realization
  @event-authority:verify-sda-execution-plan-realization.v1
  @outcome:execution-plan-realization-conformance
  @outcome-contract:execution-plan-realization-conformance.v1
  Scenario: Verify an execution-plan realization
    Given canonical execution expectations and observed execution testimony
    When execution-plan realization is verified
    Then one attributable realization-conformance disposition is established
```

Then supporting scenarios:

### Verify expected execution trace

```gherkin
@scenario:verify-expected-execution-trace
@input:expected-and-observed-execution
@input-contract:expected-and-observed-execution.v1
@event:verify-expected-execution-trace
@event-authority:verify-expected-execution-trace.v1
@outcome:execution-trace-conformance
@outcome-contract:execution-trace-conformance.v1
Scenario: Verify expected execution trace
  Given expected semantic telemetry and observed execution testimony
  When execution trace conformance is evaluated
  Then one execution-trace conformance disposition is established
```

### Verify artifact materialization

```gherkin
@scenario:verify-artifact-materialization
@input:artifact-materialization-verification-request
@input-contract:artifact-materialization-verification-request.v1
@event:verify-artifact-materialization
@event-authority:verify-artifact-materialization.v1
@outcome:artifact-materialization-conformance
@outcome-contract:artifact-materialization-conformance.v1
Scenario: Verify artifact materialization
  Given observed execution and required artifact references
  When artifact materialization is verified
  Then one artifact-materialization conformance disposition is established
```

### Verify projected origin

```gherkin
@scenario:verify-projected-executable-origin
@input:projected-executable-origin-verification-request
@input-contract:projected-executable-origin-verification-request.v1
@event:verify-projected-executable-origin
@event-authority:verify-projected-executable-origin.v1
@outcome:projected-executable-origin-conformance
@outcome-contract:projected-executable-origin-conformance.v1
Scenario: Verify projected executable origin
  Given executable-origin testimony and required projection policy
  When executable origin is verified
  Then one projected-origin conformance disposition is established
```

---

# And add the scenario that would have caught this Node file

This one matters a lot.

### Verify language mechanic parity

```gherkin
@scenario:verify-language-mechanic-parity
@input:language-mechanic-parity-verification-request
@input-contract:language-mechanic-parity-verification-request.v1
@event:verify-language-mechanic-parity
@event-authority:verify-language-mechanic-parity.v1
@outcome:language-mechanic-parity-conformance
@outcome-contract:language-mechanic-parity-conformance.v1
Scenario: Verify execution-mechanic parity across admitted languages
  Given canonical mechanic authority and the required language projections
  When language mechanic parity is evaluated
  Then one cross-language mechanic-parity disposition is established
```

The query behind that is basically:

```text
Canonical required mechanics
        MINUS
Node projected mechanics
        = ∅

Canonical required mechanics
        MINUS
C# projected mechanics
        = ∅

Canonical required mechanics
        MINUS
Python projected mechanics
        = ∅

Canonical required mechanics
        MINUS
Java projected mechanics
        = ∅

Canonical required mechanics
        MINUS
Go projected mechanics
        = ∅
```

And:

```text
Node-only universal mechanics = ∅
C#-only universal mechanics   = ∅
Python-only universal mechanics = ∅
...
```

**This is the scenario that prevents `node-native-mechanic-providers.mjs` from happening again.**

---

# This gives us a much more coherent topology

```text
CAPABILITY
REALIZE SDA EXECUTION-PLAN MECHANICS
│
├── Semantic mechanics
│   ├── admit contract value
│   ├── execute authority transformation
│   └── evaluate bounded schema
│
├── Governed effects
│   ├── materialize artifact
│   ├── observe repository
│   ├── observe external representation
│   ├── bind credential
│   ├── execute HTTP
│   ├── invoke model
│   ├── shape filesystem
│   └── observe target execution
│
├── Composition
│   ├── invoke projected capability
│   └── execute capability sequence
│
├── SDA tooling
│   ├── resolve canonical feature
│   ├── transact tooling binding
│   └── execute tooling migration
│
└── Projection
    └── project language mechanic registry


CAPABILITY
VERIFY SDA EXECUTION-PLAN REALIZATION
│
├── verify execution trace
├── verify artifact materialization
├── verify projected origin
├── verify mechanic resolution
├── verify language mechanic parity
└── verify canonical outcome parity
```

**That feels like the right grain.**

And it fits your architecture better than either extreme:

```text
BAD EXTREME #1

20 unrelated capabilities
for every little function
```

or:

```text
BAD EXTREME #2

one giant Node runtime
that knows everything
```

The middle is:

> **One capability owns the coherent responsibility of realizing execution-plan mechanics. One capability independently owns proving that the realization conformed. Atomic scenarios describe the individual obligations beneath those capabilities.**

That gives you cohesion **and** keeps the scenarios narrow.

And most importantly, the same two capability authorities can project downward to:

```text
Node
C#
Python
Java
Go
```

instead of having five different languages independently rediscover the platform.
