# Execution binding mechanics (live database reference)

**Status:** Reference from live-database research (2026-09-25, lanes R3/R4). Migration `.sql` files
are not source truth; the rows are. Base tables only; no views or functions in query results.

**Content decode (required):** `source.content_object.content_bytes` is UTF-8 `varbinary`, not
base64. Read semantics with:
`CONVERT(nvarchar(max), CONVERT(varchar(max), content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)`.
Verified: `definition_digest = content_digest`, and `byte_length = DATALENGTH`.

---

## 1. Table map (binding chain)

```text
capability → capability_version → estate_capability
capability_scenario → scenario → scenario_version → scenario_event → execution_authority
  → execution_authority_version → execution_operation → operation_port_invocation
  → port_version → port → semantic_object_definition → source.content_object
provider-side (registered path): provider → provider_definition
  → provider_capability_implementation → platform capability
provider-side (blueprint path): blueprint_version → provider_slot → slot_port_requirement
  → provider_port_implementation → provider_binding → binding_port_implementation
```

| Table | Role | Key columns |
| --- | --- | --- |
| `model.operation_port_invocation` | operation → port version (one per operation) | PK `execution_operation_pk`; FK `port_version_pk` |
| `model.port` / `port_version` | port identity / content-addressed version | UQ(`namespace_pk`,`port_id`); `port_version` UQ(`port_pk`,`definition_digest`) |
| `model.execution_operation` | operation row | PK; UQ(`execution_authority_version_pk`,`ordinal`) |
| `model.provider` / `provider_definition` | provider identity / **the version table** (no `provider_version`) | PK; UQ(`provider_pk`,`definition_digest`) |
| `model.provider_capability_implementation` | provider implements a platform capability | PK(`provider_definition_pk`,`capability_version_pk`,`role`) |
| blueprint/slot tables | optional embodiment path | empty for both execution boundaries below |

**Required for an execution binding:** the full chain is NOT NULL and FK-reachable; one event per
scenario version; one port per operation; `estate_capability`/`estate_definition` give the selected
row. **No triggers in `model`/`source`** — constraints plus authoring procedures enforce shape.

**Optional and empty for these capabilities:** every blueprint/slot/binding table
(`provider_slot`, `slot_port_requirement`, `provider_port_implementation`, `provider_binding`,
`binding_port_implementation`, `provider_slot_operation`, `blueprint_version`).

---

## 2. The two declared execution boundaries

**Graph execution** — `execute-semantic-execution-graph`:
```
platformCapabilityId  sda-semantic-execution-graph-execution-port.v1
providerId            sda-semantic-execution-graph-execution.executeSemanticExecutionGraph
PROVIDER namespace    sidefx:providers
module                ../scenario-driven-architecture/languages/typescript/runtimes/node/semantic-execution-graph-execution-provider.mjs
export                executeSemanticExecutionGraph
declarationProfile    sda-platform-provider-implementation.v1
configuration          rootExecutionId: execution:for-each-parity
                       providers[]: parity fold/compare profiles (conformance/execution-graph/providers/parity-providers.node.mjs)
current selected port dropped configuration.providerId (historic version carried it)
```

**Plan embodiment** — `consumer-execution-provider`:
```
platformCapabilityId  sda-embodiment-plan-port.v1
declared boundary     embodiment-plan-provider.planCapabilityEmbodiment  (src/resolvers/node/embodiment-plan-provider.mjs, export planCapabilityEmbodiment, sda-estate-provider-implementation.v1)
capability provider   consumer-execution-provider.executeConsumerPlan    (src/resolvers/node/consumer-execution-provider.mjs, export executeConsumerPlan)
configuration         authoritySource DATABASE; inputAdmission requires plan/scenario/scenarioInput/
                      executionAuthority/providerBindings/authorityIdentity/inputAdmitted;
                      expression maps carrier.* into the execution, input.execution into execution
```

Caveat: neither boundary `platformCapabilityId` has a `model.capability` row and neither boundary
`providerId` has a `model.provider` row; they exist as PORT semantics plus PROVIDER semantic objects.

