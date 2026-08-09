"use strict";

const path = require("node:path");

const ADAPTER_PROJECT_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "languages",
  "csharp",
  "src",
    "ScenarioKernel.Platform",
    "ScenarioKernel.Platform.csproj"
);

function resolveAdapterProjectRef(projectedCsharpDir) {
  return path.relative(projectedCsharpDir, ADAPTER_PROJECT_PATH).replaceAll("/", "\\");
}

function renderProgram() {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
using ScenarioKernel.Adapters.Consumer;
return await AdmittedConsumerPlatform.RunAsync("authority/application-binding.csharp.json", args);
`;
}

function renderProject(adapterProjectRef) {
  return `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="${adapterProjectRef}" />
  </ItemGroup>
  <ItemGroup>
    <Content Include="..\\application-binding.csharp.json" Link="authority\\application-binding.csharp.json" CopyToOutputDirectory="PreserveNewest" />
    <Content Include="..\\capability.json" Link="authority\\capability.json" CopyToOutputDirectory="PreserveNewest" />
    <Content Include="..\\query\\conformance-query.csharp.json" Link="authority\\query\\conformance-query.csharp.json" CopyToOutputDirectory="PreserveNewest" />
    <Content Include="..\\fixtures\\fixtures.json" Link="authority\\fixtures\\fixtures.json" CopyToOutputDirectory="PreserveNewest" />
    <Content Include="..\\projection-conformance.json" Link="authority\\projection-conformance.json" CopyToOutputDirectory="PreserveNewest" Condition="Exists('..\\projection-conformance.json')" />
  </ItemGroup>
</Project>
`;
}

function renderDirectoryBuildProps(buildOutputRoot) {
  return `<Project>
  <PropertyGroup>
    <BaseOutputPath>${buildOutputRoot}\\bin\\</BaseOutputPath>
    <BaseIntermediateOutputPath>${buildOutputRoot}\\obj\\</BaseIntermediateOutputPath>
    <MSBuildProjectExtensionsPath>${buildOutputRoot}\\obj\\</MSBuildProjectExtensionsPath>
  </PropertyGroup>
</Project>
`;
}

module.exports = {
  ADAPTER_PROJECT_PATH,
  renderProgram,
  renderProject,
  renderDirectoryBuildProps,
  resolveAdapterProjectRef
};
