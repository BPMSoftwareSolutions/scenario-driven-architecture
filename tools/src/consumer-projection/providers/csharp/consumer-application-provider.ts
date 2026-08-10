import path from "node:path";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerApplicationProvider, ConsumerApplicationProviderInput } from "../consumer-application-provider.js";

function entry(relativePath: string, content: string): ConsumerProjectionPlanFile {
  return Object.freeze({ relativePath, content, digest: sha256(content), sourcePointers: ["languages/csharp/src/ScenarioKernel.Platform"], target: "csharp" });
}

export function resolveAdapterProjectRef(repositoryRoot: string, projectedCsharpDir: string): string {
  const adapter = path.resolve(repositoryRoot, "languages", "csharp", "src", "ScenarioKernel.Platform", "ScenarioKernel.Platform.csproj");
  return path.relative(projectedCsharpDir, adapter).replaceAll("/", "\\");
}

export function renderProgram(): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\nusing ScenarioKernel.Adapters.Consumer;\nreturn await AdmittedConsumerPlatform.RunAsync("authority/application-binding.csharp.json", args);\n`;
}

export function renderSdkProject(adapterProjectRef: string): string {
  return `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="${adapterProjectRef}" />\n  </ItemGroup>\n  <ItemGroup>\n    <Compile Remove="Program.generated.cs" />\n  </ItemGroup>\n  <ItemGroup>\n    <Content Include="..\\application-binding.csharp.json" Link="authority\\application-binding.csharp.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\capability.json" Link="authority\\capability.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\query\\conformance-query.csharp.json" Link="authority\\query\\conformance-query.csharp.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\fixtures\\fixtures.json" Link="authority\\fixtures\\fixtures.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\projection-conformance.json" Link="authority\\projection-conformance.json" CopyToOutputDirectory="PreserveNewest" Condition="Exists('..\\projection-conformance.json')" />\n  </ItemGroup>\n</Project>\n`;
}

export function renderCliProject(adapterProjectRef: string): string {
  return `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="ProjectedConsumerSdk.generated.csproj" />\n    <ProjectReference Include="${adapterProjectRef}" />\n  </ItemGroup>\n  <ItemGroup>\n    <Compile Remove="ProjectedConsumerClient.generated.cs" />\n  </ItemGroup>\n</Project>\n`;
}

export function renderSdkClient(): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\n#nullable enable\nusing System.Text.Json.Nodes;\nusing ScenarioKernel.Adapters.Consumer;\n\nnamespace ScenarioKernel.ProjectedConsumer;\n\npublic sealed class ProjectedConsumerClient\n{\n    private readonly string _bindingPath;\n\n    public ProjectedConsumerClient(string bindingPath)\n    {\n        _bindingPath = bindingPath;\n    }\n\n    public static ProjectedConsumerClient CreateDefault() =>\n        new(Path.Combine(AppContext.BaseDirectory, "authority", "application-binding.csharp.json"));\n\n    public Task<AdmittedConsumerPlatform.ConsumerExecutionResult> ExecuteAsync(JsonNode input, CancellationToken cancellationToken = default) =>\n        AdmittedConsumerPlatform.ExecuteAsync(_bindingPath, input, cancellationToken);\n\n    public ValueTask<JsonNode?> QueryAsync(\n        JsonNode profile,\n        string queryId,\n        JsonObject? parameters = null,\n        CancellationToken cancellationToken = default) =>\n        AdmittedConsumerPlatform.QueryAsync(_bindingPath, profile, queryId, parameters, cancellationToken);\n}\n`;
}

export function renderDirectoryBuildProps(buildOutputRoot: string): string {
  return `<Project>\n  <PropertyGroup>\n    <BaseOutputPath>${buildOutputRoot}\\bin\\</BaseOutputPath>\n    <BaseIntermediateOutputPath>${buildOutputRoot}\\obj\\</BaseIntermediateOutputPath>\n    <MSBuildProjectExtensionsPath>${buildOutputRoot}\\obj\\</MSBuildProjectExtensionsPath>\n  </PropertyGroup>\n</Project>\n`;
}

export class CsharpConsumerApplicationProvider implements ConsumerApplicationProvider {
  readonly target = "csharp" as const;

  render(input: ConsumerApplicationProviderInput): readonly ConsumerProjectionPlanFile[] {
    const directory = path.join(input.workspaceRoot, "projected", "csharp");
    const buildRoot = path.relative(
      directory,
      path.join(input.repositoryRoot, "artifacts", "consumer-projection", "csharp-build", input.capabilityId)
    ).replaceAll("/", "\\");
    return Object.freeze([
      entry("csharp/Program.generated.cs", renderProgram()),
      entry("csharp/ProjectedConsumerClient.generated.cs", renderSdkClient()),
      entry("csharp/ProjectedConsumerSdk.generated.csproj", renderSdkProject(resolveAdapterProjectRef(input.repositoryRoot, directory))),
      entry("csharp/ProjectedConsumerCli.generated.csproj", renderCliProject(resolveAdapterProjectRef(input.repositoryRoot, directory))),
      entry("csharp/Directory.Build.props", renderDirectoryBuildProps(buildRoot))
    ]);
  }
}
