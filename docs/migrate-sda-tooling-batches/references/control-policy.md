# Controlled migration policy

## Authority boundary

| Concern | Authority |
|---|---|
| Semantic IDs and responsibility | Existing SDA authority |
| Feature prose and user-story wording | Gemini candidate testimony |
| Input/output shape | Closed admitted contracts |
| Behavior partitions | Fixtures derived from legacy behavior and requirements |
| Observable equivalence | Frozen legacy provider oracle |
| Obligation disposition | Frozen legacy obligation oracle |
| Cross-target portability | Node, Python, and C# fixture execution |
| Active implementation | Responsibility provider binding |
| Retain or roll back | Deterministic conveyor plus full-gate exit code |

Gemini cannot supply executable mechanics, choose the replacement provider, alter the oracle, declare conformance, or promote itself.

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
| Cross-target mismatch | Diagnose shared semantic/platform behavior; add a regression test before continuing |
| Legacy-oracle mismatch | Correct transformation or fixture authority; do not update the oracle to match the candidate |
| Direct legacy construction bypasses binding | Repair and test the operational seam before promotion |
| Full gate fails | Require exact rollback, stop remaining promotions, and calibrate |
| Windows path exhaustion | Use a governed short physical workspace alias while retaining semantic identity |
| Nondeterministic or side-effecting behavior discovered | Remove capability from this batch and design a dedicated effect authority |

## Scaling rule

Start with a batch size of three.

- **Scale by at most two**, to a maximum of five, only when every capability used one schema-valid Gemini attempt, passed verification, retained promotion, required no unresolved shared-platform correction, and passed the final audit.
- **Hold the same size** when all promotions succeed but the batch exposes a reusable platform or archetype gap. Fix and regression-test the gap before the next batch.
- **Shrink to one** after rollback, unexplained oracle drift, nondeterminism, or an operational seam failure. Resume larger batches only after one clean calibration capability.

Never use `tooling:run` to promote an unreviewed backlog. Use serial `tooling:promote` calls for controlled batches.

## Completion evidence

For each capability require:

- raw request and response file hashes;
- structured candidate hash;
- Gemini provider/model identity and one-attempt proof;
- exact canonical-feature wording binding;
- target fixture results;
- legacy outcome equality and obligation dispositions;
- projection manifest/runtime digest evidence;
- full-gate executable, arguments, exit code, duration, and output hashes;
- final active provider ID, implementation reference, and protocol;
- updated inventory state `PROMOTED`.

Retain the legacy oracle after promotion for repeat projection and upgrade equivalence testing.

