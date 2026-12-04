# Kernel parity and resolver purity audit

- **Status:** evidence.
- **Date:** 2026-12-04.
- **Repository:** `19326cd3`. A merge was in progress, and this audit changed nothing in the tree.
- **In scope:** the csharp, node, python and java kernels under `languages/`.
- **Out of scope:** go, cpp, kotlin and swift; the presentation and UI projects; generated code; tests.

## The rule every language kernel follows

A language kernel is a translator, not a decision-maker. It reads what has been declared, finds the provider the declaration names, calls that provider with the standard envelope, and hands back the standard result or failure. Nothing else.

It must not know what any particular capability, scenario, contract, provider or port is. It must not reach a database, file, network, credential store, process or clock itself; those are host providers. It must not make decisions of its own (validation, formatting, orchestration, fallbacks) that could be written down as declared data. Any such decision belongs in semantic executable JSON (SEJ), which every kernel runs through the same interpreter.

Whatever a kernel does, all four kernels do identically, and the same shared conformance vectors prove it. A kernel has extra code only for what its language needs to resolve, never for an extra feature.

The formal statements are [ADR-0019](decisions/0019-the-profile-schema-is-the-architecture-boundary.md) and the "Provider boundary" and "No-code platform" sections of [AGENTS.md](../AGENTS.md). This audit measures the kernels against them.

## Verdict

Neither parity nor purity holds today.

**The shared core is at parity.** All four kernels implement:
- the same 48 SEJ operators;
- the same 10 execution patterns;
- the same canonical encoding;
- graph validators that emit the same 44 finding codes;
- the same trusted-invocation verifier.

**Around that core it breaks down:**
- every kernel carries code that exists in only one or two languages;
- every kernel names specific ports, providers, capabilities and estate columns inside code that is supposed to be generic;
- every kernel does work, such as installation, runtime compilation, clocks and environment switches, that is not resolution and is not in the violation ledger.

The conformance bar is green anyway, for the reasons in section 1.

## How the evidence was gathered

1. A cross-language module map built from file names, then resolved by reading the code. 49 modules have a counterpart in all four kernels.
2. A scan of runtime code for `sda-*`, `sfx-*` and `sidefx-*` identity string literals. The function-by-function reads found further literals the scan's pattern misses.
3. A coverage scan of `conformance/bindings/*.json`: which suite operations each target binds.
4. A comparison of each file recorded in [governance/resolver-class-c-baseline.policy.v1.json](../governance/resolver-class-c-baseline.policy.v1.json) (K032) with its current line count.
5. Six function-by-function reads, one per area, each covering all four kernels. The areas were:
   - the graph engine;
   - the SEJ engine and encoding;
   - boot, entry and delivery;
   - command, observation and output;
   - provider resolution and capability invocation;
   - credentials, platform effects and the installer.

   The load-bearing claim of each read was re-verified in the code before it went into this document.

**Limits:**
- No conformance suite was run.
- SEJ divergences marked **[run]** were reproduced in node and python. csharp and java were read, not executed.
- Items marked *inferred* were not traced end to end.

**Path prefixes** used below, each a repo-relative directory:

| Prefix | Directory |
|---|---|
| `cs:` | `languages/csharp/src/` |
| `ts:` | `languages/typescript/` |
| `py:` | `languages/python/src/scenario_kernel/` |
| `java:` | `languages/java/src/main/java/scenario/kernel/` |

## 1. Why the conformance bar does not catch this

**An unbound suite does not fail.** `conformance/run.mjs` reports a suite whose operation a target does not bind as "not embodied", and the run stays green.
- Of 137 bound provider profiles, 100 are bound on all four targets.
- Of the 37 that are not, 13 are `sda-conformance-protocol-*` bridge probes, which are language-specific by nature.
- The other 24 are kernel mechanics. Examples:
  - `failure-testimony-record`, `graph-observed-shape`, `root-admission-emission` and `developer-compact-output`: csharp only;
  - `graph-consumer-host` and `mechanic-registry-*`: java only;
  - `testimony-sink`: not node;
  - `built-in-read`: not java.

