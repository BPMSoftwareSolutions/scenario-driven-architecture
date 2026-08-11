# TypeScript language ecosystem

This ecosystem owns the TypeScript Scenario Kernel implementation, JavaScript runtime adapters, and TypeScript-based presentation providers. Node is a runtime target inside this ecosystem; it is not modeled as a programming language.

## Layout

```text
src/                         TypeScript Scenario Kernel implementation
test/                        kernel conformance and projection tests
binding/                     Node-hosted TypeScript language binding
conformance/                 language-binding evidence
projection/                  TypeScript target registration
runtimes/
  node/                      Node-native mechanic providers and plan applier
  browser/                   browser-native runtime mechanics
presentation/
  react/                     React presentation provider
  browser-dom/               DOM presentation provider
```

The Node plan applier admits a digest-pinned `consumer-execution-embodiment-plan.v1`. It does not load or interpret application capability, query, execution-authority, projection-authority, or presentation-authority documents. Those authorities are resolved by the projection compiler, which emits normalized scenario nodes, mechanic bindings, and compiled conformance closures.

## Commands

From this directory, run `npm ci` and `npm test`. From the repository root, run `npm run test:all` for the cross-language gate.
