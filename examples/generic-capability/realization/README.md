# Generic capability realization-planning fixture

`fixture.json` is the first admitted input set for registry-backed realization planning. It binds the existing generic capability authority to one registered release, one `ON_DEMAND` policy, one deterministic simulation profile, one responsibility graph, one provider-catalog snapshot, and one coherent planning snapshot. Planning now records one content-addressed policy decision and target-specific expected-artifact projection manifest for each target.

Aliases are registry metadata only. The fixture request uses friendly selectors, records expected digests, and must compile to the same plan as an equivalent request that uses exact digests. This fixture stops at planning and does not assert that a physical realization exists.

`registry-manifest.json` is the durable, closed filesystem-registry snapshot for this example. Each safe relative document reference selects one JSON value, pins the selected value's digest and governing schema, and maps aliases to immutable authority digests. Loading fails on stale documents, invalid authority self-digests, ambiguous aliases, path traversal, or schema violations; successfully loaded values are defensive frozen snapshots.

`adapter-profiles.json` configures the production-facing planning adapters without granting them semantic authority. The policy-decision profile declares the bounded modes and environment classes the evaluator supports. The projector profile binds its implementation identity to the projection authority already pinned by the planning snapshot. Both profile digests are recorded in each target plan, and neither adapter materializes an artifact during planning.

`lifecycle-fixture.json` is contract testimony, not evidence that the fixture was physically deployed. It exercises the next lifecycle boundary: a complete workload-to-intent causal chain, ordered immutable stage evidence, a satisfied proof, successful eviction, and derived `COLD` availability that retains both the registered capability and its historical proof.
