import path from "node:path";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerApplicationProvider, ConsumerApplicationProviderInput } from "../consumer-application-provider.js";

function entry(relativePath: string, content: string, sourcePointers: readonly string[] = ["languages/csharp/src/ScenarioKernel.Platform"]): ConsumerProjectionPlanFile {
  return Object.freeze({ relativePath, content, digest: sha256(content), sourcePointers, target: "csharp" });
}

export function resolveAdapterProjectRef(repositoryRoot: string, projectedCsharpDir: string): string {
  const adapter = path.resolve(repositoryRoot, "languages", "csharp", "src", "ScenarioKernel.Platform", "ScenarioKernel.Platform.csproj");
  return path.relative(projectedCsharpDir, adapter).replaceAll("/", "\\");
}

export function resolveWpfProjectRef(repositoryRoot: string, projectedCsharpDir: string): string {
  const runtime = path.resolve(repositoryRoot, "languages", "csharp", "src", "ScenarioKernel.Wpf", "ScenarioKernel.Wpf.csproj");
  return path.relative(projectedCsharpDir, runtime).replaceAll("/", "\\");
}

export function renderProgram(): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\nusing ScenarioKernel.Adapters.Consumer;\nreturn await AdmittedConsumerPlatform.RunAsync("authority/application-binding.csharp.json", args);\n`;
}

export function renderSdkProject(adapterProjectRef: string): string {
  return `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="${adapterProjectRef}" />\n  </ItemGroup>\n  <ItemGroup>\n    <Compile Remove="Program.generated.cs;ProjectedUiViewModel.generated.cs" />\n  </ItemGroup>\n  <ItemGroup>\n    <Content Include="..\\application-binding.csharp.json" Link="authority\\application-binding.csharp.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\capability.json" Link="authority\\capability.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\query\\conformance-query.csharp.json" Link="authority\\query\\conformance-query.csharp.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\fixtures\\fixtures.json" Link="authority\\fixtures\\fixtures.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\projection-conformance.json" Link="authority\\projection-conformance.json" CopyToOutputDirectory="PreserveNewest" Condition="Exists('..\\projection-conformance.json')" />\n  </ItemGroup>\n</Project>\n`;
}

export function renderCliProject(adapterProjectRef: string): string {
  return `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="ProjectedConsumerSdk.generated.csproj" />\n    <ProjectReference Include="${adapterProjectRef}" />\n  </ItemGroup>\n  <ItemGroup>\n    <Compile Remove="ProjectedConsumerClient.generated.cs;ProjectedUiViewModel.generated.cs" />\n  </ItemGroup>\n</Project>\n`;
}

type RecordValue = Readonly<Record<string, unknown>>;

function records(value: unknown): readonly RecordValue[] {
  return Array.isArray(value) ? value as readonly RecordValue[] : [];
}

function xml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function uiAuthority(input: ConsumerApplicationProviderInput): { readonly authorityRef: string; readonly authority: RecordValue } | null {
  const binding = input.interfaceAuthority.interfaces.find((candidate) =>
    candidate.kind === "ui" && (!candidate.projectionTargets || candidate.projectionTargets.includes("csharp")));
  if (!binding) return null;
  const configuration = binding.configuration as RecordValue | undefined;
  const authority = configuration?.authority as RecordValue | undefined;
  const authorityRef = configuration?.authorityRef;
  if (!authority || typeof authorityRef !== "string") {
    throw new Error(`Consumer UI interface '${binding.interfaceId}' has no materialized UI authority.`);
  }
  validateUiAuthority(authority, input.query);
  return { authorityRef, authority };
}

function validateUiAuthority(authority: RecordValue, query: RecordValue): void {
  const interaction = authority.interactionAuthority as RecordValue;
  const presentation = authority.presentationProfile as RecordValue;
  const views = records(interaction.views);
  const startViewId = String(interaction.startViewId);
  if (!views.some((view) => view.viewId === startViewId)) {
    throw new Error(`Consumer UI authority start view '${startViewId}' is not declared.`);
  }
  if (!records(presentation.views).some((view) => view.viewId === startViewId)) {
    throw new Error(`Consumer UI presentation for start view '${startViewId}' is not declared.`);
  }
  if (records(interaction.navigation).length > 0) {
    throw new Error("MISSING_SDA_PLATFORM_CAPABILITY: WPF navigation projection is not admitted.");
  }
  const operations = records(interaction.operations);
  const operationIds = new Set(operations.map((operation) => String(operation.operationId)));
  const actions = records(interaction.actions);
  for (const action of actions) {
    if (!operationIds.has(String(action.operationId))) {
      throw new Error(`Consumer UI action '${String(action.actionId)}' references unknown operation '${String(action.operationId)}'.`);
    }
  }
  const queryCatalog = query.inspectableQueryCatalog as RecordValue | undefined;
  const queryIds = new Set(records(queryCatalog?.queries).map((definition) => String(definition.queryId)));
  for (const operation of operations) {
    if (operation.kind === "execute-query" && !queryIds.has(String(operation.queryId))) {
      throw new Error(`Consumer UI operation '${String(operation.operationId)}' references unknown query '${String(operation.queryId)}'.`);
    }
  }
  const definitions = new Map<string, Set<string>>([
    ["information", new Set(records(interaction.information).map((item) => String(item.informationId)))],
    ["input", new Set(records(interaction.inputs).map((item) => String(item.inputId)))],
    ["action", new Set(actions.map((item) => String(item.actionId)))],
    ["collection", new Set(records(interaction.collections).map((item) => String(item.collectionId)))],
    ["feedback", new Set(records(interaction.feedback).map((item) => String(item.feedbackId)))]
  ]);
  const references = [
    ...views.flatMap((view) => records(view.members)),
    ...records(presentation.views).flatMap((view) => records(view.regions)).flatMap((region) => records(region.items))
  ];
  for (const reference of references) {
    if (!definitions.get(String(reference.semanticKind))?.has(String(reference.refId))) {
      throw new Error(`Consumer UI ${String(reference.semanticKind)} reference '${String(reference.refId)}' is not declared.`);
    }
  }
}

function definition(interaction: RecordValue, semanticKind: string, refId: string): RecordValue {
  const collectionName = semanticKind === "information" ? "information"
    : semanticKind === "input" ? "inputs"
      : semanticKind === "action" ? "actions"
        : semanticKind === "collection" ? "collections"
          : "feedback";
  const idName = `${semanticKind}Id`;
  const found = records(interaction[collectionName]).find((item) => String(item[idName]) === refId);
  if (!found) throw new Error(`Consumer UI ${semanticKind} '${refId}' is not declared.`);
  return found;
}

function accessibilityName(value: RecordValue, fallback: unknown): string {
  const accessibility = value.accessibility as RecordValue | undefined;
  return xml(accessibility?.name ?? fallback);
}

function renderSemanticItem(reference: RecordValue, interaction: RecordValue): string {
  const semanticKind = String(reference.semanticKind);
  const refId = String(reference.refId);
  const item = definition(interaction, semanticKind, refId);
  const label = xml(item.label);
  const automation = accessibilityName(item, item.label ?? refId);
  if (semanticKind === "information") {
    return `          <TextBlock Text="${xml(item.content)}" TextWrapping="Wrap" Margin="0,2,0,8" AutomationProperties.AutomationId="sda-information:${xml(refId)}" AutomationProperties.Name="${automation}" />`;
  }
  if (semanticKind === "input") {
    const intent = String(item.inputIntent);
    if (!["text", "structured-text"].includes(intent)) {
      throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: WPF input intent '${intent}' is unsupported.`);
    }
    const structured = intent === "structured-text";
    return `          <StackPanel Margin="0,2,0,8">\n            <TextBlock Text="${label}" FontWeight="SemiBold" />\n            <TextBox Text="{Binding Inputs[${xml(item.stateId)}], UpdateSourceTrigger=PropertyChanged}"${structured ? ' AcceptsReturn="True" TextWrapping="NoWrap" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Auto" MinHeight="180"' : ""} AutomationProperties.AutomationId="sda-input:${xml(refId)}" AutomationProperties.Name="${automation}" />\n          </StackPanel>`;
  }
  if (semanticKind === "action") {
    return `          <Button Content="${label}" Command="{Binding Commands[${xml(item.actionId)}]}" Padding="12,6" Margin="0,2,8,8" HorizontalAlignment="Left" AutomationProperties.AutomationId="sda-action:${xml(refId)}" AutomationProperties.Name="${automation}" />`;
  }
  if (semanticKind === "feedback") {
    const state = records(interaction.stateBindings).find((candidate) => candidate.stateId === item.stateId);
    const source = state?.source === "query-result" ? "QueryResultJson"
      : state?.source === "execution-error" ? "Error"
        : state?.source === "execution-result" ? "ResultJson"
          : state?.source === "execution-status" ? "Status"
            : null;
    if (!source) throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: WPF feedback state '${String(item.stateId)}' is unsupported.`);
    const accessibility = item.accessibility as RecordValue;
    const live = accessibility.live === "assertive" ? ' AutomationProperties.LiveSetting="Assertive"'
      : accessibility.live === "polite" ? ' AutomationProperties.LiveSetting="Polite"' : "";
    if (item.feedbackIntent === "status") {
      return `          <TextBlock Text="{Binding ${source}}" FontWeight="SemiBold" Margin="0,2,0,8" AutomationProperties.AutomationId="sda-feedback:${xml(refId)}" AutomationProperties.Name="${automation}" AutomationProperties.ItemStatus="{Binding ${source}}"${live} />`;
    }
    return `          <StackPanel Margin="0,2,0,8">\n            <TextBlock Text="${label}" FontWeight="SemiBold" />\n            <TextBox Text="{Binding ${source}, Mode=OneWay}" IsReadOnly="True" AcceptsReturn="True" TextWrapping="NoWrap" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Auto" MinHeight="140" AutomationProperties.AutomationId="sda-feedback:${xml(refId)}" AutomationProperties.Name="${automation}" AutomationProperties.ItemStatus="{Binding ${source}}"${live} />\n          </StackPanel>`;
  }
  if (semanticKind === "collection") {
    const columns = records(item.fields).map((field) =>
      `              <DataGridTextColumn Header="${xml(field.label)}" Binding="{Binding Values[${xml(field.fieldId)}]}" />`).join("\n");
    return `          <StackPanel Margin="0,2,0,12">\n            <TextBlock Text="${label}" FontWeight="SemiBold" Margin="0,0,0,4" />\n            <DataGrid ItemsSource="{Binding Collections[${xml(item.collectionId)}]}" AutoGenerateColumns="False" IsReadOnly="True" CanUserAddRows="False" MinHeight="160" AutomationProperties.AutomationId="sda-collection:${xml(refId)}" AutomationProperties.Name="${automation}">\n              <DataGrid.Columns>\n${columns}\n              </DataGrid.Columns>\n            </DataGrid>\n          </StackPanel>`;
  }
  throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: UI semantic kind '${semanticKind}' is unsupported.`);
}

export function renderWpfApp(): string {
  return `<!-- GENERATED PURE UI PROJECTION. Do not hand-edit. -->\n<Application x:Class="Sda.ProjectedConsumer.App"\n             xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"\n             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"\n             StartupUri="MainWindow.generated.xaml">\n  <Application.Resources />\n</Application>\n`;
}

export function renderWpfWindow(authority: RecordValue): string {
  const interaction = authority.interactionAuthority as RecordValue;
  const presentation = authority.presentationProfile as RecordValue;
  const viewDefinition = records(interaction.views).find((candidate) => candidate.viewId === interaction.startViewId);
  const profileView = records(presentation.views).find((candidate) => candidate.viewId === interaction.startViewId);
  if (!viewDefinition || !profileView) throw new Error(`Consumer UI authority start view '${String(interaction.startViewId)}' is incomplete.`);
  if (!["stack", "column"].includes(String(profileView.layoutIntent))) {
    throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: WPF view layout intent '${String(profileView.layoutIntent)}' is unsupported.`);
  }
  const [width, height] = profileView.sizeIntent === "workspace" ? [1500, 960]
    : profileView.sizeIntent === "compact" ? [700, 520] : [900, 700];
  const view: RecordValue = { ...viewDefinition, width, height };
  const sections = records(profileView.regions).map((region) => {
    const items = records(region.items).map((item) => renderSemanticItem(item, interaction)).join("\n");
    const isRow = ["row", "primary-action-region"].includes(String(region.layoutIntent));
    const panel = isRow ? "WrapPanel" : "StackPanel";
    return `      <Border BorderBrush="#D0D7DE" BorderThickness="1" CornerRadius="4" Padding="12" Margin="0,0,0,12">\n        <StackPanel>\n          <TextBlock Text="${xml(region.title)}" FontSize="18" FontWeight="SemiBold" Margin="0,0,0,10" />\n          <${panel}>\n${items}\n          </${panel}>\n        </StackPanel>\n      </Border>`;
  }).join("\n");
  return `<!-- GENERATED PURE UI PROJECTION. Do not hand-edit. -->\n<Window x:Class="Sda.ProjectedConsumer.MainWindow"\n        xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"\n        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"\n        xmlns:projected="clr-namespace:Sda.ProjectedConsumer"\n        Title="${xml(view.title ?? authority.title)}" Width="${xml(view.width)}" Height="${xml(view.height)}"\n        WindowStartupLocation="CenterScreen">\n  <Window.DataContext>\n    <projected:ProjectedUiViewModel />\n  </Window.DataContext>\n  <ScrollViewer VerticalScrollBarVisibility="Auto">\n    <StackPanel Margin="16">\n      <TextBlock Text="${xml(authority.title)}" FontSize="26" FontWeight="Bold" Margin="0,0,0,16" />\n${sections}\n    </StackPanel>\n  </ScrollViewer>\n</Window>\n`;
}

