using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.Adapters.Schema;

/// <summary>
/// Generic JSON contract-admission adapter. Its admitted vocabulary covers the
/// structural keywords used by consumer contracts; unsupported schema shapes
/// fail explicitly instead of silently becoming consumer-side validation code.
/// </summary>
public sealed class JsonSchemaContractValidator : IContractValidator
{
    // What a keyword judges. A schema is read once for the kinds it declares, so
    // the many small branches of a contract cost only the keywords they state.
    [Flags]
    private enum Judges { Nothing = 0, Reference = 1, Value = 2, Branches = 4, Text = 8, Number = 16, Array = 32, Object = 64 }

    private static readonly Dictionary<string, Judges> SupportedKeywords = new (string Names, Judges Kind)[]
    {
        // Identity and annotation keywords are admitted but not validated,
        // matching the permissive JSON Schema 2020-12 behavior Node gets from ajv.
        ("$schema $id title description default examples $comment $defs $anchor $dynamicAnchor $vocabulary " +
            "format contentEncoding contentMediaType contentSchema deprecated readOnly writeOnly", Judges.Nothing),
        // Validation keywords.
        ("$ref", Judges.Reference),
        ("type const enum", Judges.Value),
        ("allOf anyOf oneOf not if then else", Judges.Branches),
        ("minLength maxLength pattern", Judges.Text),
        ("minimum maximum", Judges.Number),
        ("minItems maxItems uniqueItems items contains", Judges.Array),
        ("required properties additionalProperties minProperties maxProperties", Judges.Object)
    }.SelectMany(group => group.Names.Split(' ').Select(name => (name, group.Kind)))
        .ToDictionary(keyword => keyword.name, keyword => keyword.Kind, StringComparer.Ordinal);

    private readonly IKernelSchemaRegistry _schemas;

    // Bounded by the patterns the registered schemas declare.
    private readonly ConcurrentDictionary<string, Regex> _patterns = new(StringComparer.Ordinal);

    // The document a schema was read from; local references resolve in it.
    private sealed record SchemaDocument(string Identity, JsonElement Root);

    // The references being followed for the value under judgement, innermost
    // first. A nested value starts with none, so a contract that refers to
    // itself is judged at every depth and still ends when it does not descend.
    private sealed record FollowedReference(string Document, string Reference, FollowedReference? Outer)
    {
        public static bool Contains(FollowedReference? followed, string document, string reference)
        {
            for (; followed is not null; followed = followed.Outer)
                if (followed.Reference == reference && followed.Document == document) return true;
            return false;
        }
    }

    public JsonSchemaContractValidator(IKernelSchemaRegistry schemas)
    {
        _schemas = schemas ?? throw new ArgumentNullException(nameof(schemas));
    }

    public ValueTask<object?> AdmitAsync(
        ContractReference contract,
        object? value,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        Admit(contract, value switch
        {
            JsonElement element => element,
            JsonDocument document => document.RootElement,
            _ => JsonSerializer.SerializeToElement(value)
        }, cancellationToken);
        return ValueTask.FromResult(value);
    }

    /// <summary>The admission itself: it never waits, so a synchronous caller needs no task.</summary>
    public void Admit(ContractReference contract, JsonElement instance, CancellationToken cancellationToken = default)
    {
        var schema = _schemas.Resolve(contract);
        try
        {
            if (Validate(schema, new(string.Empty, schema), instance, "$", null, cancellationToken) is { } failure)
                throw new ContractAdmissionException(failure);
        }
        catch (ContractAdmissionException)
        {
            throw;
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            throw new ContractAdmissionException(
                $"Contract '{contract.ContractId}' could not admit the supplied value.",
                error);
        }
    }

