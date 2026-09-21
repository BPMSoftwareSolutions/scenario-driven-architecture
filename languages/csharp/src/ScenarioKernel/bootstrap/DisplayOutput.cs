using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel carrier's declared-output mechanic: a generic emitter over the
/// declared sfx-display-document.v1 block vocabulary. The estate's display
/// transformation carries every label, value, status, note and timing; the
/// declared sfx-display-presentation-profile.v1 carries every character the
/// emitter contributes. The emitter names no estate block type: the profile's
/// blocks map admits the vocabulary, and each declared entry names a kernel
/// rendering kind. A profile is resolved by the carrier from the capability's
/// declared presentation; absent one the kernel seed profile stands in.
/// </summary>
public static class DisplayOutput
{
    private static readonly Lazy<JsonObject> Seed = new(() =>
    {
        using var stream = typeof(DisplayOutput).Assembly.GetManifestResourceStream("Sej.Display.Seed")
            ?? throw new InvalidOperationException("DISPLAY_PRESENTATION_SEED_MISSING");
        using var reader = new StreamReader(stream);
        return JsonNode.Parse(reader.ReadToEnd())!.AsObject();
    });

    /// <summary>
    /// The declared seed a migration installs verbatim. It is the one
    /// presentation document the emitter reads when the estate declares none;
    /// once the estate declares a profile the seed is unreachable.
    /// </summary>
    public static JsonObject SeedProfile => Seed.Value;

    // The declared display document's rendering styles: the block vocabulary is
    // one document shape, and these are the platform emitter's character
    // styles over it. A named format outside this set is a declared
    // presentation the operation vocabulary must offer.
    public static readonly string[] DeclaredFormats = ["text", "markdown"];

    public static bool IsDeclaredFormat(string format) => DeclaredFormats.Contains(format, StringComparer.Ordinal);

    // A declared profile is complete by contract: every token an emitted
    // document needs must be declared, and a missing token refuses rather than
    // silently reinstating a code default. The refusal code is the output
    // surface's delivery-integrity failure, alongside
    // DISPLAY_DOCUMENT_NOT_DECLARED.
    private static KernelEntry.CarrierError NotDeclared(string token)
        => new("DISPLAY_PRESENTATION_TOKEN_NOT_DECLARED",
            $"The declared presentation profile does not carry '{token}'.", 4);

    private static JsonObject RequiredObject(JsonObject owner, string path)
        => Select(owner, path) as JsonObject ?? throw NotDeclared(path);

    private static string RequiredText(JsonObject owner, string path)
        => Select(owner, path) is JsonValue value && value.TryGetValue<string>(out var text)
            ? text
            : throw NotDeclared(path);

    private static int RequiredInt(JsonObject owner, string path)
        => Select(owner, path) is JsonValue value && value.TryGetValue<int>(out var number)
            ? number
            : throw NotDeclared(path);

    // The template evaluator: '{token}' resolves only a token the declared
    // profile supplies to the block kind. An unknown token or an unterminated
    // brace refuses; the emitter never prints a stray brace or invents a value.
    private static string Template(JsonObject owner, string path, Dictionary<string, string> tokens)
    {
        var template = RequiredText(owner, path);
        var output = new StringBuilder(template.Length);
        for (var index = 0; index < template.Length; index++)
        {
            if (template[index] != '{')
            {
                output.Append(template[index]);
                continue;
            }
            var close = template.IndexOf('}', index + 1);
            if (close < 0)
                throw new KernelEntry.CarrierError("DISPLAY_TEMPLATE_MALFORMED",
                    $"The template '{path}' has an unterminated token.", 4);
            var name = template[(index + 1)..close];
            if (!tokens.TryGetValue(name, out var value))
                throw new KernelEntry.CarrierError("DISPLAY_TEMPLATE_TOKEN_NOT_DECLARED",
                    $"The template '{path}' names '{{{name}}}', which is not a declared token.", 4);
            output.Append(value);
            index = close;
        }
        return output.ToString();
    }

    private static string Affixed(JsonObject owner, string path, string text)
        => RequiredText(owner, path + ".prefix") + text + RequiredText(owner, path + ".suffix");

