## What the sub-agent was trying to build

It had converged on a **database-native model-placement change surface**: three SQL writers plus a rollback proof.

The intended files were:

```text
sql/migrations/
├── install-model-placement-writers.sql
├── install-model-placement-writers.commit.sql
└── validate-model-placement-writers.sql
```

And the three procedures were supposed to be:

```text
model.install_model_placement_change
model.replace_port_configuration
model.retire_model_placement
```

The first procedure was intended to provide a common model/provider-placement writer for three mechanisms:

```text
A → generic LLM connector
    sda-generic-llm-connector-port.v1

B → existing provider-binding change
    DELEGATE to model.install_provider_binding_change

C → projected capability invocation
    sda-projected-capability-invocation-port.v2

D → authority transformation
    sda-authority-transformation-port.v1
```

So conceptually:

```text
          MODEL PLACEMENT CHANGE
                   │
                   ▼
       install_model_placement_change
                   │
        ┌──────────┼───────────┬──────────┐
        ▼          ▼           ▼          ▼
        A          B           C          D
      Model     Provider    Nested      Semantic
      LLM       binding     capability  transform
        │          │           │          │
        └──────────┴───────────┴──────────┘
                   ▼
              PORT AUTHORITY
                   ▼
             EXECUTION GRAPH
```

That part is actually pretty sensible.

---

# What each writer was supposed to do

### 1. `install_model_placement_change`

Given a `model-placement.v1` carrier, it planned to:

```text
validate carrier
    ↓
resolve current estate
    ↓
resolve mechanism A / C / D
    ↓
validate mechanism-specific configuration
    ↓
construct PORT semantic definition
    ↓
compute canonical digest
    ↓
detect replay / revision
    ↓
model.put_semantic_definition
    ↓
create port_version
    ↓
append operation to execution authority
    ↓
create operation_port_invocation
or operation_scenario_invocation
    ↓
re-mint execution authority
    ↓
point scenario_event at new authority version
```

It wanted **byte-equal replay → `already_installed`**, while a conflicting selected port would fail with:

```text
MODEL_PLACEMENT_REVISION_REFUSED
```

It also deliberately decided **not to recreate mechanism B**, because provider-binding change already existed. It would delegate B to `model.install_provider_binding_change`.

That's a good instinct: reuse the admitted writer instead of inventing another semantic path.

---

### 2. `replace_port_configuration`

This was intended to mutate a model/provider placement without creating an entirely new port identity.

Conceptually:

```text
CURRENT PORT
    ↓
read selected canonical envelope
    ↓
replace configuration
    ↓
canonicalize / digest
    ↓
same digest?
   /     \
 yes      no
 │         │
already    mint new
installed  definition/version
           │
           ▼
      repin references
```

It explicitly wanted things like:

* model/version changes,
* binding digest changes,
* credential reference/rule changes,
* endpoint authority changes,

to become **configuration changes against the same port identity** rather than ad hoc SQL edits.

That is exactly the kind of model-provider lifecycle operation we'd eventually want for evaluations.

---

### 3. `retire_model_placement`

The intent was:

```text
PORT
 │
 ├─ verify not still required
 │
 ├─ clear provider association
 │
 ├─ clear execution linkage
 │
 ├─ remove estate selection
 │
 └─ publish retirement receipt
```

With idempotency:

```text
same retirement + same reason
→ already_retired

same retirement + different reason
→ MODEL_PLACEMENT_RETIREMENT_REVISION_REFUSED
```

And a guard like:

```text
PORT_STILL_REFERENCED_BY_SELECTED_ROUTE
```

Again, the *idea* is right: model placement needs lifecycle, not just creation.

---

# The validation it was designing

This part was actually thoughtful.

It wanted the writer procedures installed, then a separate migration to create an entirely temporary:

```text
model-placement-sandbox
```

inside:

```sql
BEGIN TRANSACTION
...
ROLLBACK TRANSACTION
```

Then:

