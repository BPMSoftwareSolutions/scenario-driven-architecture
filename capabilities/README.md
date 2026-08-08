# Scenario Capabilities

Application domain capability definitions independent of runtime language.

## Purpose

Capabilities represent reusable business domain scenarios and contracts that can be embodied in any supported language without moving the capability definition itself.

## Structure

- **system/** - Platform system capabilities
- **examples/** - Example capability implementations

Each capability contains:

```
capability-name/
├── feature/
│   └── *.feature          (Gherkin specifications)
├── scenarios/
│   ├── *.json             (Scenario definitions)
│   └── *.contract.json    (Scenario contracts)
├── contracts/
│   ├── inputs/            (Input contract definitions)
│   └── outcomes/          (Output contract definitions)
├── semantic-authority/
│   └── events/            (Event type definitions)
└── fixtures/              (Test data and examples)
```

## Key Principle

Capability semantic authority lives **outside** language implementations. This means:

```
Capability authority → C# embodiment
                    → Node embodiment
                    → Python embodiment
                    → Java embodiment
```

Language implementations consume the capability definition; they don't define it.

## Adding a Capability

1. Create capability directory under system/ or examples/
2. Define scenarios in language-neutral JSON
3. Specify contracts for inputs and outcomes
4. Add Gherkin feature files describing behavior
5. Create fixtures for testing
6. Language implementations project the capability as needed

## Relationship to Kernel

Capabilities use kernel-defined types (Scenario, Input, Event, Outcome) but add semantic meaning specific to the business domain.
