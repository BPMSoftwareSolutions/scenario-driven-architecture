# Public interface authority

This tree owns canonical public interface authority. It does not own capability meaning, runtime hosting, OpenAPI documents, generated SDKs, authentication providers, or transport mechanics.

`api` is the canonical interface kind in `interface-binding.v2` and `capability.v3`. The v1 binding remains frozen with the legacy `http` spelling; v2 admits that spelling only as a deprecated migration input, and the explicit normalizer maps it to `api`. New authority must use `api`; HTTP is a later transport projection.

`sda-api/` contains the first realization and execution API authorities, their content-addressed contract catalog, the fixture that composes them with their source capability scenarios, and the content-addressed `sda-openapi-sdk-profile.v1`. The `api-interface-projection` tooling capability first verifies those sources and derives the target-neutral operation graph, then independently projects an in-memory OpenAPI 3.1.2 description. The profile owns the bounded transport vocabulary; the description retains `x-sda-*` lineage and equivalence mappings but contains no deployment server authority. Hosting, SDK materialization, and publication remain separate later capabilities.