    // Terminal control characters are dropped; a value the estate declared is
    // never rewritten, only made safe to print.
    public static string Safe(string? value)
    {
        if (string.IsNullOrEmpty(value)) return value ?? "";
        var builder = new StringBuilder(value.Length);
        foreach (var character in value)
        {
            if (character is >= '\u0000' and <= '\u0008') continue;
            if (character is >= '\u000b' and <= '\u001f') continue;
            if (character is >= '\u007f' and <= '\u009f') continue;
            builder.Append(character);
        }
        return builder.ToString();
    }

    public static string Pretty(JsonNode? value) => Pretty(value, "\n");

    // Embedded JSON is rendered with the declared line separator too: the
    // pretty-printer's framing is a presentation decision like any other.
    private static string Pretty(JsonNode? value, string lineSeparator) => value is null
        ? "null"
        : value.ToJsonString(new JsonSerializerOptions { WriteIndented = true })
            .Replace("\r\n", "\n").Replace("\n", lineSeparator);

    private static string Scalar(JsonNode? value) => value switch
    {
        null => "",
        JsonValue scalar when scalar.TryGetValue<string>(out var text) => text,
        JsonValue scalar when scalar.TryGetValue<bool>(out var flag) => flag ? "true" : "false",
        JsonValue scalar => scalar.ToJsonString(),
        _ => Pretty(value)
    };

    // A path selection over the delivered outcome, rooted at the execution
    // result. The declared display configuration names the path; the carrier
    // applies it read-side.
    public static JsonNode? Select(JsonNode? value, string path)
    {
        if (string.IsNullOrEmpty(path)) return value;
        var current = value;
        foreach (var segment in path.Split('.'))
        {
            if (current is null) return null;
            if (current is JsonObject instance)
            {
                current = instance[segment];
                continue;
            }
            if (current is JsonArray sequence
                && int.TryParse(segment, System.Globalization.NumberStyles.None,
                    System.Globalization.CultureInfo.InvariantCulture, out var index)
                && index >= 0 && index < sequence.Count)
            {
                current = sequence[index];
                continue;
            }
            return null;
        }
        return current;
    }

    // With a declared status mark the profile's mark is printed; a status the
    // profile does not name renders the declared default mark.
    private static string Mark(JsonObject profile, string? status)
    {
        var marks = RequiredObject(profile, "marks");
        if (!string.IsNullOrEmpty(status)
            && marks[status] is JsonValue value && value.TryGetValue<string>(out var text)) return text;
        return RequiredText(profile, "markDefault");
    }

    private static string[] EntryOrder(JsonObject profile)
    {
        if (Select(profile, "entry.order") is not JsonArray declared || declared.Count == 0)
            throw NotDeclared("entry.order");
        var order = new List<string>(declared.Count);
        foreach (var node in declared)
            if (node is JsonValue value && value.TryGetValue<string>(out var field)) order.Add(field);
        if (order.Count != declared.Count) throw NotDeclared("entry.order");
        return order.ToArray();
    }

    private static string EntryBody(JsonObject entry, JsonObject profile)
    {
        var body = new StringBuilder();
        foreach (var field in EntryOrder(profile))
        {
            if (entry[field]?.GetValue<string>() is not { Length: > 0 } value) continue;
            body.Append(Affixed(profile, $"entry.affix.{field}", Safe(value)));
        }
        return body.ToString();
    }

    private static string EntryBytes(JsonObject entry, int depth, JsonObject profile)
    {
        var mark = Mark(profile, entry["status"]?.GetValue<string>());
        var indent = string.Concat(Enumerable.Repeat(RequiredText(profile, "indentUnit"), Math.Max(0, depth)));
        var marked = mark.Length > 0 ? mark + RequiredText(profile, "markSuffix") : "";
        return indent + marked + EntryBody(entry, profile);
    }

    private static IEnumerable<string> TreeBytes(JsonArray? entries, int depth, JsonObject profile)
    {
        foreach (var node in entries ?? new JsonArray())
        {
            if (node is not JsonObject entry) continue;
            yield return EntryBytes(entry, depth, profile);
            foreach (var child in TreeBytes(entry["children"] as JsonArray, depth + 1, profile)) yield return child;
        }
    }