    // Answers why the value is refused, or null when it is admitted. A branch
    // that does not match is an ordinary answer, never an exception; what
    // cannot be judged at all is thrown and no branch swallows it. A branch whose
    // reason nobody reads is judged without a path, and composes no reason.
    private string? Validate(
        JsonElement schema,
        SchemaDocument document,
        JsonElement instance,
        string? instancePath,
        FollowedReference? followed,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (schema.ValueKind == JsonValueKind.False) return Refusal(instancePath, "the schema is false");
        if (schema.ValueKind == JsonValueKind.True) return null;
        if (schema.ValueKind != JsonValueKind.Object)
            throw new NotSupportedException("A JSON Schema must be an object or boolean schema.");

        var judges = Judges.Nothing;
        foreach (var keyword in schema.EnumerateObject())
        {
            if (!SupportedKeywords.TryGetValue(keyword.Name, out var kind))
                throw new NotSupportedException(
                    $"Schema keyword '{keyword.Name}' is not admitted by this C# adapter. " +
                    "Add generic platform support before using it in a consumer contract.");
            judges |= kind;
        }

        string? Judge(JsonElement branch) =>
            Validate(branch, document, instance, instancePath, followed, cancellationToken);
        bool Matches(JsonElement branch) =>
            Validate(branch, document, instance, null, followed, cancellationToken) is null;

        if ((judges & Judges.Reference) != 0 && schema.TryGetProperty("$ref", out var referenceValue))
        {
            var reference = referenceValue.GetString()!;
            if (!FollowedReference.Contains(followed, document.Identity, reference))
            {
                var (target, targetDocument) = ResolveReference(reference, document);
                if (Validate(target, targetDocument, instance, instancePath,
                        new(document.Identity, reference, followed), cancellationToken) is { } failure)
                    return failure;
            }
        }

        if ((judges & Judges.Value) != 0)
        {
            if (schema.TryGetProperty("const", out var constant) && !JsonElement.DeepEquals(constant, instance))
                return Refusal(instancePath, "the value does not equal const authority");

            if (schema.TryGetProperty("enum", out var choices) &&
                !choices.EnumerateArray().Any(choice => JsonElement.DeepEquals(choice, instance)))
                return Refusal(instancePath, "the value is not an admitted enum member");

            if (schema.TryGetProperty("type", out var type) &&
                ValidateType(type, instance, instancePath) is { } typeFailure) return typeFailure;
        }
        if ((judges & Judges.Branches) != 0)
        {
            if (schema.TryGetProperty("allOf", out var conjuncts))
                foreach (var conjunct in conjuncts.EnumerateArray())
                    if (Judge(conjunct) is { } failure) return failure;
            if (schema.TryGetProperty("anyOf", out var disjuncts) &&
                !disjuncts.EnumerateArray().Any(Matches))
                return Refusal(instancePath, "the value does not match any admitted anyOf branch");
            if (schema.TryGetProperty("oneOf", out var exclusiveDisjuncts) &&
                exclusiveDisjuncts.EnumerateArray().Count(Matches) != 1)
                return Refusal(instancePath, "the value does not match exactly one admitted oneOf branch");
            if (schema.TryGetProperty("not", out var negated) && Matches(negated))
                return Refusal(instancePath, "the value matches an excluded schema");
            if (schema.TryGetProperty("if", out var condition) &&
                schema.TryGetProperty(Matches(condition) ? "then" : "else", out var consequence) &&
                Judge(consequence) is { } consequenceFailure) return consequenceFailure;
        }
        return ((judges & Judges.Text) != 0 ? ValidateString(schema, instance, instancePath) : null)
            ?? ((judges & Judges.Number) != 0 ? ValidateNumber(schema, instance, instancePath) : null)
            ?? ((judges & Judges.Array) != 0 ? ValidateArray(schema, document, instance, instancePath, cancellationToken) : null)
            ?? ((judges & Judges.Object) != 0 ? ValidateObject(schema, document, instance, instancePath, cancellationToken) : null);
    }

    private (JsonElement Schema, SchemaDocument Document) ResolveReference(string reference, SchemaDocument current)
    {
        var separator = reference.IndexOf('#');
        var documentReference = separator >= 0 ? reference[..separator] : reference;
        var fragment = separator >= 0 ? reference[(separator + 1)..] : string.Empty;
        SchemaDocument document;
        if (documentReference.Length == 0)
            document = current;
        else if (_schemas.TryResolveDocument(documentReference, out var resolved))
            document = new(documentReference, resolved);
        else
            throw new NotSupportedException(
                $"Schema keyword '$ref' target '{reference}' is not admitted by this C# adapter. " +
                "Add generic platform support before using it in a consumer contract.");
        return fragment.Length == 0
            ? (document.Root, document)
            : (ApplyPointer(document.Root, fragment, reference), document);
    }

