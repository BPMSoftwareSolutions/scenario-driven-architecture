using System.Text.Json;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.ConformanceTests;

// Projected from kernel/schemas/scenario-execution-vector-fixture.schema.json
// and scenario-execution-vector-expectation.schema.json.

public static class FixtureJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
}

public sealed record AdmissionBehavior(string Outcome, JsonElement? AdmittedValue = null);

public sealed record ExecutionBehavior(string Outcome, JsonElement? CandidateOutcome = null);

public sealed record ExecutionVectorFixture(
    string FixtureId,
    string ExpectationId,
    Scenario Scenario,
    JsonElement Input,
    AdmissionBehavior AdmitInput,
    ExecutionBehavior? ExecuteEventAuthority = null,
    AdmissionBehavior? AdmitOutcome = null,
    string? Description = null);

public sealed record ExpectedResult(string Disposition);

public sealed record ExecutionVectorExpectation(
    string ExpectationId,
    string FixtureId,
    ExpectedResult Expected);
