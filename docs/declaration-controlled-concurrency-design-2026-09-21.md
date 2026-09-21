# Declaration-controlled concurrent dispatch across five languages

**Status:** Research and proposed design; no concurrent-dispatch implementation or estate migration is claimed by this document.

**Date:** 2026-09-21. **Source baseline:** SDA `0c25948`.

**Targets:** C#, Node, Python, Java, and Go. C++ is outside this delivery scope.

## Recommendation

Expose a versioned **dispatch authority on a declared broadcast group**. The consumer database chooses whether its independent branches execute serially or concurrently, their bounds, and their failure policy. Existing graph edges continue to determine dependencies; declared joins determine how results converge. Shared SEJ resolves the policy. Each language supplies the generic machinery to start, observe, cancel, and settle physical work.

Start with **bounded concurrent broadcast, an `all-required` join, and collection of branch outcomes**, implemented and proved in all five targets. Preserve current graph-v1 execution unchanged. Add racing joins and sibling cancellation only through separately admitted profiles with their own cases; an unsupported profile must refuse before effects.

This needs one deliberate extension of the generic kernel floor. After that extension is installed, changing an admitted capability from serial to concurrent, changing providers, or changing supported policy values should require only consumer database updates. A database flag cannot supply a missing native execution mechanism.

The first proof is one graph invocation in which both independent providers start before either is released by a test barrier. Running two CLI processes is a different proof.

### Review incorporation: 2026-09-21

The supplied review approved the architecture with contract clarifications. This revision incorporates all five requested tightenings and the additional canonicalization requirement. They are **specified below; executable authority, corpus proof, and native implementation remain pending**.

| Review point | Contract location | Required proof before release |
| --- | --- | --- |
| Global ready arbitration | Section 3, invocation-wide ready ordering | The same ready facts choose the same operation across nested scopes and all five targets. |
| Atomic host capacity lease | Section 3, host reservation lifecycle | Competing invocations cannot oversubscribe capacity or start using a stale grant. |
| `all-required` means settlements | Section 6, normative join rule | A failed or cancelled branch fills its terminal settlement slot without being treated as success. |
| Concrete effect concurrency contract | Section 3, admitted effect profiles | Missing profiles, unsafe sharing, resource conflicts, and unsupported settlement modes refuse before effects. |
| Unknown settlement and command liveness | Section 4, cancellation and settlement | A terminal command with unresolved work has acknowledged supervisor ownership and retained capacity charges. |
| Shared causal canonicalization | Section 7, canonical partial-order algorithm | Independent completion permutations normalize identically; different winners and effects remain distinct. |

## 1. What exists today

