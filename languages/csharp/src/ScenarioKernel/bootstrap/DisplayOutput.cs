using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel carrier's declared-output mechanic: a generic emitter over the
/// declared sfx-display-document.v1 block vocabulary. The estate's display
/// transformation carries every label, value, status, note and timing; this
/// emitter contributes characters, indentation and the markdown heading style
/// only. It holds no capability identity and no command-specific string: an
/// unrecognised block type is skipped, never invented around.
/// </summary>
public static class DisplayOutput
{
    // The declared presentation profile owns every character this emitter
    // contributes: marks, indent, affixes and per-block templates. A profile is
    // resolved by the carrier and travels on the display projection; nothing
    // here is a fallback, because a fallback is the same lock-in under another
    // name. The built-in constants below exist only as the seed a migration
    // installs; once the estate declares a profile they are never read.
    private static string Token(JsonObject? profile, string path, string fallback)
        => Select(profile, path) is JsonValue value && value.TryGetValue<string>(out var text) ? text : fallback;

    private static int TokenInt(JsonObject? profile, string path, int fallback)
        => Select(profile, path) is JsonValue value && value.TryGetValue<int>(out var number) ? number : fallback;

    // With a declared profile the mark is the profile's; with none, the seed
    // glyphs stand in so installing the profile is provably a no-op before any
    // literal is removed.
    private static string Mark(JsonObject? profile, string? status)
    {
        if (Select(profile, "marks") is not JsonObject marks) return Glyph(status);
        if (!string.IsNullOrEmpty(status)
            && marks[status] is JsonValue value && value.TryGetValue<string>(out var text)) return text;
        return Token(profile, "markDefault", "");
    }

    private static string Affix(JsonObject? profile, string member, string field, string side, string fallback)
        => Token(profile, $"{member}.affix.{field}.{side}", fallback);

    private const string Completed = "\u2713";
    private const string Failed = "\u00d7";
    private const string Unobserved = "\u2014";

    // The declared display document's rendering styles: the block vocabulary is
    // one document shape, and these are the platform emitter's character
    // styles over it. A named format outside this set is a declared
    // presentation the operation vocabulary must offer.
    public static readonly string[] DeclaredFormats = ["text", "markdown"];

    public static bool IsDeclaredFormat(string format) => DeclaredFormats.Contains(format, StringComparer.Ordinal);

    public static string Glyph(string? status) => status switch
    {
        "completed" => Completed,
        "failed" => Failed,
        "unobserved" => Unobserved,
        _ => ""
    };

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

    public static string Pretty(JsonNode? value) => value is null
        ? "null"
        : value.ToJsonString(new JsonSerializerOptions { WriteIndented = true });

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

    // The declared field order and each field's affixes come from the profile.
    // Reordering or rewrapping an entry is a declaration change, not a code
    // change.
    private static readonly string[] SeedEntryOrder = ["text", "note", "admission", "timing"];

    private static string[] EntryOrder(JsonObject? profile)
    {
        if (Select(profile, "entry.order") is not JsonArray declared || declared.Count == 0) return SeedEntryOrder;
        var order = new List<string>(declared.Count);
        foreach (var node in declared)
            if (node is JsonValue value && value.TryGetValue<string>(out var field)) order.Add(field);
        return order.Count > 0 ? order.ToArray() : SeedEntryOrder;
    }

    private static string EntryBody(JsonObject entry, JsonObject? profile)
    {
        var body = new StringBuilder();
        foreach (var field in EntryOrder(profile))
        {
            if (entry[field]?.GetValue<string>() is not { Length: > 0 } value) continue;
            body.Append(Affix(profile, "entry", field, "prefix", field switch
                {
                    "note" => "  (",
                    "admission" => " ",
                    "timing" => "  ",
                    _ => ""
                }))
                .Append(Safe(value))
                .Append(Affix(profile, "entry", field, "suffix", field == "note" ? ")" : ""));
        }
        return body.ToString();
    }

    private static string EntryBytes(JsonObject entry, int depth, JsonObject? profile)
    {
        var mark = Mark(profile, entry["status"]?.GetValue<string>());
        var unit = Token(profile, "indentUnit", "  ");
        var indent = string.Concat(Enumerable.Repeat(unit, Math.Max(0, depth)));
        var marked = mark.Length > 0 ? mark + Token(profile, "markSuffix", " ") : "";
        return indent + marked + EntryBody(entry, profile);
    }

    private static IEnumerable<string> TreeBytes(JsonArray? entries, int depth, JsonObject? profile)
    {
        foreach (var node in entries ?? new JsonArray())
        {
            if (node is not JsonObject entry) continue;
            yield return EntryBytes(entry, depth, profile);
            foreach (var child in TreeBytes(entry["children"] as JsonArray, depth + 1, profile)) yield return child;
        }
    }

