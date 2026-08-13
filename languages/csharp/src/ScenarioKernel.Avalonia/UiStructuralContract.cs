using System.Reflection;
using System.Text.Json.Nodes;
using ScenarioKernel.Wpf;

namespace ScenarioKernel.Avalonia;

public static class UiStructuralContract
{
    private sealed record Implementation(Type Type, string Representation, string Reference);

    private static readonly IReadOnlyDictionary<string, Implementation> Implementations =
        new Dictionary<string, Implementation>(StringComparer.Ordinal)
        {
            ["ConsumerUiApplication"] = Model<ConsumerUiApplication>("record", "ConsumerUiApplication.cs"),
            ["ExperienceAuthority"] = Model<ExperienceAuthority>("record", "ConsumerUiApplication.cs"),
            ["ExperienceCondition"] = Model<ExperienceCondition>("record", "ConsumerUiApplication.cs"),
            ["InteractionAuthority"] = Model<InteractionAuthority>("record", "ConsumerUiApplication.cs"),
            ["UiStateBinding"] = Model<UiStateBinding>("record", "ConsumerUiApplication.cs"),
            ["UiInformation"] = Model<UiInformation>("record", "ConsumerUiApplication.cs"),
            ["UiInput"] = Model<UiInput>("record", "ConsumerUiApplication.cs"),
            ["UiAction"] = Model<UiAction>("record", "ConsumerUiApplication.cs"),
            ["ActionAvailability"] = Model<ActionAvailability>("record+method", "ConsumerUiApplication.cs"),
            ["UiOperation"] = Model<UiOperation>("abstract-record+derived-records", "ConsumerUiApplication.cs"),
            ["UiQueryParameterBinding"] = Model<UiQueryParameterBinding>("record", "ConsumerUiApplication.cs"),
            ["UiValidationRule"] = Model<UiValidationRule>("record+method", "ConsumerUiApplication.cs"),
            ["UiFeedback"] = Model<UiFeedback>("record", "ConsumerUiApplication.cs"),
            ["UiCollection"] = Model<UiCollection>("record", "ConsumerUiApplication.cs"),
            ["UiCollectionField"] = Model<UiCollectionField>("record", "ConsumerUiApplication.cs"),
            ["PresentationProfile"] = Model<PresentationProfile>("record", "ConsumerUiApplication.cs"),
            ["PresentationTokens"] = Model<PresentationTokens>("record", "ConsumerUiApplication.cs"),
            ["PresentationIntent"] = Model<PresentationIntent>("record", "ConsumerUiApplication.cs"),
            ["AdaptationProfile"] = Model<AdaptationProfile>("record+method", "ConsumerUiApplication.cs"),
            ["UiView"] = Model<UiView>("record", "ConsumerUiApplication.cs"),
            ["UiRegion"] = Model<UiRegion>("record", "ConsumerUiApplication.cs"),
            ["UiSemanticReference"] = Model<UiSemanticReference>("record", "ConsumerUiApplication.cs"),
            ["UiStateStore"] = Model<UiStateStore>("observable-class", "UiStateStore.cs"),
            ["UiActionDispatcher"] = Model<UiActionDispatcher>("class", "UiActionDispatcher.cs"),
            ["UiOperationExecutor"] = Model<UiOperationExecutor>("class", "UiOperationExecutor.cs"),
            ["UiCollectionProjector"] = Model<UiCollectionProjector>("class", "UiCollectionProjector.cs"),
            ["UiVector"] = Evidence<UiVector>(), ["UiVectorStep"] = Evidence<UiVectorStep>(), ["UiVectorResult"] = Evidence<UiVectorResult>(),
            ["UiStepTestimony"] = Evidence<UiStepTestimony>(), ["UiObservations"] = Evidence<UiObservations>(),
            ["UiTestimony"] = Evidence<UiTestimony>(), ["UiObservation"] = Evidence<UiObservation>(), ["UiWiringEvidence"] = Evidence<UiWiringEvidence>(),
            ["UiRequiredInteraction"] = Evidence<UiRequiredInteraction>(), ["UiNativeRealization"] = Evidence<UiNativeRealization>(),
            ["UiPresentationTestimony"] = Evidence<UiPresentationTestimony>(), ["UiPresentationObservation"] = Evidence<UiPresentationObservation>(),
            ["UiRenderContext"] = Evidence<UiRenderContext>(), ["UiViewport"] = Evidence<UiViewport>(),
            ["UiParityEvidence"] = Evidence<UiParityEvidence>(), ["UiParityGate"] = Evidence<UiParityGate>()
        };

    public static JsonObject Emit(JsonObject objectModel, string objectModelDigest)
    {
        var concepts = new JsonArray();
        var pass = true;
        foreach (var node in objectModel["concepts"]!.AsArray())
        {
            var authority = node!.AsObject();
            var conceptId = authority["conceptId"]!.GetValue<string>();
            if (!Implementations.TryGetValue(conceptId, out var implementation)) { pass = false; continue; }
            var properties = implementation.Type.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static)
                .Select(value => value.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var methods = implementation.Type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static)
                .Select(value => value.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var members = new JsonArray();
            foreach (var member in authority["requiredMembers"]!.AsArray().Select(value => value!.GetValue<string>()))
            {
                if (properties.Contains(member)) members.Add(member); else pass = false;
            }
            var behaviors = new JsonArray();
            foreach (var behavior in authority["requiredBehaviors"]!.AsArray().Select(value => value!.GetValue<string>()))
            {
                if (methods.Contains(behavior)) behaviors.Add(behavior); else pass = false;
            }
            concepts.Add(new JsonObject
            {
                ["conceptId"] = conceptId, ["representation"] = implementation.Representation,
                ["implementationRef"] = implementation.Reference, ["members"] = members,
                ["relationships"] = authority["relationships"]!.DeepClone(), ["behaviors"] = behaviors
            });
        }
        return new JsonObject
        {
            ["structuralTestimonyType"] = "consumer-ui-structural-testimony.v1", ["embodimentTarget"] = "avalonia",
            ["objectModelDigest"] = objectModelDigest,
            ["implementationRefs"] = new JsonArray(Implementations.Values.Select(value => value.Reference).Distinct()
                .Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
            ["concepts"] = concepts,
            ["rawAuthorityAccessSites"] = new JsonArray(new JsonObject
            {
                ["implementationRef"] = "languages/csharp/src/ScenarioKernel.UiAuthority/ConsumerUiApplication.cs",
                ["member"] = "AdmitAuthority", ["disposition"] = "ADMISSION_BOUNDARY"
            }),
            ["targetOwnedSemanticConcepts"] = new JsonArray(), ["disposition"] = pass ? "PASS" : "FAIL"
        };
    }

    private static Implementation Model<T>(string representation, string file) =>
        new(typeof(T), representation, $"languages/csharp/src/ScenarioKernel.UiAuthority/{file}");
    private static Implementation Evidence<T>() =>
        new(typeof(T), "record", "languages/csharp/src/ScenarioKernel.UiAuthority/UiEvidenceObjects.cs");
}
