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
    private static readonly HashSet<string> SupportedKeywords = new(StringComparer.Ordinal)
    {
        // Identity and annotation keywords are admitted but not validated,
        // matching the permissive JSON Schema 2020-12 behavior Node gets from ajv.
        "$schema", "$id", "title", "description", "default", "examples",
        "$comment", "$defs", "$anchor", "$dynamicAnchor", "$vocabulary",
        "format", "contentEncoding", "contentMediaType", "contentSchema",
        "deprecated", "readOnly", "writeOnly",
        // Validation keywords.
        "type", "const", "enum",
        "minLength", "maxLength", "pattern",
        "minimum", "maximum",
        "minItems", "maxItems", "uniqueItems", "items", "contains",
        "required", "properties", "additionalProperties", "minProperties", "maxProperties",
        "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "$ref"
    };

    private readonly IKernelSchemaRegistry _schemas;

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
        var schema = _schemas.Resolve(contract);
        var instance = value switch
        {
            JsonElement element => element,
            JsonDocument document => document.RootElement,
            _ => JsonSerializer.SerializeToElement(value)
        };

        try
        {
            Validate(schema, schema, instance, "$", new HashSet<string>(StringComparer.Ordinal), cancellationToken);
            return ValueTask.FromResult(value);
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

    private void Validate(
        JsonElement schema,
        JsonElement root,
        JsonElement instance,
        string instancePath,
        HashSet<string> references,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (schema.ValueKind == JsonValueKind.False) Reject(instancePath, "the schema is false");
        if (schema.ValueKind == JsonValueKind.True) return;
        if (schema.ValueKind != JsonValueKind.Object)
            throw new NotSupportedException("A JSON Schema must be an object or boolean schema.");

        foreach (var keyword in schema.EnumerateObject())
        {
            if (!SupportedKeywords.Contains(keyword.Name))
                throw new NotSupportedException(
                    $"Schema keyword '{keyword.Name}' is not admitted by this C# adapter. " +
                    "Add generic platform support before using it in a consumer contract.");
        }

        if (schema.TryGetProperty("$ref", out var referenceValue))
        {
            var reference = referenceValue.GetString()!;
            if (references.Add(reference))
            {
                var (target, targetRoot) = ResolveReference(reference, root);
                Validate(target, targetRoot, instance, instancePath, references, cancellationToken);
                references.Remove(reference);
            }
        }

        if (schema.TryGetProperty("const", out var constant) && !JsonElement.DeepEquals(constant, instance))
            Reject(instancePath, "the value does not equal const authority");

        if (schema.TryGetProperty("enum", out var choices) &&
            !choices.EnumerateArray().Any(choice => JsonElement.DeepEquals(choice, instance)))
            Reject(instancePath, "the value is not an admitted enum member");

        if (schema.TryGetProperty("type", out var type)) ValidateType(type, instance, instancePath);
        if (schema.TryGetProperty("allOf", out var conjuncts))
            foreach (var conjunct in conjuncts.EnumerateArray())
                Validate(conjunct, root, instance, instancePath, references, cancellationToken);
        if (schema.TryGetProperty("anyOf", out var disjuncts))
        {
            var matched = false;
            foreach (var disjunct in disjuncts.EnumerateArray())
            {
                try
                {
                    Validate(disjunct, root, instance, instancePath, references, cancellationToken);
                    matched = true;
                    break;
                }
                catch (ContractAdmissionException)
                {
                }
            }
            if (!matched) Reject(instancePath, "the value does not match any admitted anyOf branch");
        }
        if (schema.TryGetProperty("oneOf", out var exclusiveDisjuncts))
        {
            var matches = 0;
            foreach (var disjunct in exclusiveDisjuncts.EnumerateArray())
            {
                try
                {
                    Validate(disjunct, root, instance, instancePath, references, cancellationToken);
                    matches++;
                }
                catch (ContractAdmissionException)
                {
                }
            }
            if (matches != 1) Reject(instancePath, "the value does not match exactly one admitted oneOf branch");
        }
        if (schema.TryGetProperty("not", out var negated))
        {
            bool negatedMatches;
            try
            {
                Validate(negated, root, instance, instancePath, references, cancellationToken);
                negatedMatches = true;
            }
            catch (ContractAdmissionException)
            {
                negatedMatches = false;
            }
            if (negatedMatches) Reject(instancePath, "the value matches an excluded schema");
        }
        if (schema.TryGetProperty("if", out var condition))
        {
            bool satisfied;
            try
            {
                Validate(condition, root, instance, instancePath, references, cancellationToken);
                satisfied = true;
            }
            catch (ContractAdmissionException)
            {
                satisfied = false;
            }
            if (satisfied && schema.TryGetProperty("then", out var thenSchema))
                Validate(thenSchema, root, instance, instancePath, references, cancellationToken);
            else if (!satisfied && schema.TryGetProperty("else", out var elseSchema))
                Validate(elseSchema, root, instance, instancePath, references, cancellationToken);
        }
        ValidateString(schema, instance, instancePath);
        ValidateNumber(schema, instance, instancePath);
        ValidateArray(schema, root, instance, instancePath, references, cancellationToken);
        ValidateObject(schema, root, instance, instancePath, references, cancellationToken);
    }

    private (JsonElement Schema, JsonElement Root) ResolveReference(string reference, JsonElement root)
    {
        var separator = reference.IndexOf('#');
        var documentReference = separator >= 0 ? reference[..separator] : reference;
        var fragment = separator >= 0 ? reference[(separator + 1)..] : string.Empty;
        JsonElement document;
        if (documentReference.Length == 0)
            document = root;
        else if (_schemas.TryResolveDocument(documentReference, out var resolved))
            document = resolved;
        else
            throw new NotSupportedException(
                $"Schema keyword '$ref' target '{reference}' is not admitted by this C# adapter. " +
                "Add generic platform support before using it in a consumer contract.");
        return fragment.Length == 0
            ? (document, document)
            : (ApplyPointer(document, fragment, reference), document);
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

    private static void ValidateType(JsonElement type, JsonElement instance, string path)
    {
        var admittedTypes = type.ValueKind switch
        {
            JsonValueKind.String => [type.GetString()!],
            JsonValueKind.Array => type.EnumerateArray().Select(item => item.GetString()!).ToArray(),
            _ => throw new NotSupportedException("The admitted C# schema adapter requires a string or string-array 'type' keyword.")
        };
        if (!admittedTypes.Any(expected => MatchesType(expected, instance)))
            Reject(path, $"expected one of the admitted types '{string.Join(", ", admittedTypes)}'");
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

    private static void ValidateString(JsonElement schema, JsonElement instance, string path)
    {
        if (instance.ValueKind != JsonValueKind.String) return;
        var length = instance.GetString()!.Length;
        if (schema.TryGetProperty("minLength", out var minimum) && length < minimum.GetInt32())
            Reject(path, $"string length is less than {minimum.GetInt32()}");
        if (schema.TryGetProperty("maxLength", out var maximum) && length > maximum.GetInt32())
            Reject(path, $"string length is greater than {maximum.GetInt32()}");
        if (schema.TryGetProperty("pattern", out var pattern) &&
            !Regex.IsMatch(instance.GetString()!, pattern.GetString()!))
            Reject(path, "string does not match the admitted pattern");
    }

    private static void ValidateNumber(JsonElement schema, JsonElement instance, string path)
    {
        if (instance.ValueKind != JsonValueKind.Number) return;
        var value = instance.GetDecimal();
        if (schema.TryGetProperty("minimum", out var minimum) && value < minimum.GetDecimal())
            Reject(path, $"number is less than {minimum.GetDecimal()}");
        if (schema.TryGetProperty("maximum", out var maximum) && value > maximum.GetDecimal())
            Reject(path, $"number is greater than {maximum.GetDecimal()}");
    }

    private void ValidateArray(
        JsonElement schema,
        JsonElement root,
        JsonElement instance,
        string path,
        HashSet<string> references,
        CancellationToken cancellationToken)
    {
        if (instance.ValueKind != JsonValueKind.Array) return;
        var length = instance.GetArrayLength();
        if (schema.TryGetProperty("minItems", out var minimum) && length < minimum.GetInt32())
            Reject(path, $"array length is less than {minimum.GetInt32()}");
        if (schema.TryGetProperty("maxItems", out var maximum) && length > maximum.GetInt32())
            Reject(path, $"array length is greater than {maximum.GetInt32()}");
        if (schema.TryGetProperty("uniqueItems", out var uniqueItems) && uniqueItems.ValueKind == JsonValueKind.True)
        {
            for (var left = 0; left < length; left++)
            {
                for (var right = left + 1; right < length; right++)
                {
                    if (JsonElement.DeepEquals(instance[left], instance[right]))
                        Reject(path, "array items are not unique");
                }
            }
        }
        if (schema.TryGetProperty("contains", out var contains))
        {
            var satisfied = instance.EnumerateArray().Any(item =>
            {
                try
                {
                    Validate(contains, root, item, path, references, cancellationToken);
                    return true;
                }
                catch (ContractAdmissionException)
                {
                    return false;
                }
            });
            if (!satisfied) Reject(path, "no array item matches the admitted contains schema");
        }
        if (!schema.TryGetProperty("items", out var items)) return;
        var index = 0;
        foreach (var item in instance.EnumerateArray())
        {
            Validate(items, root, item, $"{path}/{index}", references, cancellationToken);
            index++;
        }
    }

    private void ValidateObject(
        JsonElement schema,
        JsonElement root,
        JsonElement instance,
        string path,
        HashSet<string> references,
        CancellationToken cancellationToken)
    {
        if (instance.ValueKind != JsonValueKind.Object) return;
        var count = instance.EnumerateObject().Count();
        if (schema.TryGetProperty("minProperties", out var fewest) && count < fewest.GetInt32())
            Reject(path, $"object has fewer than {fewest.GetInt32()} properties");
        if (schema.TryGetProperty("maxProperties", out var most) && count > most.GetInt32())
            Reject(path, $"object has more than {most.GetInt32()} properties");
        if (schema.TryGetProperty("required", out var required))
        {
            foreach (var name in required.EnumerateArray().Select(item => item.GetString()!))
            {
                if (!instance.TryGetProperty(name, out _)) Reject(path, $"required property '{name}' is absent");
            }
        }

        var declared = new HashSet<string>(StringComparer.Ordinal);
        if (schema.TryGetProperty("properties", out var properties))
        {
            foreach (var property in properties.EnumerateObject())
            {
                declared.Add(property.Name);
                if (instance.TryGetProperty(property.Name, out var value))
                    Validate(property.Value, root, value, $"{path}/{property.Name}", references, cancellationToken);
            }
        }

        if (schema.TryGetProperty("additionalProperties", out var additional) &&
            additional.ValueKind == JsonValueKind.False)
        {
            foreach (var property in instance.EnumerateObject())
            {
                if (!declared.Contains(property.Name)) Reject(path, $"property '{property.Name}' is not declared");
            }
        }
        else if (schema.TryGetProperty("additionalProperties", out var additionalSchema) &&
                 additionalSchema.ValueKind == JsonValueKind.Object)
        {
            // An undeclared member is admitted only against the declared schema
            // for additional members.
            foreach (var property in instance.EnumerateObject())
            {
                if (!declared.Contains(property.Name))
                    Validate(additionalSchema, root, property.Value, $"{path}/{property.Name}", references, cancellationToken);
            }
        }
    }

    private static void Reject(string path, string reason) =>
        throw new ContractAdmissionException($"Contract admission failed at '{path}': {reason}.");
}