**The shrink-only rules have no enforcer.**
- [governance/workspace/governance-rules.json](../governance/workspace/governance-rules.json) marks K030 (no domain vocabulary in resolver bodies) and K032 (Class C code only shrinks) as `"enforcement": "hard"`.
- Their evaluators lived under `tools/src/`, which commit `52f4186d` deleted. Nothing in the repository or in CI reads either policy now.
- The result:
  - 36 recorded Class C files are above their highest recorded ceiling, by 4,368 lines in total;
  - python `entry.py` went from 649 to 1,536 lines;
  - about 66 executable files inside the kernel boundaries are not recorded at all.
- K030's planted vocabulary currently has zero hits, but only by chance.

**Some suites test the wrong subject.**
- `resident-session` binds a test harness, not the production resident loop, so the csharp and java production gap in section 4.3 is invisible.
- Several suite decisions rest on false premises (section 6).
- `declared-provider-operation` runs one program per language by decision, so the grammar differences in section 4.3 are never compared.

**No owed suites exist.** [docs/testing.md](testing.md) says each ledgered surface exits through an owed suite. KV-003 to KV-008 are open, but `conformance/owed/` does not exist.

## 2. Security-relevant divergences

| Finding | Evidence |
|---|---|
| **node executes a graph source supplied as invocation input as the authority.** If the input has the shape of a graph source, node runs it instead of the declared graph. The other three kernels have no such path. | `ts:src/kernel/bootstrap/command-carrier.mjs:66-68` (`suppliedGraphInput`), `:564`, `:575-581` |
| **csharp and java default the credential reader to the process environment.** node and python deliberately have no default ("a credential never resolves from the process environment by fallback"). | `cs:ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:27`<br>`java:platform/GovernedEffectContext.java:88`, used at `GovernedEffectPorts.java:113-119`<br>`ts:runtimes/node/native-mechanic-primitives.mjs:71-75`<br>`py:platform/governed_effect_ports.py:50-54` |
| **The trusted-channel key source differs.** java resolves the host-bound port `sda-kernel-trusted-channel-port.v1`. csharp, node and python read the `SDA_TRUSTED_INVOCATION_CHANNEL_KEY*` environment variables. This is ledgered (KV-005, rule H3), but no owed suite moves the three to the port. | `java:kernel/bootstrap/HostBoundPorts.java:18,37-54`<br>`cs:ScenarioKernel/bootstrap/TrustedInvocationAuthority.cs:84-91`<br>`ts:src/kernel/bootstrap/trusted-invocation-authority.mjs:89-96`<br>`py:kernel/bootstrap/trusted_invocation_authority.py:494-512` |
| **node's testimony sink drops `execution-failure-testimony`.** csharp, python and java admit it. | `ts:src/kernel/bootstrap/command-carrier.mjs:661-668`<br>`cs:ScenarioKernel/bootstrap/KernelObservation.cs:297`<br>`py:kernel/bootstrap/observation.py:517`<br>`java:kernel/bootstrap/KernelObservation.java:291` |

## 3. Identity literals inside generic resolver code

All of these are in all four kernels unless the row says otherwise, and none is in the violation ledger.