```text
sandbox capability
      │
      ├── install A placement
      ├── install C placement
      ├── install D placement
      │
      ├── replay A
      │      → already_installed
      │
      ├── replace C configuration
      ├── replay replacement
      │      → already_installed
      │
      ├── retire D
      ├── replay retirement
      │      → already_retired
      │
      └── inspection queries
```

Then prove:

```text
✓ PORT definitions exist
✓ port versions exist
✓ execution operations exist
✓ invocation links exist
✓ replacement repinned the model placement
✓ retirement removed selection
✓ retirement receipt exists
✓ mechanism B delegates
✓ credential/endpoint authority remains JSON
✓ named refusal codes are present

ROLLBACK
```

That is basically the right acceptance-test shape.

---

# But there are several places where I would stop the old agent and correct it

## 1. **Its retirement logic was about to corrupt the authority/derived-state boundary**

This is the biggest problem I found.

It eventually proposed directly deleting:

```text
operation_port_invocation
operation_scenario_invocation
execution_operation
estate_definition
```

while acknowledging that the canonical execution-authority JSON could **still contain the retired operation**.

It literally reasoned:

> the authority definition still names the op; runtime fails closed. Fine.

**No. Not fine.**

That violates the architecture we've worked so hard to establish.

You can't have:

```text
CANONICAL EXECUTION AUTHORITY

operations:
  A
  C
  D     ← still says D exists
```

while normalized execution state says:

```text
execution_operation

A
C
        ← D manually deleted
```

The database projection would now disagree with the authority that supposedly generated it.

Retirement should instead be:

```text
Current Execution Authority
        ↓
semantic mutation:
remove placement operation D
        ↓
NEW EXECUTION AUTHORITY DEFINITION
        ↓
project normalized operation/link rows
        ↓
scenario_event selects new version
        ↓
old authority remains immutable history
```

**Never repair canonical meaning by surgically deleting its projection.**

---

## 2. Its replacement logic was going to rewrite history

It copied a precedent that did roughly:

```sql
UPDATE operation_port_invocation
SET port_version_pk = @new
WHERE port_version_pk IN (
    every version belonging to this port
)
```

The agent even noticed this meant:

> updates ALL invocations of any version, not just the previous one.

That should have been a red flag.

If historical execution-authority versions were pinned to:

```text
Port Version 17
```

and I replace the current model with:

```text
Port Version 18
```

we should **not retroactively make old authority versions claim they referenced 18**.

Otherwise:

```text
what was declared then
```

changes because:

```text
what is declared now
```

changed.

That's poison for lineage.

The rule should be much closer to:

```text
OLD AUTHORITY VERSION
   → remains pinned to old port realization

NEW AUTHORITY VERSION
   → pins new port realization
```

Exactly the same immutability principle as Git commits.

---

## 3. It hard-coded the Node model provider

For mechanism A it proposed checking specifically for:

```text
ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector
```

That's a major architectural smell given what we're doing now.

The model placement authority should say something like:

```text
requires:
  sda-generic-llm-connector-port.v1
```

Then provider resolution decides whether the active realization is:

```text
C#
Node
Python
Java
Go
OpenAI
Gemini
Claude
local model
...
```

The SQL authoring writer should **not make Node the semantic proof that mechanism A exists**.

Especially now that we're explicitly thinking about running model evaluations across multiple model providers.

---

# 4. It hand-waved a dangerous transaction assumption

This one deserves attention.

The agent correctly noticed that the SQL migration runner appears to split on:

```text
GO
```

and creates independent requests from a connection pool.

It then realized:

> a transaction opened before `GO` may not necessarily execute subsequent batches on the same SQL connection.

Correct.

And then essentially said:

> existing migrations seem to rely on it, so it's probably fine.

😂

No.

For a migration whose entire safety claim is:

> **this is a dry run because it rolls back**

we need deterministic proof that all batches share the transaction/session.

Otherwise:

```text
BEGIN TRANSACTION
       │
       ├─ connection A
       │
GO
       │
CREATE PROCEDURE
       │
       └─ connection B
```