export function renderProjectedUiViewModel(): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\n#nullable enable\nusing System.IO;\nusing ScenarioKernel.Wpf;\n\nnamespace Sda.ProjectedConsumer;\n\npublic sealed class ProjectedUiViewModel : AuthorityBackedViewModel\n{\n    public ProjectedUiViewModel()\n        : base(\n            Path.Combine(AppContext.BaseDirectory, "authority", "application-binding.csharp.json"),\n            Path.Combine(AppContext.BaseDirectory, "authority", "ui-authority.csharp.json"))\n    {\n    }\n}\n`;
}

export function renderWpfProject(wpfProjectRef: string): string {
  return `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>WinExe</OutputType>\n    <TargetFramework>net10.0-windows</TargetFramework>\n    <UseWPF>true</UseWPF>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n    <EnableDefaultApplicationDefinition>false</EnableDefaultApplicationDefinition>\n    <EnableDefaultPageItems>false</EnableDefaultPageItems>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="${wpfProjectRef}" />\n  </ItemGroup>\n  <ItemGroup>\n    <Compile Remove="Program.generated.cs;ProjectedConsumerClient.generated.cs" />\n    <ApplicationDefinition Include="App.generated.xaml" />\n    <Page Include="MainWindow.generated.xaml" />\n  </ItemGroup>\n  <ItemGroup>\n    <Content Include="..\\application-binding.csharp.json" Link="authority\\application-binding.csharp.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\capability.json" Link="authority\\capability.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\query\\conformance-query.csharp.json" Link="authority\\query\\conformance-query.csharp.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\fixtures\\fixtures.json" Link="authority\\fixtures\\fixtures.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="ui\\ui-authority.csharp.json" Link="authority\\ui-authority.csharp.json" CopyToOutputDirectory="PreserveNewest" />\n    <Content Include="..\\projection-conformance.json" Link="authority\\projection-conformance.json" CopyToOutputDirectory="PreserveNewest" Condition="Exists('..\\projection-conformance.json')" />\n  </ItemGroup>\n</Project>\n`;
}