| Literal or rule | Evidence |
|---|---|
| **Hard-coded "known effect port" lists in the graph compilers.** csharp and node list four ports, python three (no vault), java two (no vault, no filesystem output).<br>All four compilers also accept declared `eventPorts` with `invocation: "effects"`, so the list is redundant. Its differing length means python and java compile a different graph when a plan uses the vault or filesystem-output port without declaring it. | `cs:ScenarioKernel.Adapters/Graph/SemanticExecutionGraphCompiler.cs:100-110`<br>`ts:runtimes/node/semantic-execution-graph/compiler.js:46-51`<br>`py:adapters/semantic_execution_graph_compiler.py:75-79`<br>`java:platform/SemanticExecutionGraphCompiler.java:17-19` |
| **The scheduler re-entry rule is keyed on `operation:sda-authority-transformation-port.v1`.** | csharp `SemanticExecutionGraphScheduler.cs:429,931`<br>node `scheduler.js:341,748`<br>python `execution_graph.py:591,946`<br>java `SemanticExecutionGraphScheduler.java:562,881` |
| **The schedulers project HTTP-exchange evidence** (`httpStatus`, `exchangeCount`, `transportDisposition`, `redactionVerified`). The fields are declared in the kernel's own testimony schema. | csharp `Scheduler.cs:1707-1791`<br>node `scheduler.js:33-54`<br>python `execution_graph.py:101-123`<br>java `Scheduler.java:1734-1757`<br>`kernel/schemas/cell-execution-testimony.schema.json` (`providerEvidence`) |
| **The execution providers synthesize an overlay binding for `sda-schema-contract-admission.v1`**, with a zero digest and `implementationRef: "kernel:native-contract-admission"`. | csharp `SemanticExecutionGraphExecutionProvider.cs:19,151,186-197,239-269`<br>node `:9,37-46,104-124`<br>python `:24,59-74,142-164`<br>java `:14,78,240-295` |
| **`run-declared-graph` capability.** | every `DeclaredOperationCarrier`: csharp `:109`, node `:8`, python `:26`, java `:32` |
| **`read-observation-projection` capability and `observation-projection-request.v1` contract.** | csharp `InvocationBoot.cs:354,362`<br>node `command-carrier.mjs:732,735`<br>python `invocation_boot.py:731,738`<br>java `InvocationBoot.java:50-51` |
| **`authoritySource: "DATABASE"`.** | csharp `CommandCarrier.cs:516`, `InvocationBoot.cs:469`, `RequestNamedCapabilityInvocationProvider.cs:20`<br>node `command-carrier.mjs:834`, `invocation-boot.mjs:363`, `request-named-capability-invocation-provider.mjs:22`<br>python `command_carrier.py:518`, `invocation_boot.py:807`, `request_named_capability_invocation_provider.py:29`<br>java `InvocationBoot.java:770`, `RequestNamedCapabilityInvocationProvider.java:47` |
| **A `dataSource.idPath` + `connectionPath` credential source inside the generic provider resolver.** | csharp `DeclaredProviderResolver.cs:476-484`<br>node `declared-provider-operation.mjs:101-108`<br>python `declared_provider_operation.py:77-84`<br>java `DeclaredProviderOperation.java:307-313` |
| **Estate column names:** `scenario_id`, `namespace_id`, `graph_source`, `content_bytes`, `declaration_generation`, `reuse_key`. | csharp `AuthorityRead.cs:130-152`, `ResidentSession.cs:45-49,97-109`<br>node `authority-read.mjs:89-103`, `entry.mjs:421`<br>python `authority_read.py:160-177`<br>java `AuthorityRead.java:189-211`, `KernelEntry.java:684` |
| **Credential-store provider defaults in runtime configuration:**<br>- `dpapi-credential-store-provider`;<br>- `windows-credential-store-provider` and its module path;<br>- `%LOCALAPPDATA%\sfx\vault`;<br>- `DB_CONNECTION_STRING`;<br>- `queryRowLimit`. | csharp `RuntimeConfiguration.cs:53-59,85-96`<br>node `runtime-configuration.mjs:33-41,62-72`<br>python `runtime_configuration.py:38-40` |
| **Selectors hard-coded in the invocation boot:**<br>- the `interfaces.authority.json` source-path suffix and its recordset shape;<br>- `cli:process-delivery`;<br>- `kind == "cli"`. | csharp `InvocationBoot.cs:182,559-582,655`, with siblings in the other three |
| **A plan `target` default of `"node"`.** | the execution and overlay providers, and the projected invocation in all four (csharp `ProjectedConsumerPlatform.cs:583`, node `admitted-consumer-platform.mjs:42`, python `projected_capability_invocation_provider.py:70`, java `ProjectedCapabilityInvocationProvider.java:65`) |
| **Fixed field names in the observation filters:** `failureMessage`, `payload`, `payloadRef`, `providerEvidence`, `display`. | all four observation filters |
| **Display literals:** `MECHANIC`, `SCENARIO_OUTCOME`, `invoke-scenario`. | all four `DisplayOutput` modules |
| **Consumer-platform port ids switched in code (csharp and python only).** node and java resolve them through the mechanic registry. | csharp `ProjectedConsumerPlatform.cs:448-489,513-519`, `ProjectedEdgeBindings.cs:12-28`<br>python `projected_capability_invocation_provider.py:323,343-352`, `platform/consumer.py:409-417,548-551` |

