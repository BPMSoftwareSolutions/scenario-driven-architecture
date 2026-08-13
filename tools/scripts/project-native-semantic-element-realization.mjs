import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const capabilityRoot = path.join(repositoryRoot, "capabilities", "sda-platform", "project-presentation-capabilities", "project-semantic-element-realization");
const outputRoot = path.join(capabilityRoot, "projected", "wpf");
const proofRoot = path.join(outputRoot, "proof");
const authorityPath = path.join(capabilityRoot, "native-binding-requirements.authority.json");
const authorityBytes = fs.readFileSync(authorityPath);
const authority = JSON.parse(authorityBytes.toString("utf8"));
const profile = authority.targetProfiles?.wpf;

if (authority.authorityType !== "semantic-element-native-binding-requirements.v1" || !profile) {
  throw new Error("WPF_NATIVE_BINDING_AUTHORITY_REQUIRED");
}

const expressionFor = (nativeRole) => {
  if (nativeRole === "Button") return "new Button { Content = content }";
  if (nativeRole === "TextBox") return "new TextBox { Text = content ?? string.Empty }";
  if (nativeRole === "TextBlock") return "new TextBlock { Text = content ?? string.Empty }";
  if (nativeRole === "Border<TextBlock>") return "new Border { Child = new TextBlock { Text = content ?? string.Empty } }";
  throw new Error(`WPF_NATIVE_ROLE_UNSUPPORTED:${nativeRole}`);
};

const cases = Object.entries(profile.nativeRoleBySemanticKind)
  .map(([semanticKind, nativeRole]) => `            "${semanticKind}" => ${expressionFor(nativeRole)},`)
  .join("\n");
const relativeProjectReference = (from, target) => path.relative(from, target).replaceAll("/", "\\");
const uiEmbodimentProject = path.join(repositoryRoot, "languages", "csharp", "src", "ScenarioKernel.UiEmbodiment", "ScenarioKernel.UiEmbodiment.csproj");
const wpfOracleProject = path.join(repositoryRoot, "languages", "csharp", "src", "ScenarioKernel.Wpf", "ScenarioKernel.Wpf.csproj");
const runtimeProject = path.join(outputRoot, "ProjectedSemanticElementRealization.generated.csproj");
const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
};
const semanticKinds = authority.semanticKinds;
const proofInstructions = semanticKinds.map((semanticKind, index) => ({
  instructionId: `element-${index}`,
  instructionKind: "REALIZE_SEMANTIC_ELEMENT",
  sourceRef: `element-${index}`,
  semanticKind,
  semanticRole: semanticKind.toLowerCase(),
  content: { kind: "LITERAL", value: semanticKind },
  stateRefs: []
}));
proofInstructions.push(
  {
    instructionId: "event-action",
    instructionKind: "BIND_EVENT",
    sourceRef: "binding-action",
    semanticElementRef: "element-1",
    semanticEventRef: "event.activate",
    trigger: "ACTIVATE",
    mechanicId: "interaction.activation.v1"
  },
  {
    instructionId: "accessibility-feedback",
    instructionKind: "APPLY_ACCESSIBILITY",
    sourceRef: "obligation-feedback",
    semanticElementRef: "element-4",
    obligationKind: "LIVE_FEEDBACK",
    mechanicId: "accessibility.live-feedback.v1"
  },
  {
    instructionId: "root",
    instructionKind: "COMPOSE_NODE",
    sourceRef: "root",
    mechanicId: "layout.flow.v1",
    configuration: { axis: "BLOCK" },
    childNodeRefs: [],
    semanticElementRefs: semanticKinds.map((_, index) => `element-${index}`)
  }
);
const proofPlanWithoutDigest = {
  planType: "ui-embodiment-plan.v1",
  providerId: "sda-projected-wpf-semantic-element-proof.v1",
  providerDigest: "sha256:projected-wpf-semantic-element-proof",
  rootNodeRefs: ["root"],
  instructions: proofInstructions
};
const proofPlan = {
  ...proofPlanWithoutDigest,
  canonicalDigest: `sha256:${crypto.createHash("sha256").update(canonical(proofPlanWithoutDigest)).digest("hex")}`
};