export function renderSdkClient(): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\n#nullable enable\nusing System.Text.Json.Nodes;\nusing ScenarioKernel.Adapters.Consumer;\n\nnamespace ScenarioKernel.ProjectedConsumer;\n\npublic sealed class ProjectedConsumerClient\n{\n    private readonly string _bindingPath;\n\n    public ProjectedConsumerClient(string bindingPath)\n    {\n        _bindingPath = bindingPath;\n    }\n\n    public static ProjectedConsumerClient CreateDefault() =>\n        new(Path.Combine(AppContext.BaseDirectory, "authority", "application-binding.csharp.json"));\n\n    public Task<AdmittedConsumerPlatform.ConsumerExecutionResult> ExecuteAsync(JsonNode input, CancellationToken cancellationToken = default) =>\n        AdmittedConsumerPlatform.ExecuteAsync(_bindingPath, input, cancellationToken);\n\n    public ValueTask<JsonNode?> QueryAsync(\n        JsonNode profile,\n        string queryId,\n        JsonObject? parameters = null,\n        CancellationToken cancellationToken = default) =>\n        AdmittedConsumerPlatform.QueryAsync(_bindingPath, profile, queryId, parameters, cancellationToken);\n}\n`;
}

export function renderDirectoryBuildProps(buildOutputRoot: string): string {
  return `<Project>\n  <PropertyGroup Condition="$([System.String]::Copy('$(MSBuildProjectName)').StartsWith('ProjectedConsumerSdk.generated'))">\n    <BaseOutputPath>${buildOutputRoot}\\bin\\sdk\\</BaseOutputPath>\n    <BaseIntermediateOutputPath>${buildOutputRoot}\\obj\\sdk\\</BaseIntermediateOutputPath>\n    <MSBuildProjectExtensionsPath>${buildOutputRoot}\\obj\\sdk\\</MSBuildProjectExtensionsPath>\n  </PropertyGroup>\n  <PropertyGroup Condition="$([System.String]::Copy('$(MSBuildProjectName)').StartsWith('ProjectedConsumerCli.generated'))">\n    <BaseOutputPath>${buildOutputRoot}\\bin\\cli\\</BaseOutputPath>\n    <BaseIntermediateOutputPath>${buildOutputRoot}\\obj\\cli\\</BaseIntermediateOutputPath>\n    <MSBuildProjectExtensionsPath>${buildOutputRoot}\\obj\\cli\\</MSBuildProjectExtensionsPath>\n  </PropertyGroup>\n  <PropertyGroup Condition="$([System.String]::Copy('$(MSBuildProjectName)').StartsWith('ProjectedConsumerWpf.generated'))">\n    <BaseOutputPath>${buildOutputRoot}\\bin\\wpf\\</BaseOutputPath>\n    <BaseIntermediateOutputPath>${buildOutputRoot}\\obj\\wpf\\</BaseIntermediateOutputPath>\n    <MSBuildProjectExtensionsPath>${buildOutputRoot}\\obj\\wpf\\</MSBuildProjectExtensionsPath>\n  </PropertyGroup>\n</Project>\n`;
}