    // The heading rule is declared policy: 'text' sizes the rule to the heading
    // text; a non-negative count sizes it absolutely. The token carries its own
    // line separator so an empty rule leaves no dangling line.
    private static string Rule(JsonObject spec, string text, string lineSeparator)
    {
        var ruleChar = RequiredText(spec, "text.ruleChar");
        var policy = RequiredText(spec, "text.ruleWidth");
        int width;
        if (policy == "text") width = text.Length;
        else if (!int.TryParse(policy, System.Globalization.NumberStyles.None,
            System.Globalization.CultureInfo.InvariantCulture, out width) || width < 0)
            throw new KernelEntry.CarrierError("DISPLAY_RULE_WIDTH_NOT_DECLARED",
                $"The heading rule width policy '{policy}' is not 'text' or a non-negative count.", 4);
        return ruleChar.Length > 0 && width > 0 ? lineSeparator + string.Concat(Enumerable.Repeat(ruleChar, width)) : "";
    }

    private static string Block(JsonObject block, string? format, JsonObject profile)
    {
        var lineSeparator = RequiredText(profile, "lineSeparator");
        var type = block["type"]?.GetValue<string>() ?? "";
        if (RequiredObject(profile, "blocks")[type] is not JsonObject spec)
            throw new KernelEntry.CarrierError("DISPLAY_BLOCK_TYPE_NOT_DECLARED",
                $"The display document uses block type '{type}', which the declared presentation profile does not admit.", 4);
        var kind = spec["kind"]?.GetValue<string>() ?? throw new KernelEntry.CarrierError(
            "DISPLAY_BLOCK_KIND_NOT_DECLARED", $"The declared block type '{type}' names no rendering kind.", 4);
        switch (kind)
        {
            case "heading":
            {
                var text = Safe(block["text"]?.GetValue<string>());
                if (format == "markdown")
                    return Template(spec, "markdown.template", new Dictionary<string, string> { ["text"] = text });
                return Template(spec, "text.template", new Dictionary<string, string>
                {
                    ["text"] = text, ["rule"] = Rule(spec, text, lineSeparator), ["lineSeparator"] = lineSeparator
                });
            }
            case "field":
            {
                var label = Safe(block["label"]?.GetValue<string>());
                var value = Safe(block["value"]?.GetValue<string>());
                var note = block["note"]?.GetValue<string>() is { Length: > 0 } declared
                    ? Affixed(spec, "affix.note", Safe(declared)) : "";
                return Template(spec, "template", new Dictionary<string, string>
                {
                    ["label"] = label, ["value"] = value, ["note"] = note, ["lineSeparator"] = lineSeparator
                });
            }
            case "entries":
            {
                var lines = new List<string>();
                if (block["label"]?.GetValue<string>() is { Length: > 0 } label)
                    lines.Add(Template(spec, "labelTemplate", new Dictionary<string, string>
                    {
                        ["label"] = Safe(label), ["lineSeparator"] = lineSeparator
                    }));
                var depth = RequiredInt(spec, "entryDepth");
                foreach (var node in block["entries"] as JsonArray ?? new JsonArray())
                    if (node is JsonObject entry) lines.Add(EntryBytes(entry, depth, profile));
                return string.Join(lineSeparator, lines);
            }
            case "tree":
            {
                var lines = new List<string>();
                if (block["label"]?.GetValue<string>() is { Length: > 0 } label)
                    lines.Add(Template(spec, "labelTemplate", new Dictionary<string, string>
                    {
                        ["label"] = Safe(label), ["lineSeparator"] = lineSeparator
                    }));
                lines.AddRange(TreeBytes(block["entries"] as JsonArray, RequiredInt(spec, "entryDepth"), profile));
                return string.Join(lineSeparator, lines);
            }
            case "list":
            {
                var items = block["items"] as JsonArray;
                if (items is null || items.Count == 0)
                    return Template(spec, "emptyTemplate", new Dictionary<string, string>
                    {
                        ["emptyText"] = Safe(block["emptyText"]?.GetValue<string>()), ["lineSeparator"] = lineSeparator
                    });
                var depth = RequiredInt(spec, "entryDepth");
                var lines = new List<string>();
                foreach (var node in items)
                    if (node is JsonObject entry) lines.Add(EntryBytes(entry, depth, profile));
                return string.Join(lineSeparator, lines);
            }
            case "display":
            {
                var jsonMode = RequiredText(spec, "jsonMode");
                return block["as"]?.GetValue<string>() == jsonMode
                    ? Pretty(block["value"], lineSeparator) : Safe(Scalar(block["value"]));
            }
            case "line":
                return Template(spec, "template", new Dictionary<string, string>
                {
                    ["text"] = Safe(block["text"]?.GetValue<string>()), ["lineSeparator"] = lineSeparator
                });
            case "blank":
                return Template(spec, "template", new Dictionary<string, string> { ["lineSeparator"] = lineSeparator });
            default:
                throw new KernelEntry.CarrierError("DISPLAY_BLOCK_KIND_NOT_DECLARED",
                    $"The declared block kind '{kind}' has no kernel rendering.", 4);
        }
    }