    private static JsonElement ApplyPointer(JsonElement document, string fragment, string reference)
    {
        var current = document;
        var pointer = fragment.StartsWith('/') ? fragment : $"/{fragment}";
        foreach (var rawSegment in pointer.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            var segment = rawSegment.Replace("~1", "/").Replace("~0", "~");
            current = current.ValueKind switch
            {
                JsonValueKind.Array => current.EnumerateArray().ElementAt(int.Parse(segment)),
                JsonValueKind.Object => current.GetProperty(segment),
                _ => throw new ContractAdmissionException(
                    $"Contract admission failed: schema reference '{reference}' is unresolved.")
            };
        }
        return current;
    }

    private static string? ValidateType(JsonElement type, JsonElement instance, string? path)
    {
        var admittedTypes = type.ValueKind switch
        {
            JsonValueKind.String => [type.GetString()!],
            JsonValueKind.Array => type.EnumerateArray().Select(item => item.GetString()!).ToArray(),
            _ => throw new NotSupportedException("The admitted C# schema adapter requires a string or string-array 'type' keyword.")
        };
        return admittedTypes.Any(expected => MatchesType(expected, instance))
            ? null
            : Refusal(path, $"expected one of the admitted types '{string.Join(", ", admittedTypes)}'");
    }

    private static bool MatchesType(string expected, JsonElement instance) => expected switch
        {
            "null" => instance.ValueKind == JsonValueKind.Null,
            "boolean" => instance.ValueKind is JsonValueKind.True or JsonValueKind.False,
            "object" => instance.ValueKind == JsonValueKind.Object,
            "array" => instance.ValueKind == JsonValueKind.Array,
            "string" => instance.ValueKind == JsonValueKind.String,
            "number" => instance.ValueKind == JsonValueKind.Number,
            "integer" => instance.ValueKind == JsonValueKind.Number && instance.TryGetInt64(out _),
            _ => throw new NotSupportedException($"Schema type '{expected}' is not admitted by this adapter.")
        };

    private string? ValidateString(JsonElement schema, JsonElement instance, string? path)
    {
        if (instance.ValueKind != JsonValueKind.String) return null;
        var length = instance.GetString()!.Length;
        if (schema.TryGetProperty("minLength", out var minimum) && length < minimum.GetInt32())
            return Refusal(path, $"string length is less than {minimum.GetInt32()}");
        if (schema.TryGetProperty("maxLength", out var maximum) && length > maximum.GetInt32())
            return Refusal(path, $"string length is greater than {maximum.GetInt32()}");
        if (schema.TryGetProperty("pattern", out var pattern) &&
            !_patterns.GetOrAdd(pattern.GetString()!, static declared => new Regex(EndAnchored(declared))).IsMatch(instance.GetString()!))
            return Refusal(path, "string does not match the admitted pattern");
        return null;
    }

    // A schema pattern is ECMAScript, where `$` is the end of the text. This
    // platform's `$` also stands before a final line feed; its `\z` does not.
    private static string EndAnchored(string pattern)
    {
        var anchored = new StringBuilder(pattern.Length + 4);
        var inClass = false;
        for (var index = 0; index < pattern.Length; index++)
        {
            var character = pattern[index];
            if (character == '\\' && index + 1 < pattern.Length)
            {
                anchored.Append(character).Append(pattern[++index]);
                continue;
            }
            if (character == '[') inClass = true;
            else if (character == ']') inClass = false;
            if (character == '$' && !inClass) anchored.Append(@"\z");
            else anchored.Append(character);
        }
        return anchored.ToString();
    }

