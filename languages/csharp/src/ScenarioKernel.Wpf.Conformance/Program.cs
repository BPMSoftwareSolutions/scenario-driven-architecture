using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Automation;

if (args.Length != 2)
    throw new InvalidOperationException("Usage: ScenarioKernel.Wpf.Conformance <workspace-root> <projected-wpf-executable>");

var collector = new NativeWpfUiCollector(Path.GetFullPath(args[0]), Path.GetFullPath(args[1]));
collector.Collect();

internal sealed class NativeWpfUiCollector(string workspaceRoot, string executablePath)
{
    private static readonly JsonSerializerOptions Indented = new() { WriteIndented = true };
    private readonly JsonObject _authority = ReadObject(Path.Combine(workspaceRoot, "projected", "csharp", "ui", "ui-authority.csharp.json"));
    private readonly JsonObject _identity = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "authority-identity.json"));
    private readonly JsonObject _vectors = ReadObject(Path.Combine(workspaceRoot, "projected", "ui-parity", "vectors.json"));

    public void Collect()
    {
        var testimony = new JsonObject
        {
            ["testimonyType"] = "consumer-ui-testimony.v1",
            ["applicationId"] = _authority["applicationId"]!.GetValue<string>(),
            ["embodimentTarget"] = "wpf",
            ["authorityDigest"] = _identity["authorityDigest"]!.GetValue<string>(),
            ["vectorCorpusDigest"] = CanonicalDigest(_vectors),
            ["executableOrigin"] = "PROJECTED_ONLY"
        };
        var vectorResults = new JsonArray();
        JsonObject? wiring = null;
        foreach (var vectorNode in _vectors["vectors"]!.AsArray())
        {
            using var application = StartApplication();
            var window = WaitForWindow(application.Process);
            wiring ??= ObserveWiring(window);
            vectorResults.Add(ApplyVector(window, vectorNode!.AsObject()));
        }
        testimony["vectorResults"] = vectorResults;
        var output = Path.Combine(workspaceRoot, "projected", "ui-parity");
        Directory.CreateDirectory(output);
        File.WriteAllText(Path.Combine(output, "wpf-testimony.json"), testimony.ToJsonString(Indented) + Environment.NewLine);
        File.WriteAllText(Path.Combine(output, "wpf-wiring.json"), wiring!.ToJsonString(Indented) + Environment.NewLine);
        Console.WriteLine(new JsonObject
        {
            ["embodimentTarget"] = "wpf",
            ["vectors"] = vectorResults.Count,
            ["wiring"] = wiring["disposition"]!.GetValue<string>(),
            ["disposition"] = "TESTIMONY_EMITTED"
        }.ToJsonString());
    }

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

    private JsonObject ApplyVector(AutomationElement window, JsonObject vector)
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
        if (!element.TryGetCurrentPattern(GridPattern.Pattern, out var pattern)) return new JsonArray();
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
                required.Add(requirement.DeepClone());
                var element = TryElement(window, id);
                if (element is null) unbound.Add(requirement.DeepClone());
                else realized.Add(new JsonObject
                {
                    ["semanticKind"] = kind,
                    ["refId"] = id,
                    ["nativeRole"] = role,
                    ["nativeLocator"] = $"AutomationId=sda-{kind}:{id}"
                });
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

    private void WaitForAction(AutomationElement window, string priorStatus)
    {
        var expires = DateTime.UtcNow.AddSeconds(120);
        var changed = false;
        while (DateTime.UtcNow < expires)
        {
            var status = FeedbackValue(window, StatusFeedback());
            changed |= status != priorStatus;
            if (changed && status is not ("Executing" or "Querying" or "Cancelling")) return;
            Thread.Sleep(75);
        }
        throw new TimeoutException("Projected WPF action did not reach an observable terminal UI state.");
    }

    private JsonObject Interaction => _authority["interactionAuthority"]!.AsObject();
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