    public static string EmitDocument(JsonNode? document, string? format, JsonObject profile)
    {
        var blocks = document?["blocks"] as JsonArray;
        if (blocks is null) throw new KernelEntry.CarrierError("DISPLAY_DOCUMENT_MALFORMED",
            "The declared display document carries no blocks.", 4);
        var lines = new List<string>();
        foreach (var node in blocks)
        {
            if (node is not JsonObject block) continue;
            lines.Add(Block(block, format, profile));
        }
        return string.Join(RequiredText(profile, "lineSeparator"), lines);
    }

    // The whole human-mode dispatch: a declared document owns the reading; a
    // declared legacy selection is applied read-side; a narrative is human
    // language the estate composed and is printed as delivered. The declared
    // presentation travels with the document; absent one the seed stands in.
    // Nothing else is printed as an envelope.
    public static string Emit(JsonObject outcome, string? format)
    {
        if (outcome["display"] is not JsonObject display)
            throw new KernelEntry.CarrierError("DISPLAY_DOCUMENT_NOT_DECLARED",
                "The capability declares no display document for human output; use --json for the canonical result.", 4);
        var profile = display["presentation"] as JsonObject ?? SeedProfile;
        if (display["document"] is JsonObject document) return EmitDocument(document, format, profile);
        if (display["select"]?.GetValue<string>() is { Length: > 0 } path)
        {
            var value = Select(outcome["result"], path);
            return display["as"]?.GetValue<string>() == "json"
                ? Pretty(value, RequiredText(profile, "lineSeparator")) : Safe(Scalar(value));
        }
        if (outcome["narrative"] is JsonArray narrative)
        {
            var lines = new List<string>();
            foreach (var line in narrative)
                if (line is JsonValue value && value.TryGetValue<string>(out var text)) lines.Add(Safe(text));
            if (lines.Count > 0) return string.Join(RequiredText(profile, "lineSeparator"), lines);
        }
        throw new KernelEntry.CarrierError("DISPLAY_DOCUMENT_NOT_DECLARED",
            "The capability declares no display document for human output; use --json for the canonical result.", 4);
    }

    /// <summary>
    /// The streamed observation's human line: the declared display entry owns
    /// the bytes (status token, text, note, admission, timing); this emitter
    /// renders the declared mark, the observed time and the entry's declared
    /// indent only. An event without a declared display entry renders the
    /// declared observation marks over the declared fields; the raw event is
    /// never printed in human mode.
    /// </summary>
    public static string ObservationLine(JsonObject observation, string gap, JsonObject profile)
    {
        var when = "";
        if (observation["observedAt"]?.GetValue<string>() is { Length: >= 23 } observed)
            when = observed.Substring(11, 12);
        string line;
        if (observation["display"]?["entry"] is JsonObject entry)
        {
            var mark = Mark(profile, entry["status"]?.GetValue<string>());
            // The declared entry template owns the frame: the mark carries its
            // declared suffix and the time carries its own separation, so an
            // absent segment leaves no dangling space.
            line = Template(RequiredObject(profile, "observation"), "entryTemplate", new Dictionary<string, string>
            {
                ["mark"] = mark.Length > 0 ? mark + RequiredText(profile, "markSuffix") : "",
                ["when"] = when.Length > 0 ? when + " " : "",
                ["entry"] = EntryBody(entry, profile)
            });
        }
        else if (observation["semanticRole"]?.GetValue<string>() is { Length: > 0 } semanticRole)
        {
            var label = SemanticLabel(observation, semanticRole);
            var duration = observation["durationMilliseconds"] is JsonValue durationValue
                && durationValue.TryGetValue<double>(out var milliseconds)
                ? $"  {Scale(milliseconds)}" : "";
            var isEdge = observation["edgeId"] is JsonValue;
            var admission = isEdge && observation["admissionDisposition"]?.GetValue<string>() is { Length: > 0 } disposition
                ? disposition : "";
            var mark = isEdge ? RequiredText(profile, "observation.edgeMark")
                : semanticRole == "MECHANIC" ? RequiredText(profile, "observation.mechanicMark")
                : RequiredText(profile, "observation.defaultMark");
            line = string.Join(" ", new[] { " ", mark, when, label, admission, duration.TrimStart() }
                .Where(part => part.Length > 0));
        }
        else
        {
            var subject = observation["phase"]?.GetValue<string>()
                ?? observation["scenarioId"]?.GetValue<string>()
                ?? observation["stepId"]?.GetValue<string>() ?? "";
            var fields = new[]
            {
                " ", ".", when,
                observation["observationType"]?.GetValue<string>() ?? "",
                subject,
                observation["status"]?.GetValue<string>() ?? ""
            }.Where(part => !string.IsNullOrEmpty(part));
            line = string.Join(" ", fields);
        }
        var text = Safe(line);
        return string.IsNullOrEmpty(gap) ? text : $"{text} {Safe(gap)}";
    }