## 4. Parity breaks

### 4.1 Ledgered debt carried by some kernels and not others

java correctly does not carry these ([docs/request-java-kernel-parity.md](request-java-kernel-parity.md) §2.2). Under the rule above they are still parity breaks. The fix is to delete them from the kernels that carry them, not to add them to java.

| Surface | Carried by | Ledger |
|---|---|---|
| Vault, keychain and secret-service realization; the credential store | csharp, node, python | KV-005, KV-012 |
| Boot credential. Its release functions have no caller in any kernel. | csharp, node, python | KV-005 |
| Process isolation. The three versions are not equivalent: csharp uses an AppContainer and a restricted token (992 lines), python an audit hook (65), node a child_process and fs patch (77). | csharp, node, python | KV-006, KV-012 |
| Built-in read step. Never bound at runtime in csharp or node. | csharp, node, python | KV-001 residue: no open entry since KV-001 closed |
| OS-environment credential provider | csharp, node | KV-005 |
| Process-arguments provider | csharp | KV-006 |
| Governed effect port slices:<br>- HTTP, filesystem output, vault and external credential binding: csharp and python;<br>- the same, split into modules: node;<br>- HTTP and external credential binding only: java. | all four, unevenly | KV-003, KV-004, KV-005 |
| The 20 node platform providers (JSON authority ingestion, proof binding, carrier validation, external-root and tooling providers, and the rest) | node | KV-003 to KV-008 |
| Per-language consumer platform | csharp, node, java (facade) | KV-007. python's `platform/consumer.py` is **not** listed. |

### 4.2 One-language code with no ledger entry

**node**
- Caller-supplied graph authority (section 2).
- `runtimes/node/execution-evidence-evaluators-provider.mjs`: validation plus an `fs.existsSync` check. The registry's `evidenceEvaluators` list is empty in the other three kernels.
- `src/kernel/host/*.ts` (`tool-capability-host`, `load-provider`, `capability-host-ports`):
  - exported but never called;
  - `load-provider` names a `capabilities/sda-tooling` path that no longer exists;
  - K032 wrongly lists these files as primitive surface.
- `runtimes/node/declared-authority-reader.mjs`: a `providerAuthorityRef` pre-read with a filesystem fallback.
- A legacy fallback that matches `source_path` suffixes: `src/kernel/bootstrap/declared-operation-carrier.mjs:15-31`.
- A `resolveMechanic` injection that bypasses `ESTATE_PROVIDER_NOT_PERMITTED`: `declared-operation-carrier.mjs:126-130`.
- `src/kernel/bootstrap/project.mjs` and its routing in `entry.mjs`. The module always throws, so its filesystem writes are unreachable.
- Graph helpers with no runtime caller:
  - `semantic-execution-graph/plan-v3.js`, `plan-v4.js`, `overlay-resolver.js`, `projections.js`;
  - the compiler "obligation" class (python has one too);
  - `topology-verifier.js`, whose only caller is the KV-007 platform.
- A dead `invokeDeclaredCapability` export: `src/kernel/bootstrap/invocation-boot.mjs:384-409`.
- `runtimes/node/native-mechanic-primitives.mjs:21-94`: expands environment and OS locators, and builds an effect context with `fetch`, `randomUUID` and `Date`. The SEJ evaluator imports this module.

**csharp**
- `ScenarioKernel.Adapters/Graph/ExecutionPatternJson.cs`: a typed DTO layer. It causes the for-each divergence D9.
- `JsonCanonicalizer.cs`, the `Json{Contract,Scenario}DocumentReader`/`Writer` modules and `DeclarativeConsumerMechanics.cs`: no callers.
- `ScenarioKernel.Adapters/InMemory/*` and `Telemetry/*`: their only consumer is the KV-007 platform.
- `ScenarioKernel/bootstrap/DeveloperOutput.cs`: reads the `SFX_DEVELOPER_COMPACT` environment switch.
- The declared display profile `display-presentation.seed.v1.json`; the other three hard-code glyphs and blocks.
- Per-cell and per-edge failure records and observed shapes in the scheduler (`SemanticExecutionGraphScheduler.cs:683-738,1382-1450`; `GraphObservationFailures.cs`).
- `ResolveDeclaredTransformation`: `DeclaredOperationCarrier.cs:273-285`.

