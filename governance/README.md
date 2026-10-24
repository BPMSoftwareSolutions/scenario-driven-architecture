# Workspace Governance

Architectural governance rules and policy enforcement.

## Purpose

This directory documents and enforces the workspace architecture through explicit rules that prevent architectural drift.

## Structure

- **workspace/** - Workspace-level governance and policies
- **kernel-boundary/** - Rules protecting kernel isolation and evolution
- **language-bindings/** - Rules for language binding consistency
- **projection/** - Rules for code generation and projection
- **policies/** - Cross-cutting policies and standards

## Core Rules

The executable-platform violation inventory is
`kernel-violation-ledger.v1.json`; its human view is
`../docs/kernel-violation-ledger.md`, and its law is ADR-0018.

See `workspace/governance-rules.json` for the complete set of enforced rules.

Key governance categories:

1. **Kernel Isolation** (K001-K004)
   - Kernel contains no runtime code
   - Language bindings conform to single kernel specification

2. **Purity** (K002, K005)
   - Generated directories are truly generated
   - Every language has conformance coverage

3. **Autonomy** (K006-K007)
   - Conformance fixtures are canonical and shared
   - Capabilities are independent of language embodiment

4. **Architecture** (K008-K009)
   - Dependency direction is enforced
   - Semantic meaning cannot be redefined locally

5. **Evolution** (K010)
   - Kernel changes are versioned explicitly

## Enforcement

Governance rules are enforced by the **Workspace File System Governor**, a validation system that audits:

- File system structure
- File locations and boundaries
- Schema compliance
- Binding manifest validity
- Cross-file consistency

## Removed scanner enforcement

K029, K030 and K031 remain written law in `workspace/governance-rules.json`, but
their repository-wide scanners were removed with the deleted hand-authored
tooling tree on 2026-09-20. The rules survive as documentation; the automatic
checking does not. See `workspace/k029-k031-enforcement-disposition.v1.json`
and `../docs/tools-and-capabilities-disposition-2026-09-20.md`.

## Adding Rules

When adding architectural constraints:

1. Define rule clearly (what, why, enforcement level)
2. Add to appropriate governance/[category]/ file
3. Update workspace/governance-rules.json
4. Configure validation tooling
5. Document rationale and implications
