using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class KernelObservationTests
{
    [Fact]
    public void Testimony_sink_admits_only_the_selected_altitudes_and_stamps_the_emission_time()
    {
        var observed = new List<JsonObject>();
        var sink = KernelObservation.CreateTestimonySink(
            new HashSet<string>(StringComparer.Ordinal) { "scenario" },
            new Dictionary<string, string?>(StringComparer.Ordinal),
            () => false,
            entry => observed.Add(entry));

        sink(new JsonObject { ["testimonyType"] = "cell-execution-testimony.v1", ["cellAltitude"] = "provider", ["cellId"] = "dropped" });
        sink(new JsonObject { ["testimonyType"] = "cell-execution-testimony.v1", ["cellAltitude"] = "scenario", ["cellId"] = "kept" });
        sink(new JsonObject { ["testimonyType"] = "edge-execution-testimony.v1", ["destinationCellId"] = "unknown" });

        Assert.Single(observed);
        Assert.Equal("kept", observed[0]["cellId"]!.GetValue<string>());
        Assert.NotNull(observed[0]["observedAt"]);
    }
}
