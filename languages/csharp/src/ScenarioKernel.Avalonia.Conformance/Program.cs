using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Avalonia;
using Avalonia.Automation;
using Avalonia.Controls;
using Avalonia.Headless;
using Avalonia.Input;
using Avalonia.Threading;
using Avalonia.VisualTree;
using ScenarioKernel.Avalonia;
using ScenarioKernel.Wpf;

if (args.Length != 2)
    throw new InvalidOperationException("Usage: ScenarioKernel.Avalonia.Conformance <workspace-root> <projected-avalonia-assembly>");

AppBuilder.Configure<NativeProofApplication>()
    .UseHeadless(new AvaloniaHeadlessPlatformOptions())
    .SetupWithoutStarting();

var collector = new NativeAvaloniaUiCollector(Path.GetFullPath(args[0]), Path.GetFullPath(args[1]));
collector.Collect();

/// <summary>Minimal headless host application; the projected consumer never contributes application-level meaning.</summary>
internal sealed class NativeProofApplication : Application;

internal sealed class NativeAvaloniaUiCollector(string workspaceRoot, string assemblyPath)
{
    private static readonly JsonSerializerOptions Indented = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };
    private readonly JsonObject _authority = ReadObject(Path.Combine(workspaceRoot, "projected", "csharp", "avalonia", "ui", "ui-authority.csharp.json"));
    private readonly JsonObject _identity = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "authority-identity.json"));
    private readonly JsonObject _vectors = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "vectors.json"));
    private readonly JsonObject _objectModel = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "object-model.json"));

    public void Collect()
    {
        var assembly = Assembly.LoadFrom(assemblyPath);
        var windowType = assembly.GetType("Sda.ProjectedConsumer.MainWindow")
            ?? throw new InvalidOperationException("Projected Avalonia assembly has no 'Sda.ProjectedConsumer.MainWindow' type.");

        var vectorResults = new List<UiVectorResult>();
        UiWiringEvidence? wiring = null;
        UiPresentationTestimony? presentation = null;
        foreach (var vectorNode in _vectors["vectors"]!.AsArray())
        {
            var window = OpenWindow(windowType);
            wiring ??= Evidence<UiWiringEvidence>(ObserveWiring(window));
            presentation ??= Evidence<UiPresentationTestimony>(ObservePresentation(window));
            vectorResults.Add(Evidence<UiVectorResult>(ApplyVector(window, vectorNode!.AsObject())));
            window.Close();
        }
        var testimony = new UiTestimony(
            "consumer-ui-testimony.v1", _authority["applicationId"]!.GetValue<string>(), "avalonia",
            _identity["authorityDigest"]!.GetValue<string>(), CanonicalDigest(_vectors), "PROJECTED_ONLY", vectorResults);
        var output = Path.Combine(workspaceRoot, "projected", "ui-parity", "candidates", "avalonia");
        Directory.CreateDirectory(output);
        File.WriteAllText(Path.Combine(output, "avalonia-testimony.json"), JsonSerializer.Serialize(testimony, Indented) + Environment.NewLine);
        File.WriteAllText(Path.Combine(output, "avalonia-wiring.json"), JsonSerializer.Serialize(wiring!, Indented) + Environment.NewLine);
        File.WriteAllText(Path.Combine(output, "avalonia-presentation-testimony.json"), JsonSerializer.Serialize(presentation!, Indented) + Environment.NewLine);
        var structure = UiStructuralContract.Emit(_objectModel, CanonicalDigest(_objectModel));
        File.WriteAllText(Path.Combine(output, "avalonia-structural-testimony.json"), structure.ToJsonString(Indented) + Environment.NewLine);
        Console.WriteLine(new JsonObject
        {
            ["embodimentTarget"] = "avalonia",
            ["vectors"] = vectorResults.Count,
            ["wiring"] = wiring!.Disposition,
            ["presentation"] = presentation!.PlatformNativeDisposition,
            ["structure"] = structure["disposition"]!.GetValue<string>(),
            ["disposition"] = "TESTIMONY_EMITTED"
        }.ToJsonString());
    }

    private static Window OpenWindow(Type windowType)
    {
        var window = (Window)Activator.CreateInstance(windowType)!;
        window.Show();
        Pump();
        return window;
    }

    private static T Evidence<T>(JsonObject value) => JsonSerializer.Deserialize<T>(value.ToJsonString(), Indented)
        ?? throw new InvalidOperationException($"Native Avalonia collector could not admit evidence object '{typeof(T).Name}'.");

    /// <summary>Runs the headless dispatcher queue; there is no real message loop to pump it automatically.</summary>
    private static void Pump()
    {
        Dispatcher.UIThread.RunJobs();
        AvaloniaHeadlessPlatform.ForceRenderTimerTick();
    }

    private static void WaitUntil(Func<bool> condition, int timeoutMilliseconds)
    {
        var expires = Environment.TickCount64 + timeoutMilliseconds;
        while (Environment.TickCount64 < expires)
        {
            Pump();
            if (condition()) return;
            Thread.Sleep(10);
        }
        throw new TimeoutException("Projected Avalonia application did not reach an observable terminal UI state.");
    }

    private JsonObject ApplyVector(Window window, JsonObject vector)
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
                if (!element.IsEnabled) disposition = "UNAVAILABLE";
                else
                {
                    var priorStatus = FeedbackValue(window, StatusFeedback());
                    Click(window, element);
                    WaitForAction(window, priorStatus);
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

    private JsonNode? Observe(Window window, string dimension, string target)
    {
        if (dimension == "availability") return JsonValue.Create(Element(window, target).IsEnabled);
        if (dimension == "accessibility") return new JsonObject { ["name"] = AutomationProperties.GetName(Element(window, target)) ?? string.Empty };
        if (dimension == "validation")
        {
            var validation = Validation(target);
            var observed = FeedbackValue(window, ErrorFeedback());
            return JsonValue.Create(observed == validation["message"]!.GetValue<string>() ? observed : "");
        }
        if (dimension == "feedback") return NormalizeText(FeedbackValue(window, Feedback(target)));
        if (dimension == "information") return JsonValue.Create(TextOf(Element(window, target)));
        if (dimension == "navigation") return JsonValue.Create(window.Title);
        if (dimension == "state")
        {
            var collection = Records(Interaction["collections"]).SingleOrDefault(candidate => candidate["collectionId"]?.GetValue<string>() == target);
            if (collection is not null) return GridValue(Element(window, target), collection);
            var state = State(target);
            if (state["source"]!.GetValue<string>() == "user-input")
            {
                var text = TextOf(Element(window, InputForState(target)["inputId"]!.GetValue<string>()));
                return state["valueIntent"]!.GetValue<string>() == "structured"
                    ? new JsonObject { ["canonicalDigest"] = CanonicalDigest(JsonNode.Parse(text)) }
                    : JsonValue.Create(text);
            }
        }
        return null;
    }

    private static JsonArray GridValue(Control element, JsonObject definition)
    {
        var fields = Records(definition["fields"]);
        IReadOnlyList<AuthorityRow> rows = element switch
        {
            AuthorityCollectionSurface surface => surface.ObservedRows,
            ItemsControl items => items.ItemsSource?.OfType<AuthorityRow>().ToArray() ?? Array.Empty<AuthorityRow>(),
            _ => Array.Empty<AuthorityRow>()
        };
        var result = new JsonArray();
        foreach (var row in rows)
        {
            var value = new JsonObject();
            foreach (var field in fields)
            {
                var fieldId = field["fieldId"]!.GetValue<string>();
                value[fieldId] = NormalizeText(row.Values.GetValueOrDefault(fieldId, string.Empty));
            }
            result.Add(value);
        }
        return result;
    }

    private JsonObject ObserveWiring(Window window)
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
                var help = element is null ? string.Empty : (AutomationProperties.GetHelpText(element) ?? string.Empty);
                var commitIsWired = string.IsNullOrWhiteSpace(commitOperationId) || help.Contains($"commit-operation:{commitOperationId}", StringComparison.Ordinal);
                if (element is null || !commitIsWired) unbound.Add(requirement.DeepClone());
                else
                {
                    var realization = new JsonObject { ["semanticKind"] = kind, ["refId"] = id, ["nativeRole"] = role, ["nativeLocator"] = $"AutomationId=sda-{kind}:{id}" };
                    if (!string.IsNullOrWhiteSpace(commitOperationId)) realization["commitOperationId"] = commitOperationId;
                    realized.Add(realization);
                }
            }
        }
        var invented = new JsonArray();
        foreach (var element in Descendants(window))
        {
            var locator = AutomationProperties.GetAutomationId(element);
            if (string.IsNullOrEmpty(locator) || (!locator.StartsWith("sda-input:", StringComparison.Ordinal) && !locator.StartsWith("sda-action:", StringComparison.Ordinal))) continue;
            var split = locator.Split(':', 2);
            var kind = split[0] == "sda-action" ? "action" : "input";
            var id = split[1];
            if (!declared.Contains($"{kind}:{id}")) invented.Add(new JsonObject
            {
                ["semanticKind"] = kind, ["refId"] = id,
                ["nativeRole"] = kind == "action" ? "button" : "edit", ["nativeLocator"] = $"AutomationId={locator}"
            });
        }
        return new JsonObject
        {
            ["wiringConformanceType"] = "consumer-ui-wiring-conformance.v1",
            ["applicationId"] = _authority["applicationId"]!.GetValue<string>(),
            ["embodimentTarget"] = "avalonia",
            ["authorityDigest"] = _identity["authorityDigest"]!.GetValue<string>(),
            ["requiredInteractions"] = required,
            ["realizedInteractions"] = realized,
            ["unboundRequiredInteractions"] = unbound,
            ["inventedInteractions"] = invented,
            ["disposition"] = unbound.Count == 0 && invented.Count == 0 ? "PASS" : "FAIL"
        };
    }

    private JsonObject ObservePresentation(Window window)
    {
        var presentation = Presentation;
        var intent = presentation["intent"]!.AsObject();
        var tokens = presentation["tokens"]!.AsObject();
        var adaptation = presentation["adaptation"]!.AsObject();
        var observations = new JsonArray();
        var pageTitle = ElementByAutomationId(window, "sda-presentation:page-title");
        observations.Add(PresentationObservation("hierarchy", "application-hierarchy", intent["hierarchy"]!.DeepClone(),
            HasHelp(pageTitle, $"hierarchy:{intent["hierarchy"]!["pageTitle"]!.GetValue<string>()}"),
            "AvaloniaAutomation.Text", "AutomationId=sda-presentation:page-title", pageTitle));
        var regionDefinitions = Records(presentation["views"]).SelectMany(view => Records(view["regions"])).ToArray();
        var regionElements = regionDefinitions.Select(region => ElementByAutomationId(window, $"sda-region:{region["regionId"]!.GetValue<string>()}")).ToArray();
        observations.Add(PresentationObservation("typography", "application-typography", tokens["typography"]!.DeepClone(),
            HasHelp(pageTitle, "typography:display") && regionElements.All(element => HasHelp(element, "hierarchy:section")),
            "AvaloniaAutomation+projected-native-style", "AutomationId=sda-presentation:page-title|sda-region:*", pageTitle,
            new JsonObject { ["regionHeadingCount"] = regionElements.Length }));
        var applicationElement = ElementByAutomationId(window, "sda-presentation:application");
        var windowHelp = AutomationProperties.GetHelpText(applicationElement) ?? string.Empty;
        observations.Add(PresentationObservation("spacing-density", "application-density", new JsonObject
        {
            ["density"] = presentation["density"]!.DeepClone(), ["spacing"] = tokens["spacing"]!.DeepClone()
        }, windowHelp.Contains($"density:{presentation["density"]!.GetValue<string>()}", StringComparison.Ordinal),
            "AvaloniaAutomation+projected-native-resources", "AutomationId=sda-presentation:application", applicationElement));
        var stateIntent = intent["stateDistinction"]!.AsObject();
        var statesObserved = windowHelp.Contains($"state-disabled:{stateIntent["disabled"]!.GetValue<string>()}", StringComparison.Ordinal) &&
            windowHelp.Contains($"state-status:{stateIntent["status"]!.GetValue<string>()}", StringComparison.Ordinal) &&
            windowHelp.Contains($"state-error:{stateIntent["error"]!.GetValue<string>()}", StringComparison.Ordinal);
        observations.Add(PresentationObservation("state-distinction", "application-states", stateIntent.DeepClone(), statesObserved,
            "AvaloniaAutomation.HelpText+native-state-styles", "AutomationId=sda-presentation:application", applicationElement));

        var renderContexts = new JsonArray();
        var standardBounds = window.Bounds;
        renderContexts.Add(RenderContext(ContextId(standardBounds.Width, adaptation), standardBounds.Width, standardBounds.Height));
        var adaptiveObserved = windowHelp.Contains($"adaptation:{adaptation["actionFlow"]!.GetValue<string>()}+{adaptation["collectionOverflow"]!.GetValue<string>()}", StringComparison.Ordinal);
        var compactWidth = Math.Max(380, adaptation["compactMaximumWidth"]!.GetValue<double>() - 80);
        window.Width = compactWidth;
        window.Height = Math.Min(860, Math.Max(620, standardBounds.Height));
        Pump();
        var compactBounds = window.Bounds;
        renderContexts.Add(RenderContext(ContextId(compactBounds.Width, adaptation), compactBounds.Width, compactBounds.Height));
        adaptiveObserved &= compactBounds.Width <= adaptation["compactMaximumWidth"]!.GetValue<double>() + 24;
        window.Width = standardBounds.Width;
        window.Height = standardBounds.Height;
        Pump();
        adaptiveObserved &= Records(Interaction["actions"]).All(action => HasHelp(Element(window, action["actionId"]!.GetValue<string>()), $"adaptation:{adaptation["actionFlow"]!.GetValue<string>()}"));
        adaptiveObserved &= Records(Interaction["collections"]).All(collection => HasHelp(Element(window, collection["collectionId"]!.GetValue<string>()), $"adaptation:{adaptation["collectionOverflow"]!.GetValue<string>()}"));
        observations.Add(PresentationObservation("responsive-adaptive", "application-adaptation", adaptation.DeepClone(), adaptiveObserved,
            "AvaloniaHeadless.Resize+native-wrap-and-scroll", "AutomationId=sda-presentation:application", applicationElement,
            new JsonObject { ["renderContextCount"] = renderContexts.Count }));

        var focusTarget = Records(Interaction["actions"]).Select(action => Element(window, action["actionId"]!.GetValue<string>())).First(element => element.IsEnabled);
        focusTarget.Focus();
        Pump();
        observations.Add(PresentationObservation("focus", "application-focus", intent["focus"]!.DeepClone(),
            focusTarget.IsFocused && HasHelp(focusTarget, $"focus:{intent["focus"]!.GetValue<string>()}"),
            "AvaloniaAutomation.Focus+projected-focus-style", $"AutomationId={AutomationProperties.GetAutomationId(focusTarget)}", focusTarget));
        observations.Add(PresentationObservation("media", "application-media", intent["media"]!.DeepClone(),
            intent["media"]!.GetValue<string>() == "none-required" || windowHelp.Contains($"media:{intent["media"]!.GetValue<string>()}", StringComparison.Ordinal),
            "AvaloniaAutomation+authority-media-requirement", "AutomationId=sda-view:*", window));
        var motion = intent["motion"]!.AsObject();
        observations.Add(PresentationObservation("motion", "application-motion", motion.DeepClone(),
            windowHelp.Contains($"motion:{motion["stateChange"]!.GetValue<string>()}+{motion["reducedMotionBehavior"]!.GetValue<string>()}", StringComparison.Ordinal),
            "AvaloniaAutomation+native-immediate-state", "AutomationId=sda-presentation:application", applicationElement));
        var nativeElementsObserved = Records(Interaction["actions"]).All(action => Element(window, action["actionId"]!.GetValue<string>()) is Button) &&
            Records(Interaction["inputs"]).All(input =>
            {
                var element = Element(window, input["inputId"]!.GetValue<string>());
                return input["inputIntent"]!.GetValue<string>() == "file-selection" ? element is Button : element is TextBox;
            }) &&
            Records(Interaction["collections"]).All(collection => Element(window, collection["collectionId"]!.GetValue<string>()) is Control);
        observations.Add(PresentationObservation("platform-adaptation", "application-native-embodiment", intent["platformAdaptation"]!.DeepClone(),
            nativeElementsObserved && windowHelp.Contains($"platform-adaptation:{intent["platformAdaptation"]!.GetValue<string>()}", StringComparison.Ordinal),
            "AvaloniaAutomation.NativeControlTypes+SemanticCollectionSurfaces", "AutomationId=sda-input:*|sda-action:*|sda-collection:*", applicationElement));

        foreach (var (region, element) in regionDefinitions.Zip(regionElements))
        {
            var regionId = region["regionId"]!.GetValue<string>();
            var layout = region["layoutIntent"]!.GetValue<string>();
            observations.Add(PresentationObservation("grouping", regionId, JsonValue.Create(layout)!, HasHelp(element, $"grouping:{layout}"),
                "AvaloniaAutomation.Text+native-panel", $"AutomationId=sda-region:{regionId}", element));
            var surface = intent["surfaces"]!["region"]!.GetValue<string>();
            observations.Add(PresentationObservation("surface", regionId, JsonValue.Create(surface)!, HasHelp(element, $"surface:{surface}"),
                "AvaloniaAutomation+native-panel-style", $"AutomationId=sda-region:{regionId}", element));
        }
        foreach (var action in Records(Interaction["actions"]))
        {
            var actionId = action["actionId"]!.GetValue<string>();
            var expected = intent["actionEmphasis"]![action["importance"]!.GetValue<string>()]!.GetValue<string>();
            var element = Element(window, actionId);
            observations.Add(PresentationObservation("action-emphasis", actionId, JsonValue.Create(expected)!, HasHelp(element, $"action-emphasis:{expected}"),
                "AvaloniaAutomation.Button+projected-native-style", $"AutomationId=sda-action:{actionId}", element));
        }
        foreach (var feedback in Records(Interaction["feedback"]))
        {
            var feedbackId = feedback["feedbackId"]!.GetValue<string>();
            var expected = intent["surfaces"]![feedback["feedbackIntent"]!.GetValue<string>()]!.GetValue<string>();
            var element = Element(window, feedbackId);
            observations.Add(PresentationObservation("surface", feedbackId, JsonValue.Create(expected)!, HasHelp(element, $"surface:{expected}"),
                "AvaloniaAutomation+native-feedback-style", $"AutomationId=sda-feedback:{feedbackId}", element));
        }
        foreach (var collection in Records(Interaction["collections"]))
        {
            var collectionId = collection["collectionId"]!.GetValue<string>();
            var expected = intent["surfaces"]!["collection"]!.GetValue<string>();
            var element = Element(window, collectionId);
            observations.Add(PresentationObservation("surface", collectionId, JsonValue.Create(expected)!, HasHelp(element, $"surface:{expected}"),
                "AvaloniaAutomation.CollectionSurface+projected-native-style", $"AutomationId=sda-collection:{collectionId}", element));
        }
        return new JsonObject
        {
            ["presentationTestimonyType"] = "consumer-ui-presentation-testimony.v1",
            ["applicationId"] = _authority["applicationId"]!.GetValue<string>(),
            ["embodimentTarget"] = "avalonia",
            ["authorityDigest"] = _identity["authorityDigest"]!.GetValue<string>(),
            ["presentationProfileDigest"] = CanonicalDigest(presentation),
            ["renderContexts"] = renderContexts,
            ["observations"] = observations,
            ["platformNativeDisposition"] = observations.All(item => item!["disposition"]!.GetValue<string>() == "OBSERVED") ? "PASS" : "FAIL"
        };
    }

    private static JsonObject PresentationObservation(string dimension, string target, JsonNode declaredIntent, bool observed,
        string mechanism, string locator, Control element, JsonObject? additionalEvidence = null)
    {
        var bounds = element.Bounds;
        var evidence = additionalEvidence ?? new JsonObject();
        evidence["mechanism"] = mechanism;
        evidence["locator"] = locator;
        evidence["nativeRole"] = element.GetType().Name;
        evidence["helpText"] = AutomationProperties.GetHelpText(element) ?? string.Empty;
        evidence["boundingRectangle"] = new JsonObject { ["x"] = Finite(bounds.X), ["y"] = Finite(bounds.Y), ["width"] = Finite(bounds.Width), ["height"] = Finite(bounds.Height) };
        return new JsonObject
        {
            ["dimension"] = dimension, ["target"] = target, ["declaredIntent"] = declaredIntent,
            ["disposition"] = observed ? "OBSERVED" : "NOT_OBSERVED", ["nativeEvidence"] = evidence
        };
    }

    private static JsonObject RenderContext(string contextId, double width, double height) => new()
    {
        ["contextId"] = contextId,
        ["viewport"] = new JsonObject { ["width"] = Finite(width), ["height"] = Finite(height) },
        ["scale"] = 1.0, ["theme"] = "light", ["reducedMotion"] = false
    };

    private static double Finite(double value) => double.IsFinite(value) ? value : 0;
    private static string ContextId(double width, JsonObject adaptation) => width <= adaptation["compactMaximumWidth"]!.GetValue<double>() ? "compact"
        : width >= adaptation["wideMinimumWidth"]!.GetValue<double>() ? "wide" : "standard";

    private static bool HasHelp(Control element, string intent) => (AutomationProperties.GetHelpText(element) ?? string.Empty).Contains(intent, StringComparison.Ordinal);
    private static Control ElementByAutomationId(Window root, string automationId) =>
        TryElementByAutomationId(root, automationId) ?? throw new InvalidOperationException($"Projected Avalonia native presentation element '{automationId}' was not observable.");
    private static Control? TryElementByAutomationId(Window root, string automationId) =>
        Descendants(root).FirstOrDefault(candidate => AutomationProperties.GetAutomationId(candidate) == automationId);

    private static IEnumerable<Control> Descendants(Visual root)
    {
        foreach (var child in root.GetVisualChildren())
        {
            if (child is Control control) yield return control;
            foreach (var descendant in Descendants(child)) yield return descendant;
        }
    }

    private void WaitForAction(Window window, string priorStatus)
    {
        var changed = false;
        WaitUntil(() =>
        {
            var status = FeedbackValue(window, StatusFeedback());
            changed |= status != priorStatus;
            return changed && status is not ("Executing" or "Querying" or "Cancelling");
        }, 120_000);
    }

    private static void Click(Window window, Control element)
    {
        var center = element.TranslatePoint(new Point(element.Bounds.Width / 2, element.Bounds.Height / 2), window) ?? default;
        window.MouseMove(center);
        window.MouseDown(center, MouseButton.Left);
        window.MouseUp(center, MouseButton.Left);
    }

    private static void SetValue(Control element, string value)
    {
        if (element is TextBox textBox) textBox.Text = value;
        else if (element is AuthorityFileInput fileInput) fileInput.SerializedDocument = value;
        else throw new InvalidOperationException($"Element '{element.GetType().Name}' does not support native value assignment.");
        Dispatcher.UIThread.RunJobs();
    }

    private static string TextOf(Control element) => element switch
    {
        TextBox textBox => textBox.Text ?? string.Empty,
        TextBlock textBlock => textBlock.Text ?? string.Empty,
        ContentControl content => content.Content as string ?? string.Empty,
        _ => string.Empty
    };

    private Control? TryElement(Window root, string id)
    {
        foreach (var prefix in new[] { "sda-input:", "sda-action:", "sda-feedback:", "sda-collection:", "sda-information:" })
        {
            var found = TryElementByAutomationId(root, $"{prefix}{id}");
            if (found is not null) return found;
        }
        return null;
    }
    private Control Element(Window root, string id) => TryElement(root, id) ?? throw new InvalidOperationException($"Projected Avalonia native element '{id}' was not observable.");
    private string FeedbackValue(Window window, JsonObject feedback) => TextOf(Element(window, feedback["feedbackId"]!.GetValue<string>()));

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

    private static string CanonicalDigest(JsonNode? value)
    {
        var canonical = Canonicalize(value)?.ToJsonString() ?? "null";
        return $"sha256:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)))}";
    }
    private static JsonNode? Canonicalize(JsonNode? value)
    {
        if (value is JsonArray array) return new JsonArray(array.Select(Canonicalize).ToArray());
        if (value is JsonObject obj)
        {
            var result = new JsonObject();
            foreach (var property in obj.OrderBy(pair => pair.Key, StringComparer.Ordinal)) result[property.Key] = Canonicalize(property.Value);
            return result;
        }
        return value?.DeepClone();
    }
}
