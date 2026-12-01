# Request — bring the Java kernel to parity and make java an obligation target

Cross-language request. Date: 2026-11-30. Status: waves 1-5 green; java is an obligation target.
Owners: SDA language maintainers. The csharp kernel stays the live kernel and acceptance gate;
this request adds java beside csharp, node and python.

Evidence: this repository at `0b2167da`. No database or estate change was made by this request.

## 1. Evidence

**The obligation.** `kernel/semantic-authority/consumer/capability-parity.authority.v1.json` names
`csharp`, `node` and `python` as obligation targets and records `go`, `java` and `cpp` outside the
obligation; AGENTS.md states the same three-language obligation. The Java README says its SEJ
result "is a pure-profile result, not an installed-kernel certificate".

**What Java already carries** (CI step "Java native SEJ and consumer graph conformance", green at
`0b2167da`: SEJ 214/214, consumer 53/53):

- the SEJ transformation engine and program loader (pure profile, kernel acceptance, document
  selection, command envelope, graph dispatch, command timing corpora);
- the semantic-execution-graph compiler, validator, scheduler (for-each, root input, join scoping,
  concurrent dispatch, cancellation/admission/budget semantics), compilation/execution/overlay/
  declared-read/effect/mechanic providers, contract catalog admission and outcome-variant
  classification.

**What Java does not carry.** Each row is a shared corpus that csharp, node and python replay and
java does not (measured by which test trees reference the corpus file):

| Corpus | csharp | node | python | java |
| --- | :-: | :-: | :-: | :-: |
| `conformance/corpus/kernel/canonical-encoding.v1.json` | yes | yes | yes | no |
| `conformance/corpus/kernel/cli-invocation-contract.v1.json` | yes | yes | yes | no |
| `conformance/corpus/kernel/observation-filter.v1.json` | yes | yes | yes | no |
| `conformance/corpus/kernel/observation-signal-projection.v1.json` | yes | yes | yes | no |
| `conformance/corpus/kernel/observation-value-projection.v1.json` | yes | yes | yes | no |
| `conformance/corpus/observation-credential-redaction/vectors.v1.json` | yes | yes | yes | no |
| `conformance/corpus/delivery-observation-sampling/vectors.v1.json` | yes | yes | yes | no |
| `conformance/corpus/declaration-cache/vectors.v1.json` | yes | yes | yes | no |
| `conformance/corpus/resident-delivery/concurrent-envelopes.v1.json` | yes | yes | yes | no |
| `conformance/corpus/runtime-facts/execution-fact-kinds.v1.json` | yes | yes | yes | no |
| `conformance/execution-patterns/vectors.v1.json` | yes | yes | yes | no |
| `conformance/declared-read-port/declared-capability-at-the-port.v1.json` | yes | yes | yes | no |
| `conformance/declared-read-port/host-provider-bindings-in-delivery.v1.json` | yes | yes | yes | no |
| `conformance/execution-graph/graph-symbol-table.v1.json` | yes | - | yes | no |
| `conformance/execution-graph/canonical-graph-host-invariance.v1.json` | yes | - | yes | no |
| `conformance/corpus/request-named-capability-invocation/*.v1.json` | yes | - | yes | no |
| `conformance/corpus/projected-capability-invocation/application-reference.v1.json` | yes | - | yes | no |
| `conformance/corpus/nested-capability-observation/nested-invocation.v1.json` | yes | - | yes | no |

The mechanic registries show the same gap. `java-mechanic-registry.authority.v1.json` declares no
`executionPatterns` (csharp, node, python declare all ten), three `schedulerProviders` (python
eight, csharp twelve), no `overlayBindings`, and no `generic-capability-invocation.v1`,
`sda-projected-capability-invocation-port.v2` or consumer-runtime event port. The runtime-facts
parity registry (`runtime-facts-mechanic-parity.semantic-authority.json`) records every java
producer mechanic `UNREGISTERED`. Java has no kernel entry, command carrier, resident delivery,
generic provider resolver, declared-read port, nested invocation, declared change or installer.

