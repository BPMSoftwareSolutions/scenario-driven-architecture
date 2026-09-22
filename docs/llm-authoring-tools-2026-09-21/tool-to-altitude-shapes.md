# Tool-to-altitude shapes — companion to `tool-to-altitude.v1.json`

**Date:** 2026-09-21. **Read-only research artifact.** The JSON file is the machine-readable
counterpart of the tables in `altitude-tool-catalog.md`; this file explains its shape, its
markers and how it was validated. Findings docs cited as `E:` (`C:\lab\repos\sfx-embody`)
and `SDA:` (`C:\lab\repos\scenario-driven-architecture`).

## 1. What the JSON is

One root array of **31 full tool definitions** — the 9 shared tools (S1–S9) plus the 22
altitude-scoped tools from `altitude-tool-catalog.md` §3. The classification counts are the
catalog's §4 summary, unchanged: REUSE_EXISTING 10, COMPOSE_EXISTING 4, AUTHOR_PROFILE 12,
AUTHOR_NEW 5. Every entry carries the full field set in §2; there are no placeholder entries.

## 2. Field contract

| Field | Type | Meaning |
| --- | --- | --- |
| `toolId` | string | The catalog's tool name (S-prefixed tools drop the `S#` label into `catalogRef`). Unique. |
| `catalogRef` | string or absent | `S1`–`S9` for shared tools; absent for altitude-scoped tools. |
| `altitude` | `"shared"` or `"altitude-1"` … `"altitude-11"` | Catalog §3 altitude assignment. |
| `purpose` | string | One-sentence tool purpose, taken from the catalog. |
| `classification` | `REUSE_EXISTING` \| `COMPOSE_EXISTING` \| `AUTHOR_PROFILE` \| `AUTHOR_NEW` | The catalog's §0 vocabulary. |
| `callableToday` | object | `callable` (bool), `status` (`yes` \| `partial` \| `no`), `reason`. Matches the catalog's Today column; the reason records the live/inference caveats. |
| `implementation.mechanism` | string | The declared mechanism that would execute the tool. |
| `implementation.reuse` | string[] | `file:line` or DB-object references, carried from the catalog. |
| `input.contractId` / `output.contractId` | string | Contract id. Where no contract exists yet, a PROPOSED id in the same naming convention. |
| `input.status` / `output.status` | `EXISTING` \| `PROPOSED` | `EXISTING` = declared in the estate (authority `changeContracts`, a declared read/capability, or a kernel schema); `PROPOSED` = named here for the first time. |
| `input.schema` / `output.schema` | object | Minimal JSON-Schema-like shape with real field names, not a complete draft-2020-12 document. `type`, `required`, `properties`, `enum`, `const` only. |
| `admission.kind` | string | The admitted or PROPOSED change kind; `none` for reads. |
| `admission.installer` | string | Granted procedure (or `none`). |
| `admission.receipt` | string | Result/receipt contract (or `none`). |
| `writeClass` | `read` \| `propose` \| `install` \| `content` \| `evaluate` | The write-path matrix class in `tool-execution-and-write-path.md` §3. |

`writeClass` is the tool's **most powerful effect**, but a tool's actual behaviour is still
decided by the declared route: even an `install`-class tool returns a document; the estate's
lifecycle performs the install.

## 3. Status markers and counts

- **EXISTING contracts named in the file** (declared in the estate or a kernel schema):
  `provider-catalogue-request/result.v1`, `provider-configuration-request/result.v1`,
  `provider-binding-change-request/result.v1`, `read-capability-meaning-request.v1`,
  `read-declared-capability-document-result.v1`, `list-capabilities-request/result.v1`,
  `agent-objective-request.v1`, `capability-feature-authoring-request.v1`,
  `canonical-capability-feature.v1`, `bounded-scenario-meaning-request.v1`,
  `scenario-authoring-outcome.v1`, `observation-projection-request.v1`,
  `observation-projection.v1`, `consumer-capability-fixtures.v1`, `declared-change.v1`,
  `change-admitted.v1`, `capability-candidate-bundle.v1`, `capability-candidate-filed.v1`,
  `capability-candidate-receipt.v1`, `sidefx-capability-authority.v1`,
  `scenario-change-installed.v1`, `alignment-evaluation.v1`,
  `governed-model-response-evidence.v1`, `sidefx-semantic-definition.v1`.
- **PROPOSED contracts** are the altitude payload/result contracts from
  `SDA:docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md:284-292`
  plus the four reader/validator contracts this catalog adds
  (`contract-inventory-request/result.v1`, `candidate-receipt-read-request.v1`,
  `schema-contract-admission-request/result.v1`).
- **Tool count by altitude:** shared 9; A1 3; A2 1; A3 1; A4 2; A5 1; A6 3; A7 2; A8 3;
  A9 1; A10 2; A11 3 = 31.
- **Tool count by writeClass:** read 12, propose 1, install 1, content 14, evaluate 3.

## 4. What this file adds over the three context files

The three preceding docs contained **no machine-readable tool definitions**: the catalog is
Markdown tables, `model-tool-substrate.md` has one `wireRequest` JSON example and the two
envelope proposals live in `tool-execution-and-write-path.md`. This JSON turns all 31 rows
into one validated document; it does not restate the prose evidence (each tool links back
via `implementation.reuse`).

`governed-tool-call.v1` / `governed-tool-result.v1` are consumed as the transport envelopes
but are not registered as tools here — see `tool-registry-and-write-sql.md` §3 for their
admission/receipt SQL.

## 5. Validation

```
PowerShell> $j = Get-Content ...\tool-to-altitude.v1.json -Raw | ConvertFrom-Json
TOOLS=31 ; NO_DUPLICATE_IDS
classification: REUSE_EXISTING=10 COMPOSE_EXISTING=4 AUTHOR_PROFILE=12 AUTHOR_NEW=5
altitude counts and writeClass counts as above
```

The JSON parses cleanly and the counts match `altitude-tool-catalog.md` §4 exactly.