can turn your alleged dry-run into persistent DDL.

That must be tested or the runner changed to execute through one explicit transaction-owned connection.

---

# 5. It was validating implementation shape more than execution truth

The sandbox `C` placement used fabricated document strings like:

```text
bindingDocument
executionPlanDocument
fixturesDocument
mechanicalSterilityDocument
```

just sufficient to satisfy what the writer checked.

That's useful for a writer unit test.

It is **not proof that mechanism C actually executes**.

So I'd divide its proof into two levels:

```text
WRITER CONFORMANCE

carrier
→ canonical rows
→ exact expected authority
→ rollback

          +

EXECUTION CONFORMANCE

real declared placement
→ installed kernel
→ actual provider/model executes
→ actual testimony
```

The sub-agent was mixing those slightly.

---

# Why this is suddenly much more relevant to what we just discovered

Here's the interesting part.

This model-placement work and the **alignment-eval flywheel** actually belong together.

The old agent was building:

```text
HOW DO I INSTALL /
REPLACE /
RETIRE A MODEL PLACEMENT?
```

We just discovered the higher-order problem:

```text
HOW DO I DECIDE
WHICH MODEL BELONGS WHERE?
```

Put them together:

```text
                MODEL EVALUATION

                      │
                      ▼

        capability-candidate authoring trials

        OpenAI       Gemini       Claude
           │            │            │
           ▼            ▼            ▼
        alignment    alignment    alignment
        evidence     evidence     evidence

                      │
                      ▼

             Model Disposition

                      │
                      ▼

        Governance Requirement Profile

                      │
                      ▼

            Provider Fitness Resolution

                      │
                      ▼

             MODEL PLACEMENT CHANGE

          ┌───────────┼──────────────┐
          ▼           ▼              ▼
       INSTALL      REPLACE        RETIRE
          │           │              │
          └───────────┼──────────────┘
                      ▼

             DECLARED ESTATE STATE
```

**Now the SQL writers have a reason to exist.**

They're not just CRUD for model ports.

They're potentially the **deterministic actuation layer beneath the evaluation system**.

For example:

```text
Evaluation evidence:

Gemini
  authoring alignment       HIGH
  novelty value             HIGH
  unnecessary identity      MEDIUM
  proof discipline          HIGH

OpenAI
  authoring alignment       VERY HIGH
  reuse discipline          VERY HIGH
  proof discipline          VERY HIGH

Claude
  adversarial discovery     VERY HIGH
  topology novelty          HIGH
  convergence distance      MEDIUM
```

Then SideFX could resolve:

```text
routine candidate authoring
→ OpenAI placement

architecture adversary
→ Claude placement

creative exploratory authoring
→ Gemini placement
```

And the deterministic lower layer performs:

```text
replace_port_configuration(...)
```

or whatever the *corrected* placement-change capability becomes.

---

## So the old agent wasn't off in the weeds

It was actually working on a **necessary bottom half** of what we just discovered.

I'd reconstruct the work like this:

```text
                     ALIGNMENT FLYWHEEL

 HUMAN INTENT
      ↓
 Candidate Authoring
      ↓
 Model Evaluation
      ↓
 Alignment Evidence
      ↓
 Model Disposition
      ↓
 Governance Requirement
      ↓
 Provider Fitness
      ↓
 MODEL PLACEMENT AUTHORITY       ← decision
      ↓
 Model Placement Change          ← capability
      ↓
 Database Writer / Resolver      ← what the dead agent was building
      ↓
 Port / Provider Binding
      ↓
 Installed Kernel
      ↓
 Next Authoring Run
      └───────────────────────────────↺
```

And I think that gives us the right recovery move:

**preserve its research on the A/B/C/D placement mechanisms and the three lifecycle operations, but redesign the writer so it never mutates history or lets normalized rows disagree with canonical authority.**

The sub-agent had found the right *capability*. It just hadn't finished protecting the architecture from its implementation. 
