# Semantic Authority

Language-neutral semantic laws that govern the kernel schema family but are not fully expressible as portable JSON Schema structural constraints — typically because enforcing them requires comparing values across sibling properties or resolving identity across documents, and standard JSON Schema (draft 2020-12) has no cross-property equality keyword.

## Structure

- **primitives/** - semantic laws about core primitives (semanticId, digest, versioning)
- **operations/** - semantic laws about kernel operations
- **execution/** - semantic laws about runtime execution/testimony
- **transitions/** - semantic laws about scenario transitions

Each law names the schema/property it governs, states the rule, and records why it can't (yet) be enforced structurally. A kernel conformance validator is expected to check these laws at the semantic layer — the JSON Schema family alone is not sufficient to admit or reject an instance against them.

## Files

- `transitions/binding-authority.semantic-authority.json` — a scenario-transition's `bindingAuthorityId` is optional for a direct contract-to-contract pass-through, and mandatory whenever the transition projects or transforms data across distinct contracts. Referenced from `scenario-kernel.schema.json`'s `executionLaws.bindingAuthority` and `scenario-transition.schema.json`'s `bindingAuthorityId`.
- `execution/execution-fact-envelope.semantic-authority.json` — the language-neutral execution-fact envelope: kind vocabulary, identity/dedup, availability ordering, parentage, ingress capture, correlation, request-key, retention and outcome laws. The per-language runtime producers bind to it; the estate's `execution-ingress.v1`, `capability-invocation-boundary.v1`, `estate-activity-request.v1` and `estate-activity-result.v1` contracts consume its facts.
- `execution/delivery-observation-sampling.semantic-authority.json` — per-delivery sampling: the `observation` member of `sfx-command-delivery.v1` decides, once at admission, whether a delivery's execution facts are emitted; an explicitly sampled delivery's stream is bounded by `observation-stream-opened.v1` and `observation-stream-closed.v1` (with a record count); an unsampled delivery does no observation work; emission is asynchronous through one bounded queue per process whose writer execution and results never wait on, and a full queue drops and counts records; a fatal exit or an expired drain deadline leaves the stream incomplete. Rules S1–S12; vectors in `conformance/corpus/delivery-observation-sampling/`.
- `execution/observation-credential-redaction.semantic-authority.json` — no released credential on the observation channel: a provider entry declares `credentialPointers` into its result; the kernel registers those values, and the ones its own credential boundary releases, for the life of the process, and replaces every string that carries one (as itself, JSON-escaped or base64) with `{"redacted": "vault-credential"}` before the telemetry filter and again at the channel. Rules C1–C7 (issue #2); vectors in `conformance/corpus/observation-credential-redaction/`.
- `execution/declared-read-port.semantic-authority.json` — the kernel's declared reads as one generic operation on a host-selected provider (ADR-0020): the host binds `sda-kernel-declared-read-port.v1` in its provider authority, the kernel resolves it through the generic resolver and sends each read as `declared-read-request.v1`, and maps the `declared-read-result.v1`; the kernel chooses no source, and the result's identity fields are the delivery's authority identity. With nothing bound the built-in reads serve (KV-001). Rules D1–D8.
- `execution/trusted-invocation-authority.semantic-authority.json` — the trusted invocation authority: the opaque `trustedContext` channel (strictly separate from business input), the bounded allow/deny decision the per-language verifiers produce, the refusal vocabulary, delegated-budget narrowing and the no-effect-before-the-gate law. Admits `sda-trusted-invocation-authority.v1`; consumed by the invocation boundary and ingress contracts.