The [single-geometry plan](single-geometry-execution-graph-implementation-plan.md#fan-out) already describes independent broadcast legs. Its scheduler law allows generic concurrency mechanics and requires all required branches to be accounted for before termination. The [accepted topology ADR](adr-single-geometry-execution-graph.md) keeps executable topology in authority rather than provider code.

The implementation has declared broadcast and join topology, but dispatch inside one invocation is serial:

| Target | Inspected execution path at the source baseline | Consequence |
| --- | --- | --- |
| C# | [Scheduler](../languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphScheduler.cs): queue loop at 163, `await ExecuteCellAsync` at 251, `await provider` at 483 | An asynchronous provider can release its thread while waiting, but the scheduler waits for that cell before dispatching the next token. |
| Node | [Scheduler](../languages/typescript/runtimes/node/semantic-execution-graph/scheduler.js): `queue.shift` at 172, `await this.executeCell` at 240, `await provider` at 389 | Promise-based provider execution is awaited inside the serial queue loop. |
| Python | [Scheduler](../languages/python/src/scenario_kernel/platform/execution_graph.py): `queue.pop(0)` at 257, `_execute_cell` at 346, direct provider call at 534 | The execution entry and provider interface are synchronous. |
| Java | [Scheduler](../languages/java/src/main/java/scenario/kernel/platform/SemanticExecutionGraphScheduler.java): `removeFirst` at 284, `executeCell` at 363, `provider.execute` at 625 | A provider returns its outcome before the next token is dispatched. |
| Go | [Scheduler](../languages/go/platform/execution_graph.go): queue loop at 247, `executeCell` at 341, provider call at 597 | The provider is called directly; this loop does not launch independent provider goroutines. |

The closed [graph-v1 schema](../kernel/schemas/semantic-execution-graph.schema.json) has group policies such as `all`, `all-required`, and `first-admitted`. It has no dispatch mode or concurrent capacity declaration. The [transition-v2 schema](../kernel/schemas/scenario-transition.v2.schema.json) likewise declares topology kinds, not concurrent dispatch. The existing [language conformance manifest](../conformance/execution-graph/language-graph-v1-conformance.json) is not evidence of temporal overlap.

These findings concern scheduling within a graph invocation. They do not say that hosts cannot serve separate invocations concurrently or that external providers cannot do background work.

## 2. Vocabulary and authority boundary

| Concept | Meaning in this proposal |
| --- | --- |
| Asynchronous native operation | The calling runtime can do other work while an operation is pending. This alone does not start a sibling branch. |
| Concurrent branch dispatch | More than one independent branch may be active within one graph invocation. A pending branch does not prevent another eligible branch from starting. |
| Parallel computation | CPU work runs simultaneously on different workers. This is not required to overlap independent network requests. |
| Join | A declared rule for admitting a continuation from named branch outcomes. It is separate from dispatch capacity. |
| Detached work | Work outlives the owning command. This requires durable job ownership and is outside the first profile. |
| Streaming/subscription | Messages can be delivered before the whole capability finishes. This requires an admitted transport and listener, separately from concurrent dispatch. |

Use `serial` and `concurrent` as graph policy values rather than a per-provider `async: true` flag. The same provider implementation should serve either mode.

```text
 CONSUMER DATABASE                         STABLE KERNEL CONTRACT
 graph + provider bindings                 shared SEJ policy resolver
 dispatch / join / failure policy -------> admit and reduce scheduling facts
              |                                        |
              |                          start / cancel / route / publish
              |                                        |
              +------ pinned authority ----------------+
                                                       v
                             C#    Node    Python    Java    Go
                             native tasks, clocks, I/O, completion queues
                                                       |
                                   facts and testimony back to SEJ
```

The estate owns provider identities, endpoints, credentials references, domain outcomes, dependency edges, branch independence, and chosen policy values. The kernel owns the generic vocabulary and its resolution law. Host deployment limits describe available resources; they do not choose a capability's policy. No capability-name branch, provider-name exception, new concurrency environment variable, or language-specific policy table belongs in the implementation.

SEJ selects and reduces decisions. Native code performs actual I/O and scheduling. This follows the [SEJ migration plan](semantic-executable-json-migration-plan-2026-09-19.md): repeated policy and diagnostics belong in one shared authority, while runtime effects remain native.

## 3. Proposed declaration contract

### Version and compatibility

Recommend a graph-v2 contract and a corresponding versioned plan carrier, provisionally plan v4. The graph-v1 schema is closed, so adding an ignored property to an existing v1 document is not an extension strategy. Schema, compiler, loader, testimony contract, feature admission, and cross-apply validation must move together.

Graph v1 retains its existing token ordering and digest behavior. In the new contract, every broadcast group has an explicit dispatch reference. Unknown versions, missing references, unsupported policy values, and unsupported execution features refuse before a provider starts. Changing only `graphVersion` on a v1 document is insufficient.

The following is a **proposed graph fragment**, not an executable plan and not valid against the current schema. Remaining cells, edges, contracts, provenance, and compiler-computed digests are omitted. IDs describe generic branches; a consumer supplies its own IDs and bindings.

```json
{
  "graphType": "sda-semantic-execution-graph.v2",
  "requiredExecutionFeatures": ["declared-concurrent-dispatch.v1"],
  "readyArbitration": "causal-activation-order.v1",
  "executionBudget": {
    "maximumInFlightEffects": 2,
    "maximumPendingActivations": 64,
    "maximumRetainedCompletionBytes": 1048576,
    "maximumBufferedObservationEvents": 256,
    "deadlineMs": 10000,
    "cancellationGraceMs": 1000
  },
  "dispatchAuthorities": [
    {
      "dispatchAuthorityId": "dispatch-pair.v1",
      "mode": "concurrent",
      "maximumActiveBranches": 2,
      "readyOrder": "declared-edge-order",
      "branchFailure": "collect",
      "ownership": "join-before-return"
    }
  ],
  "edgeGroups": [
    {
      "groupId": "dispatch-pair",
      "kind": "broadcast",
      "policy": "all",
      "edgeIds": ["enter-a", "enter-p"],
      "dispatchAuthorityId": "dispatch-pair.v1",
      "completionJoinGroupId": "collect-pair"
    },
    {
      "groupId": "collect-pair",
      "kind": "join",
      "policy": "all-required",
      "edgeIds": ["settle-a", "settle-p"],
      "joinCellId": "admit-pair-outcome",
      "requiredSlotIds": ["a", "p"]
    }
  ]
}
```

The numbers are illustrative estate choices, not recommended platform defaults. The compiled graph digest binds the policy, bounds, source authority, branch order, and group references; the invocation also pins the SEJ bundle and provider realization overlay.

### Exact meaning of the first profile

| Field or rule | Required semantics |
| --- | --- |
| `mode: serial` | Admit one branch at a time within this group activation; settle it before starting the next declared leg. Require `maximumActiveBranches: 1`. This new explicit branch ordering does not redefine graph-v1's existing token loop. |
| `mode: concurrent` | Activate eligible legs without awaiting another leg's outcome, up to the declared branch bound. Require capacity of at least two for a multi-leg group. This permits overlap; it does not promise simultaneous CPU execution. |
| `maximumActiveBranches` | Count admitted, unfinished branch scopes, including branches awaiting their effects. Queued legs do not count. Release a slot only when that branch has settled. |
| `maximumInFlightEffects` | A separate invocation-wide bound on started, unsettled physical operations. Nested groups share it. A composite parent awaiting child cells does not consume a physical-operation permit. |
| `readyOrder` | Use declared `edgeIds` order for equally eligible legs within a group. Invocation-wide `readyArbitration` incorporates that branch ordinal when scopes compete for effect capacity. |
| `completionJoinGroupId` | Defines the convergence boundary for this broadcast activation. Admission proves each leg reaches a declared settlement route and the matching join scope. |
| `branchFailure: collect` | A failed branch does not cancel independent siblings. Declared failure/cancellation routes produce branch settlements; the join's input contract and outcome authority determine the capability result. |
| `ownership: join-before-return` | Normal return requires owned work to settle. An exceptional `SETTLEMENT_UNKNOWN` return requires acknowledged transfer to an admitted supervisor; unknown work never becomes a successful join contribution. |
| Deadline | Starts when the invocation enters admission, before capacity acquisition; includes lease, ready-queue, and resource waits. Expiry stops new starts and requests cancellation. An inherited earlier deadline wins. |
| Pending/completion/observation bounds | Cover queued activations, retained completion payloads, and buffered observation events separately. Overflow follows the admitted backpressure or resource-failure law; never silently drop testimony or create an unbounded queue. |

Capacity is an admitted maximum, not a promise that an external service will respond concurrently. The host must prove support and reserve the required capacity before effects; a host unable to supply the declared profile must hold/refuse rather than quietly run it serially. Temporary resource waiting is observable and charged to the deadline. Per-resource serialization may still be necessary for resources that cannot safely overlap.

For the initial concurrent exchange profile, admission requires both a branch capacity and an invocation effect capacity of at least two, with compatible independent effect bindings. Otherwise the declaration could say concurrent while its own resource budget forced serial execution. All numeric bounds must be positive, internally consistent, and within admitted host ceilings; the host does not silently clamp them.

A branch settles when its own work has settled and its declared contribution reaches the convergence boundary, or its declared terminal failure/cancellation route accounts for it. It does not wait for the common join to execute before releasing its branch slot. Otherwise a serial group, or a group wider than its capacity, could deadlock before starting its remaining legs.

### Invocation-wide ready ordering

`readyArbitration: causal-activation-order.v1` applies to **all** eligible physical operations in an invocation, including operations in different nested scopes. `plan-dispatch` filters by dependencies, branch admission, resource compatibility, cancellation, and lease availability, then selects eligible descriptors in increasing canonical key order until the available effect permits are assigned.

The proposed key is `(activationPath, ingressAddress, cellOrdinal, cellOccurrenceOrdinal)`. `activationPath` is the root-to-current-scope list of frames, each containing this fixed tuple:

```text
 (parentIngressAddress, parentCellOrdinal, parentOccurrenceOrdinal,
  broadcastGroupOrdinal, broadcastOccurrenceOrdinal, branchOrdinal,
  recurrenceAuthorityOrdinal, iterationOrdinal)
```

Ordinals are zero-based indexes in pinned canonical graph arrays; `branchOrdinal` is the index in the group's declared `edgeIds`. `ingressAddress` is `[-1, -1]` for root entry, `[0, edgeOrdinal]` for a routed entry, or `[1, joinGroupOrdinal]` for a join. Occurrence counters belong to their causal parent/ingress, never to a host-wide completion counter. This distinguishes different routes into a reused cell. A join restores the enclosing broadcast activation's path, with no winning branch ordinal, and retains its sorted contributing occurrence addresses in the join evidence. Its identity does not depend on the last arriving edge.

Use `-1` for an inapplicable scalar component. Compare integers numerically and tuple/path components recursively left to right, with a shorter equal prefix first. Bounds keep ordinals within the shared exact-integer range. Duplicate full activation keys are an admission/state error, not an invitation to use a native collection's insertion order as a tie-breaker.

The invocation is the outer identity namespace; its random runtime ID is not an ordering input. For a fixed ready snapshot and one permit, a descriptor under the lower causal scope key wins even if its branch ordinal is 3 and the competing scope's branch ordinal is 1. Numeric ordinals 2 and 10 compare numerically. Language map iteration, locale string comparison, callback registration order, and thread IDs cannot decide this.

Each reduction uses an explicit ready snapshot and completion/deadline facts. Identical facts must produce identical decisions. A newly ready operation cannot preempt a start already committed in an earlier reduction, and real completion arrival can legitimately change later snapshots. This rule provides deterministic arbitration of known work, not a universal ordering of unknown future events. Bounded recurrence and deadlines constrain waiting; stronger aging/fairness behavior would need another declared policy and corpus.

### Declared budget and atomic host capacity lease

The declared budget is semantic input. An `InvocationCapacityLease` is a native resource fact proving that capacity has actually been reserved; it is not new authority. Admission must not rely on a sampled `availableCapacity` value.

```text
 validate pinned declaration / start admission deadline
                          |
                          v
        atomic native reservation in one host resource ledger
                          |
                          v
 InvocationCapacityLease: owner + generation + grant + budget digest
                          |
                          v
             SEJ admission of the verified lease fact
                          |
                          v
           effects start against that same live lease
```

For the first profile, reserve the declared `maximumInFlightEffects` in full, with no partial grant or silent clamp. A host of capacity four can grant four slots to A or B, but cannot grant four to both concurrently. The unsuccessful requester stays in an observable, cancellable admission wait until capacity is granted or its deadline expires, with zero started effects. Invalid declarations and unsupported capacity fail without waiting. Partial-acquisition deadlocks are prohibited: a reservation covering multiple resource classes is all-or-nothing.

The host ledger atomically acquires, validates, charges, transfers, and releases leases. Its grant is bound to invocation identity, budget digest, ledger identity, and a fencing generation. Only the host can supply the verified grant fact to SEJ; caller JSON cannot fabricate a lease. A start consumes an unused permit against that live grant. Replayed descriptors, stale generations, and released/transferred grants cannot start new work.

```text
 requested --> active --> draining --> released
                 |           |
                 +-----------+--> ownership transferred to supervisor
                                      (unsettled charges remain)
```

Release unused reservations when admission fails. Release used capacity only after settlement, or atomically transfer its charge with acknowledged ownership; a transfer does not free the underlying resource. Expiry of the command deadline, lease metadata, or a client heartbeat is not evidence that running work stopped. Release is idempotent and an operation cannot be charged or released twice.

The ledger's accounting domain must be explicit. A process-local semaphore enforces only process-local capacity. A machine-wide or deployment-wide claim requires a shared admitted ledger/coordinator across CLI processes. Cross-invocation grant order is an observed host allocation fact; within an invocation, the shared ready-arbitration law controls use of the grant. Native tests must race acquisition and launch, not merely replay two sequential SEJ admission calls.

### Independence is an admission condition

Graph separation alone does not prove effect independence. Admission must establish:

1. Both legs derive from the same admitted broadcast outcome and bind only available input. Neither consumes the other's future result.
2. Their paths remain in distinct branch scopes until the declared convergence boundary. Nested scopes are structured; ambiguous crossing scopes refuse in the first profile.
3. Every physical effect resolves the pinned concurrency contract below; the realization proves safe sharing or supplies the required isolated instance. Mutable context and credential leases are scoped appropriately.
4. Every physical effect declares resource/conflict claims and access modes. Conflicting writes require declared ordering or an admitted serialization mechanism. No last-writer-wins behavior may arise accidentally from a completion race.
5. Success, failure, and cancellation can settle every branch. An `all-required` join cannot wait forever for a success-only edge from an already failed branch.

The first delivery should use independent read/exchange effects. Concurrent writes require stronger conflict and recovery evidence. An independence declaration is an obligation checked against admitted effect profiles, not a way to bypass admission.

### Admitted effect concurrency profile

Require a versioned, digest-bound profile for **every** physical effect in a concurrent scope. Proposed contract fields are:

| Field | Closed meaning for admission |
| --- | --- |
| `concurrencyDisposition` | `SHARED_SAFE`, `ISOLATED_INSTANCE_REQUIRED`, or `SERIAL_ONLY`. The last is ineligible inside the initial concurrent profile; an isolated instance must be allocated and attested before launch when required. |
| `resourceClaims` | A nonempty list of canonical `resourceConflictIdentity` and `accessMode` pairs. Access mode is `READ`, `WRITE`, or `EXCLUSIVE`. A private resource still has an identity bound to its attested isolated instance. |
| `cancellationSupport` | `COOPERATIVE`, `ISOLATION_TERMINATION`, or `NONE`, describing the actual native boundary. It never claims remote rollback. |
| `settlementProfile` | Either `IN_PROCESS_BOUNDED` with an enforced/evidenced maximum local settlement duration, or `SUPERVISED_ISOLATION` with an admitted supervisor binding and bounded ownership-acknowledgement contract. A descriptive promise alone is insufficient evidence. |

Profiles are admitted provider/effect authority with target-specific realization evidence. SEJ resolves resource identities through pinned bindings and input projections; it does not infer independence from provider names or HTTP verbs. Claims must describe the actual shared resource and canonicalize aliases consistently. A caller cannot label a shared resource private or manufacture a fresh conflict identity per branch to evade a conflict.

Two `READ` claims on one identity may overlap only when the concurrency profile also permits it. A `WRITE` or `EXCLUSIVE` claim conflicts with every other claim on that identity; the initial concurrent exchange profile refuses these conflicting combinations. Unknown effects, omitted claims, unresolved aliases, absent isolation evidence, and unproved settlement behavior refuse before effects. Later write/serialization profiles require their own mechanism and cases; these enum values do not admit them by themselves.

Admission reserves or verifies each required instance and ownership mechanism as well as effect capacity. Bindings whose cancellation or settlement requirements cannot be realized on a target keep that target held for the profile. Local settlement can mean a completed/failed/cancelled local operation with explicitly unknown remote effect disposition; do not confuse local resource cleanup with certainty about remote state.

## 4. Shared SEJ and native mechanisms

Propose one pinned shared authority, `graph-dispatch-policy.sej.v1`, using the existing SEJ authority/bundle conventions. The filename and entry points below are proposed; this document does not create an executable authority. The estate supplies data to this resolver rather than authoring five copies of the scheduler policy.

| Proposed SEJ entry | Bounded input | Output consumed by the host |
| --- | --- | --- |
| `admit-dispatch` | Graph scope descriptors, policy, concrete effect profiles/attestations, host features and verified capacity-lease fact | Admitted scope descriptors bound to that lease, or a shared refusal code and evidence; SEJ itself does not acquire a lease |
| `plan-dispatch` | Invocation-wide ready snapshot, canonical activation keys, active counts, live lease permits, cancellation/deadline facts | Globally ordered operation descriptors eligible to start and updated scope bookkeeping |
| `reduce-completion` | One occurrence's admitted completion, current scope/slot state, pinned policy | Updated bounded state, outgoing route intents, settlement, optional cancellation intents |
| `admit-join` | Named slot settlements and declared join authority | Wait, admitted continuation, or declared failure/cancellation outcome |
| `canonicalize-causal-path` | Bounded semantic event records and dependency pairs, pinned graph/policy/SEJ identity | Canonical partial-order document for the existing canonical-JSON and hash mechanisms |

Policy-specific strings, defaults, validation, failure aggregation, join admission, and diagnostic codes live in this shared authority and corpus. Native adapters recognize a small closed mechanism protocol: start an admitted operation, report completion, request cancellation, and emit admitted testimony. They must validate that returned operation references and permits belong to the admitted graph invocation.

Do not add `spawn-thread`, `Promise.all`, arbitrary evaluation, or domain-specific operations to SEJ. Begin with the existing pure profile; the first implementation milestone must prove the reducer's expressibility and cost. Any missing generic primitive needs a separate contract and five-target corpus before use. Existing native topology code must not become a second policy authority: move the overlapping decisions into this shared reducer as the new version is introduced, while retaining explicit v1 compatibility.

Pass compact scheduling facts and bound document references, not repeated copies of provider response bodies. Admission and reduction must not recursively inspect a whole delivery to decide whether one slot is ready. This preserves the document-selection boundary established after the acceptance pilot's `SEJ_LIMIT_EXCEEDED` failure. Apply budgets to selected state, ready batches, and operations; measure reduction cost as the graph grows.

### One owner of state per invocation

```text
                 pinned graph + policy + provider realization
                                      |
                                      v
   completion/deadline/cancel ---> [ coordinator + SEJ reducer ]
          events                     |       |        |
                                     |       |        +--> testimony / observer
                                     |       +-----------> cancel handles
                                     +-------------------> start eligible work
                                                              |
                                +-----------------------------+------+
                                v                                    v
                         operation A                          operation P
                                |                                    |
                                +---- completion events -------------+

   Workers never mutate the graph queue, join slots, or scope counters.
```

The coordinator serializes bookkeeping, not provider I/O. Native workers own their local execution state and publish completion records. The coordinator commits completion testimony before releasing downstream tokens, runs the reducer, and starts all permitted work without awaiting each operation inline. Callbacks never perform recursive graph dispatch.

Activation identity must include invocation, parent activation, broadcast occurrence, branch, recurrence iteration, and cell occurrence. It must be derived from causal ancestry and declared ordinals rather than completion order. Join buffers use that scope identity, not just group/cell IDs. Duplicate completions cannot emit a second route; late completions remain attributable to their original scope.

This requires more than replacing a queue loop with a parallel loop. For example, the current C# scheduler retains `portInputByProviderCell` by static cell ID, and its join key combines group, target, and iteration/root identity. [Node](../languages/typescript/runtimes/node/semantic-execution-graph/scheduler.js) also retains port input by static provider cell ID. Audit and replace such storage with per-activation frames before overlapping repeated or nested occurrences. Do not make a scheduler instance's mutable maps shared across invocations.

### Cancellation and settlement

```text
 pending ----> ready ----> running ----> completed / failed
    |            |           |
    +------------+           +--> cancel-requested ---> cancelled
         |                              |
       skipped                          +--> completed / failed after request
                                        |
                                        +--> grace expired: settlement unknown
```

Cancellation is a request. Record whether it was acknowledged, whether a result arrived after the request, and whether an external effect may already have happened. A grace deadline is not proof that the operation stopped. An invocation with unknown settlement must not report normal successful cleanup or release a permit as if its work disappeared.

The eligibility rule is hard: **a provider must have proved bounded in-process settlement, or it must execute through admitted supervision/isolation that can retain ownership independently of the command. Otherwise it is ineligible for this profile.** Where needed, the supervisor/isolated runner is established before effects start; an already stuck in-process thread, task, or goroutine cannot simply be moved into another process after the fact.

`SETTLEMENT_UNKNOWN` distinguishes terminal command failure from unsettled operation state. On grace expiry, stop new starts and request an ownership transfer to the pre-admitted supervisor. The command can return this failure only after receiving an acknowledgement binding the unresolved operation IDs, authority pins, lease charges, and evidence location to that owner. The supervisor retains/drains or terminates isolated work, records later facts, and releases charges only on verified local settlement. The unknown state does not fill a normal terminal join slot and cannot yield domain success.

```text
 grace expired -> SETTLEMENT_UNKNOWN
                         |
             supervisor ownership acknowledged?
                   /                  \
                 yes                  no
                  |                    |
    command returns failure      bounded return not established
    work + capacity still owned  retain ownership / escalate host breach
```

If an allegedly bounded in-process provider breaches its contract and no admitted supervisor can acknowledge ownership, the kernel cannot promise both bounded command return and owned settlement. Retain ownership and failure evidence; report a host/provider contract breach and withdraw that realization's eligibility pending proof. Do not release permits or label the command cleanly finished. A deployment requiring bounded return even under non-cooperative provider faults must require supervised isolation from the outset. A general durable-job/supervisor implementation remains a separate mechanism obligation; this document does not claim one exists.

A timeout does not authorize a retry. Retrying a possibly completed external write requires declared idempotency and recovery rules. Concurrent scheduling does not provide exactly-once delivery or distributed transactions.

### Shared resources and authority pins

Keep graph, policy, model/snapshot, and provider bindings fixed for the entire invocation, including child branches. A concurrent branch must not re-resolve a newer estate declaration. Retain the same authority-change/reprepare protections used by the declared-change lifecycle where applicable.

The C# [database read session](../languages/csharp/src/ScenarioKernel/bootstrap/DatabaseReadSession.cs) serializes commands on its connection/transaction with a semaphore. Do not remove that gate to demonstrate parallelism. Independent outbound exchanges can overlap while access to one pinned SQL session remains serialized. Parallel SQL would require admitted independent sessions with an equivalent authority/snapshot contract and separate proof.

The C# [effect context](../languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs) also contains a mutable credential-binding dictionary and key-handle state. Each target needs an audit of credentials, provider clients, buffers, SQL sessions, testimony sinks, and timing context. Isolate branch-local state and define ownership for shared leases. A thread-safe dictionary alone does not establish correct lease or effect semantics.

## 5. What each language implements

Runtime baselines inspected: C# adapter targets .NET 10; Node CI selects 24; Python declares >=3.11; Java declares release 17; Go declares 1.26. See the [C# project](../languages/csharp/src/ScenarioKernel.Adapters/ScenarioKernel.Adapters.csproj), [CI workflow](../.github/workflows/conformance.yml), [Python project](../languages/python/pyproject.toml), [Java project](../languages/java/pom.xml), and [Go module](../languages/go/go.mod).

These are implementation recommendations derived from the native APIs and repository interfaces. They do not replace the shared semantic contract.

| Target | Native execution mechanism | Required adapter work |
| --- | --- | --- |
| C# | Owned `Task` operations, completion channel or `Task.WhenAny`, linked `CancellationToken`s | Split start from completion in `ExecuteAsync`; adapt each provider `ValueTask` once; coordinator owns graph state; observe/drain every started task. |
| Node | Owned promises, bounded completion queue, `AbortController`/`AbortSignal` | Start permitted provider calls before awaiting a completion; retain rejection handlers; pass cancellation into effects; keep mutable scope state in the coordinator. |
| Python | Async scheduler entry, owned `asyncio` tasks and bounded completion queue | Add an awaitable provider contract and async host path; keep sync compatibility at an outer boundary; adapt admitted blocking providers through bounded workers with honest cancellation limits. |
| Java | Java 17 `CompletionStage`/`CompletableFuture`, explicit bounded executors and completion queue | Add an asynchronous provider adapter contract; use nonblocking HTTP where available; preserve a synchronous outer entry if needed; coordinator alone mutates graph state. |
| Go | Bounded goroutines, completion channels, `context.Context`, explicit worker settlement | Pass actual cancellation/deadline context to providers; coordinator owns maps; each admitted operation reports one completion; drain workers before normal return. |

### C#

`Task.WhenAny` can drive completion collection, but its returned task must itself be observed for failure; other operations continue unless separately cancelled. .NET cancellation is cooperative. Therefore the adapter must report completion and cancellation facts rather than deriving graph policy from a task combinator. [Microsoft: WhenAny](https://learn.microsoft.com/en-us/dotnet/api/system.threading.tasks.task.whenany?view=net-10.0), [cooperative cancellation](https://learn.microsoft.com/en-us/dotnet/standard/threading/cancellation-in-managed-threads).

Keep asynchronous I/O on its native path. Use bounded worker adaptation only for providers that actually block. Move current instance dictionaries and join state into invocation frames; do not invoke non-thread-safe observation sinks from worker continuations. Scope cancellation and timing explicitly so a sibling does not inherit another branch's current span.

### Node

Use a completion queue rather than awaiting promises in declaration order: a fast P must be observable while A remains pending. Abort signals provide explicit cancellation notification and composition; use them throughout participating effects and remove listeners on settlement. [Node 24: AbortController and AbortSignal](https://nodejs.org/docs/latest-v24.x/api/globals.html#class-abortcontroller).

Keep a handler and owner for every started promise, including after a join becomes eligible. Promise resolution does not settle remote side effects by itself. A synchronous blocking provider still blocks the event loop; it needs an admitted worker/process adapter or must be refused for this profile. Worker threads are not needed merely to overlap asynchronous HTTP calls.

### Python

The declared >=3.11 baseline provides `asyncio.TaskGroup`. Its exception behavior cancels siblings, whereas `gather`'s default exception behavior does not. Neither default should silently become SDA's branch-failure law. Convert expected provider outcomes into completion data and let SEJ decide the route. Preserve task cancellation and cleanup semantics. [Python 3.11: tasks, task groups, and gather](https://docs.python.org/3.11/library/asyncio-task.html).

Introduce `execute_async` and awaitable providers. A synchronous CLI wrapper may own the loop, but code already running in an event loop must await the async entry. Blocking I/O adaptation must be bounded and separately admitted: cancelling the awaiting coroutine is not proof that its worker or remote effect stopped. Python's current synchronous provider call cannot become concurrent merely by adding `async` to the enclosing function.

### Java

Stay compatible with the repository's Java 17 baseline. Use explicit executors and completion stages; do not make Java 21 virtual threads or preview structured-concurrency APIs prerequisites. Generic `CompletableFuture.cancel(true)` does not interrupt its computation. The default Java HTTP client's asynchronous futures have additional exchange-cancellation behavior, but cancellation can race with sending the request. Preserve the underlying operation's cancellation handle and settlement evidence. [Java 17: CompletableFuture](https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/concurrent/CompletableFuture.html), [HttpClient](https://docs.oracle.com/en/java/javase/17/docs/api/java.net.http/java/net/http/HttpClient.html).

Do not block a bounded executor waiting for child work that needs the same occupied workers. Composite graph orchestration stays on the coordinator; worker slots cover physical work. Convert callbacks into completion events before updating joins or testimony.

### Go

Use `context.Context` for cancellation/deadlines and channels to return completions to one coordinator. Calling a cancel function does not wait for work to stop; the host must explicitly join/drain workers. Bounded fan-out and a receiver shutdown protocol prevent blocked-send goroutine leaks. [Go: context](https://pkg.go.dev/context), [pipelines and cancellation](https://go.dev/blog/pipelines).

Extend the existing `GraphExecutionContext`/provider boundary to carry the native cancellation mechanism without putting it in serialized SEJ input. Bound launches before spawning goroutines. Completion sends must remain consumable during cancellation and cleanup. Run the race detector against nested and repeated branch tests. Do not let a convenience group's first-error behavior select an undeclared sibling-cancellation policy.

## 6. Joins, failure, and later profiles

**Normative graph-v2 rule: `all-required` means exactly one terminal settlement exists for every required slot. It does not mean every required branch succeeded.** The rule applies to this new settlement contract and does not reinterpret graph-v1 behavior.

The first profile uses named branch settlements. Each leg has declared routes that yield a success, failure, or cancellation envelope into its named join slot. This envelope is bound by a shared contract; the scheduler never invents a domain value to fill a missing slot. The join's own authority decides whether these envelopes satisfy the capability's success condition.

An exact duplicate of an already admitted settlement is idempotent. A second different settlement for the same scoped slot is a protocol violation; it must not overwrite the first or trigger another continuation. A never-started cancelled leg needs an explicit terminal cancellation/skipped settlement according to its contract. An unresolved operation marked `SETTLEMENT_UNKNOWN` is not a terminal operation settlement: it follows the exceptional command/ownership path instead of satisfying `all-required`.

| Profile | Dispatch and convergence | Delivery scope |
| --- | --- | --- |
| Serial + all-required + collect | One branch settles before the next starts; named settlements converge. | Initial profile, as an explicit database-selectable control case. |
| Concurrent + all-required + collect | Independent legs overlap; collect each admitted settlement; evaluate the join when all required slots settle. | Initial profile on all five targets. |
| Concurrent + cancel-siblings | A declared failure class stops new starts and requests sibling cancellation; scope cleanup still owns all started operations. | Follow-up profile; unknown on an initial-only target means refusal. |
| Concurrent + first-admitted | First completion that passes declared join admission wins; explicit losing-branch policy governs remaining work. | Follow-up profile with race-specific conformance. |
| Quorum / collect-until-closed | Requires threshold/closure and loser/cleanup semantics. | Future profiles; not supplied by the initial implementation or by graph-v1's prose alone. |

For racing joins, first-admitted means first admissible completion committed by the coordinator, not the first edge in the file and not necessarily the earliest remote wall-clock timestamp. A failed response can arrive first without being a valid winner. Record the winning admission event; do not claim a portable global order for simultaneous remote events. If the estate requires deterministic preference, it must declare selection/waiting semantics rather than use a race.

Even when a continuation becomes eligible early, root completion must still account for owned losing work. Cancellation does not roll back a request already accepted by a provider.

## 7. Observation, timing, and parity

```text
 serial policy                         concurrent policy
 time ----------------------------------------------->
 A   [==========]                       A   [==========]
 P               [====]                P   [====]
 observer        A     P               observer P      A
 join                  ^               join            ^

 Illustrative durations only. P can publish before A in the concurrent case.
 Both cases preserve each branch's testimony and the final declared result.
```

Record invocation/parent/scope/branch/cell identities and authority pins on events. Capture ready time, resource-wait time, native start, native completion, outcome admission, publication, cancellation request/acknowledgement, and cleanup. Queue waiting and admission work are distinct from provider I/O. Command startup, database authority reads, serialization, rendering, and shutdown remain visible in the command timeline.

Use monotonic time for local duration measurement. Cross-process timestamps need clock/source identity; do not subtract clocks from different machines as if they shared a monotonic origin. Command wall time is not the sum of overlapping spans. Report the critical path and overlapping intervals alongside aggregate work and any unaccounted intervals.

Completion testimony should become observable as each branch finishes. It must not wait behind a slower earlier branch or require materializing the full overlay/story. Preserve the user's existing default: complete declared GIVEN/WHEN/THEN display, status, actual result, retained execution testimony and timing; full projections are built on request. Ordering/presentation comes from the declared [output experience](sej-output-experience-2026-09-20.md), while causal execution data remains complete.

Bound the event queue and specify backpressure. For the initial profile, preserve events by applying backpressure within the command's declared deadline; if delivery cannot recover, report the declared observation failure. Never silently discard required testimony. Reserve a completion/control path so a slow observer cannot prevent cancellation or worker drainage. Native stream buffering thresholds alone are not hard memory budgets. [Node stream buffering](https://nodejs.org/api/stream.html#buffering).

### Preserve causality without requiring accidental total order

Current testimony includes `logicalOrder` and an `observedPathDigest`. Concurrent completions introduce legitimate order variation. Do not silently reinterpret those v1 fields.

Propose versioned testimony with two distinct comparisons:

- **Causal path digest:** canonical occurrence identities, dependencies, admitted outcomes, selected edges, join-slot associations, and cancellation/winner decisions. Canonicalize independent event ordering; preserve every causally meaningful difference.
- **Execution trace digest:** the actual ordered event stream for this run, including observed timing and completion order. Retain it as evidence without requiring equality across real network runs.

For deterministic all-required cases with identical outcomes, causal digests should match across languages despite different completion orders. They need not match when racing failure/deadline decisions select different paths. For race profiles, replay a fixed completion/admission event sequence to require exact reducer parity; separately verify that live winners belong to the declared allowed set. Never normalize away a different winner, effect, cancellation, or outcome merely to make hashes match.

### Canonical partial-order algorithm

Make this algorithm a shared `canonicalize-causal-path` SEJ transformation and common corpus **before native scheduler changes**. The following is its proposed normative behavior, not a claim that the transformation already exists:

1. Project a closed semantic event record for each admitted occurrence/decision. Its identity is the causal activation address plus a declared event-kind ordinal and local event occurrence. Replace the run's root namespace with the canonical root address and preserve an injective mapping in trace evidence. Keep graph/SEJ/policy pins, semantic cell/edge/effect authority identities, outcome variant/disposition/digest, selected routes, slot settlements, winner identity, and cancellation/ownership decisions. Only explicit admitted provider equivalence may normalize target-specific realization identities.
2. Build the finite directed dependency relation `R` from declared causation: admission before execution/outcome, source outcome before selected route, route before destination admission, parent entry before child entry and child outcome before parent return, required slot settlements before join admission, and winner/failure/deadline decisions before their consequences. Retain typed route/effect facts as event records. Do not add dependencies merely because one independent callback, permit wait, or timestamp preceded another.
3. Reject duplicate identities with conflicting content, missing predecessor records, illegal authority references, or cycles. Exact duplicate transport delivery is deduplicated before reduction. Retain explicit incomplete-evidence disposition instead of hashing a partial trace as a complete path.
4. Compute the transitive reduction `R*` of that DAG: retain `(u,v)` exactly when `R` contains it and no alternative path of two or more edges leads from `u` to `v`. This removes redundant precedence without removing the separate typed semantic route records. Repeated runtime recurrence is already expanded into distinct acyclic occurrence identities.
5. Produce the lexicographically least topological ordering: repeatedly select the lowest canonical event key among nodes with zero remaining predecessors. Use the shared numeric activation-key comparator, followed by event-kind and local occurrence ordinals. Serialize records in this order and `R*` as sorted pairs of their canonical indexes. Runtime queue insertion and completion sequence are not tie-breakers.
6. Emit a closed document containing `canonicalizationType: causal-path.v1`, the canonical graph and shared authority/bundle digests, the ordered semantic records, and reduced precedence pairs. Serialize with the existing admitted SEJ `json-canonical` contract, UTF-8 encode, and compute SHA-256 with the existing native hash mechanism. Prefix the lowercase hex result with `sha256:`. No extra whitespace, trailing newline, or platform encoding enters those bytes.

The projection excludes wall-clock/monotonic timestamps, incidental completion sequence, random invocation/lease IDs, and native task identities. Those remain in the execution trace. Winner IDs, changed effects, cancellation reasons, remote-uncertainty dispositions, and ownership-transfer decisions remain semantic content. The event field allowlist and kind ordinals are versioned shared authority, not five native lists. Existing [canonical JSON/hash code](../languages/typescript/runtimes/node/semantic-execution-graph/canonical-json.js) and [v1 path verification](../languages/typescript/runtimes/node/semantic-execution-graph/topology-verifier.js) are compatibility references; neither already implements this new algorithm.

The reduction must be bounded by event/edge/work limits, with refusal on exhaustion. Do not materialize an unbounded reachability matrix or recurse into provider payloads. The shared corpus must pin projected documents, canonical bytes, and expected digests, including numeric/text serialization cases from the existing [SEJ pure corpus](../conformance/corpus/sej/pure-profile.v1.json). Native hashing is a mechanism over prescribed bytes; semantic projection, dependency reduction, and ordering stay in SEJ.

```text
 independent completions: A,P   or   P,A
                  \                 /
                   same semantic DAG
                           |
                     same causal digest

 winner=A  ----> decision record A ----> digest X
 winner=P  ----> decision record P ----> digest Y   (X != Y)
```

## 8. The two-provider / multiple-port demonstration

Concurrent dispatch and live observation are two obligations:

```text
                 ONE capability invocation
                           |
                    declared broadcast
                     /             \
                    v               v
              provider A       provider P
                    |               |
            declared publish  declared publish
                    |               |
               channel A        channel P
                    \               /
                     v             v
                 admitted subscription transport
                           |
                  CLI / frontend observer

          branches also converge at the declared result join
```

Semantic ports identify interactions. They are not automatically TCP listening ports. The transport might multiplex logical channels over one connection or bind distinct network endpoints, as declared by the estate. Outbound HTTP completion by itself does not create a subscription server or a CLI listening command. The current C# [governed HTTP effect](../languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs) performs an exchange and reads its response; that is not proof of a generic subscription surface.

Before calling the demonstration SQL-only, verify that all five installed hosts have the required generic publication/subscription bindings and that the CLI/frontend can consume them. If a mechanism is missing, record it as a separate generic effect-port delivery obligation. Do not hide a listener implementation or capability-specific transport in consumer code. Do not invent a `sfx listen` command and describe it as available without verifying the declared command surface.

The installed demonstration should:

1. Pin each target's kernel artifact and the estate authority snapshot. Start an admitted observer and confirm subscription readiness before dispatching the capability.
2. Install the generic two-branch declaration with serial mode and run it. Retain start, completion, publication, listener receipt, and join evidence.
3. Change only the database dispatch authority to concurrent mode with capacity two, using the declared-change admission/dry-run/preflight/install lifecycle and guard restoration. Re-run with the same kernel artifact.
4. Hold both controlled providers behind a start barrier; prove both started. Release P first and prove its message reaches the observer while A remains pending. Then release A and verify the final joined result.
5. Repeat across C#, Node, Python, Java, and Go. Retain language, artifact digest, model/graph/policy pins, payload/result checks, temporal assertions, and cleanup evidence in each receipt.

This is a proof plan, not an instruction to modify the estate as part of this documentation change. No real provider account or market-price capability is required for the concurrency contract tests.

## 9. Shared conformance and acceptance gates

Extend the existing execution-graph conformance family with a shared proposed `declared-concurrent-dispatch.v1` corpus and target-owned temporal harnesses. Pure SEJ tests and actual native overlap tests are both necessary.

| Case family | Required assertion |
| --- | --- |
| Admission | Unknown versions/policies, missing scope references, incompatible provider/resource contracts, bad bounds, and insufficient host capacity refuse before any effect. |
| Overlap and serial control | Barrier proves A and P both start under concurrent mode. Under serial mode P cannot start until A settles. Harness watchdogs catch deadlock; sleeps and faster elapsed time alone do not prove overlap. |
| Bounds and arbitration | More legs than capacity; maximum active branches/effects never exceeded; pending/byte limits enforced; global canonical ordering selects across nested scopes, not just sibling legs. |
| Capacity lease | Simultaneous invocations competing for capacity cannot oversubscribe; stale/replayed grants cannot launch; failed admission releases unused reservations; transfer retains unsettled charges. |
| Effect concurrency profiles | Every physical effect has claims and evidence; omitted/aliased identities, `SERIAL_ONLY`, absent isolated instances, conflicting writes, and unproved settlement behavior refuse. |
| Dependencies | A dependent branch never starts early; independent work makes progress while another branch awaits I/O. |
| Joins | Exactly one settlement per named slot; stable slot/result association despite reversed completion order; missing success after failure cannot deadlock the join. |
| Cancellation and deadlines | Caller cancellation, expiry while queued/running, completion racing cancellation, acknowledged cancellation, and non-cooperative work all produce honest disposition and cleanup evidence. |
| Nested/repeated scopes | Nested broadcasts, repeated cell IDs, recurrence and rejoin cannot mix inputs, slots, credentials, or occurrence IDs. A parent cannot exhaust the worker permits needed by its children. |
| Ownership | Duplicate and late completions do not route twice; unknown-settlement return requires supervisor acknowledgement; failed handoff cannot release charges or claim bounded cleanup. |
| Causal canonicalization | Independent event permutations and redundant precedence normalize equally; changed winner, outcome, slot, effect, cancellation, or ownership decision remains distinct; malformed DAGs refuse. |
| Pins | Estate or provider bindings changing mid-run cannot change that invocation's graph or policy. Same-pin preflight/install protections survive migration. |
| Observation | P's completion is delivered while A is pending; slow/disconnected observer exercises declared backpressure/failure; secrets remain redacted; timing includes waits and cleanup. |
| SEJ cost | Large provider responses remain bound documents; reduction touches bounded scheduling state. Increasing graph width does not cause repeated full-delivery inspection or unbounded pending work. |
| Compatibility/parity | Existing v1 corpus and digests remain unchanged. All five targets match new pure reducer cases and causal paths under scripted events, and independently prove real overlap. |

Add malformed and tampered authority/bundle cases to the common corpus. Reuse fixture IDs, inputs, scripted events, and expected outcomes across targets. The barrier, fake clock, transport, and resource counters are native test mechanisms, not native copies of the policy.

### Review closure cases required in the common corpus

These are stable proposed case IDs and expected assertions, not passing test receipts:

| Case ID | Input/condition | Required result |
| --- | --- | --- |
| `CD-READY-01` | Nested scopes A and B both ready, one remaining permit, reversed descriptor enumeration | Lowest canonical key starts in both inputs; no host-order dependency. |
| `CD-READY-02` | Equal-parent ordinals 2 and 10, repeated/nested occurrences | Numeric order; unique causal identities; no lexicographic-number or occurrence collision. |
| `CD-LEASE-01` | Host capacity 4; concurrent invocation requests of 4 and 4 | At most one active grant; other invocation has zero effects until grant or timeout. |
| `CD-LEASE-02` | Released/stale/replayed grant, then unknown-operation transfer | Stale starts refused; idempotent release; transfer preserves the outstanding resource charge. |
| `CD-JOIN-01` | Required slots A=success, P=failed or cancelled | Join readiness is satisfied by terminal settlements; outcome authority determines success/failure. |
| `CD-JOIN-02` | Exact duplicate, conflicting duplicate, or unknown settlement | Deduplicate exact replay; refuse conflict; unknown does not satisfy a slot. |
| `CD-EFFECT-01` | Missing profile/claims, `SERIAL_ONLY`, unresolved alias, or missing isolated instance | Refusal before any effect. |
| `CD-EFFECT-02` | Same-identity READ/READ versus READ/WRITE, with sharing profiles | Admit only the supported safe-read combination; refuse conflicting concurrent exchange use. |
| `CD-OWNER-01` | Grace expiry with pre-admitted supervisor acknowledgement | Terminal command failure `SETTLEMENT_UNKNOWN`; work and capacity remain owned. |
| `CD-OWNER-02` | Unbounded provider without supervisor, or handoff cannot be acknowledged | Ineligible before effects; an unexpected runtime breach cannot fabricate terminal ownership/cleanup evidence. |
| `CD-DIGEST-01` | A then P versus P then A, identical semantic DAG; extra transitive precedence | Identical canonical document, bytes, and digest. |
| `CD-DIGEST-02` | Different winner, outcome, effect, slot association, or cancellation/ownership decision | Distinct canonical content and pinned fixture digests. |
| `CD-DIGEST-03` | Cycle, dangling predecessor, conflicting identity, unknown semantic field, or work-bound exhaustion | Refusal with the same shared diagnostic across all five resolvers. |

Pure corpus cases consume verified lease/ownership facts; native tests must additionally establish those facts atomically and exercise real handoff/capacity races. Pure parity alone cannot prove a capacity ledger or supervisor implementation.

Benchmark equal serial/concurrent graphs with controlled provider waits; report startup, projection/read time, dispatch reduction, resource waiting, critical path, peak in-flight counts, and retained bytes. Do not promise a fixed speedup: independent waits can overlap, but shared connection limits, sequential dependencies, and startup costs remain.

## 10. Delivery order and the acceleration flywheel

| Step | Deliverable | Exit condition |
| --- | --- | --- |
| 1. Declare and admit | Versioned graph/plan/testimony contracts, shared dispatch and causal-canonicalization SEJ, lease-fact/effect/settlement contracts, feature admission, common pure corpus | All review closure cases pass in five resolvers, including global arbitration and canonical bytes/digests; expressibility and bounded cost proved before scheduler edits. |
| 2. Bind native mechanisms | Invocation frames, atomic host leases, start/completion split, cancellation/settlement, admitted ownership mechanisms and observation in all five schedulers | Every target passes the barrier, cross-invocation capacity race, bounds, failure, cancellation, nesting, and cleanup tests. Unfinished targets remain explicitly held for the new feature. |
| 3. Compile and install | Declared compiler projection preserves dispatch authority; pinned bundles/carriers and target feature records are packaged | End-to-end authority-to-execution proof; existing v1 compatibility intact. Do not reopen the retired compiler bootstrap. |
| 4. Close live observation | Admitted generic publication/subscription mechanisms and command/display bindings, where missing | A listener sees one branch's message before the sibling finishes. Track this separately from graph scheduling. |
| 5. Prove estate control | Serial-to-concurrent database-only change against unchanged installed artifacts, on all five targets | Five retained installed receipts, actual results, timing, parity, and restored guards. |
| 6. Stabilize and repeat | Reuse the admitted policy and effect mechanisms for additional estate capabilities | Routine capability/provider/policy changes require database authority changes rather than kernel source edits. |

Steps 1-3 are an integrated five-target kernel feature release: internal implementation can progress target by target, but public admission of `declared-concurrent-dispatch.v1` remains held until C#, Node, Python, Java, and Go all pass the same contract and native gates. Step 4 may progress alongside it, but the listener demonstration requires both. Compiler evolution must respect [ADR-0014](decisions/0014-admit-one-versioned-execution-graph-bootstrap-compiler.md) and the current declared/projection boundary.

```text
        estate declares independent work and chooses policy
                              |
                              v
                  shared SEJ admission + reduction
                              |
                              v
                    five stable native bindings
                              |
                              v
            temporal corpus + installed execution receipts
                              |
                              v
              reusable declarations / proven effect ports
                              |
                              +----> next estate capability

   Repeated policy moves into SEJ; native code grows only for a missing
   generic mechanism, with a contract and proof for every supported target.
```

**Next implementation turn:** deliver the shared contract/reducer and its five-target pure corpus, then close the native overlap proof as the first vertical slice. The acceptance bar is database-controlled behavior demonstrated in every named target, not one language's async API or equal source-code volume.

## 11. Research scope and remaining decisions

Repository findings were obtained by reading the five schedulers, current graph/transition contracts, compiler/design records, provider context, database read session, and conformance manifest at the stated baseline. Official runtime documentation was consulted on 2026-09-21 and is linked beside the relevant recommendations. No runtime benchmarks, native concurrency tests, or estate SQL were executed for this research.

The review clarifications are incorporated as contract requirements, not marked implemented. The next gate is executable shared authority and the listed corpus: finalize the versioned carrier/feature records, encode arbitration and causal canonicalization, prove lease/effect/settlement admission, and measure bounded reducer cost on representative graphs. Native scheduler edits follow that gate. Before the multi-port demonstration, inventory the admitted publication/subscription and CLI surfaces. These are explicit delivery obligations, not evidence that the capability already exists.
