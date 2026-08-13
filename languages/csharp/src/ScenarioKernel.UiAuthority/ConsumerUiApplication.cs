using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Wpf;

/// <summary>Typed semantic graph admitted once from framework-neutral UI authority.</summary>
public sealed record ConsumerUiApplication(
    string ApplicationId,
    string Title,
    ExperienceAuthority Experience,
    InteractionAuthority Interaction,
    PresentationProfile Presentation)
{
    public static ConsumerUiApplication AdmitAuthority(string path)
    {
        var raw = JsonNode.Parse(File.ReadAllText(path)) as JsonObject
            ?? throw new InvalidOperationException($"Authority document '{path}' is not an object.");
        return AdmitAuthority(raw);
    }

    public static ConsumerUiApplication AdmitAuthority(JsonObject raw)
    {
        var experience = Object(raw, "experienceAuthority");
        var interaction = AdmitInteraction(Object(raw, "interactionAuthority"));
        return new ConsumerUiApplication(
            Text(raw, "applicationId"), Text(raw, "title"),
            new ExperienceAuthority(
                Text(experience, "experienceId"), OptionalText(experience, "capabilityBinding"), Text(experience, "promise"),
                Objects(experience, "conditions").Select(condition =>
                    new ExperienceCondition(Text(condition, "conditionId"), OptionalText(condition, "assertion", OptionalText(condition, "statement")))).ToArray()),
            interaction,
            AdmitPresentation(Object(raw, "presentationProfile")));
    }

    private static InteractionAuthority AdmitInteraction(JsonObject raw)
    {
        var states = Objects(raw, "stateBindings").Select(value => new UiStateBinding(
            Text(value, "stateId"), Text(value, "source"), OptionalText(value, "path"), Scalar(value["initialValue"]))).ToArray();
        var information = Objects(raw, "information").Select(value => new UiInformation(
            Text(value, "informationId"), Text(value, "content"), Text(value, "importance"), AccessibleName(value))).ToArray();
        var inputs = Objects(raw, "inputs").Select(value => new UiInput(
            Text(value, "inputId"), Text(value, "stateId"), Text(value, "label"), Text(value, "inputIntent"),
            OptionalText(value, "commitOperationId"), Strings(value, "acceptedFileTypes"), OptionalText(value, "placeholder"), AccessibleName(value))).ToArray();
        var actions = Objects(raw, "actions").Select(value =>
        {
            var availability = Object(value, "availability");
            return new UiAction(Text(value, "actionId"), Text(value, "operationId"), Text(value, "label"), Text(value, "importance"),
                AccessibleName(value), new ActionAvailability(Text(availability, "stateId"), Text(availability, "operator"), Scalar(availability["value"])));
        }).ToArray();
        var operations = Objects(raw, "operations").Select(AdmitOperation).ToArray();
        var validation = Objects(raw, "validation").Select(value => new UiValidationRule(
            Text(value, "validationId"), Text(value, "stateId"), Text(value, "rule"), Text(value, "message"))).ToArray();
        var feedback = Objects(raw, "feedback").Select(value => new UiFeedback(
            Text(value, "feedbackId"), Text(value, "stateId"), Text(value, "label"), Text(value, "feedbackIntent"),
            OptionalText(value, "presentationIntent", "plain"), AccessibleName(value), OptionalText(Object(value, "accessibility"), "live", "off"))).ToArray();
        var collections = Objects(raw, "collections").Select(value => new UiCollection(
            Text(value, "collectionId"), Text(value, "stateId"), Text(value, "label"), OptionalText(value, "presentationIntent", "tabular"), AccessibleName(value),
            Objects(value, "fields").Select(field => new UiCollectionField(Text(field, "fieldId"), Text(field, "label"), Text(field, "path"))).ToArray())).ToArray();
        return new InteractionAuthority(Text(raw, "startViewId"), states, information, inputs, actions, operations, validation, feedback, collections);
    }

    private static UiOperation AdmitOperation(JsonObject raw)
    {
        var operationId = Text(raw, "operationId");
        var kind = Text(raw, "kind");
        return kind switch
        {
            "cancel" => new CancelOperation(operationId),
            "load-fixture" => new LoadFixtureOperation(operationId, Text(raw, "fixtureId"), Text(raw, "targetStateId")),
            "execute-capability" => new ExecuteCapabilityOperation(operationId, Text(raw, "inputStateId"),
                Objects(raw, "targetBindings").Select(value => new UiRoleStateBinding(
                    OptionalText(value, "role"), Text(value, "stateId"), OptionalText(value, "path"))).ToArray()),
            "execute-query" => new ExecuteQueryOperation(operationId, Text(raw, "queryId"),
                Objects(raw, "parameterBindings").Select(value => new UiQueryParameterBinding(Text(value, "parameter"), Text(value, "stateId"))).ToArray()),
            "resolve-input" => new ResolveInputOperation(operationId, Text(raw, "authorityRef"), Text(raw, "authorityDigest"), Text(raw, "recipeId"),
                Objects(raw, "sourceBindings").Select(value => new UiRoleStateBinding(Text(value, "role"), Text(value, "stateId"))).ToArray(),
                Objects(raw, "targetBindings").Select(value => new UiRoleStateBinding(
                    OptionalText(value, "role"), Text(value, "stateId"), OptionalText(value, "path"))).ToArray()),
            _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: UI operation kind '{kind}' is unsupported.")
        };
    }

    private static PresentationProfile AdmitPresentation(JsonObject raw)
    {
        var adaptation = Object(raw, "adaptation");
        return new PresentationProfile(
            Text(raw, "profileId"), Text(raw, "density"),
            new PresentationTokens(Map(Object(raw, "tokens")["colors"]), Map(Object(raw, "tokens")["spacing"]),
                Map(Object(raw, "tokens")["typography"]), Map(Object(raw, "tokens")["shape"])),
            AdmitPresentationIntent(Object(raw, "intent")),
            new AdaptationProfile(
                Number(adaptation, "compactMaximumWidth"), Number(adaptation, "wideMinimumWidth"),
                Strings(adaptation, "compactRegionOrder"), Strings(adaptation, "standardRegionOrder"), Strings(adaptation, "wideRegionOrder")),
            Objects(raw, "views").Select(view => new UiView(Text(view, "viewId"), OptionalText(view, "title"), OptionalText(view, "layoutIntent", "stack"),
                Objects(view, "regions").Select(region => new UiRegion(
                    Text(region, "regionId"), Text(region, "title"), Text(region, "layoutIntent"), OptionalText(region, "role", "primary-content"), OptionalText(region, "importance", "secondary"),
                    Objects(region, "items").Select(item => new UiSemanticReference(Text(item, "semanticKind"), Text(item, "refId"))).ToArray())).ToArray())).ToArray());
    }

    private static PresentationIntent AdmitPresentationIntent(JsonObject raw) => new(
        Map(raw["hierarchy"]), Map(raw["actionEmphasis"]), Map(raw["surfaces"]), Map(raw["stateDistinction"]),
        SemanticValue(raw["focus"]), SemanticValue(raw["media"]), Map(raw["motion"]), SemanticValue(raw["platformAdaptation"]),
        OptionalText(raw, "experiencePattern", "standard"));

    private static string AccessibleName(JsonObject value) => Text(Object(value, "accessibility"), "name");
    private static JsonObject Object(JsonObject value, string property) => value[property] as JsonObject
        ?? throw new InvalidOperationException($"UI authority property '{property}' must be an object.");
    private static IEnumerable<JsonObject> Objects(JsonObject value, string property) =>
        (value[property] as JsonArray ?? []).Select(item => item as JsonObject
            ?? throw new InvalidOperationException($"UI authority collection '{property}' contains a non-object."));
    private static string Text(JsonObject value, string property) => value[property]?.GetValue<string>()
        ?? throw new InvalidOperationException($"UI authority property '{property}' must be text.");
    private static string OptionalText(JsonObject value, string property, string fallback = "") => value[property]?.GetValue<string>() ?? fallback;
    private static double Number(JsonObject value, string property) => value[property]?.GetValue<double>()
        ?? throw new InvalidOperationException($"UI authority property '{property}' must be numeric.");
    private static IReadOnlyList<string> Strings(JsonObject value, string property) =>
        (value[property] as JsonArray ?? []).Select(item => item!.GetValue<string>()).ToArray();
    private static object? Scalar(JsonNode? value) => value?.GetValueKind() switch
    {
        JsonValueKind.True => true, JsonValueKind.False => false, JsonValueKind.Number => value.GetValue<double>(),
        JsonValueKind.String => value.GetValue<string>(), JsonValueKind.Null or null => null,
        _ => value!.ToJsonString()
    };
    private static IReadOnlyDictionary<string, object?> Map(JsonNode? value) => value is JsonObject map
        ? map.ToDictionary(pair => pair.Key, pair => SemanticValue(pair.Value), StringComparer.Ordinal)
        : new Dictionary<string, object?>();
    private static object? SemanticValue(JsonNode? value) => value switch
    {
        JsonObject map => Map(map),
        JsonArray array => array.Select(SemanticValue).ToArray(),
        _ => Scalar(value)
    };
}