    private static string? ValidateNumber(JsonElement schema, JsonElement instance, string? path)
    {
        if (instance.ValueKind != JsonValueKind.Number) return null;
        if (schema.TryGetProperty("minimum", out var minimum) && instance.GetDecimal() < minimum.GetDecimal())
            return Refusal(path, $"number is less than {minimum.GetDecimal()}");
        if (schema.TryGetProperty("maximum", out var maximum) && instance.GetDecimal() > maximum.GetDecimal())
            return Refusal(path, $"number is greater than {maximum.GetDecimal()}");
        return null;
    }

    private string? ValidateArray(
        JsonElement schema,
        SchemaDocument document,
        JsonElement instance,
        string? path,
        CancellationToken cancellationToken)
    {
        if (instance.ValueKind != JsonValueKind.Array) return null;
        var length = instance.GetArrayLength();
        if (schema.TryGetProperty("minItems", out var minimum) && length < minimum.GetInt32())
            return Refusal(path, $"array length is less than {minimum.GetInt32()}");
        if (schema.TryGetProperty("maxItems", out var maximum) && length > maximum.GetInt32())
            return Refusal(path, $"array length is greater than {maximum.GetInt32()}");
        if (schema.TryGetProperty("uniqueItems", out var uniqueItems) && uniqueItems.ValueKind == JsonValueKind.True)
        {
            for (var left = 0; left < length; left++)
            {
                for (var right = left + 1; right < length; right++)
                {
                    if (JsonElement.DeepEquals(instance[left], instance[right]))
                        return Refusal(path, "array items are not unique");
                }
            }
        }
        if (schema.TryGetProperty("contains", out var contains))
        {
            if (!instance.EnumerateArray().Any(item => Validate(contains, document, item, null, null, cancellationToken) is null))
                return Refusal(path, "no array item matches the admitted contains schema");
        }
        if (!schema.TryGetProperty("items", out var items)) return null;
        var index = 0;
        foreach (var item in instance.EnumerateArray())
        {
            if (Validate(items, document, item, Within(path, index.ToString()), null, cancellationToken) is { } failure) return failure;
            index++;
        }
        return null;
    }

    private string? ValidateObject(
        JsonElement schema,
        SchemaDocument document,
        JsonElement instance,
        string? path,
        CancellationToken cancellationToken)
    {
        if (instance.ValueKind != JsonValueKind.Object) return null;
        if (schema.TryGetProperty("minProperties", out var fewest) && instance.EnumerateObject().Count() < fewest.GetInt32())
            return Refusal(path, $"object has fewer than {fewest.GetInt32()} properties");
        if (schema.TryGetProperty("maxProperties", out var most) && instance.EnumerateObject().Count() > most.GetInt32())
            return Refusal(path, $"object has more than {most.GetInt32()} properties");
        if (schema.TryGetProperty("required", out var required))
        {
            foreach (var name in required.EnumerateArray().Select(item => item.GetString()!))
            {
                if (!instance.TryGetProperty(name, out _)) return Refusal(path, $"required property '{name}' is absent");
            }
        }

        var declaresMembers = schema.TryGetProperty("properties", out var properties);
        if (declaresMembers)
        {
            foreach (var property in properties.EnumerateObject())
            {
                if (instance.TryGetProperty(property.Name, out var value) &&
                    Validate(property.Value, document, value, Within(path, property.Name), null, cancellationToken) is { } failure)
                    return failure;
            }
        }

        // An undeclared member is admitted only against the declared schema for
        // additional members.
        if (!schema.TryGetProperty("additionalProperties", out var additional) ||
            additional.ValueKind is not (JsonValueKind.False or JsonValueKind.Object)) return null;
        foreach (var property in instance.EnumerateObject())
        {
            if (declaresMembers && properties.TryGetProperty(property.Name, out _)) continue;
            if (additional.ValueKind == JsonValueKind.False)
                return Refusal(path, $"property '{property.Name}' is not declared");
            if (Validate(additional, document, property.Value, Within(path, property.Name), null, cancellationToken) is { } failure)
                return failure;
        }
        return null;
    }

    private static string? Within(string? path, string member) => path is null ? null : $"{path}/{member}";

    private static string Refusal(string? path, string reason) =>
        path is null ? reason : $"Contract admission failed at '{path}': {reason}.";
}
