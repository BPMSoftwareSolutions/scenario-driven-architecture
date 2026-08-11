# Consumer execution embodiment

`consumer-execution-embodiment-plan.v1` is the immutable boundary between
consumer semantic compilation and a language runtime.

The compiler resolves scenario topology, execution authority, platform
providers, transition projection, and static conformance before a target is
invoked. A language embodiment verifies and applies the plan through its
registered mechanics; it does not load or reinterpret consumer capability or
conformance-query authority.

The first admitted plan applier is the Node consumer platform. The contract is
target-neutral so later language embodiments can apply the same plan shape.

