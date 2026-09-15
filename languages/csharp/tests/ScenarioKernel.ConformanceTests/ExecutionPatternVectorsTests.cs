using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class ExecutionPatternVectorsTests
{
    private const string CorpusType = "execution-pattern-vectors.v1";

    private static readonly Lazy<JsonObject?> SharedCorpus = new(LoadSharedCorpus);
    private static readonly Lazy<JsonObject> InMemoryCorpus = new(() =>
        JsonNode.Parse(InMemoryCorpusJson) as JsonObject
        ?? throw new InvalidOperationException("EXECUTION_PATTERN_VECTORS_INVALID."));

    public static IEnumerable<object[]> VectorIds()
    {
        foreach (var vector in SharedVectors())
            yield return new object[] { "shared", vector["vectorId"]!.GetValue<string>() };
        foreach (var vector in InMemoryVectors())
            yield return new object[] { "in-memory", vector["vectorId"]!.GetValue<string>() };
    }

    [Fact]
    public void Shared_corpus_declares_the_execution_pattern_vector_type()
    {
        if (SharedCorpus.Value is { } corpus)
            Assert.Equal(CorpusType, corpus["corpusType"]!.GetValue<string>());
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public async Task Vector_drives_the_resolvers_to_its_expected_outcome(string origin, string vectorId)
    {
        var vectors = origin == "shared" ? SharedVectors() : InMemoryVectors();
        var vector = vectors.Single(item => item["vectorId"]!.GetValue<string>() == vectorId);
        var pattern = ExecutionPatternJson.Read(vector["pattern"]);
        var input = vector["input"]?.DeepClone();
        var context = Context(vector["stepsByCell"] as JsonObject ?? [], input);
        var expected = vector["expected"]!.AsObject();

        if (expected["refused"] is JsonValue refused)
        {
            var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
                await ExecutionPatternResolvers.ExecuteAsync(pattern, input, context));
            Assert.Contains(refused.GetValue<string>(), error.Message);
            return;
        }

        var outcome = await ExecutionPatternResolvers.ExecuteAsync(pattern, input, context);

        if (expected.ContainsKey("value"))
            Assert.True(
                JsonNode.DeepEquals(expected["value"], outcome.Value),
                $"{vectorId}: expected {Describe(expected["value"])} but observed {Describe(outcome.Value)}.");
        if (expected.TryGetPropertyValue("variant", out var variant))
            Assert.Equal(variant?.GetValue<string>(), outcome.Variant);
        if (expected.TryGetPropertyValue("disposition", out var disposition))
            Assert.Equal(disposition?.GetValue<string>(), outcome.Disposition);
        if (expected["routes"] is JsonArray routes)
            Assert.Equal(routes.Select(route => route!.GetValue<string>()), outcome.Routes ?? []);
    }

    private static IReadOnlyList<JsonObject> SharedVectors() =>
        SharedCorpus.Value?["vectors"] is JsonArray array
            ? array.Select(item => item!.AsObject()).ToArray()
            : [];

    private static IReadOnlyList<JsonObject> InMemoryVectors() =>
        InMemoryCorpus.Value["vectors"]!.AsArray().Select(item => item!.AsObject()).ToArray();

    private static JsonObject? LoadSharedCorpus()
    {
        var path = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-patterns",
            "vectors.v1.json");
        if (!File.Exists(path)) return null;
        return JsonNode.Parse(File.ReadAllText(path)) as JsonObject
            ?? throw new InvalidOperationException("EXECUTION_PATTERN_VECTORS_INVALID.");
    }

    private static ExecutionPatternContext Context(JsonObject stepsByCell, JsonNode? input)
    {
        var queues = new Dictionary<string, Queue<PatternOutcome>>(StringComparer.Ordinal);
        foreach (var entry in stepsByCell)
            queues[entry.Key] = new Queue<PatternOutcome>(
                (entry.Value as JsonArray ?? []).Select(item => ReadOutcome(item!.AsObject())));

        return new ExecutionPatternContext(Step, null, Cancelled);

        ValueTask<PatternOutcome> Step(string cellId, JsonNode? stepInput, string? iterationId = null)
        {
            if (!queues.TryGetValue(cellId, out var queue) || queue.Count == 0)
                throw new InvalidOperationException($"UNEXPECTED_STEP: '{cellId}'.");
            return ValueTask.FromResult(queue.Dequeue());
        }

        bool Cancelled() =>
            input is JsonObject source &&
            source["cancelled"] is JsonValue value &&
            value.TryGetValue<bool>(out var cancelled) &&
            cancelled;
    }

    private static PatternOutcome ReadOutcome(JsonObject script)
    {
        var routes = script["routes"] is JsonArray routeArray
            ? routeArray.Select(route => route!.GetValue<string>()).ToArray()
            : null;
        return new PatternOutcome(
            script["value"]?.DeepClone(),
            script["variant"]?.GetValue<string>(),
            script["disposition"]?.GetValue<string>() ?? "completed",
            routes);
    }

    private static string Describe(JsonNode? value) =>
        value is null ? "null" : value.ToJsonString();

    private const string InMemoryCorpusJson = """
    {
      "corpusType": "execution-pattern-vectors.v1",
      "vectors": [
        {
          "vectorId": "sequence-declared-order",
          "pattern": {
            "patternId": "pattern:sequence",
            "patternType": "sequence",
            "participantCellIds": ["cell:first", "cell:second"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": []
          },
          "input": 1,
          "stepsByCell": {
            "cell:first": [{ "value": 2, "variant": "next" }],
            "cell:second": [{ "value": 4, "variant": "next" }]
          },
          "expected": { "value": 4, "variant": "next", "disposition": "completed" }
        },
        {
          "vectorId": "selection-declared-default",
          "pattern": {
            "patternId": "pattern:selection:default",
            "patternType": "selection",
            "participantCellIds": ["cell:route", "cell:admit", "cell:hold"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [
              { "field": "cell:admit", "values": ["admit"] },
              { "field": "cell:hold", "values": ["hold"] }
            ],
            "invariants": [],
            "dataRefs": [],
            "selection": { "defaultDecisionId": "cell:hold" }
          },
          "input": { "request": "x" },
          "stepsByCell": {
            "cell:route": [{ "value": { "request": "x" }, "variant": "other" }],
            "cell:hold": [{ "value": { "held": true }, "variant": "success" }]
          },
          "expected": { "value": { "held": true }, "variant": "success", "disposition": "completed", "routes": ["cell:hold"] }
        },
        {
          "vectorId": "selection-refused-unmatched",
          "pattern": {
            "patternId": "pattern:selection:refused",
            "patternType": "selection",
            "participantCellIds": ["cell:route"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [{ "field": "cell:admit", "values": ["admit"] }],
            "invariants": [],
            "dataRefs": []
          },
          "input": {},
          "stepsByCell": {
            "cell:route": [{ "value": {}, "variant": "other" }]
          },
          "expected": { "refused": "SELECTION_BRANCH_UNMATCHED" }
        },
        {
          "vectorId": "join-all-required-structured",
          "pattern": {
            "patternId": "pattern:join:all",
            "patternType": "join",
            "participantCellIds": ["cell:leg-b", "cell:leg-a", "cell:join"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "join": { "policy": "all-required", "requiredSlotIds": ["b", "a"], "joinCellId": "cell:join" }
          },
          "input": "input",
          "stepsByCell": {
            "cell:leg-b": [{ "value": 2 }],
            "cell:leg-a": [{ "value": 1 }],
            "cell:join": [{ "value": { "joined": { "a": 1, "b": 2 } } }]
          },
          "expected": { "value": { "joined": { "a": 1, "b": 2 } }, "disposition": "completed" }
        },
        {
          "vectorId": "join-first-admitted-declared-order",
          "pattern": {
            "patternId": "pattern:join:first",
            "patternType": "join",
            "participantCellIds": ["cell:first", "cell:second", "cell:join"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "join": { "policy": "first-admitted", "requiredSlotIds": ["first", "second"], "joinCellId": "cell:join" }
          },
          "input": "input",
          "stepsByCell": {
            "cell:first": [{ "value": "first" }],
            "cell:join": [{ "value": { "first": "first" } }]
          },
          "expected": { "value": { "first": "first" }, "disposition": "completed" }
        },
        {
          "vectorId": "join-refused-required-slot",
          "pattern": {
            "patternId": "pattern:join:refused",
            "patternType": "join",
            "participantCellIds": ["cell:leg", "cell:join"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "join": { "policy": "all-required", "requiredSlotIds": ["a", "b"], "joinCellId": "cell:join" }
          },
          "input": "input",
          "stepsByCell": {
            "cell:leg": [{ "value": 1 }]
          },
          "expected": { "refused": "JOIN_INPUT_UNSATISFIED" }
        },
        {
          "vectorId": "recurrence-declared-variants",
          "pattern": {
            "patternId": "pattern:recurrence",
            "patternType": "recurrence",
            "participantCellIds": ["cell:loop"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "recurrence": {
              "continuationVariants": ["retry", "regenerate"],
              "stopVariant": "stop",
              "maximumIterations": 5,
              "cancellationPolicy": "immediate"
            }
          },
          "input": { "step": 0 },
          "stepsByCell": {
            "cell:loop": [
              { "value": { "step": 1 }, "variant": "retry" },
              { "value": { "step": 2 }, "variant": "regenerate" },
              { "value": { "step": 3 }, "variant": "stop" }
            ]
          },
          "expected": { "value": { "step": 3 }, "variant": "stop", "disposition": "completed" }
        },
        {
          "vectorId": "recurrence-refused-bound",
          "pattern": {
            "patternId": "pattern:recurrence:refused",
            "patternType": "recurrence",
            "participantCellIds": ["cell:loop"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "recurrence": {
              "continuationVariants": ["continue"],
              "stopVariant": "stop",
              "maximumIterations": 2,
              "cancellationPolicy": "immediate"
            }
          },
          "input": { "count": 0 },
          "stepsByCell": {
            "cell:loop": [
              { "value": { "count": 1 }, "variant": "continue" },
              { "value": { "count": 2 }, "variant": "continue" },
              { "value": { "count": 3 }, "variant": "continue" }
            ]
          },
          "expected": { "refused": "RECURRENCE_BOUND_EXCEEDED" }
        },
        {
          "vectorId": "recurrence-cancellation-complete-current",
          "pattern": {
            "patternId": "pattern:recurrence:cancel",
            "patternType": "recurrence",
            "participantCellIds": ["cell:loop"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "recurrence": {
              "continuationVariants": ["continue"],
              "stopVariant": "stop",
              "maximumIterations": 3,
              "cancellationPolicy": "complete-current"
            }
          },
          "input": { "cancelled": true, "count": 0 },
          "stepsByCell": {
            "cell:loop": [{ "value": { "count": 1 }, "variant": "stop" }]
          },
          "expected": { "value": { "count": 1 }, "variant": "CANCELLED", "disposition": "cancelled" }
        },
        {
          "vectorId": "decomposition-exit-passthrough",
          "pattern": {
            "patternId": "pattern:decomposition",
            "patternType": "decomposition",
            "participantCellIds": ["cell:exit"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "decomposition": {
              "entryCellIds": ["cell:entry"],
              "exitCellIds": ["cell:exit"],
              "returnBindingAuthorityId": "binding:return:child"
            }
          },
          "input": "child",
          "stepsByCell": {
            "cell:exit": [{ "value": { "done": true }, "variant": "stop", "routes": ["route:exit"] }]
          },
          "expected": {
            "value": { "done": true },
            "variant": "stop",
            "disposition": "completed",
            "routes": ["route:exit"]
          }
        },
        {
          "vectorId": "decomposition-outcome-passthrough",
          "pattern": {
            "patternId": "pattern:decomposition:outcome",
            "patternType": "decomposition",
            "participantCellIds": ["cell:exit"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "decomposition": {
              "entryCellIds": ["cell:entry"],
              "exitCellIds": ["cell:exit"],
              "returnBindingAuthorityId": "binding:return:child"
            }
          },
          "input": {
            "value": { "done": true },
            "variant": "stop",
            "disposition": "completed",
            "routes": ["route:exit"]
          },
          "stepsByCell": {},
          "expected": {
            "value": { "done": true },
            "variant": "stop",
            "disposition": "completed",
            "routes": ["route:exit"]
          }
        },
        {
          "vectorId": "decomposition-refused-missing-binding",
          "pattern": {
            "patternId": "pattern:decomposition:missing",
            "patternType": "decomposition",
            "participantCellIds": ["cell:exit"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": []
          },
          "input": "child",
          "stepsByCell": {},
          "expected": { "refused": "DECOMPOSITION_BINDING_MISSING" }
        },
        {
          "vectorId": "for-each-structured-body",
          "pattern": {
            "patternId": "pattern:for-each",
            "patternType": "for-each",
            "participantCellIds": ["cell:each"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "forEach": {
              "collectionValuePath": "/cases",
              "elementContractId": "case.v1",
              "maximumIterations": 2,
              "bodyCellId": "cell:body"
            }
          },
          "input": { "cases": [{ "value": 1 }, { "value": 2 }] },
          "stepsByCell": {
            "cell:body": [{ "value": 2 }, { "value": 4 }]
          },
          "expected": { "value": [2, 4], "variant": "SUCCESS", "disposition": "completed" }
        },
        {
          "vectorId": "for-each-refused-collection",
          "pattern": {
            "patternId": "pattern:for-each:refused",
            "patternType": "for-each",
            "participantCellIds": ["cell:each"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "forEach": {
              "collectionValuePath": "/cases",
              "elementContractId": "case.v1",
              "maximumIterations": 4,
              "bodyCellId": "cell:body"
            }
          },
          "input": { "cases": "not-an-array" },
          "stepsByCell": {},
          "expected": {
            "value": { "code": "FOR_EACH_COLLECTION_REJECTED", "path": "/cases" },
            "variant": "FAILURE",
            "disposition": "failed"
          }
        },
        {
          "vectorId": "for-each-refused-bound",
          "pattern": {
            "patternId": "pattern:for-each:bound",
            "patternType": "for-each",
            "participantCellIds": ["cell:each"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": [],
            "forEach": {
              "collectionValuePath": "/cases",
              "elementContractId": "case.v1",
              "maximumIterations": 2,
              "bodyCellId": "cell:body"
            }
          },
          "input": { "cases": [1, 2, 3] },
          "stepsByCell": {},
          "expected": { "refused": "FOR_EACH_BOUND_EXCEEDED" }
        },
        {
          "vectorId": "return-outcome-input",
          "pattern": {
            "patternId": "pattern:return",
            "patternType": "return",
            "participantCellIds": ["cell:exit"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": []
          },
          "input": {
            "value": { "done": true },
            "variant": "stop",
            "disposition": "completed",
            "routes": ["route:exit"]
          },
          "stepsByCell": {},
          "expected": {
            "value": { "done": true },
            "variant": "stop",
            "disposition": "completed",
            "routes": ["route:exit"]
          }
        },
        {
          "vectorId": "cancellation-outcome-input",
          "pattern": {
            "patternId": "pattern:cancellation",
            "patternType": "cancellation",
            "participantCellIds": ["cell:source"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": []
          },
          "input": {
            "value": { "work": "stopped" },
            "variant": "stop",
            "disposition": "completed",
            "routes": ["route:cancel"]
          },
          "stepsByCell": {},
          "expected": {
            "value": { "work": "stopped" },
            "variant": "CANCELLED",
            "disposition": "cancelled",
            "routes": ["route:cancel"]
          }
        },
        {
          "vectorId": "undeclared-pattern",
          "pattern": {
            "patternId": "pattern:teleport",
            "patternType": "teleport",
            "participantCellIds": ["cell:a"],
            "inputContractId": "input.v1",
            "outputContractId": "output.v1",
            "decisions": [],
            "invariants": [],
            "dataRefs": []
          },
          "input": 1,
          "stepsByCell": {},
          "expected": { "refused": "UNDECLARED_EXECUTION_PATTERN" }
        }
      ]
    }
    """;
}