**java**
- `platform/SemanticExecutionGraphConsumerHost.java` (562 lines). It is a per-language platform entry that §2.2 of the java parity request says java does not have; K032 records it as an interpreter.
- `platform/GovernedEffectContext.java`: an environment credential reader, UUID and clock defaults, a header-shaped `CredentialBinding`, and a loopback-HTTP flag.
- `MechanicRegistry.unresolvedEntries`, and an unused `DeclaredReads.cachedRead`.

**python**
- `platform/consumer.py` (791 lines), the sibling of csharp's `AdmittedConsumerPlatform`. The kernel imports from it at `invocation_boot.py:210` and `adapters/semantic_execution_graph_execution_provider.py:180`.
- `adapters/core.py`:
  - a hand-written JSON Schema subset;
  - in-memory adapters;
  - `DeclarativeConsumerMechanics`;
  - an `AtomicFilesystemArtifactStore` at `:364-381`, whose csharp and java twins are under KV-004.
- A one-shot host session: `kernel/bootstrap/entry.py:587-613`, with a fallback at `:435-446`.

### 4.3 Same module, different behaviour

#### Graph engine

- **Physical-effect record.** node and java emit one (`scheduler.js:497-503`, `SemanticExecutionGraphScheduler.java:182-199`); csharp and python do not.
- **Cell and edge testimony timing.** java emits none, which is why `graph-scheduler-monotonic` is unbound for java.
- **Compiler digest scope.** java digests the whole `sources` object; the others digest only the declared members. java's compilation provider normalizes first, which hides the difference.
- **Mechanic provider edge cases.** The failure root and absent-value refusals differ (csharp `SemanticExecutionGraphMechanicProvider.cs:41-46` against the others). *Inferred.*
- **Execution provider differences:**
  - the v2 dispatch fallback;
  - honouring a declared `executionEmbodimentPlanType`;
  - the `resolveProvider` fallback;
  - the `admitContract` arguments.

#### SEJ engine

The operator set, program profile, patterns and codec are identical. None of the following is pinned by a vector.

| # | Divergence |
|---|---|
| D1 | python parses JSON integers as floats (`parse_int=float`, `semantic_transformation_program.py:201`), so `3` renders as `3.0`. **[run]** |
| D2 | python `length` counts code points; the others count UTF-16 units. **[run]** |
| D3 | node `path` follows prototype properties: `a.length` and `a.constructor` resolve. **[run]** |
| D4 | node reorders integer-like object keys in `canonicalize` and `json-stringify`. **[run]** |
| D5 | Exponent text differs: node `1e-7`, python `1e-07`, csharp and java `1E-07`. |
| D6 | node `includes` and `intersects` compare composite members by reference. **[run]** |
| D7 | python `canonicalize` and `object-values` sort by code point, while its other operators sort by UTF-16. **[run]** |
| D8 | csharp decomposition falls back to participant cells when `exitCellIds` is empty. |
| D9 | A missing `maximumIterations` defaults to 0 in csharp, so an empty collection succeeds where the others refuse (`ExecutionPatternResolvers.cs:323` with `ExecutionPatternJson.cs:92-93`). |
| D10 | Text coercion of `[null, …]` differs. |
| D11 | `includes` with a string container and a non-string value differs. |
| D12 | The regex flavour of `matches` differs (only on the unbudgeted path). |
| D13 | The whitespace set used by `trim` differs. |

The program loader's `matches` grammar is the same hard-coded pattern in all four kernels and is declared nowhere.

#### Boot, entry and delivery

