# Controlled migration policy

## Authority boundary

| Concern | Authority |
|---|---|
| Semantic IDs and responsibility | Existing SDA authority |
| Feature prose and initial complete companion scaffold | Gemini candidate testimony |
| Raw request and response | Immutable retained testimony |
| Derived companion workspace curation | Human or governed agent, bound to exact deterministic findings and before/after hashes |
| Artifact names and allowed candidate surface | Harness-owned bounded authoring profile |
| Input/output shape | Closed admitted contracts |
| Behavior partitions | Fixtures derived from legacy behavior and requirements |
| Observable equivalence | Frozen legacy provider oracle |
| Obligation disposition | Frozen legacy obligation oracle |
| Cross-target portability | Node, Python, and C# fixture execution |
| Durable projection receipt | Version-controlled physical `capabilities/<capability-id>` workspace and hash-complete projection manifest |
| Active implementation | Responsibility provider binding |
| Retain or roll back | Deterministic conveyor plus full-gate exit code |

Gemini may author declarative authority, contracts, transformations, and
fixtures only as candidate testimony. It cannot supply executable source,
choose the replacement provider, alter the oracle, declare admission or
conformance, claim projection success, or promote itself.

Preserve the raw testimony. Derive an editable workbench rather than discarding
a useful scaffold. A human or governed agent may correct bounded declarative
defects when each edit cites admitted authority or an exact deterministic
finding and retains source/derived hashes. Never edit projected executable
source. Regenerate the entire scaffold only when it is incomplete, semantically
misidentified, broadly unusable, executable-bearing, or explicitly rejected by
the steward.

## Batch admission profile

Admit a capability to the current batch only when all answers are yes:

1. Is its inventory state `FEATURE_REQUIRED`?
2. Is its behavior deterministic for fixed input?
3. Can the behavior be expressed as a pure transformation without external effects?
4. Can all meaningful partitions be represented as portable JSON fixtures?
5. Is a frozen legacy provider available as an exact outcome oracle?
6. Is its obligation available, or can an equivalent independent disposition oracle be admitted?
7. Can the real operational binding seam be identified and tested?
8. Is it independent of the other candidates selected for this batch?

Defer the candidate if any answer is no. Record the missing prerequisite rather than expanding scope silently.

## Minimum partition analysis

Derive partitions from the actual legacy implementation. Consider at least:

- each recognized enum or status branch;
- missing, null, empty, malformed, and unrecognized values;
- empty and multiple-item collections;
- ordering and duplicate behavior;
- preservation of unrelated input fields;
- normalization boundaries;
- error versus returned-evidence behavior;
- every distinct obligation disposition, including `NOT_OBSERVABLE` when applicable.

Do not assume a conventional interpretation when the legacy provider implements a surprising edge case. Preserve it explicitly or obtain authority to change it as a separate task.

## Failure response

| Signal | Response |
|---|---|
| Gemini request rejected or requires a second attempt | Hold batch size; repair the closed request before retrying as a new authorized run |
| Candidate identity or wording hash mismatch | Reject testimony and restore exact binding data |
| Local JSON, schema-vocabulary, path, connector, catalog, or fixture defect | Preserve raw testimony; minimally curate the derived workbench; retain the finding and before/after hashes; rerun the gate |
| Reviewer diagnosis conflicts with deterministic evidence | Retain reviewer testimony but do not edit or regenerate from it; use the deterministic receipt |
| Scaffold is missing artifacts or requires broad semantic replacement | Retain it as testimony and request one new complete generation |
| Cross-target mismatch | Diagnose shared semantic/platform behavior; add a regression test before continuing |
| Legacy-oracle mismatch | Correct transformation or fixture authority; do not update the oracle to match the candidate |
| Direct legacy construction bypasses binding | Repair and test the operational seam before promotion |
| Full gate fails | Require exact rollback, stop remaining promotions, and calibrate |
| Windows path exhaustion | Use a governed short physical workspace alias while retaining semantic identity |
| Nondeterministic or side-effecting behavior discovered | Remove capability from this batch and design a dedicated effect authority |

## Scaling rule

Start with a batch size of three.

- **Scale by at most two**, to a maximum of five, only when every capability produced a complete scaffold, retained full curation lineage, passed verification, retained promotion, required no unresolved shared-platform correction, and passed the final audit.
- **Hold the same size** when promotions succeed but the batch exposes a repeated curation pattern or reusable platform/archetype gap. Feed the pattern into the authoring profile and regression-test it before the next batch.
- **Shrink to one** after rollback, unexplained oracle drift, nondeterminism, or an operational seam failure. Resume larger batches only after one clean calibration capability.

Never use `tooling:run` to promote an unreviewed backlog. Use serial `tooling:promote` calls for controlled batches.

## Completion evidence

For each capability require:

- one version-controlled physical `capabilities/<capability-id>` workspace;
- semantic source authorities and every required target projection in that
  workspace;
- a tracked `projected/projection-manifest.json` whose listed hashes exactly
  match every physical projected file;
- raw request and response file hashes as authoring lineage testimony, never as
  a substitute projection receipt;
- structured candidate hash as authoring lineage testimony;
- every changed artifact's source hash, derived hash, exact finding, and edit operation;
- final workbench hash set and unchanged-artifact count;
- Gemini provider/model identity and one-attempt proof;
- exact canonical-feature wording binding;
- target fixture results;
- legacy outcome equality and obligation dispositions;
- physical projection-manifest/runtime digest equality;
- full-gate executable, arguments, exit code, duration, and output hashes;
- final active provider ID, implementation reference, and protocol;
- updated inventory state `PROMOTED`.

Retain the legacy oracle after promotion for repeat projection and upgrade equivalence testing.

Ignored `artifacts/live` files, mutable workbenches, reports, and standalone
attestations are diagnostic testimony only. They cannot satisfy projection,
verification, promotion, or completion gates.
