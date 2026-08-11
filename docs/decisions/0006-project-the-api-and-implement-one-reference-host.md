# ADR-0006: Project the API and implement one reference host

**Status:** Accepted

**Date:** 2026-08-11

## Context

SDA needs a public, polyglot interface without making a transport description canonical or creating five independent security and runtime products.

## Decision

Add SDA interface authority and compile it into a target-neutral API operation graph. Project that graph to a bounded OpenAPI 3.1.2 profile and generate client SDKs. OpenAPI, generated clients, and HTTP remain derived artifacts with stable SDA lineage.

Implement one Node/TypeScript reference host first because the current control/data-plane application services and durable orchestrator are TypeScript. The host derives trusted context and delegates; it does not decide capability meaning. Additional server hosts require a concrete deployment profile and independent admission.

## Consequences

- Five client ecosystems can share one wire contract without five server products.
- The OpenAPI generator and configurations must be pinned and proven against a shared corpus.
- The public submission DTO remains smaller than internal `ExecutionRequest` and cannot assert trusted tenant, subject, environment, region, time, or trace facts.
- `http` versus `api` vocabulary must be resolved before interface authority v1 is admitted.

## Conformance implications

`API_PROJECTION_CONFORMANT`, `API_HOST_CONFORMANT:<profile>`, and `WIRE_EQUIVALENCE_CONFORMANT:<language>` remain separate claims. Compilation alone is insufficient.