export class CsharpConsumerApplicationProvider implements ConsumerApplicationProvider {
  readonly target = "csharp" as const;

  render(input: ConsumerApplicationProviderInput): readonly ConsumerProjectionPlanFile[] {
    const directory = path.join(input.workspaceRoot, "projected", "csharp");
    const buildRoot = path.relative(
      directory,
      path.join(input.repositoryRoot, "artifacts", "consumer-projection", "csharp-build", input.capabilityId)
    ).replaceAll("/", "\\");
    const activeInterfaces = input.interfaceAuthority.interfaces.filter((binding) =>
      !binding.projectionTargets || binding.projectionTargets.includes("csharp"));
    const hasCli = activeInterfaces.some((binding) => binding.kind === "cli");
    const hasSdk = activeInterfaces.some((binding) => binding.kind === "sdk");
    const ui = uiAuthority(input);
    const files = [entry("csharp/Directory.Build.props", renderDirectoryBuildProps(buildRoot))];
    if (hasCli || hasSdk) {
      files.push(
        entry("csharp/ProjectedConsumerClient.generated.cs", renderSdkClient()),
        entry("csharp/ProjectedConsumerSdk.generated.csproj", renderSdkProject(resolveAdapterProjectRef(input.repositoryRoot, directory)))
      );
    }
    if (hasCli) {
      files.push(
        entry("csharp/Program.generated.cs", renderProgram()),
        entry("csharp/ProjectedConsumerCli.generated.csproj", renderCliProject(resolveAdapterProjectRef(input.repositoryRoot, directory)))
      );
    }
    if (ui) {
      files.push(
        entry("csharp/App.generated.xaml", renderWpfApp(), [ui.authorityRef]),
        entry("csharp/MainWindow.generated.xaml", renderWpfWindow(ui.authority), [ui.authorityRef]),
        entry("csharp/ProjectedUiViewModel.generated.cs", renderProjectedUiViewModel(), [ui.authorityRef]),
        entry("csharp/ProjectedConsumerWpf.generated.csproj", renderWpfProject(resolveWpfProjectRef(input.repositoryRoot, directory)), [ui.authorityRef]),
        entry("csharp/ui/ui-authority.csharp.json", `${JSON.stringify(ui.authority, null, 2)}\n`, [ui.authorityRef])
      );
    }
    return Object.freeze(files);
  }
}