public sealed record ExperienceAuthority(string ExperienceId, string CapabilityBinding, string Promise, IReadOnlyList<ExperienceCondition> Conditions);
public sealed record ExperienceCondition(string ConditionId, string Assertion);
public sealed record UiStateBinding(string StateId, string Source, string Path, object? InitialValue);
public sealed record UiInformation(string InformationId, string Content, string Importance, string AccessibleName);
public sealed record UiInput(string InputId, string StateId, string Label, string InputIntent, string CommitOperationId,
    IReadOnlyList<string> AcceptedFileTypes, string Placeholder, string AccessibleName);

public sealed record ActionAvailability(string StateId, string Operator, object? Value)
{
    public bool Evaluate(UiStateStore state, IReadOnlyDictionary<string, UiStateBinding> bindings)
    {
        var actual = state.Resolve(bindings[StateId]);
        var equals = Equals(actual, Value) || string.Equals(Convert.ToString(actual), Convert.ToString(Value), StringComparison.OrdinalIgnoreCase);
        return Operator == "equals" ? equals : !equals;
    }
}

public sealed record UiAction(string ActionId, string OperationId, string Label, string Importance, string AccessibleName, ActionAvailability Availability)
{
    public bool IsAvailable(UiStateStore state, IReadOnlyDictionary<string, UiStateBinding> bindings) => Availability.Evaluate(state, bindings);
}