    private static string Block(JsonObject block, string? format, JsonObject? profile)
    {
        var type = block["type"]?.GetValue<string>() ?? "";
        var newline = Token(profile, "lineSeparator", "\n");
        switch (type)
        {
            case "heading":
            {
                var text = Safe(block["text"]?.GetValue<string>());
                if (format == "markdown") return Token(profile, "blocks.heading.markdown.prefix", "## ") + text;
                var ruleChar = Token(profile, "blocks.heading.text.ruleChar", "-");
                var width = Token(profile, "blocks.heading.text.ruleWidth", "text") == "text" ? text.Length : 0;
                return ruleChar.Length == 0 || width == 0
                    ? text
                    : text + newline + string.Concat(Enumerable.Repeat(ruleChar, width));
            }
            case "field":
            {
                var label = Safe(block["label"]?.GetValue<string>());
                var value = Safe(block["value"]?.GetValue<string>());
                var line = label + Token(profile, "blocks.field.separator", " ") + value;
                if (block["note"]?.GetValue<string>() is { Length: > 0 } note)
                    line += Affix(profile, "blocks.field", "note", "prefix", "  (")
                          + Safe(note)
                          + Affix(profile, "blocks.field", "note", "suffix", ")");
                return line;
            }
            case "lane":
            {
                var lines = new List<string>();
                if (block["label"]?.GetValue<string>() is { Length: > 0 } label) lines.Add(Safe(label));
                var depth = TokenInt(profile, "blocks.lane.entryDepth", 1);
                foreach (var node in block["entries"] as JsonArray ?? new JsonArray())
                    if (node is JsonObject entry) lines.Add(EntryBytes(entry, depth, profile));
                return string.Join(newline, lines);
            }
            case "tree":
            {
                var lines = new List<string>();
                if (block["label"]?.GetValue<string>() is { Length: > 0 } label) lines.Add(Safe(label));
                lines.AddRange(TreeBytes(block["entries"] as JsonArray, TokenInt(profile, "blocks.tree.entryDepth", 0), profile));
                return string.Join(newline, lines);
            }
            case "list":
            {
                var items = block["items"] as JsonArray;
                if (items is null || items.Count == 0) return Safe(block["emptyText"]?.GetValue<string>());
                var lines = new List<string>();
                var depth = TokenInt(profile, "blocks.list.entryDepth", 0);
                foreach (var node in items)
                    if (node is JsonObject entry) lines.Add(EntryBytes(entry, depth, profile));
                return string.Join(newline, lines);
            }
            case "display":
            {
                var value = block["value"];
                if (block["as"]?.GetValue<string>() == Token(profile, "blocks.display.jsonMode", "json")) return Pretty(value);
                return Safe(Scalar(value));
            }
            case "line":
                return Safe(block["text"]?.GetValue<string>());
            case "blank":
                return Token(profile, "blocks.blank.text", "");
            default:
                return null!;
        }
    }

    public static string EmitDocument(JsonNode? document, string? format, JsonObject? profile = null)
    {
        var blocks = document?["blocks"] as JsonArray;
        if (blocks is null) throw new KernelEntry.CarrierError("DISPLAY_DOCUMENT_MALFORMED",
            "The declared display document carries no blocks.", 4);
        var lines = new List<string>();
        foreach (var node in blocks)
        {
            if (node is not JsonObject block) continue;
            var emitted = Block(block, format, profile);
            if (emitted is not null) lines.Add(emitted);
        }
        return string.Join("\n", lines);
    }

    // The whole human-mode dispatch: a declared document owns the reading; a
    // declared legacy selection is applied read-side; a narrative is human
    // language the estate composed and is printed as delivered. Nothing else is
    // printed as an envelope.
    public static string Emit(JsonObject outcome, string? format)
    {
        if (outcome["display"] is not JsonObject display)
            throw new KernelEntry.CarrierError("DISPLAY_DOCUMENT_NOT_DECLARED",
                "The capability declares no display document for human output; use --json for the canonical result.", 4);
        if (display["document"] is JsonObject document) return EmitDocument(document, format, display["presentation"] as JsonObject);
        if (display["select"]?.GetValue<string>() is { Length: > 0 } path)
        {
            var value = Select(outcome["result"], path);
            return display["as"]?.GetValue<string>() == "json" ? Pretty(value) : Safe(Scalar(value));
        }
        if (outcome["narrative"] is JsonArray narrative)
        {
            var lines = new List<string>();
            foreach (var line in narrative)
                if (line is JsonValue value && value.TryGetValue<string>(out var text)) lines.Add(Safe(text));
            if (lines.Count > 0) return string.Join("\n", lines);
        }
        throw new KernelEntry.CarrierError("DISPLAY_DOCUMENT_NOT_DECLARED",
            "The capability declares no display document for human output; use --json for the canonical result.", 4);
    }

    /// <summary>
    /// The streamed observation's human line: the declared display entry owns
    /// the bytes (status token, text, note, admission, timing); this emitter
    /// renders the glyph, the observed time and the entry's indent only. An
    /// event without a declared display entry keeps a declared-field-only
    /// mechanical line; the raw event is never printed in human mode.
    /// </summary>
    public static string ObservationLine(JsonObject observation, string gap = "", JsonObject? profile = null)
    {
        var when = "";
        if (observation["observedAt"]?.GetValue<string>() is { Length: >= 23 } observed)
            when = observed.Substring(11, 12);
        string line;
        if (observation["display"]?["entry"] is JsonObject entry)
        {
            line = string.Join(" ", new[] { " ", Mark(profile, entry["status"]?.GetValue<string>()), when, EntryBody(entry, profile) }
                .Where(part => part.Length > 0));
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
            var mark = isEdge ? "\u21b3" : semanticRole == "MECHANIC" ? "\u00b7" : Completed;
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