**Ledger integrity.** Three java files carry platform behaviour that
`governance/kernel-violation-ledger.v1.json` did not list, although the go, cpp and python twins
are listed: `platform/GovernedEffectPorts.java` (governed HTTP exchange and credential-reference
binding: KV-003, KV-005), `platform/SemanticExecutionGraphArtifactStoreProvider.java`
(filesystem artifact store: KV-004) and `platform/AdmittedConsumerPlatform.java` (a per-language
platform entry: KV-007). This request adds them to the ledger (section 6); the matching estate
tasks (`knc-http-external-observation`, `knc-filesystem-and-repository`, `knc-credentials`,
`knc-reference-host-service`) need their scope updated in the estate in the same turn as the
ledger commit.

## 2. Decision: what parity means for java

1. **Java becomes a fourth obligation target.** Parity is measured per mechanic, as for the other
   three: a mechanic is at parity in java when its java module exists and java replays the same
   shared corpus, byte for byte, in the CI conformance workflow. No suite or vector is edited for
   java.
2. **Parity is with the conforming kernel surface, not with the debt.** ADR-0019 §3: "Adding a
   language adds a resolver; it does not add a new declaration or a new provider family." Java does
   not port any surface the violation ledger records: no built-in reads, data access, database
   sessions or persistence authority (KV-001, KV-002); no governed HTTP or external observation
   (KV-003); no filesystem output, shaping or repository providers (KV-004); no credential store,
   vault, keychain or boot credential (KV-005); no process isolation or target execution (KV-006);
   no per-language platform entry (KV-007); no UI runtime (KV-010). The ledger's exit criteria
   already say those concerns resolve "through a host/consumer provider module"; java meets them
   from the start.
3. **Java's declared reads are only the declared-read port.** ADR-0020 D1 lets the other kernels
   fall back to built-in reads when the host binds nothing (KV-001). Java has no built-in reads: a
   java kernel whose host binds no `sda-kernel-declared-read-port.v1` provider refuses its first
   declared read with a named failure, and `builtInRead` (D9) is absent from a java provider's
   context. The refusal codes are declared in
   `kernel/semantic-authority/execution/declared-read-port.semantic-authority.json` in Wave 2, as an
   amendment that applies to every kernel once KV-001 closes. Consequence: running java against the
   live estate needs a host-owned java declared-read provider (the java entry of
   `sfx-sqlserver-read-provider.v1`, outside this repository).
4. **Node-only `PARITY_OWED` ports stay owed by everyone.** The twenty Node-only ports in
   `docs/capability-parity-ledger.md` are gaps for csharp and python too. Java takes them on when
   they close for csharp, not before.
5. **Where Class C is the current shape, java records it.** A java module whose csharp/python
   sibling is a recorded Class C entry is recorded as one, with the same classification, successor
   and revisit trigger, under an amendment of `governance/resolver-class-c-baseline.policy.v1.json`
   (section 6). Where the SEJ successor already exists and java already executes it (command
   envelope, command output, command timing, graph dispatch), java uses the successor instead of
   porting the hand-authored body.

## 3. Per-mechanic implementation

Java modules mirror python's layout: `scenario.kernel.adapters`, `scenario.kernel.platform` and
`scenario.kernel.kernel.bootstrap` (python `scenario_kernel/kernel/bootstrap`). Suites live in
`languages/java/src/test/java/scenario/kernel/conformance/`, one per corpus area, on the shared
harness `Conformance.java`.

### Wave 1 — pure corpus mechanics (no boot, no I/O)

