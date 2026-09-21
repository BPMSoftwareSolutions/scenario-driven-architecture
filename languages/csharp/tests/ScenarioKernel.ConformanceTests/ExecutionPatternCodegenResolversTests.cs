using System.Diagnostics;
using System.Security;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class ExecutionPatternCodegenResolversTests
{
    private static readonly CodegenPatternContext Context = new(
        "csharp",
        cellId => $"operations[{JsonValue.Create(cellId).ToJsonString()}]");

    [Fact]
    public void Resolvers_declare_codegen_mode_and_emit_for_the_three_patterns()
    {
        Assert.Equal(
            new[] { "sequence", "selection", "recurrence" },
            ExecutionPatternCodegenResolvers.All.Select(resolver => resolver.PatternType));
        Assert.All(ExecutionPatternCodegenResolvers.All, resolver =>
        {
            Assert.Equal("codegen", resolver.Mode);
            Assert.NotNull(resolver.Emit);
        });
    }

    [Fact]
    public void Sequence_codegen_emits_an_awaited_chain()
    {
        var emitted = ExecutionPatternCodegenResolvers.EmitSequence(
            Pattern("sequence", ["cell:first", "cell:second"]),
            Context);

        Assert.Contains("outcome = await operations[\"cell:first\"](current).ConfigureAwait(false);", emitted);
        Assert.Contains("outcome = await operations[\"cell:second\"](current).ConfigureAwait(false);", emitted);
        Assert.Contains("return outcome;", emitted);
    }

    [Fact]
    public void Selection_codegen_emits_a_switch_with_the_declared_default()
    {
        var emitted = ExecutionPatternCodegenResolvers.EmitSelection(
            Pattern(
                "selection",
                ["cell:route", "cell:admit", "cell:hold"],
                decisions:
                [
                    Decision("cell:admit", ["ADMIT"]),
                    Decision("cell:hold", ["HOLD"], isDefault: true)
                ]),
            Context);

        Assert.Contains("switch (routed.Variant)", emitted);
        Assert.Contains("case \"ADMIT\":", emitted);
        Assert.Contains("branchField = \"cell:hold\";", emitted);
        Assert.Contains("default:", emitted);
    }

    [Fact]
    public void Recurrence_codegen_emits_a_bounded_loop_with_cancellation_policy()
    {
        var emitted = ExecutionPatternCodegenResolvers.EmitRecurrence(
            Pattern(
                "recurrence",
                ["cell:loop"],
                recurrence: new ExecutionPatternRecurrence(["CONTINUE"], "STOP", 3, "complete-current")),
            Context);

        Assert.Contains("while (true)", emitted);
        Assert.Contains("iterations >= maximumIterations", emitted);
        Assert.Contains("complete-current", emitted);
        Assert.Contains("RECURRENCE_BOUND_EXCEEDED", emitted);
    }

    [Fact]
    public void Codegen_refuses_malformed_instances_and_unresolved_operation_references()
    {
        var emptySelection = Assert.Throws<InvalidOperationException>(() =>
            ExecutionPatternCodegenResolvers.EmitSelection(Pattern("selection", []), Context));
        Assert.Contains("SELECTION_BRANCH_UNMATCHED", emptySelection.Message);

        var missingRecurrence = Assert.Throws<InvalidOperationException>(() =>
            ExecutionPatternCodegenResolvers.EmitRecurrence(Pattern("recurrence", ["cell:loop"]), Context));
        Assert.Contains("RECURRENCE_BOUND_EXCEEDED", missingRecurrence.Message);

        var unresolved = Assert.Throws<InvalidOperationException>(() =>
            ExecutionPatternCodegenResolvers.EmitSequence(
                Pattern("sequence", ["cell:first"]),
                new CodegenPatternContext("csharp", _ => string.Empty)));
        Assert.Contains("CODEGEN_OPERATION_REFERENCE_MISSING", unresolved.Message);
    }

    [Trait("Cost", "High")]
    [Fact]
    public async Task Emitted_code_runs_to_the_same_outcomes_as_the_execute_resolvers()
    {
        var sequence = Pattern("sequence", ["cell:first", "cell:second"]);
        var selection = Pattern(
            "selection",
            ["cell:route", "cell:admit", "cell:hold"],
            decisions:
            [
                Decision("cell:admit", ["ADMIT"]),
                Decision("cell:hold", ["HOLD"], isDefault: true)
            ]);
        var recurrence = Pattern(
            "recurrence",
            ["cell:loop"],
            recurrence: new ExecutionPatternRecurrence(["CONTINUE"], "STOP", 3, "immediate"));

        var program = DriverTemplate
            .Replace("__SEQUENCE__", ExecutionPatternCodegenResolvers.EmitSequence(sequence, Context), StringComparison.Ordinal)
            .Replace("__SELECTION__", ExecutionPatternCodegenResolvers.EmitSelection(selection, Context), StringComparison.Ordinal)
            .Replace("__RECURRENCE__", ExecutionPatternCodegenResolvers.EmitRecurrence(recurrence, Context), StringComparison.Ordinal);

        var (exitCode, stdout, stderr) = await RunGeneratedProgramAsync(program);
        Assert.True(exitCode == 0, $"generated program failed: {stderr}");
        var lines = stdout.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        Assert.Equal(3, lines.Length);

        var sequenceContext = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:first"] = (value, _) => new PatternOutcome(
                JsonValue.Create(value!.GetValue<int>() + 1),
                "NEXT",
                "completed",
                ["route:first"]),
            ["cell:second"] = (value, _) => new PatternOutcome(JsonValue.Create(value!.GetValue<int>() * 2), "NEXT")
        });
        AssertSameOutcome(
            await ExecutionPatternResolvers.ExecuteSequence(sequence, JsonValue.Create(1), sequenceContext.Context),
            lines[0]);

        var selectionContext = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (value, _) => new PatternOutcome(value?.DeepClone(), "ADMIT"),
            ["cell:admit"] = (_, _) => new PatternOutcome(new JsonObject { ["admitted"] = true }, "SUCCESS")
        });
        AssertSameOutcome(
            await ExecutionPatternResolvers.ExecuteSelection(
                selection,
                new JsonObject { ["request"] = "x" },
                selectionContext.Context),
            lines[1]);

        var recurrenceContext = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:loop"] = (value, _) => value!.GetValue<int>() < 2
                ? new PatternOutcome(JsonValue.Create(value.GetValue<int>() + 1), "CONTINUE")
                : new PatternOutcome(JsonValue.Create(value.GetValue<int>() + 1), "STOP")
        });
        AssertSameOutcome(
            await ExecutionPatternResolvers.ExecuteRecurrence(recurrence, JsonValue.Create(0), recurrenceContext.Context),
            lines[2]);
    }

    private static void AssertSameOutcome(PatternOutcome expected, string json)
    {
        var actual = JsonNode.Parse(json)!.AsObject();
        Assert.True(
            JsonNode.DeepEquals(expected.Value, actual["value"]),
            $"value mismatch: '{expected.Value?.ToJsonString()}' vs '{actual["value"]?.ToJsonString()}'");
        Assert.Equal(expected.Variant, actual["variant"]?.GetValue<string>());
        Assert.Equal(expected.Disposition, actual["disposition"]!.GetValue<string>());
        Assert.Equal(
            expected.Routes ?? [],
            actual["routes"]!.AsArray().Select(node => node!.GetValue<string>()));
    }

    private static async Task<(int ExitCode, string Stdout, string Stderr)> RunGeneratedProgramAsync(string program)
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-execution-pattern-codegen", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var adapters = typeof(ExecutionPatternResolvers).Assembly.Location;
            await File.WriteAllTextAsync(
                Path.Combine(root, "Codegen.csproj"),
                ProjectTemplate.Replace("__ADAPTERS__", SecurityElement.Escape(adapters), StringComparison.Ordinal));
            await File.WriteAllTextAsync(Path.Combine(root, "Program.cs"), program);

            var host = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet";
            var startInfo = new ProcessStartInfo(host)
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                WorkingDirectory = root
            };
            startInfo.ArgumentList.Add("run");
            startInfo.ArgumentList.Add("--project");
            startInfo.ArgumentList.Add(Path.Combine(root, "Codegen.csproj"));
            startInfo.ArgumentList.Add("-v:q");
            startInfo.ArgumentList.Add("--nologo");
            startInfo.ArgumentList.Add("-p:UseSharedCompilation=false");

            using var process = Process.Start(startInfo)!;
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            using var cancellation = new CancellationTokenSource(TimeSpan.FromMinutes(3));
            await process.WaitForExitAsync(cancellation.Token);
            return (process.ExitCode, await stdout, await stderr);
        }
        finally
        {
            try
            {
                Directory.Delete(root, true);
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
        }
    }

    private static ExecutionPattern Pattern(
        string patternType,
        string[] participants,
        ExecutionPatternDecision[]? decisions = null,
        ExecutionPatternRecurrence? recurrence = null) =>
        new(
            PatternId: $"pattern:{patternType}",
            PatternType: patternType,
            ParticipantCellIds: participants,
            InputContractId: "input.v1",
            OutputContractId: "output.v1",
            Decisions: decisions ?? [],
            Invariants: [],
            DataRefs: [],
            Recurrence: recurrence);

    private static ExecutionPatternDecision Decision(
        string field,
        string[]? values = null,
        bool isDefault = false) =>
        new(field, values?.Select(value => (JsonNode?)value).ToArray(), isDefault ? true : null);

    private sealed record StepCall(string CellId, JsonNode? Input, string? IterationId);

    private sealed class FakeContext
    {
        private readonly IReadOnlyDictionary<string, Func<JsonNode?, string?, PatternOutcome>> handlers;

        public FakeContext(IReadOnlyDictionary<string, Func<JsonNode?, string?, PatternOutcome>> handlers)
        {
            this.handlers = handlers;
        }

        public List<StepCall> Calls { get; } = [];

        public ExecutionPatternContext Context => new(Step, StepMany, null);

        private ValueTask<PatternOutcome> Step(string cellId, JsonNode? input, string? iterationId = null) =>
            ValueTask.FromResult(Invoke(cellId, input, iterationId));

        private ValueTask<IReadOnlyList<PatternOutcome>> StepMany(IReadOnlyList<string> cellIds, JsonNode? input) =>
            ValueTask.FromResult<IReadOnlyList<PatternOutcome>>(
                cellIds.Select(cellId => Invoke(cellId, input, null)).ToArray());

        private PatternOutcome Invoke(string cellId, JsonNode? input, string? iterationId)
        {
            Calls.Add(new StepCall(cellId, input, iterationId));
            if (!handlers.TryGetValue(cellId, out var handler))
                throw new InvalidOperationException($"UNEXPECTED_STEP: '{cellId}'.");
            return handler(input, iterationId);
        }
    }

    private const string ProjectTemplate = """
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="ScenarioKernel.Adapters">
      <HintPath>__ADAPTERS__</HintPath>
    </Reference>
  </ItemGroup>
</Project>
""";

    private const string DriverTemplate = """
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using ScenarioKernel.Adapters.Graph;

var output = new List<string>();

{
    var operations = new Dictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>>
    {
        ["cell:first"] = value => ValueTask.FromResult(new PatternOutcome(JsonValue.Create(value!.GetValue<int>() + 1), "NEXT", "completed", new[] { "route:first" })),
        ["cell:second"] = value => ValueTask.FromResult(new PatternOutcome(JsonValue.Create(value!.GetValue<int>() * 2), "NEXT"))
    };
    var result = await SequenceCodegen.RunPattern(JsonValue.Create(1), operations);
    output.Add(Describe("sequence", result));
}

{
    var operations = new Dictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>>
    {
        ["cell:route"] = value => ValueTask.FromResult(new PatternOutcome(value?.DeepClone(), "ADMIT")),
        ["cell:admit"] = value => ValueTask.FromResult(new PatternOutcome(new JsonObject { ["admitted"] = true }, "SUCCESS"))
    };
    var result = await SelectionCodegen.RunPattern(new JsonObject { ["request"] = "x" }, operations);
    output.Add(Describe("selection", result));
}

{
    var operations = new Dictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>>
    {
        ["cell:loop"] = value => ValueTask.FromResult(value!.GetValue<int>() < 2
            ? new PatternOutcome(JsonValue.Create(value.GetValue<int>() + 1), "CONTINUE")
            : new PatternOutcome(JsonValue.Create(value.GetValue<int>() + 1), "STOP"))
    };
    var result = await RecurrenceCodegen.RunPattern(JsonValue.Create(0), operations);
    output.Add(Describe("recurrence", result));
}

Console.WriteLine(string.Join("\n", output));

static string Describe(string patternType, PatternOutcome outcome)
{
    return new JsonObject
    {
        ["patternType"] = patternType,
        ["value"] = outcome.Value?.DeepClone(),
        ["variant"] = outcome.Variant,
        ["disposition"] = outcome.Disposition,
        ["routes"] = new JsonArray((outcome.Routes ?? Array.Empty<string>()).Select(route => (JsonNode?)route).ToArray())
    }.ToJsonString();
}

public static class SequenceCodegen
{
__SEQUENCE__
}

public static class SelectionCodegen
{
__SELECTION__
}

public static class RecurrenceCodegen
{
__RECURRENCE__
}
""";
}
