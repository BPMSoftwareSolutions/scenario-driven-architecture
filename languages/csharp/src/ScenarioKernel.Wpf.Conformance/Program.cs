using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Windows.Automation;
using ScenarioKernel.Wpf;

if (args.Length != 2)
    throw new InvalidOperationException("Usage: ScenarioKernel.Wpf.Conformance <workspace-root> <projected-wpf-executable>");

var collector = new NativeWpfUiCollector(Path.GetFullPath(args[0]), Path.GetFullPath(args[1]));
collector.Collect();

internal sealed class NativeWpfUiCollector(string workspaceRoot, string executablePath)
{
    private static readonly JsonSerializerOptions Indented = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };
    private readonly JsonObject _authority = ReadObject(Path.Combine(workspaceRoot, "projected", "csharp", "ui", "ui-authority.csharp.json"));
    private readonly JsonObject _identity = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "authority-identity.json"));
    private readonly JsonObject _vectors = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "vectors.json"));
    private readonly JsonObject _objectModel = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "object-model.json"));

    public void Collect()
    {
        var vectorResults = new List<UiVectorResult>();
        UiWiringEvidence? wiring = null;
        UiPresentationTestimony? presentation = null;
        foreach (var vectorNode in _vectors["vectors"]!.AsArray())
        {
            using var application = StartApplication();
            var window = WaitForWindow(application.Process);
            wiring ??= Evidence<UiWiringEvidence>(ObserveWiring(window));
            presentation ??= Evidence<UiPresentationTestimony>(ObservePresentation(window));
            vectorResults.Add(Evidence<UiVectorResult>(ApplyVector(application.Process, window, vectorNode!.AsObject())));
        }
        var testimony = new UiTestimony(
            "consumer-ui-testimony.v1", _authority["applicationId"]!.GetValue<string>(), "wpf",
            _identity["authorityDigest"]!.GetValue<string>(), CanonicalDigest(_vectors), "PROJECTED_ONLY", vectorResults);
        var output = Path.Combine(workspaceRoot, "projected", "ui-parity");
        Directory.CreateDirectory(output);
        File.WriteAllText(Path.Combine(output, "wpf-testimony.json"), JsonSerializer.Serialize(testimony, Indented) + Environment.NewLine);
        File.WriteAllText(Path.Combine(output, "wpf-wiring.json"), JsonSerializer.Serialize(wiring!, Indented) + Environment.NewLine);
        File.WriteAllText(Path.Combine(output, "wpf-presentation-testimony.json"), JsonSerializer.Serialize(presentation!, Indented) + Environment.NewLine);
        var structure = UiStructuralContract.Emit(_objectModel, CanonicalDigest(_objectModel));
        File.WriteAllText(Path.Combine(output, "wpf-structural-testimony.json"), structure.ToJsonString(Indented) + Environment.NewLine);
        Console.WriteLine(new JsonObject
        {
            ["embodimentTarget"] = "wpf",
            ["vectors"] = vectorResults.Count,
            ["wiring"] = wiring!.Disposition,
            ["presentation"] = presentation!.PlatformNativeDisposition,
            ["structure"] = structure["disposition"]!.GetValue<string>(),
            ["disposition"] = "TESTIMONY_EMITTED"
        }.ToJsonString());
    }

    private static T Evidence<T>(JsonObject value) => JsonSerializer.Deserialize<T>(value.ToJsonString(), Indented)
        ?? throw new InvalidOperationException($"Native WPF collector could not admit evidence object '{typeof(T).Name}'.");

    private ProcessScope StartApplication()
    {
        var process = Process.Start(new ProcessStartInfo(executablePath)
        {
            WorkingDirectory = Path.GetDirectoryName(executablePath)!,
            UseShellExecute = false,
            CreateNoWindow = true
        }) ?? throw new InvalidOperationException("The projected WPF application did not start.");
        return new ProcessScope(process);
    }

    private AutomationElement WaitForWindow(Process process)
    {
        var title = _authority["title"]!.GetValue<string>();
        var expires = DateTime.UtcNow.AddSeconds(30);
        while (DateTime.UtcNow < expires)
        {
            if (process.HasExited) throw new InvalidOperationException($"Projected WPF application exited with {process.ExitCode}.");
            var window = AutomationElement.RootElement.FindFirst(TreeScope.Children,
                new AndCondition(
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Window),
                    new PropertyCondition(AutomationElement.NameProperty, title)));
            if (window is not null) return window;
            Thread.Sleep(100);
        }
        throw new TimeoutException($"Projected WPF window '{title}' was not observable.");
    }

    private JsonObject ApplyVector(Process process, AutomationElement window, JsonObject vector)
    {
        var stepResults = new JsonArray();
        var vectorDisposition = "COMPLETED";
        foreach (var stepNode in vector["steps"]!.AsArray())
        {
            var step = stepNode!.AsObject();
            var action = step["action"]!.GetValue<string>();
            var target = step["target"]!.GetValue<string>();
            var disposition = "COMPLETED";
            var observations = EmptyObservations();
            if (action == "set-state")
            {
                var input = InputForState(target);
                SetValue(Element(window, input["inputId"]!.GetValue<string>()), DisplayStepValue(step["value"]));
            }
            else if (action == "invoke-action")
            {
                var element = Element(window, target);
                if (!element.Current.IsEnabled) disposition = "UNAVAILABLE";
                else
                {
                    var priorStatus = FeedbackValue(window, StatusFeedback());
                    ScrollIntoView(element);
                    ((InvokePattern)element.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
                    window = WaitForAction(process, window, priorStatus);
                    var error = FeedbackValue(window, ErrorFeedback());
                    if (ValidationByMessage(error) is not null) disposition = "BLOCKED_BY_VALIDATION";
                    else if (FeedbackValue(window, StatusFeedback()) == "Failed") disposition = "FAILED_TO_REALIZE";
                }
            }
            else if (action == "observe")
            {
                var dimension = step["dimension"]!.GetValue<string>();
                observations[dimension]!.AsArray().Add(new JsonObject
                {
                    ["target"] = target,
                    ["value"] = Observe(window, dimension, target)
                });
            }
            if (disposition != "COMPLETED") vectorDisposition = disposition;
            stepResults.Add(new JsonObject
            {
                ["stepId"] = step["stepId"]!.GetValue<string>(),
                ["semanticAction"] = action,
                ["target"] = target,
                ["interactionDisposition"] = disposition,
                ["observations"] = observations
            });
        }
        return new JsonObject
        {
            ["vectorId"] = vector["vectorId"]!.GetValue<string>(),
            ["interactionDisposition"] = vectorDisposition,
            ["steps"] = stepResults
        };
    }

    private JsonNode? Observe(AutomationElement window, string dimension, string target)
    {
        if (dimension == "availability") return JsonValue.Create(Element(window, target).Current.IsEnabled);
        if (dimension == "accessibility") return new JsonObject { ["name"] = Element(window, target).Current.Name };
        if (dimension == "validation")
        {
            var validation = Validation(target);
            var observed = FeedbackValue(window, ErrorFeedback());
            return JsonValue.Create(observed == validation["message"]!.GetValue<string>() ? observed : "");
        }
        if (dimension == "feedback") return NormalizeText(FeedbackValue(window, Feedback(target)));
        if (dimension == "information") return JsonValue.Create(Element(window, target).Current.Name);
        if (dimension == "navigation") return JsonValue.Create(window.Current.Name);
        if (dimension == "state")
        {
            var collection = Records(Interaction["collections"]).SingleOrDefault(candidate => candidate["collectionId"]?.GetValue<string>() == target);
            if (collection is not null) return GridValue(Element(window, target), collection);
            var state = State(target);
            if (state["source"]!.GetValue<string>() == "user-input")
            {
                var text = Value(Element(window, InputForState(target)["inputId"]!.GetValue<string>()));
                return state["valueIntent"]!.GetValue<string>() == "structured"
                    ? new JsonObject { ["canonicalDigest"] = CanonicalDigest(JsonNode.Parse(text)) }
                    : JsonValue.Create(text);
            }
        }
        return null;
    }

    private JsonArray GridValue(AutomationElement element, JsonObject definition)
    {
        ScrollIntoView(element);
        if (!element.TryGetCurrentPattern(GridPattern.Pattern, out var pattern))
        {
            var semanticRows = JsonNode.Parse(element.Current.ItemStatus) as JsonArray ?? new JsonArray();
            var semanticFields = Records(definition["fields"]);
            var semanticResult = new JsonArray();
            foreach (var rowNode in semanticRows)
            {
                var row = rowNode?.AsObject() ?? new JsonObject();
                var value = new JsonObject();
                foreach (var field in semanticFields)
                {
                    var fieldId = field["fieldId"]!.GetValue<string>();
                    var cell = row[fieldId];
                    value[fieldId] = cell is JsonValue jsonValue && jsonValue.TryGetValue<string>(out var text) ? NormalizeText(text) : cell?.DeepClone();
                }
                semanticResult.Add(value);
            }
            return semanticResult;
        }
        var grid = (GridPattern)pattern;
        var fields = Records(definition["fields"]);
        var result = new JsonArray();
        for (var row = 0; row < grid.Current.RowCount; row++)
        {
            var value = new JsonObject();
            for (var column = 0; column < Math.Min(fields.Count, grid.Current.ColumnCount); column++)
            {
                var cell = grid.GetItem(row, column);
                value[fields[column]["fieldId"]!.GetValue<string>()] = NormalizeText(Value(cell));
            }
            result.Add(value);
        }
        return result;
    }

    private JsonObject ObserveWiring(AutomationElement window)
    {
        var required = new JsonArray();
        var realized = new JsonArray();
        var unbound = new JsonArray();
        var declared = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (kind, values, idName, role) in new[]
        {
            ("input", Interaction["inputs"], "inputId", "edit"),
            ("action", Interaction["actions"], "actionId", "button")
        })
        {
            foreach (var definition in Records(values))
            {
                var id = definition[idName]!.GetValue<string>();
                declared.Add($"{kind}:{id}");
                var requirement = new JsonObject { ["semanticKind"] = kind, ["refId"] = id };
                var commitOperationId = kind == "input" ? definition["commitOperationId"]?.GetValue<string>() : null;
                if (!string.IsNullOrWhiteSpace(commitOperationId)) requirement["commitOperationId"] = commitOperationId;
                required.Add(requirement.DeepClone());
                var element = TryElement(window, id);
                var commitIsWired = string.IsNullOrWhiteSpace(commitOperationId) ||
                    element?.Current.HelpText.Contains($"commit-operation:{commitOperationId}", StringComparison.Ordinal) == true;
                if (element is null || !commitIsWired) unbound.Add(requirement.DeepClone());
                else
                {
                    var realization = new JsonObject
                    {
                        ["semanticKind"] = kind,
                        ["refId"] = id,
                        ["nativeRole"] = role,
                        ["nativeLocator"] = $"AutomationId=sda-{kind}:{id}"
                    };
                    if (!string.IsNullOrWhiteSpace(commitOperationId)) realization["commitOperationId"] = commitOperationId;
                    realized.Add(realization);
                }
            }
        }
        var invented = new JsonArray();
        var native = window.FindAll(TreeScope.Descendants, new OrCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)));
        foreach (AutomationElement element in native)
        {
            var locator = element.Current.AutomationId;
            if (!locator.StartsWith("sda-input:", StringComparison.Ordinal) && !locator.StartsWith("sda-action:", StringComparison.Ordinal)) continue;
            var split = locator.Split(':', 2);
            var kind = split[0] == "sda-action" ? "action" : "input";
            var id = split[1];
            if (!declared.Contains($"{kind}:{id}")) invented.Add(new JsonObject
            {
                ["semanticKind"] = kind,
                ["refId"] = id,
                ["nativeRole"] = kind == "action" ? "button" : "edit",
                ["nativeLocator"] = $"AutomationId={locator}"
            });
        }
        return new JsonObject
        {
            ["wiringConformanceType"] = "consumer-ui-wiring-conformance.v1",
            ["applicationId"] = _authority["applicationId"]!.GetValue<string>(),
            ["embodimentTarget"] = "wpf",
            ["authorityDigest"] = _identity["authorityDigest"]!.GetValue<string>(),
            ["requiredInteractions"] = required,
            ["realizedInteractions"] = realized,
            ["unboundRequiredInteractions"] = unbound,
            ["inventedInteractions"] = invented,
            ["disposition"] = unbound.Count == 0 && invented.Count == 0 ? "PASS" : "FAIL"
        };
    }

    private JsonObject ObservePresentation(AutomationElement window)
    {
        var presentation = Presentation;
        var intent = presentation["intent"]!.AsObject();
        var tokens = presentation["tokens"]!.AsObject();
        var adaptation = presentation["adaptation"]!.AsObject();
        var observations = new JsonArray();
        var pageTitle = ElementByAutomationId(window, "sda-presentation:page-title");
        observations.Add(PresentationObservation("hierarchy", "application-hierarchy", intent["hierarchy"]!.DeepClone(),
            HasHelp(pageTitle, $"hierarchy:{intent["hierarchy"]!["pageTitle"]!.GetValue<string>()}"),
            "UIAutomation.Text", "AutomationId=sda-presentation:page-title", pageTitle));
        var regionDefinitions = Records(presentation["views"]).SelectMany(view => Records(view["regions"])).ToArray();
        var regionElements = regionDefinitions.Select(region => ElementByAutomationId(window, $"sda-region:{region["regionId"]!.GetValue<string>()}")).ToArray();
        observations.Add(PresentationObservation("typography", "application-typography", tokens["typography"]!.DeepClone(),
            HasHelp(pageTitle, "typography:display") && regionElements.All(element => HasHelp(element, "hierarchy:section")),
            "UIAutomation+projected-native-style", "AutomationId=sda-presentation:page-title|sda-region:*", pageTitle,
            new JsonObject { ["regionHeadingCount"] = regionElements.Length }));
        var applicationElement = ElementByAutomationId(window, "sda-presentation:application");
        var windowHelp = applicationElement.Current.HelpText;
        observations.Add(PresentationObservation("spacing-density", "application-density", new JsonObject
        {
            ["density"] = presentation["density"]!.DeepClone(),
            ["spacing"] = tokens["spacing"]!.DeepClone()
        }, windowHelp.Contains($"density:{presentation["density"]!.GetValue<string>()}", StringComparison.Ordinal),
            "UIAutomation+projected-native-resources", "AutomationId=sda-presentation:application", applicationElement));
        var stateIntent = intent["stateDistinction"]!.AsObject();
        var statesObserved = windowHelp.Contains($"state-disabled:{stateIntent["disabled"]!.GetValue<string>()}", StringComparison.Ordinal) &&
            windowHelp.Contains($"state-status:{stateIntent["status"]!.GetValue<string>()}", StringComparison.Ordinal) &&
            windowHelp.Contains($"state-error:{stateIntent["error"]!.GetValue<string>()}", StringComparison.Ordinal);
        observations.Add(PresentationObservation("state-distinction", "application-states", stateIntent.DeepClone(), statesObserved,
            "UIAutomation.HelpText+native-state-styles", "AutomationId=sda-presentation:application", applicationElement));

        var renderContexts = new JsonArray();
        var standardBounds = window.Current.BoundingRectangle;
        renderContexts.Add(RenderContext(ContextId(standardBounds.Width, adaptation), standardBounds));
        var adaptiveObserved = windowHelp.Contains($"adaptation:{adaptation["actionFlow"]!.GetValue<string>()}+{adaptation["collectionOverflow"]!.GetValue<string>()}", StringComparison.Ordinal);
        if (window.TryGetCurrentPattern(TransformPattern.Pattern, out var transformValue))
        {
            var transform = (TransformPattern)transformValue;
            if (transform.Current.CanResize)
            {
                var compactWidth = Math.Max(380, adaptation["compactMaximumWidth"]!.GetValue<double>() - 80);
                transform.Resize(compactWidth, Math.Min(860, Math.Max(620, standardBounds.Height)));
                Thread.Sleep(250);
                var compactBounds = window.Current.BoundingRectangle;
                renderContexts.Add(RenderContext(ContextId(compactBounds.Width, adaptation), compactBounds));
                adaptiveObserved &= compactBounds.Width <= adaptation["compactMaximumWidth"]!.GetValue<double>() + 24;
                transform.Resize(standardBounds.Width, standardBounds.Height);
                Thread.Sleep(250);
            }
        }
        adaptiveObserved &= Records(Interaction["actions"]).All(action => HasHelp(Element(window, action["actionId"]!.GetValue<string>()), $"adaptation:{adaptation["actionFlow"]!.GetValue<string>()}"));
        adaptiveObserved &= Records(Interaction["collections"]).All(collection => HasHelp(Element(window, collection["collectionId"]!.GetValue<string>()), $"adaptation:{adaptation["collectionOverflow"]!.GetValue<string>()}"));
        observations.Add(PresentationObservation("responsive-adaptive", "application-adaptation", adaptation.DeepClone(), adaptiveObserved,
            "UIAutomation.TransformPattern+native-wrap-and-scroll", "AutomationId=sda-presentation:application", applicationElement,
            new JsonObject { ["renderContextCount"] = renderContexts.Count }));

        var focusTarget = Records(Interaction["actions"]).Select(action => Element(window, action["actionId"]!.GetValue<string>())).First(element => element.Current.IsEnabled);
        ScrollIntoView(focusTarget);
        focusTarget.SetFocus();
        Thread.Sleep(100);
        observations.Add(PresentationObservation("focus", "application-focus", intent["focus"]!.DeepClone(),
            focusTarget.Current.HasKeyboardFocus && HasHelp(focusTarget, $"focus:{intent["focus"]!.GetValue<string>()}"),
            "UIAutomation.KeyboardFocus+projected-focus-style", $"AutomationId={focusTarget.Current.AutomationId}", focusTarget));
        observations.Add(PresentationObservation("media", "application-media", intent["media"]!.DeepClone(),
            intent["media"]!.GetValue<string>() == "none-required" || windowHelp.Contains($"media:{intent["media"]!.GetValue<string>()}", StringComparison.Ordinal),
            "UIAutomation+authority-media-requirement", "AutomationId=sda-view:*", window));
        var motion = intent["motion"]!.AsObject();
        observations.Add(PresentationObservation("motion", "application-motion", motion.DeepClone(),
            windowHelp.Contains($"motion:{motion["stateChange"]!.GetValue<string>()}+{motion["reducedMotionBehavior"]!.GetValue<string>()}", StringComparison.Ordinal),
            "UIAutomation+native-immediate-state", "AutomationId=sda-presentation:application", applicationElement));
        var nativeElementsObserved = Records(Interaction["actions"]).All(action => Element(window, action["actionId"]!.GetValue<string>()).Current.ControlType == ControlType.Button) &&
            Records(Interaction["inputs"]).All(input =>
            {
                var expected = input["inputIntent"]!.GetValue<string>() == "file-selection" ? ControlType.Button : ControlType.Edit;
                return Element(window, input["inputId"]!.GetValue<string>()).Current.ControlType == expected;
            }) &&
            Records(Interaction["collections"]).All(collection =>
            {
                var type = Element(window, collection["collectionId"]!.GetValue<string>()).Current.ControlType;
                return type == ControlType.DataGrid || type == ControlType.Custom || type == ControlType.Group;
            });
        observations.Add(PresentationObservation("platform-adaptation", "application-native-embodiment", intent["platformAdaptation"]!.DeepClone(),
            nativeElementsObserved && windowHelp.Contains($"platform-adaptation:{intent["platformAdaptation"]!.GetValue<string>()}", StringComparison.Ordinal),
            "UIAutomation.NativeControlTypes+SemanticCollectionSurfaces", "AutomationId=sda-input:*|sda-action:*|sda-collection:*", applicationElement));

        foreach (var (region, element) in regionDefinitions.Zip(regionElements))
        {
            var regionId = region["regionId"]!.GetValue<string>();
            var layout = region["layoutIntent"]!.GetValue<string>();
            observations.Add(PresentationObservation("grouping", regionId, JsonValue.Create(layout)!, HasHelp(element, $"grouping:{layout}"),
                "UIAutomation.Text+native-panel", $"AutomationId=sda-region:{regionId}", element));
            var surface = intent["surfaces"]!["region"]!.GetValue<string>();
            observations.Add(PresentationObservation("surface", regionId, JsonValue.Create(surface)!, HasHelp(element, $"surface:{surface}"),
                "UIAutomation+native-panel-style", $"AutomationId=sda-region:{regionId}", element));
        }
        foreach (var action in Records(Interaction["actions"]))
        {
            var actionId = action["actionId"]!.GetValue<string>();
            var expected = intent["actionEmphasis"]![action["importance"]!.GetValue<string>()]!.GetValue<string>();
            var element = Element(window, actionId);
            observations.Add(PresentationObservation("action-emphasis", actionId, JsonValue.Create(expected)!, HasHelp(element, $"action-emphasis:{expected}"),
                "UIAutomation.Button+projected-native-style", $"AutomationId=sda-action:{actionId}", element));
        }
        foreach (var feedback in Records(Interaction["feedback"]))
        {
            var feedbackId = feedback["feedbackId"]!.GetValue<string>();
            var expected = intent["surfaces"]![feedback["feedbackIntent"]!.GetValue<string>()]!.GetValue<string>();
            var element = Element(window, feedbackId);
            observations.Add(PresentationObservation("surface", feedbackId, JsonValue.Create(expected)!, HasHelp(element, $"surface:{expected}"),
                "UIAutomation+native-feedback-style", $"AutomationId=sda-feedback:{feedbackId}", element));
        }
        foreach (var collection in Records(Interaction["collections"]))
        {
            var collectionId = collection["collectionId"]!.GetValue<string>();
            var expected = intent["surfaces"]!["collection"]!.GetValue<string>();
            var element = Element(window, collectionId);
            observations.Add(PresentationObservation("surface", collectionId, JsonValue.Create(expected)!, HasHelp(element, $"surface:{expected}"),
                "UIAutomation.CollectionSurface+projected-native-style", $"AutomationId=sda-collection:{collectionId}", element));
        }
        return new JsonObject
        {
            ["presentationTestimonyType"] = "consumer-ui-presentation-testimony.v1",
            ["applicationId"] = _authority["applicationId"]!.GetValue<string>(),
            ["embodimentTarget"] = "wpf",
            ["authorityDigest"] = _identity["authorityDigest"]!.GetValue<string>(),
            ["presentationProfileDigest"] = CanonicalDigest(presentation),
            ["renderContexts"] = renderContexts,
            ["observations"] = observations,
            ["platformNativeDisposition"] = observations.All(item => item!["disposition"]!.GetValue<string>() == "OBSERVED") ? "PASS" : "FAIL"
        };
    }

    private static JsonObject PresentationObservation(string dimension, string target, JsonNode declaredIntent, bool observed,
        string mechanism, string locator, AutomationElement element, JsonObject? additionalEvidence = null)
    {
        var bounds = element.Current.BoundingRectangle;
        var evidence = additionalEvidence ?? new JsonObject();
        evidence["mechanism"] = mechanism;
        evidence["locator"] = locator;
        evidence["nativeRole"] = element.Current.ControlType.ProgrammaticName;
        evidence["helpText"] = element.Current.HelpText;
        evidence["boundingRectangle"] = new JsonObject { ["x"] = Finite(bounds.X), ["y"] = Finite(bounds.Y), ["width"] = Finite(bounds.Width), ["height"] = Finite(bounds.Height) };
        return new JsonObject
        {
            ["dimension"] = dimension,
            ["target"] = target,
            ["declaredIntent"] = declaredIntent,
            ["disposition"] = observed ? "OBSERVED" : "NOT_OBSERVED",
            ["nativeEvidence"] = evidence
        };
    }

    private static JsonObject RenderContext(string contextId, System.Windows.Rect bounds) => new()
    {
        ["contextId"] = contextId,
        ["viewport"] = new JsonObject { ["width"] = Finite(bounds.Width), ["height"] = Finite(bounds.Height) },
        ["scale"] = 1.0,
        ["theme"] = "light",
        ["reducedMotion"] = false
    };

    private static double Finite(double value) => double.IsFinite(value) ? value : 0;

    private static string ContextId(double width, JsonObject adaptation) => width <= adaptation["compactMaximumWidth"]!.GetValue<double>() ? "compact"
        : width >= adaptation["wideMinimumWidth"]!.GetValue<double>() ? "wide" : "standard";

    private static bool HasHelp(AutomationElement element, string intent) => element.Current.HelpText.Contains(intent, StringComparison.Ordinal);
    private static AutomationElement ElementByAutomationId(AutomationElement root, string automationId) =>
        root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, automationId))
        ?? throw new InvalidOperationException($"Projected WPF native presentation element '{automationId}' was not observable.");

    private AutomationElement WaitForAction(Process process, AutomationElement window, string priorStatus)
    {
        var expires = DateTime.UtcNow.AddSeconds(120);
        var changed = false;
        while (DateTime.UtcNow < expires)
        {
            string status;
            try { status = FeedbackValue(window, StatusFeedback()); }
            catch (ElementNotAvailableException) { window = WaitForWindow(process); continue; }
            changed |= status != priorStatus;
            if (changed && status is not ("Executing" or "Querying" or "Cancelling")) return window;
            Thread.Sleep(75);
        }
        throw new TimeoutException("Projected WPF action did not reach an observable terminal UI state.");
    }

    private JsonObject Interaction => _authority["interactionAuthority"]!.AsObject();
    private JsonObject Presentation => _authority["presentationProfile"]!.AsObject();
    private JsonObject State(string id) => Records(Interaction["stateBindings"]).Single(item => item["stateId"]!.GetValue<string>() == id);
    private JsonObject Feedback(string id) => Records(Interaction["feedback"]).Single(item => item["feedbackId"]!.GetValue<string>() == id);
    private JsonObject Validation(string id) => Records(Interaction["validation"]).Single(item => item["validationId"]!.GetValue<string>() == id);
    private JsonObject? ValidationByMessage(string message) => Records(Interaction["validation"]).SingleOrDefault(item => item["message"]!.GetValue<string>() == message);
    private JsonObject StatusFeedback() => Records(Interaction["feedback"]).Single(item => item["feedbackIntent"]!.GetValue<string>() == "status");
    private JsonObject ErrorFeedback() => Records(Interaction["feedback"]).Single(item => item["feedbackIntent"]!.GetValue<string>() == "error");
    private JsonObject InputForState(string stateId) => Records(Interaction["inputs"]).Single(item => item["stateId"]!.GetValue<string>() == stateId);

    private static IReadOnlyList<JsonObject> Records(JsonNode? node) => node?.AsArray().Select(item => item!.AsObject()).ToArray() ?? [];
    private static JsonObject ReadObject(string file) => JsonNode.Parse(File.ReadAllText(file))!.AsObject();
    private static string DisplayStepValue(JsonNode? value) => value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : value?.ToJsonString(Indented) ?? "";
    private static JsonNode? NormalizeText(string text)
    {
        if (string.IsNullOrEmpty(text)) return JsonValue.Create("");
        try { return JsonNode.Parse(text); }
        catch (JsonException) { return JsonValue.Create(text); }
    }

    private static JsonObject EmptyObservations() => new()
    {
        ["information"] = new JsonArray(), ["availability"] = new JsonArray(), ["validation"] = new JsonArray(),
        ["state"] = new JsonArray(), ["feedback"] = new JsonArray(), ["navigation"] = new JsonArray(), ["accessibility"] = new JsonArray()
    };

    private static AutomationElement? TryElement(AutomationElement root, string id)
    {
        foreach (var prefix in new[] { "sda-input:", "sda-action:", "sda-feedback:", "sda-collection:", "sda-information:" })
        {
            var found = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, $"{prefix}{id}"));
            if (found is not null) return found;
        }
        return null;
    }
    private static AutomationElement Element(AutomationElement root, string id) => TryElement(root, id)
        ?? throw new InvalidOperationException($"Projected WPF native element '{id}' was not observable.");
    private static void ScrollIntoView(AutomationElement element)
    {
        if (element.TryGetCurrentPattern(ScrollItemPattern.Pattern, out var pattern)) ((ScrollItemPattern)pattern).ScrollIntoView();
    }
    private static void SetValue(AutomationElement element, string value)
    {
        ScrollIntoView(element);
        ((ValuePattern)element.GetCurrentPattern(ValuePattern.Pattern)).SetValue(value);
    }
    private static string Value(AutomationElement element)
    {
        if (element.TryGetCurrentPattern(ValuePattern.Pattern, out var valuePattern)) return ((ValuePattern)valuePattern).Current.Value;
        var status = element.GetCurrentPropertyValue(AutomationElement.ItemStatusProperty) as string;
        return string.IsNullOrEmpty(status) ? element.Current.Name : status;
    }
    private static string FeedbackValue(AutomationElement window, JsonObject feedback) => Value(Element(window, feedback["feedbackId"]!.GetValue<string>()));

    private static string CanonicalDigest(JsonNode? value)
    {
        var canonical = Canonicalize(value)?.ToJsonString() ?? "null";
        return $"sha256:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)))}";
    }
    private static JsonNode? Canonicalize(JsonNode? value)
    {
        if (value is JsonArray array) return new JsonArray(array.Select(item => Canonicalize(item)).ToArray());
        if (value is JsonObject obj)
        {
            var result = new JsonObject();
            foreach (var property in obj.OrderBy(pair => pair.Key, StringComparer.Ordinal)) result[property.Key] = Canonicalize(property.Value);
            return result;
        }
        return value?.DeepClone();
    }
}

internal sealed class ProcessScope(Process process) : IDisposable
{
    public Process Process => process;

    public void Dispose()
    {
        if (!process.HasExited) process.Kill(entireProcessTree: true);
        process.Dispose();
    }
}