| Mechanic | Corpus | python sibling | java module | Status |
| --- | --- | --- | --- | --- |
| Canonical semantic record and CE1 | `kernel/canonical-encoding.v1.json` | `adapters/canonical_record.py`, `adapters/ce1.py` | `adapters/CanonicalRecord.java`, `adapters/Ce1.java` | green, 173 vectors |
| Observation filter, signal and value projection | `kernel/observation-*.v1.json` | `kernel/bootstrap/observation.py` | `kernel/bootstrap/KernelObservation.java` | green, 40 + 18 vectors |
| Observation credential redaction | `observation-credential-redaction/vectors.v1.json` | `kernel/bootstrap/released_credentials.py` | `kernel/bootstrap/ReleasedCredentials.java` | green, 18 cases |
| Execution-fact stamping and kinds | `runtime-facts/execution-fact-kinds.v1.json` | `kernel/bootstrap/observation.py` | `kernel/bootstrap/ExecutionFactEnvelope.java` | green, 15 cases (boot seams in Wave 3) |
| Execution patterns | `execution-patterns/vectors.v1.json` | `platform/execution_pattern_resolvers.py` | `platform/ExecutionPatternResolvers.java` | green, 23 shared + 25 in-memory vectors, 50 resolver cases |
| Graph symbol table | `execution-graph/graph-symbol-table.v1.json` | `platform/graph_symbol_table.py` | `platform/GraphSymbolTable.java` | green, 18 cases (compiled vectors at the compiler boundary) |
| Compiled plan cache | `compiled-plan-cache.semantic-authority.json` | `adapters/compiled_plan_cache.py` | `adapters/CompiledPlanCache.java` | green, P1-P4 |
| CLI invocation contract | `kernel/cli-invocation-contract.v1.json` | `kernel/bootstrap/cli_invocation_contract.py` | `kernel/bootstrap/CliInvocationContract.java` | green, 47 cases |
| Declaration cache | `declaration-cache/vectors.v1.json` | `kernel/bootstrap/declaration_cache.py` | `kernel/bootstrap/DeclarationCache.java` | green, 7 vectors at the cache (reader in Wave 2) |
| Delivery observation sampling | `delivery-observation-sampling/vectors.v1.json` | `kernel/bootstrap/delivery_observation.py` | `kernel/bootstrap/DeliveryObservation.java` | green, 41 cases (delivery vectors in Wave 3) |
| Command timeline | `sej/command-timing.v1.json` | `kernel/bootstrap/command_timeline.py` | `kernel/bootstrap/CommandTimeline.java` | green, 55 cases |

Also in Wave 1: canonical graph host invariance replays its vectors at the compilation-provider
boundary (`CanonicalGraphHostInvarianceSuite`), and the transformation engine gains `bind-path`, so
java passes all 231 shared mechanic vectors (`node conformance/execution-graph/run-mechanic-conformance.mjs
conformance/execution-graph/java-mechanic-evaluator-bridge.mjs`; it was 224 of 231). The java
registry declares the ten execution patterns. `KernelConformanceSuite` runs the thirteen Wave 1
areas in CI (566 cases).

Deferred to the wave that brings the seam they drive: the boot-level host-invariance and
symbol-table vectors and the eleven delivery vectors of the sampling corpus (Wave 3, command carrier
and resident entry); the declaration cache behind the authority reader (Wave 2); the nested, captured
and return execution facts (Waves 3 and 4).

### Wave 2 — the generic provider resolver and the declared-read port

Status: green at the port and resolver level. `KernelConformanceSuite` gains three areas: declared
provider operation (14), mechanic registry (9) and declared-read port (13).

