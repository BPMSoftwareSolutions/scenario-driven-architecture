using System.Security.Cryptography;
using System.Text;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.ConformanceTests;

public sealed class LoadMemoryScenarioTests
{
    private const string Base = "embodiments/cap/scenarios/demo/csharp";
    private const string Body = Base + "/body";

    private static string Digest(string content) =>
        "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(content)));

    private static LoadMemoryScenario.MemoryFile File(string relativePath, string content) =>
        new(relativePath, content, Digest(content));

    private static LoadMemoryScenario.MemoryPlan Plan() => new(
        new[]
        {
            File(Body + "/composition.cs", """
                namespace Demo;

                public static class Composition
                {
                    public static object CreateScenario(object? context) => new System.Collections.Generic.Dictionary<string, object?>
                    {
                        ["scenario"] = Helper.Scenario,
                        ["context"] = context
                    };
                }
                """),
            File(Body + "/scenario.cs", """
                namespace Demo;

                public static class Helper
                {
                    public const string Scenario = "demo";
                }
                """)
        },
        new[] { new LoadMemoryScenario.MemoryReceipt(Base, "demo") },
        "demo");

    [Fact]
    public void CompilesABodyFromTheResourceMap()
    {
        var result = LoadMemoryScenario.Load(Plan());
        var outcome = Assert.IsType<Dictionary<string, object?>>(result.CreateScenario(new { observer = (object?)null }));
        Assert.Equal("demo", outcome["scenario"]);
        Assert.Equal(
            new[]
            {
                "sidefx-memory://body/" + Body + "/composition.cs",
                "sidefx-memory://body/" + Body + "/scenario.cs"
            },
            result.Modules.Select(module => module.Id).OrderBy(id => id, StringComparer.Ordinal).ToArray());
        Assert.Equal(result.Modules.Select(module => module.Id), result.Accesses.Where(access => access.Kind == "resource").Select(access => access.Id));
        Assert.Empty(result.ExternalDependencies);
    }

    [Fact]
    public void RejectsADigestMismatch()
    {
        var plan = Plan();
        var files = plan.Files.ToArray();
        files[1] = files[1] with { Digest = "sha256:" + new string('0', 64) };
        var error = Assert.Throws<InvalidOperationException>(() => LoadMemoryScenario.Load(plan with { Files = files }));
        Assert.StartsWith("MEMORY_RESOURCE_DIGEST_MISMATCH", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void RejectsADuplicateResource()
    {
        var plan = Plan();
        var files = plan.Files.Append(plan.Files[0]).ToArray();
        var error = Assert.Throws<InvalidOperationException>(() => LoadMemoryScenario.Load(plan with { Files = files }));
        Assert.Equal("MEMORY_RESOURCE_COLLISION", error.Message);
    }

    [Fact]
    public void RejectsAMissingSelectedScenario()
    {
        var error = Assert.Throws<InvalidOperationException>(() => LoadMemoryScenario.Load(Plan() with { SelectedScenarioId = "absent" }));
        Assert.Equal("MEMORY_SELECTED_SCENARIO_MISSING", error.Message);
    }

    [Fact]
    public void RejectsAnUnadmittedDeclaredDependency()
    {
        var plan = Plan();
        var files = plan.Files.Append(File(Body + "/demo.csproj", """
            <Project Sdk="Microsoft.NET.Sdk">
              <ItemGroup>
                <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
              </ItemGroup>
            </Project>
            """)).ToArray();
        var error = Assert.Throws<InvalidOperationException>(() => LoadMemoryScenario.Load(plan with { Files = files }));
        Assert.Equal("MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:Newtonsoft.Json", error.Message);
    }

    [Fact]
    public void AdmitsABoundInstalledDependency()
    {
        var plan = Plan();
        var files = plan.Files.Append(File(Body + "/demo.csproj", """
            <Project Sdk="Microsoft.NET.Sdk">
              <ItemGroup>
                <PackageReference Include="System.Text.Json" />
              </ItemGroup>
            </Project>
            """)).ToArray();
        var result = LoadMemoryScenario.Load(plan with
        {
            Files = files,
            AdmittedExternalDependencies = new[] { new LoadMemoryScenario.AdmittedDependency("System.Text.Json") }
        });
        Assert.Equal(new[] { "System.Text.Json" }, result.ExternalDependencies.Select(dependency => dependency.Name));
    }
}