public abstract record UiOperation(string OperationId, string Kind)
{
    public abstract IReadOnlyDictionary<string, object?> Arguments { get; }
}
public sealed record CancelOperation(string Id) : UiOperation(Id, "cancel")
{
    public override IReadOnlyDictionary<string, object?> Arguments { get; } = new Dictionary<string, object?>();
}
public sealed record LoadFixtureOperation(string Id, string FixtureId, string TargetStateId) : UiOperation(Id, "load-fixture")
{
    public override IReadOnlyDictionary<string, object?> Arguments => new Dictionary<string, object?> { ["fixtureId"] = FixtureId, ["targetStateId"] = TargetStateId };
}
public sealed record ExecuteCapabilityOperation(string Id, string InputStateId,
    IReadOnlyList<UiRoleStateBinding> TargetBindings) : UiOperation(Id, "execute-capability")
{
    public override IReadOnlyDictionary<string, object?> Arguments => new Dictionary<string, object?>
    {
        ["inputStateId"] = InputStateId, ["targetBindings"] = TargetBindings
    };
}
public sealed record ExecuteQueryOperation(string Id, string QueryId, IReadOnlyList<UiQueryParameterBinding> ParameterBindings) : UiOperation(Id, "execute-query")
{
    public override IReadOnlyDictionary<string, object?> Arguments => new Dictionary<string, object?> { ["queryId"] = QueryId, ["parameterBindings"] = ParameterBindings };
}
public sealed record ResolveInputOperation(string Id, string AuthorityRef, string AuthorityDigest, string RecipeId,
    IReadOnlyList<UiRoleStateBinding> SourceBindings, IReadOnlyList<UiRoleStateBinding> TargetBindings) : UiOperation(Id, "resolve-input")
{
    public override IReadOnlyDictionary<string, object?> Arguments => new Dictionary<string, object?>
    {
        ["authorityRef"] = AuthorityRef, ["authorityDigest"] = AuthorityDigest, ["recipeId"] = RecipeId,
        ["sourceBindings"] = SourceBindings, ["targetBindings"] = TargetBindings
    };
}
public sealed record UiQueryParameterBinding(string Parameter, string StateId);
public sealed record UiRoleStateBinding(string Role, string StateId, string Path = "");