- **Resident host session.** Production resident loops open and settle a host session for each envelope only in node (`entry.mjs:500-516`) and python (`entry.py:1039-1046`). csharp defaults to `DeclaredReadsSession` (`ResidentDelivery.cs:561`), and its `HostResidentSession` has no runtime caller. java uses `declaredReadSlot`.
- **D11 declaration reuse.** Missing in python: `reuse-generation` appears nowhere in the python kernel. csharp, node and java each read it.
- **Split invocation body in node.** node splits the invocation body between `invocation-boot.mjs` and `command-carrier.mjs:423-779`. A nested request-named child in node therefore gets no compile-only stop, altitude admission, sink or failure testimony. *Inferred.*
- **Authority selection.** csharp selects without `scenarioId` (`InvocationBoot.cs:90-95`); the others include it.
- **`--json` output.** csharp prints `ScenarioOutput`, compact by default; node, python and java print the whole outcome, indented. The envelope is indented in node and compact elsewhere.
- **The `project` verb.** node refuses with `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER`; the others refuse with `OPTION_NOT_APPLICABLE`.
- **Signal handling.** Only node and python have it.

#### Provider resolution, registry and capability invocation

- **Platform-binding selection.** node and java select through the registry; csharp and python use hard-coded switches.
- **`sda-declarative-value-port.v1` in linear projected plans.** It is missing in csharp: the switch at `ProjectedConsumerPlatform.cs:460-478` has no case for it.
- **Effect ports.** csharp, python and java resolve them through the registry; node uses a fixed four-port table (`semantic-execution-graph-effect-provider.mjs:13-18`).
- **Scheduler-provider factory rule.** csharp refuses a non-factory entry; the others accept it.
- **Operation-program grammar:**
  - a bare-name call is accepted by node, python and java and rejected by csharp;
  - `static Class.method` is java only;
  - `new X` of any type works in csharp, which scans every loaded assembly (a fallback chain), and in java;
  - a missing release method makes csharp throw and the others skip;
  - each kernel guesses an entry's language differently when the entry does not declare one.
- **Declared reads when the port is unbound.** csharp, java and node one-shot refuse. node resident and python fall back to the host session, and python alone feeds `builtInRead`.
- **Refusal codes.** java says `DECLARED_CONTENT_UNREADABLE` where the others say `DECLARED_READ_CONTENT_UNREADABLE`. node throws a raw `SyntaxError` on a missing `graph_source`.
- **Projected invocation:**
  - an unknown v3 cell mechanic passes in csharp and python and throws in node and java;
  - a file-path `bindingRef`, with a current-directory fallback, is honoured in csharp and node and refused in python and java;
  - identity-admit admits everything only in node.
- **Request-named and provider-requirements:**
  - csharp refuses the carrier-without-boot route;
  - python and java add `scenarioId` to the nested request (*inferred*: `requestDigest` diverges);
  - the unknown-capability refusal codes differ;
  - realization-overlay reuse differs.
- **Schema admission:**
  - csharp uses a hand-written validator;
  - python uses a hand-written subset in `core.py`;
  - java has two hand-written validators and its own JSON writer;
  - node uses ajv behind a 44-keyword guard, but its boot, CLI and delivery checks run raw ajv with the full 2020-12 vocabulary;
  - `schemaDigest` prefix and case handling differ.

#### Credentials and installer

- **The installer's `provision` verb** stores a secret in the vault in csharp, node and python, and java refuses it. That code is in no ledger path.
- **`providerAuthorityPath` in the installed `kernel-host.json`** is written by csharp and java, but not by node or python. *Inferred to matter.*

## 5. Work in every kernel that is not resolution

### 5.1 Platform effects with no ledger path

- **Installers and acceptance harnesses, in all four kernels** (`cs:ScenarioKernel/Install/*`, `ts:src/kernel/install/*`, `py:kernel/install/*`, `java:kernel/install/*`). They:
  - spawn processes: `dotnet publish`, `tsc`, `git`, acceptance children;
  - stage, move and delete files;
  - resolve OS default roots from environment variables;
  - read the clock and generate random ids;
  - provision the vault from stdin;
  - rewrite the estate config (`sfx-project.v1`).

  They are recorded only as K032 Class C. csharp's `KernelInstaller.cs` and `KernelInstallContract.cs` sit in primitive surface, the defect KV-012 describes.
- **`LoadMemoryScenario`, in all four kernels.** It compiles and runs native scenario code at runtime: Roslyn in csharp, `node:vm` in node, an importlib finder in python, javac in java. No registry declares it.
- **Wall-clock defaults:**
  - the `ScenarioKernel` facades;
  - the schedulers;
  - observation, delivery observation and the execution-fact envelope.

  KV-006's exit criteria name the clock, but its paths list none of these. The timelines also read process ids and monotonic timers.