    private static string SemanticLabel(JsonObject observation, string semanticRole)
    {
        var mechanic = string.Join(" ", new[]
        {
            observation["mechanicId"]?.GetValue<string>(),
            observation["mechanicPath"]?.GetValue<string>()
        }.Where(part => !string.IsNullOrEmpty(part)));
        if (semanticRole == "SCENARIO_OUTCOME") return $"scenario {observation["scenarioId"]?.GetValue<string>()}";
        if (semanticRole == "MECHANIC")
            return mechanic.Length > 0 ? mechanic : observation["cellId"]?.GetValue<string>() ?? "";
        if (observation["responsibilityKind"]?.GetValue<string>() == "invoke-scenario")
            return $"scenario {observation["childScenarioId"]?.GetValue<string>() ?? observation["responsibilityId"]?.GetValue<string>()}";
        return observation["responsibilityId"]?.GetValue<string>()
            ?? observation["cellId"]?.GetValue<string>()
            ?? observation["edgeId"]?.GetValue<string>() ?? "";
    }

    public static string Scale(double milliseconds) => Math.Abs(milliseconds) >= 1000
        ? $"{milliseconds / 1000.0:0.00} s"
        : $"{milliseconds} ms";

    public static string Duration(JsonNode? value) => value is JsonValue duration
        && duration.TryGetValue<double>(out var milliseconds) ? Scale(milliseconds) : "";

    public static string Gap(double milliseconds) => double.IsFinite(milliseconds)
        ? $"({(milliseconds < 0 ? "-" : "+")}{Scale(Math.Abs(milliseconds))})"
        : "";

    private static double? EventTime(JsonObject? observation)
    {
        foreach (var name in new[] { "observedAt", "completedAt", "startedAt" })
        {
            if (observation?[name] is not JsonValue value) continue;
            if (value.TryGetValue<double>(out var numeric) && double.IsFinite(numeric)) return numeric;
            if (value.TryGetValue<string>(out var text)
                && DateTimeOffset.TryParse(text, System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal, out var parsed))
                return parsed.ToUnixTimeMilliseconds();
        }
        return null;
    }

    /// <summary>
    /// The story stream's clock: consecutive streamed entries inside one
    /// invocation, read from the time each event already carries. A missing time
    /// renders no gap and leaves the clock where it was; a backwards clock
    /// renders its negative rather than hiding it.
    /// </summary>
    public sealed class StreamClock
    {
        private double? _first;
        private double? _previous;

        public string Gap(JsonObject? observation)
        {
            var time = EventTime(observation);
            if (time is null) return "";
            var delta = _previous is null ? (double?)null : time - _previous;
            _first ??= time;
            _previous = time;
            return delta is null ? "" : DisplayOutput.Gap(delta.Value);
        }

        public string Total()
        {
            if (_first is null || _previous is null || _previous == _first) return "";
            return DisplayOutput.Scale(_previous.Value - _first.Value);
        }
    }
}