public sealed record UiValidationRule(string ValidationId, string StateId, string Rule, string Message)
{
    public bool Evaluate(string value) => Rule switch
    {
        "required" => !string.IsNullOrWhiteSpace(value),
        "json" => IsJson(value),
        _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: validation rule '{Rule}' is unsupported.")
    };
    private static bool IsJson(string value) { try { return JsonNode.Parse(value) is not null; } catch (JsonException) { return false; } }
}

public sealed record UiFeedback(string FeedbackId, string StateId, string Label, string FeedbackIntent, string PresentationIntent, string AccessibleName, string Live);
public sealed record UiCollection(string CollectionId, string StateId, string Label, string PresentationIntent, string AccessibleName, IReadOnlyList<UiCollectionField> Fields);
public sealed record UiCollectionField(string FieldId, string Label, string Path);
public sealed record InteractionAuthority(
    string StartViewId, IReadOnlyList<UiStateBinding> StateBindings, IReadOnlyList<UiInformation> Information,
    IReadOnlyList<UiInput> Inputs, IReadOnlyList<UiAction> Actions, IReadOnlyList<UiOperation> Operations,
    IReadOnlyList<UiValidationRule> Validation, IReadOnlyList<UiFeedback> Feedback, IReadOnlyList<UiCollection> Collections)
{
    public object ResolveDefinition(UiSemanticReference reference) => reference.SemanticKind switch
    {
        "information" => Information.Single(value => value.InformationId == reference.RefId),
        "input" => Inputs.Single(value => value.InputId == reference.RefId),
        "action" => Actions.Single(value => value.ActionId == reference.RefId),
        "collection" => Collections.Single(value => value.CollectionId == reference.RefId),
        "feedback" => Feedback.Single(value => value.FeedbackId == reference.RefId),
        _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: semantic kind '{reference.SemanticKind}'.")
    };
}

public sealed record PresentationTokens(
    IReadOnlyDictionary<string, object?> Colors, IReadOnlyDictionary<string, object?> Spacing,
    IReadOnlyDictionary<string, object?> Typography, IReadOnlyDictionary<string, object?> Shape);
public sealed record PresentationIntent(
    IReadOnlyDictionary<string, object?> Hierarchy,
    IReadOnlyDictionary<string, object?> ActionEmphasis,
    IReadOnlyDictionary<string, object?> Surfaces,
    IReadOnlyDictionary<string, object?> StateDistinction,
    object? Focus,
    object? Media,
    IReadOnlyDictionary<string, object?> Motion,
    object? PlatformAdaptation,
    string ExperiencePattern);
public sealed record AdaptationProfile(
    double CompactMaximumWidth, double WideMinimumWidth, IReadOnlyList<string> CompactRegionOrder,
    IReadOnlyList<string> StandardRegionOrder, IReadOnlyList<string> WideRegionOrder)
{
    public string SelectContext(double width) => width <= CompactMaximumWidth ? "compact" : width >= WideMinimumWidth ? "wide" : "standard";
}
public sealed record PresentationProfile(
    string ProfileId, string Density, PresentationTokens Tokens, PresentationIntent Intent,
    AdaptationProfile Adaptation, IReadOnlyList<UiView> Views);
public sealed record UiView(string ViewId, string Title, string LayoutIntent, IReadOnlyList<UiRegion> Regions);
public sealed record UiRegion(string RegionId, string Title, string LayoutIntent, string Role, string Importance, IReadOnlyList<UiSemanticReference> Elements);
public sealed record UiSemanticReference(string SemanticKind, string RefId);