**Verified binding correction (2026-09-25):** `model.bind_provider` with
`sda-semantic-execution-graph-execution.executeSemanticExecutionGraph` refuses
`PROVIDER_NOT_FOUND` — the graph provider is a `sidefx:providers` semantic object only, not a
registered `model.provider`. The admitted execution boundary for capability invocation is
`ScenarioKernel.NodePlatform.Execution.ProjectedCapabilityInvocationAndBinding` (registered,
`provider_pk` 41, profile `sda-platform-capability-catalog.v1`, mechanics `event-port-invocation`,
`projected-capability-invocation`, `parent-carrier-preservation`, `nested-execution-lineage`,
`pinned-capability-binding`; implementationRef `languages/typescript/runtimes/node/admitted-consumer-platform.mjs`)
with `platformCapabilityId sda-projected-capability-invocation-port.v2`. Its v1 sibling
(`ScenarioKernel.NodePlatform.Execution.ProjectedCapabilityInvocation`, `sda-projected-capability-invocation-port.v1`)
lacks the binding/lineage mechanics.

---

## 3. Procedures that change a port/provider binding

| Procedure | Signature | Effect | Idempotence |
| --- | --- | --- | --- |
| `model.bind_provider` | `@capability_id, @mechanic_id (port id), @provider_id, @platform_capability_id, @configuration_json` | mints content-addressed `port_version`, sets `platformCapabilityId` + `configuration`, re-points **all** invocations of the port, ensures `provider_capability_implementation` | repeat is a no-op |
| `model.replace_port_configuration` | `@namespace, @port, @configuration_json` | replaces only `configuration`, preserves `platformCapabilityId`, mints `port_version`, re-points all invocations | second call `already_installed` |
| `model.bind_provider_port` | `@capability_id, @port_id, @platform_capability_id, @provider_id, @scenario` | scenario-level: builds operations/port_bindings and calls `declare_scenario`; only the re-declared authority version's invocation is re-pointed | repeat is a no-op |
| `model.declare_provider_port` | `@namespace_id, @port_id, @platform_capability_id` | PORT semantic object/definition only; no `model.port` or `port_version` | repeat keys identical |
| `model.add_provider` / `configure_provider` | provider document members | provider identity/definition + capability links | **not idempotent** (duplicate digest error 2627) |
| `model.install_model_placement_change` | `@document` | generic installer for an unlinked port; refuses on a linked port unless the candidate digest is identical | `already_installed` or `MODEL_PLACEMENT_REVISION_REFUSED` |
| `model.install_provider_binding_change` | `@document` | HTTP/equity-specific route installer (13 required document fields) | early `already_installed` telemetry |

Refusals observed: `PROVIDER_NOT_FOUND`, `PLATFORM_CAPABILITY_NOT_FOUND`, `MECHANIC_NOT_FOUND`,
`PLATFORM_CAPABILITY_REQUIRED`, `PLACEMENT_PORT_NOT_FOUND`, `PLACEMENT_CONFIGURATION_REQUIRED`,
`PLACEMENT_TRANSACTION_REQUIRED`, `PLACEMENT_MECHANISM_UNSUPPORTED`, `MODEL_PLACEMENT_REVISION_REFUSED`.

---

## 4. Verified recipes (rolled-back dry runs)

**A — re-bind an existing operation port (single call):**
```sql
EXEC model.bind_provider
 @capability_id=N'<capability>', @mechanic_id=N'<port_id>',
 @provider_id=N'<provider>', @platform_capability_id=N'<platform capability>',
 @configuration_json=N'{"providerId":"<provider>", ...}';
```
Verified: new `port_version`, invocations re-pointed, repeat no-op.

**B — re-bind through the capability's scenario:** `model.bind_provider_port` with the same ids and
the capability's scenario faces. Verified: only the re-declared authority version re-pointed.

**C — change configuration only, keep platform capability:** `model.replace_port_configuration`.
Verified: new version, platform preserved, repeat `already_installed`.

**D — port exists only as a semantic declaration:** `declare_provider_port`, then `INSERT model.port`,
then recipe A. `declare_provider_port` alone is insufficient for `bind_provider`.

---

## 5. Not determinable from base tables

- Runtime interpretation of inline `configuration.providers[]` versus registered
  `provider_capability_implementation` rows is resolver code, not rows.
- Whether `bind_provider`'s raw-byte digest and `put_semantic_definition`'s canonical digest
  coincide for materially identical semantics.
- A successful end-to-end `install_provider_binding_change` install (only its refusals observed).

## 6. Change log

| Date | Change |
| --- | --- |
| 2026-09-25 | Created from live research (lanes R3/R4): binding chain, two execution boundaries, binding procedures, recipes A–D, refusals, caveats |