**The java provider-entry convention** (`adapters/ProviderModules.java`, ADR-0019 §2 "module/export,
assembly/type, factory"):

- `providerModule` (or `module`, or `type`) is a `.java` path or a binary class name. A `.java` path
  names its class by the standard source layout: the segments after the last `java/` directory of
  the module root joined with the path. `platform/ExecutionPatternResolvers.java` under the
  registry's `providerModuleRoot` `languages/java/src/main/java/scenario/kernel` is
  `scenario.kernel.platform.ExecutionPatternResolvers`.
- `providerAssembly` (or `assembly`) optionally names a host jar or class directory, absolute or
  relative to the SDA root. Each resolved path is opened once per process through one class loader.
  A kernel class is initialized once by the JVM. Either way a provider module's static state is the
  process's (resident delivery R1).
- `providerExport` (or `export`, or `method`) names a public static method. The generic envelope
  binds by position: an export declares the prefix of `(configuration, input, context)`, and an
  effect port the prefix of `(configuration, input, executionContext, effectContext)`, that it
  reads. A `factory: true` export is called with the context and returns the provider. An entry
  with `operations` runs its first operation's program: `new <Type>`, a static method by bare name,
  member chains, `$write`, `$computed`/`$read`, `release`, and parameters from the input, the
  binding's configuration, or a credential. A credential comes from the input's data source or from
  a resolver the context supplies; there is no credential store (KV-005). Amended 2026-12-01
  ([request-java-at-the-declared-read-port.md](request-java-at-the-declared-read-port.md)), so a
  program reaches the JDK as the other interpreters reach their standard libraries: `static <binary
  class name>.<method>` calls a public static method of a named class, and a method of a value whose
  class is not accessible resolves on its nearest accessible public supertype (public, and in an
  exported package).
- A declared provider with `language: "java"`, or with no language and a `.java` module or `.jar`
  assembly, is java's. Another language's entry is refused only when the plan binds its profile:
  `PROVIDER_LANGUAGE_UNAVAILABLE: '<id>' is declared for '<lang>', not 'java'.`. A profile with no
  entry stays `PROVIDER_BINDING_DIVERGENCE`, and a profile declared twice is
  `PROVIDER_AUTHORITY_DUPLICATE:<id>`.

**Modules:**

- `adapters/ProviderModules.java` and `adapters/DeclaredProviderOperation.java` (siblings
  `provider_modules.py`, `declared_provider_operation.py`).
- `kernel/bootstrap/MechanicRegistry.java` (sibling `mechanic_registry.py`). It reads the built-in
  registry merged with the host's provider authority; a duplicate identity is a conflict, never an
  allowlist (KV-011).
- `kernel/bootstrap/DeclaredReadPort.java` (sibling `declared_read_port.py`).
- `SemanticExecutionGraphExecutionProvider` resolves `configuration.providers` and the registry's
  `declaredProviders` and `declaredOverlayBindings` through them (D15).
- `SemanticExecutionGraphConsumerHost` resolves a declared port through the registry instead of its
  static export map and `GovernedEffectPorts` lookup. A caller may still supply an implementation
  under the entry's export name.
- The registry's two effect entries now name the module that holds their exports,
  `platform/GovernedEffectPorts.java`. Every registry entry resolves to a public java export, and a
  suite case proves it.

**D17** (new rule in `declared-read-port.semantic-authority.json`; java added to its producers):
"A kernel that carries no built-in reads (java, born without KV-001) refuses a declared read with
`DECLARED_READ_PORT_NOT_BOUND:<readId>` when nothing binds the port, and the provider's context
carries no builtInRead and no data access: which source answers every read is the bound provider's
alone. D9, D13's delivery session, D14 and D16's built-in scope do not apply to such a kernel; when
KV-001 closes, every kernel holds this rule."

**Proven:**

- the shared programs of `test_declared_provider_operation.py`: the for-each constructor operation,
  the duplicate, credential, installed-package and language-unavailable cases, binding divergence,
  and all four `configuration-source.plan.v3.json` cases;
- a host assembly factory and a static export;
- the host provider authority adding a scheduler provider, and a duplicate refused;
- `credentialPointers` registering a released value before it is observed (C1);
- the port rules D1-D4, D11 (an envelope serves the port's earlier answer under one generation),
  D12, D15 (runner and registry overlay rules and providers) and D17;
- R1: one host module resolved twice keeps its state.

**Deferred**, never faked:

- the delivery-level port rules D5, D6, D9, D10, D13, D14 and D16;
- both `conformance/declared-read-port/*.v1.json` fixtures run end to end. They need the kernel
  entry (Wave 3) and the configured generic capability-invocation provider (Wave 4). Wave 2 uses
  them only for their host rule and provider identities.
- the registry entries for `generic-capability-invocation-provider.v1` and the
  `generic-capability-invocation.v1` event port, which wait on the Wave 4 module;
- `sda-declared-change-graph-provider.v1` is now registered (Wave 5 core), and the integrity case
  resolves its export.

### Wave 3 — kernel entry and resident delivery

Status: green. The java kernel boots as a process. `KernelBootConformanceSuite` runs
`java scenario.kernel.kernel.bootstrap.KernelEntry --config <runtime.json>` against a host whose
provider authority binds the declared-read port to a host module answering from a pinned bundle
(ADR-0020's host-authority shape). The one-shot and resident deliveries return the canonical graph
digest the host-invariance corpus pins. A kernel with nothing bound refuses its first read with
`DECLARED_READ_PORT_NOT_BOUND`.

**Modules** (`kernel/bootstrap/`): `CommandCarrier` (admission plus execution), `InvocationBoot`,
`AuthorityRead`, `DeliveryRead`, `DeclaredOperationCarrier`, `KernelEntry`, `ResidentDelivery`,
`RuntimeConfiguration`, `DisplayOutput`, `CommandDelivery` (the entry/carrier seam) and
`HostBoundPorts`. The python siblings' Class C classification is mirrored by the
`java-kernel-parity-wave-3` amendment of the K032 policy.

**Suites added:** command carrier, invocation boot, boot compile (the host-invariance boot vectors and
the compiled symbol-table vectors through the compile-only stop), declared-read delivery, kernel
entry, resident delivery, the eleven `deliveries` vectors and all four channel vectors of the
sampling corpus, resident generation, host-bound ports, kernel boot.

**Decisions:**

- *Every read goes through the port.* Ports and scheduler factories receive the delivery's
  `declaredReads`, not python's data access, read query or session evidence.
- *The resident generation (D11)* comes from the declared `reuse-generation` read, which java sends
  through the bound port as python sends it through its data access. It is joined with the pin the
  provider reports in the result's identity fields. A warm envelope under the same generation and
  pin reuses earlier answers; a changed pin refreshes; a row without `reuse_key` ends the process.
  The one-shot path resolves fresh, as in python.
- *Host concerns are host-bound kernel ports.* The trusted channel's material and the
  declared-change runner come from providers the host binds to `sda-kernel-trusted-channel-port.v1`
  and `sda-kernel-declared-change-runner-port.v1`
  (`kernel/semantic-authority/execution/host-bound-kernel-ports.semantic-authority.json`, H1-H5).
  The other kernels read an environment key and run their own database runners; both are now
  ledgered (KV-005, KV-001).
- *Evidence.* `authoritySource: "DATABASE"` is kept as the other kernels report it with a bound
  port; it names the class of authority, not the transport. There is no `readSession` (KV-001).

**Not applicable (ledgered):** python's live-estate cases (`requires_connection`), the resident read
session, the Windows launcher (KV-006), `restrict_memory_process` (KV-006), and the D9, D14 and D16
built-in read cases (D17).

**Small differences, all toward the csharp/node majority:** display booleans print `true`/`false`;
an oversized resident line lets in-flight envelopes answer before the failure line; fewer than two
positionals is `COMMAND_REJECTED` (exit 2) where python fails with an unpack error (exit 4).

### Wave 4 — nested invocation and trusted invocation

`generic-capability-invocation.v1` (request-named invocation, without the KV-001 live branch),
`sda-projected-capability-invocation-port.v2`, nested capability observation and the trusted
invocation authority verifier. Corpora: `request-named-capability-invocation/*`,
`projected-capability-invocation/application-reference.v1.json`,
`nested-capability-observation/nested-invocation.v1.json`,
`execution-graph/canonical-graph-host-invariance.v1.json`. Siblings:
`platform/request_named_capability_invocation_provider.py`,
`platform/projected_capability_invocation_provider.py`,
`kernel/bootstrap/trusted_invocation_authority.py`.

Nested invocation: green. `platform/RequestNamedCapabilityInvocationProvider.java`
(`generic-capability-invocation.v1`, `generic-capability-invocation-provider.v1` and the retiring
`sda-node-consumer-runtime.v1` identities the identities corpus requires of every obligation
registry) and `platform/ProjectedCapabilityInvocationProvider.java`
(`sda-projected-capability-invocation-port.v2`) replay every vector of
`request-named-capability-invocation/*`, `projected-capability-invocation/application-reference.v1.json`
(the canonical-digest parity vector included) and `nested-capability-observation/nested-invocation.v1.json`.
The child runs through the same boot on the parent delivery's own declared reads: that is the
conforming form of the KV-001 live branch, so the java file is not ledgered. The child inherits the
parent's trusted-channel material and the host's declared-change runner, never an environment key.
A real parent graph cell bound to the generic provider proves the nested admission fact, the
child's captured graph under `nested:<cellExecutionId>`, one return fact per root (the child's
first), the child's testimony on the parent's sink, narrowing and re-verification of a trusted
context, refusal of an out-of-grant child before any child read, and `ESTATE_COMPOSITION_CYCLE`.
Projected linear-plan mechanics resolve through the registry by declared capability; python names
four mechanic identities in code. The declarative value and projection mechanics
(`sda-declarative-value-port.v1`, `sda-declarative-state-projection.v1`,
`sda-authority-state-projection.v1`, `sda-authority-transformation-port.v1`) are generic exports of
`platform/DeclarativeMechanics.java` the registry binds; python and csharp dispatch on their ids.
The host credential authority declaration (`declared-provider-credential/host-credential-authority.v1.json`)
is validated against its schema; the SQL Server vault live wiring that also replays it is KV-001/KV-005.

Trusted invocation authority: green, `kernel/bootstrap/TrustedInvocationAuthority.java` (18 cases:
every python case that needs no carrier, plus seal/digest/decision refs pinned byte for byte
against python and node, an 8-deep chain allowed and a 9-deep chain refused, non-mutation, and the
R4 correlation capture fed by a verified decision). The authority declares the java entry
`verifyTrustedInvocation`. The channel key reaches java only through `verificationFromChannel`;
python's `verification_from_environment` reads an OS environment credential, which is a host
concern (KV-005). The six carrier cases move with the carrier (Wave 3) and nested invocation.

### Wave 5 — declared change and installation

Declared change execution class over the declared-change graph provider
(`kernel/bootstrap/declared_change.py`, `change_verification.py`, `declared_change_runner.py`;
the transaction itself is a host provider), and the java kernel install and acceptance (SEJ
`kernel-acceptance` is already java's; `kernel/install/kernel_install.py` and
`kernel_acceptance.py` are the siblings).

Declared-change core: green. `kernel/bootstrap/DeclaredChange.java`, `ChangeVerification.java`,
`ExecuteDeclaredChange.java` and `platform/SemanticExecutionGraphDeclaredChangeProvider.java`
(registered as `sda-declared-change-graph-provider.v1`) pass every case of `test_declared_change.py`
(31, with change digests equal to python's) and the provider cases of
`test_declared_change_execution.py` (8). `DeclaredChangeTransaction` is an interface the host
implements; the kernel builds no SQL. The pyodbc runner, its commit scope and `run_declared_change`
are KV-001 host concerns, and a provider context without the host's runner refuses
`DECLARED_CHANGE_EXECUTOR_MISSING` as python does.

Installer and acceptance: green. `kernel/install/KernelInstall.java` installs the java kernel's own
build (no third-party dependency to stage) with `kernel/semantic-authority` and the runtime-facts
kind mapping into a digest-named root, with manifest and artifact digests, contained links, verify,
switch (the estate's local `sfx.config.json` only) and receipts; the entry dispatches `install`,
`verify`, `switch`, `provision` and `accept` before the carrier, as the other entries do.
`--provider-authority FILE` pins the host's provider authority into the installed `kernel-host.json`;
without it the installed kernel refuses its first read (D17). `kernel/install/KernelAcceptance.java`
runs the installed entry and decides through the pinned `kernel-acceptance` and `command-envelope`
SEJ bundles; one case installs the kernel built in this checkout, boots it under a host binding and
accepts it against the pinned canonical graph digest. `provision` and the vault roster are refused
as not applicable (KV-005). The installed tree's own installer verifies itself.

One deliberate difference: csharp, node and python hardcode `sourceKind == "tsql"`, a dialect
identity AGENTS.md forbids in kernel code. Java requires only that the change's source kind is
declared and equals the one the privileges grant, and asks the host transaction
(`realizesSourceKind`) before any guard is touched, refusing
`DECLARED_CHANGE_SOURCE_NOT_SUPPORTED:<kind>` otherwise. The other kernels' literal is debt of the
same kind as KV-001 and should move the same way.

### Follow-on — resident delivery R3-R6 and provider requirements Q1

This work branched before resident delivery R3 (parts) and R4 (detached deliveries) were admitted,
and R5 (host invocations), R6 (declared crossings) and provider requirements Q1 were admitted after
it. The merge listed java as a resident-delivery producer while java served R1 and R2 only, so java
now holds all five, as its python siblings do.

Green. `kernel/bootstrap/ResidentDelivery.java` serves parts, detached deliveries under
`resident.detachedDeliveries` and host invocations. It reads its input on its own thread, so an
answer is never held behind the envelopes it serves. `kernel/bootstrap/DeliveryScope.java` is the
ambient delivery scope: an inheritable thread-local, as the command timeline's span is, so the
delivery's bounded worker inherits it. It also holds the schema admissions, the crossings and the
answered-value law. `platform/DeliveryPortProviders.java` and
`platform/ProviderRequirementsProvider.java` are the four built-in ports, and
`RequestNamedCapabilityInvocationProvider.java` routes a declared crossing to the host. The
registry carries the four ports as scheduler providers and binds each by an overlay rule. Java
replays `parts-and-detached.v1`, `host-invocations.v1` (its `$other` is `python`) and
`provider-requirements.v1`, and the concurrent-envelopes suite now honors `untilStarted`.

`java` is in the crossing and host-invocation language enums (`delivery-crossings.v1`,
`host-invocation-request.v1`, `host-invocation.v1`, and the crossings of `cli-invocation-request.v1`
and the CLI contract), so a host may route a crossing to a java kernel.

## 4. Registry entries

Each wave adds its registry entries to `kernel/semantic-authority/consumer/java-mechanic-registry.authority.v1.json`
with the same identities the other registries use, java module paths relative to
`providerModuleRoot`, and the authority digest re-minted. No entry names a ledgered platform module
(KV-011).

## 5. Conformance evidence

- One suite per corpus area under `languages/java/src/test/java/scenario/kernel/conformance/`,
  run by the CI step "Java native SEJ and consumer graph conformance" in
  `.github/workflows/conformance.yml` (Temurin 17, dependency-free `javac`).
- Each suite replays the shared corpus unchanged and fails the process on any failed case.
- The runtime-facts parity registry gains java rows as each producer mechanic lands; a mechanic
  stays `UNREGISTERED` until its suite is green.
- `docs/capability-parity-ledger.md` is regenerated after the obligation change (section 6).

## 6. Governance changes (done)

- `capability-parity.authority.v1.json`: `java` is an obligation target. `docs/capability-parity-ledger.md`
  is regenerated: 0 failures, no mandatory mechanic missing for java, every semantic class and every
  `PARITY` capability includes java. The one capability csharp, node and python share that java
  does not carry is `sda-governed-filesystem-output-port.v1`, recorded `PARITY_OWED` with KV-004 as its
  exit: it closes when the other kernels' suppliers move to the host, not when java adds one.
- `sda-platform-capabilities.semantic-authority.json`: a java catalog entry for every java registry
  entry and for `sda-json-cli.v1` (the kernel entry), each with the python sibling's mechanics.
- `java-mechanic-registry.authority.v1.json`: the ten execution patterns, the declared-change,
  generic capability-invocation and consumer-runtime scheduler providers, and the
  generic-invocation, projected-invocation, declarative value and authority transformation ports and
  projections.
- Execution authorities name java a producer: declared-read port (D17 added), delivery-observation
  sampling, credential redaction (C1-C6), compiled plan cache (P1-P4), resident delivery,
  execution-fact envelope, trusted invocation (java entry declared). New:
  `host-bound-kernel-ports.semantic-authority.json` (H1-H5).
- `runtime-facts-mechanic-parity.semantic-authority.json`: java ADMITTED for the emitter, ingress,
  correlation and outcome-evidence mechanics, UNREGISTERED for the three host-lane mechanics as for
  the other kernels, and its trusted-invocation verifier binding.
- AGENTS.md: the obligation reads csharp, node, python and java.
- `governance/kernel-violation-ledger.v1.json` and `docs/kernel-violation-ledger.md`: the three
  unlisted java platform files (KV-003, KV-004, KV-005, KV-007); the other kernels' hardcoded
  `"tsql"` declared-change dialect and their own declared-change runners (KV-001); their environment
  trusted-channel key (KV-005). The matching estate tasks need the same scope update in the estate.
- `governance/resolver-class-c-baseline.policy.v1.json`: the java kernel boundary is a
  `CLASS_C_HOME` mirroring python's; amendments `java-kernel-parity-wave-1`,
  `java-kernel-parity-wave-3` and `java-kernel-parity-waves-4-5` record every java Class C entry with its sibling's classification,
  successor and revisit trigger, line for line (ceiling 49 files / 11,913 lines before java, 61 / 17,865
  after; the twelve java entries are 5,952 lines). Amendment
  `java-kernel-parity-resident-r3-r6-provider-requirements-q1` records the follow-on's growth of four
  of those entries (61 / 18,370).
- Install manifest and acceptance receipt schemas (`kernel/schemas/sfx-kernel-acceptance.v1.schema.json`
  and every kernel's projected copies, java's included): `java` is a `kernelLanguage`; for java only
  `vaultOnly` is `false` and there is no vault realization or staged dependency (KV-005, no
  third-party dependency); every constraint for csharp, node and python is unchanged in effect.

## 7. Non-goals

- Porting any ledgered surface to java (section 2.2). Where an obligation kernel's suite tests
  ledgered behaviour (credential stores, SQL sessions, process isolation, Windows launcher, MySQL
  source, filesystem output), java has no counterpart and the case is recorded as not applicable,
  not as a pass.
- The Node-only `PARITY_OWED` ports.
- JavaFX presentation (KV-010), go and cpp.
- A java host or live-estate deployment: those are host/consumer work (ADR-0017).

## 8. Exit criteria

- [x] Wave 1: every Wave 1 corpus replays green in java in CI.
- [x] Wave 2: java resolves a host provider profile through the generic resolver and serves declared
      reads only through the bound port; every vector of both declared-read-port corpora that does
      not bind `sda-kernel-built-in-read.v1` is green, and those that do are not applicable under
      D17 (amended 2026-11-30: a kernel without built-in reads cannot run a built-in read step
      without editing the fixtures); the registry carries the execution patterns and scheduler
      providers.
- [x] Wave 3: the java kernel boots, serves concurrent and tagged resident envelopes, and emits the
      root admission facts; java joins the obligation targets.
- [x] Wave 4: nested, projected and generic capability invocation corpora are green.
- [x] Wave 5: declared change and kernel acceptance run in java.
- [x] Follow-on: java replays the parts-and-detached, host-invocations and provider-requirements
      corpora, and the authority names java a producer of R1-R6 and Q1.
- [x] `docs/capability-parity-ledger.md` shows no java gap in any class csharp, node and python
      share, and the runtime-facts registry shows java ADMITTED wherever the other three are.