const files = new Map([
  ["ProjectedSemanticElementRealization.generated.cs", `// GENERATED PURE PROJECTION. Do not hand-edit.
#nullable enable
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using ScenarioKernel.UiEmbodiment;

namespace Sda.ProjectedPresentation.Wpf;

public static class ProjectedSemanticElementRealization
{
    public static FrameworkElement Realize(
        UiPlanElement element,
        IReadOnlyDictionary<string, object?>? readModel = null,
        Action<string>? dispatch = null)
    {
        readModel ??= new Dictionary<string, object?>();
        dispatch ??= _ => { };
        var content = element.Content is null ? null : element.Content.Kind == "LITERAL"
            ? element.Content.Value
            : readModel.GetValueOrDefault(element.Content.Value)?.ToString();
        FrameworkElement control = element.SemanticKind switch
        {
${cases}
            _ => throw new InvalidOperationException("SEMANTIC_ELEMENT_KIND_UNSUPPORTED")
        };
        AutomationProperties.SetAutomationId(control, $"sda-v3:{element.SemanticElementRef}");
        if (element.AccessibilityObligations.Any(value => value.ObligationKind == "NAME") && !string.IsNullOrWhiteSpace(content))
            AutomationProperties.SetName(control, content);
        if (element.AccessibilityObligations.Any(value => value.ObligationKind == "LIVE_FEEDBACK"))
            AutomationProperties.SetLiveSetting(control, AutomationLiveSetting.Polite);
        foreach (var binding in element.EventBindings)
        {
            if (control is Button button && binding.Trigger is "ACTIVATE" or "NAVIGATE" or "DISMISS")
                button.Click += (_, _) => dispatch(binding.SemanticEventRef);
            if (control is TextBox textBox && binding.Trigger == "CHANGE")
                textBox.TextChanged += (_, _) => dispatch(binding.SemanticEventRef);
        }
        return control;
    }
}
`],
  ["ProjectedSemanticElementRealization.generated.csproj", `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0-windows</TargetFramework>
    <UseWPF>true</UseWPF>
    <EnableWindowsTargeting>true</EnableWindowsTargeting>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="${relativeProjectReference(outputRoot, uiEmbodimentProject)}" />
  </ItemGroup>
  <ItemGroup>
    <Compile Remove="proof\\**\\*.cs" />
  </ItemGroup>
</Project>
`],
  [path.join("proof", "NativeEquivalenceProof.generated.csproj"), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0-windows</TargetFramework>
    <UseWPF>true</UseWPF>
    <EnableWindowsTargeting>true</EnableWindowsTargeting>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="${relativeProjectReference(proofRoot, runtimeProject)}" />
    <ProjectReference Include="${relativeProjectReference(proofRoot, wpfOracleProject)}" />
  </ItemGroup>
</Project>
`],
  [path.join("proof", "fixtures", "all-semantic-kinds.ui-embodiment-plan.v1.json"), `${JSON.stringify(proofPlan, null, 2)}\n`],
  [path.join("proof", "Program.generated.cs"), `// GENERATED NATIVE EQUIVALENCE PROOF. Do not hand-edit.
#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.ExceptionServices;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using ScenarioKernel.UiEmbodiment;
using ScenarioKernel.Wpf;
using Sda.ProjectedPresentation.Wpf;

var repositoryRoot = RepositoryRoot();
var planPath = Path.Combine(repositoryRoot, "capabilities", "sda-platform", "project-presentation-capabilities", "project-semantic-element-realization", "projected", "wpf", "proof", "fixtures", "all-semantic-kinds.ui-embodiment-plan.v1.json");
RunSta(() =>
{
    var planJson = File.ReadAllText(planPath);
    var readModel = new Dictionary<string, object?>();
    var oracleDispatch = new List<string>();
    var projectedDispatch = new List<string>();
    var oracle = V3PlanEmbodiment.Materialize(planJson, readModel, oracleDispatch.Add);
    var projection = UiEmbodimentPlan.Apply(planJson);
    var oracleControls = ((StackPanel)oracle.Roots.Single()).Children.Cast<FrameworkElement>().ToArray();
    var projectedControls = projection.Elements
        .Select(element => ProjectedSemanticElementRealization.Realize(element, readModel, projectedDispatch.Add))
        .ToArray();
    Require(oracleControls.Length == projectedControls.Length, "ELEMENT_COUNT_MISMATCH");
    for (var index = 0; index < oracleControls.Length; index++)
    {
        var expected = oracleControls[index];
        var actual = projectedControls[index];
        Require(expected.GetType() == actual.GetType(), $"NATIVE_TYPE_MISMATCH:{index}");
        Require(Content(expected) == Content(actual), $"CONTENT_MISMATCH:{index}");
        Require(AutomationProperties.GetAutomationId(expected) == AutomationProperties.GetAutomationId(actual), $"AUTOMATION_ID_MISMATCH:{index}");
        Require(AutomationProperties.GetName(expected) == AutomationProperties.GetName(actual), $"AUTOMATION_NAME_MISMATCH:{index}");
        Require(AutomationProperties.GetLiveSetting(expected) == AutomationProperties.GetLiveSetting(actual), $"LIVE_SETTING_MISMATCH:{index}");
    }
    ((Button)oracleControls[1]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
    ((Button)projectedControls[1]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
    Require(oracleDispatch.SequenceEqual(projectedDispatch), "EVENT_DISPATCH_MISMATCH");
});
Console.WriteLine("WPF_PROJECTED_SEMANTIC_ELEMENT_EQUIVALENT");

static string Content(FrameworkElement value) => value switch
{
    Button button => button.Content?.ToString() ?? string.Empty,
    TextBox textBox => textBox.Text,
    TextBlock textBlock => textBlock.Text,
    Border { Child: TextBlock textBlock } => textBlock.Text,
    _ => string.Empty
};

static string RepositoryRoot()
{
    var current = new DirectoryInfo(AppContext.BaseDirectory);
    while (current is not null && !File.Exists(Path.Combine(current.FullName, "package.json"))) current = current.Parent;
    return current?.FullName ?? throw new DirectoryNotFoundException("Repository root was not found.");
}

static void Require(bool condition, string code)
{
    if (!condition) throw new InvalidOperationException(code);
}

static void RunSta(Action action)
{
    Exception? failure = null;
    var thread = new Thread(() =>
    {
        try { action(); }
        catch (Exception exception) { failure = exception; }
    });
    thread.SetApartmentState(ApartmentState.STA);
    thread.Start();
    thread.Join();
    if (failure is not null) ExceptionDispatchInfo.Capture(failure).Throw();
}
`]
]);

fs.mkdirSync(proofRoot, { recursive: true });
const manifestFiles = [];
for (const [relativePath, content] of files) {
  const destination = path.join(outputRoot, relativePath);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, content, "utf8");
  manifestFiles.push({
    path: relativePath.replaceAll("\\", "/"),
    sha256: crypto.createHash("sha256").update(content).digest("hex"),
    executableOrigin: "PROJECTED"
  });
}
const manifest = {
  manifestType: "native-presentation-projection-manifest.v1",
  capabilityId: authority.capabilityId,
  targetProfile: "wpf",
  authorityHash: `sha256:${crypto.createHash("sha256").update(authorityBytes).digest("hex")}`,
  files: manifestFiles.sort((left, right) => left.path.localeCompare(right.path))
};
fs.writeFileSync(path.join(outputRoot, "projection-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log("WPF_SEMANTIC_ELEMENT_PROJECTION_WRITTEN");
