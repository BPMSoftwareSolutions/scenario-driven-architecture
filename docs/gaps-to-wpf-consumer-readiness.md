## Conclusion

SDA’s C# runtime can support WPF without changing the Scenario Kernel or JMI’s four-scenario circuit. It is not yet ready for direct WPF consumption, however: the generated C# application is currently a console executable, not an embeddable SDK.

A fresh validation passed:

- C# projection: `ADMITTED`
- Fixtures: 3/3 passed
- Mechanics: `RESOLVED`
- Executable origin: `PROJECTED_ONLY`

## Current readiness

| Area | Status |
|---|---|
| JMI scenario execution in C# | Ready |
| Contract validation and cancellation token propagation | Ready |
| Console/JSON delivery | Ready |
| Public in-process execution API | Missing |
| WPF/SDK delivery provider | Missing |
| C# query execution | Missing; all ten queries are currently observed only on Node |
| Strongly typed JMI models | Missing/incomplete |
| Live HTTP acquisition from C# | Missing |
| WPF packaging, DI, progress, and lifecycle | Missing |

The architecture already recognizes `sdk` and `ui` interface kinds, and the compiler derives `sdk-delivery` or `ui-delivery` obligations from them ([interface schema](C:/lab/repos/scenario-driven-architecture/kernel/schemas/consumer-interface-authority.schema.json:27), [mechanic resolver](C:/lab/repos/scenario-driven-architecture/tools/src/consumer-projection/authority/platform-responsibility-resolver.ts:37)). No admitted provider currently satisfies those obligations.

The C# host exposes only `RunAsync`, writes to `Console`, and keeps the useful `ExecuteAsync` method private ([AdmittedConsumerPlatform.cs](C:/lab/repos/scenario-driven-architecture/languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs:18)). The projector always emits an executable project ([consumer-application-provider.ts](C:/lab/repos/scenario-driven-architecture/tools/src/consumer-projection/providers/csharp/consumer-application-provider.ts:15)).

## Recommended implementation path

1. **Add a presentation-neutral C# SDK capability**

   Introduce an admitted `sda-csharp-sdk.v1` provider with a public API conceptually like:

   ```csharp
   Task<ConsumerExecutionResult> ExecuteAsync(
       JsonNode input,
       CancellationToken cancellationToken = default);

   ValueTask<JsonNode?> QueryAsync(
       JsonNode profile,
       string queryId,
       JsonObject? parameters,
       CancellationToken cancellationToken = default);
   ```

   The result should expose the outcome, disposition, execution lineage, observations, and structured diagnostics. It must not use `Console`, command-line arguments, or global application state.

2. **Make the C# projector emit a class library**

   Generate:

   - A reusable capability library.
   - A capability-specific facade such as `JobMarketIntelligenceClient`.
   - Embedded or reliably copied authority documents.
   - An optional CLI executable referencing the same library, preserving current behavior.
   - An immutable, concurrency-safe client suitable for DI registration.

3. **Port inspectable-query delivery to C#**

   JMI’s ten queries are important UI surfaces—filters, rankings, and evidence drill-downs—but query conformance is explicitly Node-only today ([query-closure-observer.ts](C:/lab/repos/scenario-driven-architecture/tools/src/consumer-projection/proof/query-closure-observer.ts:15)). The existing C# transformation engine can underpin a generic query executor.

   Add C# query equivalence tests so all ten query results match Node canonically.

4. **Add target-scoped interface declarations**

   Interface declarations currently apply to every requested projection target. Adding a WPF-only binding to the existing multi-target workspace would therefore demand WPF delivery from Node and Python too.

   Either:

   - Add `projectionTargets: ["csharp"]` to interface bindings and filter mechanics accordingly; or
   - Create a separate C#-only WPF interface workspace over the same capability.

   The second option is the safer initial design.

5. **Decide the type boundary**

   A JSON-based SDK is enough for an MVP. A comfortable WPF API needs generated DTOs or query-result types. The terminal profile schema currently leaves organizations, opportunities, inferences, and trends as generic objects ([profile schema](C:/lab/repos/job-market-intelligence/schemas/job-market-intelligence-profile.schema.json:20)), so useful type generation will require tightening those schemas.

6. **Build the WPF shell**

   The WPF project can target `net10.0-windows` and reference the generated `net10.0` library. It should own presentation concerns only:

   - View state and navigation
   - `ObservableCollection` adaptation
   - Async commands and cancellation
   - Loading/error/empty states
   - Dispatcher marshaling

   Domain filtering, inference, lineage resolution, and rankings must continue to come from the projected query catalog.

## Governance decision

The current invariant says there are no consumer-side coding surfaces and that UI bindings must be projected or supplied by an admitted platform capability ([consumer-platform-invariants.md](C:/lab/repos/scenario-driven-architecture/docs/consumer-platform-invariants.md:3)).

Therefore a normal handwritten WPF application inside the projection-only JMI workspace would currently be nonconformant. We should explicitly choose one of these boundaries:

- **Recommended for the first frontend:** treat WPF as a separate presentation client of the admitted C# SDK, and clarify that presentation-only code may not introduce domain or execution semantics.
- **Strict zero-code interpretation:** create a generic admitted WPF platform capability and project XAML, ViewModels, commands, and bindings from richer UI authority. This is substantially larger.

## JMI scope distinction

The first WPF slice can execute the existing root capability using imported or caller-supplied `publicSourceObservations`.

A WPF application that performs live market observation needs another increment. The live observation workspace depends on external HTTP observation ports ([public observation interfaces](C:/lab/repos/job-market-intelligence/semantic-authority/public-market-observation-interfaces.authority.json:13)) and nested projected-capability invocation ([bridge interfaces](C:/lab/repos/job-market-intelligence/semantic-authority/observe-and-resolve-interfaces.authority.json:11)); those providers currently exist only for Node.

So the practical sequence is:

1. Generated C# SDK and C# query surface.
2. File/fixture-backed WPF analyst experience.
3. Typed models and polished presentation.
4. C# live-observation and nested-capability providers—or an admitted remote API.

A subprocess wrapper around the existing CLI could produce a quick prototype, but it should not become the supported WPF integration surface.