- **Environment switches acting as runtime configuration:** `SIDEFX_OBSERVE`, `SFX_TIMING`, `SFX_TIMING_CAPTURE`, `SFX_OUTPUT_PROFILE`, in every entry. java injects them as a map.
- **Observation channels** write to raw file descriptors on worker threads, in all four kernels.
- **Runtime reads of repository files.** The kernels read the execution-fact-kinds corpus from `conformance/` and the SEJ bundles from `kernel/` while running.

### 5.2 Hand-written bodies whose SEJ successor exists but is not executed

- **Command binding and pipeline.**
  - `kernel/semantic-authority/consumer/command-binding.sej.v1.json` and `command-pipeline.sej.v1.json` are marked TARGET, but no kernel and no runner executes them.
  - All four kernels still hand-write the bodies they replace: the declared reader, input projection and the executed-testimony request.
  - As written, their programs use operators outside the pure profile and `matches` patterns outside the loader grammar, so the program loader cannot admit them yet.
- **`command-envelope.sej`** is executed by kernel acceptance in all four kernels, and never by a carrier.
- **`display-presentation.seed.v1.json`** is consumed by csharp only.
- **`command-output`, `command-timing` and `graph-dispatch-policy`** are executed by all four kernels. This is the pattern working as intended.

## 6. Records that are wrong or stale

**KV-001's closure is contradicted.** It says "No SQL session, data access, connection or data source remains" and that every kernel embodies the generic resident loop. Against that:
- the `dataSource`/`connectionPath` credential source and `authoritySource: "DATABASE"` remain in all four kernels;
- estate column names remain in all four kernels;
- node still has `runtime-configuration.mjs:33-41,62-72` and `delivery-read.mjs:9,14` (`dataAccess`);
- `DATA_ACCESS_*` refusal codes remain (`ResidentSession.cs:100,107`, `entry.mjs:436`, `KernelEntry.java:681`);
- the csharp and java production resident paths do not use the host session.

Its note that node's mssql and mysql2 dependencies remain is itself stale: they are gone.

**The declared-read-port authority was not updated.** In `kernel/semantic-authority/execution/declared-read-port.semantic-authority.json`, rules D1, D9, D13, D14, D16 and D17 still describe built-in reads as waiting for KV-001 to close.

**The violation ledger is missing paths:**
- **KV-003, KV-004, KV-005:**
  - the four graph compilers;
  - node `semantic-execution-graph-effect-provider.mjs` and java `SemanticExecutionGraphEffectProvider.java`;
  - java `GovernedEffectContext.java`;
  - node `native-mechanic-primitives.mjs`;
  - python `adapters/core.py:364-381`;
  - node `project.mjs` and `execution-evidence-evaluators-provider.mjs`;
  - the installers' provision code and vault tables.
- **KV-006:** the clock sources, the installer spawns, and `LoadMemoryScenario` in all four kernels.
- **KV-007:**
  - python `platform/consumer.py` and `platform/projected_capability_invocation_provider.py`;
  - java `SemanticExecutionGraphConsumerHost.java`;
  - node `admitted-graph-platform.mjs` and `projected-capability-invocation-provider.mjs`;
  - csharp `ProjectedEdgeBindings.cs`, `InMemory/*` and `Telemetry/*`.
- **KV-011:** the four `*-reference-host-provider-authority.v1.json` files, and the `implementationRef`s in `sda-platform-capabilities.semantic-authority.json`.

**Two authorities prescribe opposite fixes.**
- `kernel/semantic-authority/consumer/capability-parity.authority.v1.json` lists 20 node-only platform ports under `parityOwed`, with the exit "an admitted csharp and python supplier lands". That means copying them into the other kernels.
- The violation ledger (KV-003 to KV-008) says the same modules leave SDA for the host.
- The parity authority also calls `sda-os-environment-credential-port.v1` node-only, although csharp has `OsEnvironmentCredentialProvider.cs`.

**Suite decisions with false premises:**
- `failure-testimony-record.v1` says the other kernels "build none". node, python and java all build the record.
- `testimony-sink.v1` calls node's gap an entry-shape gap only. node also drops failure testimony.
- `developer-compact-output.v1` says node, python and java write the same output document. They do not (section 4.3).
- `declarative-value-port.v1` and `declarative-state-projection.v1` say csharp embodies neither, which is false for the state projection (`ProjectedConsumerPlatform.cs:485`, `ProjectedEdgeBindings.cs:20`). They also say python delegates to the generic entries; it still branches on ids.
- `mechanic-registry-effect-ports` and `mechanic-registry-platform-binding` say "java alone". csharp and python embody both.

**[docs/request-java-kernel-parity.md](request-java-kernel-parity.md) is out of date:**
- §2.2 says java has no platform entry and no credential surface. `AdmittedConsumerPlatform.java`, `SemanticExecutionGraphConsumerHost.java` and the `GovernedEffectPorts` fallback exist.
- §2.5 says java used the SEJ "instead of porting" the carrier. java ported the hand-written carrier body.
- Line 251 names a retired port.

**[docs/testing.md](testing.md):** it says `graph-consumer-host` and `graph-physical-effect` run on every target. The bindings say otherwise.

**K032:**
- `KernelObservation` (csharp, java) and `observation.py` are classified as rendering. They are a telemetry filter, a testimony sink and fact stamping.
- These are recorded as interpreters, but they are not interpreters:
  - node's effect provider, `native-mechanic-primitives.mjs` and `execution-evidence-evaluators-provider.mjs`;
  - java's `SemanticExecutionGraphConsumerHost.java` and `SemanticExecutionGraphArtifactStoreProvider.java`.
- node `src/kernel/host/*.ts` and the csharp installer files are recorded as primitive surface.
- KV-009's "49 files / 11,913 lines" predates the amended ceiling of 61 files / 18,440 lines.

## 7. Suggested order of work

1. **Security.**
   - Remove node's caller-supplied graph authority.
   - Remove the environment default from the csharp and java credential readers.
   - State an owed suite that moves csharp, node and python to the trusted-channel port.
   - Make node keep failure testimony.
2. **Make the bar see the gaps.**
   - Restore a K030 and K032 evaluator in CI.
   - Make an unbound operation fail for every promoted suite, unless the suite declares the target exempt with a ledger reference.
   - Bind `resident-session` to the production loop.
3. **Replace identity literals with declared data:**
   - compilers use only the declared `eventPorts`;
   - scheduler re-entry becomes a cell attribute emitted by the compiler;
   - contract admission becomes a registry entry, which node and java already declare;
   - csharp and python resolve consumer-platform ports through the registry.
4. **Correct the records.**
   - Reopen KV-001.
   - Add the missing ledger paths.
   - Decide between `capability-parity.authority.v1.json` and the ledger on the node-only ports.
   - Update the declared-read-port authority and the false suite decisions.
5. **Pin the SEJ divergences** D1 to D13 with vectors, and fix each kernel to the declared semantics.
6. **Delete the dead code listed in section 4.2.**

## Appendix: what is at parity

- **SEJ.** The same 48 operators; the 34-operator program profile with identical limits; the 10 execution patterns plus 3 codegen patterns. Every SEJ suite is bound on all four targets.
- **Canonical encoding.** The canonical record and CE1 share the same tag table, the same 16 `CE1_*` and 10 `CANONICAL_RECORD_*` refusal codes, and all five suites on all four targets.
- **Graph engine.**
  - Graph validators emit the same 44 finding codes.
  - Symbol tables, the compiled plan cache and the dispatch policy match; the dispatch policy runs the same SEJ bundle.
  - The overlay, mechanic, compilation and declared-change providers have equivalent scope.
- **CLI invocation contract.** The same function set in all four kernels.
- **Outputs.** `command-output` and `command-timing` run as SEJ in all four kernels.
- **Delivery.** Delivery observation, delivery transport and the R3–R5 port providers are equivalent.
- **Declaration cache.** Equivalent scope.
- **Trusted-invocation verifier.** Delegation, budgets, revocation, issuer and audience, generation, and constant-time comparison. Only the key source differs (section 2).
- **Generated contracts.** All four are projected from `kernel/schemas`. csharp, node and python also keep a second, identical projection (`Contracts/` beside `Generated/`) that java does not.
