using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class ExecutionPatternResolversTests
{
    [Fact]
    public async Task Sequence_threads_input_through_every_participant_and_returns_the_last_outcome()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:first"] = (value, _) =>
                new PatternOutcome(JsonValue.Create(value!.GetValue<int>() + 1), "NEXT", "completed", ["route:first"]),
            ["cell:second"] = (value, _) =>
                new PatternOutcome(JsonValue.Create(value!.GetValue<int>() * 2), "NEXT")
        });
        var pattern = Pattern("sequence", ["cell:first", "cell:second"]);

        var result = await ExecutionPatternResolvers.ExecuteSequence(pattern, JsonValue.Create(1), fake.Context);

        Assert.Equal(4, result.Value!.GetValue<int>());
        Assert.Equal("NEXT", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "cell:first", "cell:second" }, fake.Calls.Select(call => call.CellId));
        Assert.Equal(new[] { 1, 2 }, fake.Calls.Select(call => call.Input!.GetValue<int>()));
    }

    [Theory]
    [InlineData("failed")]
    [InlineData("rejected")]
    [InlineData("cancelled")]
    public async Task Sequence_stops_at_a_non_completed_outcome(string disposition)
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:first"] = (value, _) => new PatternOutcome(value?.DeepClone(), "NEXT"),
            ["cell:stop"] = (_, _) => new PatternOutcome(new JsonObject { ["code"] = "STOPPED" }, "FAILURE", disposition),
            ["cell:unreached"] = (_, _) => new PatternOutcome(JsonValue.Create("unreached"))
        });
        var pattern = Pattern("sequence", ["cell:first", "cell:stop", "cell:unreached"]);

        var result = await ExecutionPatternResolvers.ExecuteSequence(pattern, JsonValue.Create("seed"), fake.Context);

        Assert.Equal(disposition, result.Disposition);
        Assert.Equal("FAILURE", result.Variant);
        Assert.Equal("STOPPED", result.Value!["code"]!.GetValue<string>());
        Assert.Equal(new[] { "cell:first", "cell:stop" }, fake.Calls.Select(call => call.CellId));
    }

    [Fact]
    public async Task Selection_dispatches_on_the_routed_variant_and_carries_the_route_id()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => new PatternOutcome(new JsonObject { ["request"] = "x" }, "ADMIT"),
            ["cell:admit"] = (_, _) => new PatternOutcome(new JsonObject { ["admitted"] = true }, "SUCCESS"),
            ["cell:hold"] = (_, _) => new PatternOutcome(new JsonObject { ["held"] = true }, "SUCCESS")
        });
        var pattern = Pattern(
            "selection",
            ["cell:route", "cell:admit", "cell:hold"],
            decisions:
            [
                Decision("cell:admit", ["ADMIT"]),
                Decision("cell:hold", ["HOLD"], isDefault: true)
            ],
            exhaustive: true);

        var result = await ExecutionPatternResolvers.ExecuteSelection(
            pattern,
            new JsonObject { ["request"] = "x" },
            fake.Context);

        Assert.True(result.Value!["admitted"]!.GetValue<bool>());
        Assert.Equal("SUCCESS", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "cell:admit" }, result.Routes);
        Assert.Equal(new[] { "cell:route", "cell:admit" }, fake.Calls.Select(call => call.CellId));
        Assert.True(JsonNode.DeepEquals(new JsonObject { ["request"] = "x" }, fake.Calls[1].Input));
    }

    [Fact]
    public async Task Selection_uses_the_declared_default_when_no_variant_matches()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => new PatternOutcome(new JsonObject { ["request"] = "x" }, "OTHER"),
            ["cell:admit"] = (_, _) => new PatternOutcome(new JsonObject { ["admitted"] = true }, "SUCCESS"),
            ["cell:hold"] = (_, _) => new PatternOutcome(new JsonObject { ["held"] = true }, "SUCCESS")
        });
        var pattern = Pattern(
            "selection",
            ["cell:route", "cell:admit", "cell:hold"],
            decisions:
            [
                Decision("cell:admit", ["ADMIT"]),
                Decision("cell:hold", ["HOLD"], isDefault: true)
            ],
            exhaustive: true);

        var result = await ExecutionPatternResolvers.ExecuteSelection(
            pattern,
            new JsonObject { ["request"] = "x" },
            fake.Context);

        Assert.True(result.Value!["held"]!.GetValue<bool>());
        Assert.Equal(new[] { "cell:hold" }, result.Routes);
        Assert.Equal(new[] { "cell:route", "cell:hold" }, fake.Calls.Select(call => call.CellId));
    }

    [Fact]
    public async Task Selection_uses_the_declared_default_decision_id()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => new PatternOutcome(new JsonObject(), "OTHER")
        });
        var pattern = Pattern(
            "selection",
            ["cell:route"],
            decisions:
            [
                Decision("route:left", ["LEFT"]),
                Decision("route:right", ["RIGHT"])
            ],
            exhaustive: true,
            defaultDecisionId: "route:right");

        var result = await ExecutionPatternResolvers.ExecuteSelection(pattern, new JsonObject(), fake.Context);

        Assert.Equal("OTHER", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "route:right" }, result.Routes);
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Selection_refuses_an_unmatched_exhaustive_decision()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => new PatternOutcome(new JsonObject(), "OTHER")
        });
        var pattern = Pattern(
            "selection",
            ["cell:route"],
            decisions: [Decision("cell:admit", ["ADMIT"])],
            exhaustive: true);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await ExecutionPatternResolvers.ExecuteSelection(pattern, new JsonObject(), fake.Context));

        Assert.Contains("SELECTION_BRANCH_UNMATCHED", error.Message);
    }

    [Fact]
    public async Task Selection_returns_the_routed_outcome_when_a_non_exhaustive_decision_does_not_match()
    {
        var routed = new PatternOutcome(new JsonObject(), "OTHER");
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => routed
        });
        var pattern = Pattern(
            "selection",
            ["cell:route"],
            decisions: [Decision("cell:admit", ["ADMIT"])],
            exhaustive: false);

        var result = await ExecutionPatternResolvers.ExecuteSelection(pattern, new JsonObject(), fake.Context);

        Assert.Equal("OTHER", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Selection_returns_a_non_completed_selector_outcome_without_dispatching()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => new PatternOutcome(new JsonObject { ["code"] = "NO" }, "INPUT_REJECTED", "rejected"),
            ["cell:admit"] = (_, _) => new PatternOutcome(JsonValue.Create("unreached"))
        });
        var pattern = Pattern(
            "selection",
            ["cell:route", "cell:admit"],
            decisions: [Decision("cell:admit", ["ADMIT"])],
            exhaustive: true);

        var result = await ExecutionPatternResolvers.ExecuteSelection(pattern, new JsonObject(), fake.Context);

        Assert.Equal("rejected", result.Disposition);
        Assert.Equal("INPUT_REJECTED", result.Variant);
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Broadcast_steps_every_participant_with_the_same_input_and_folds_the_values()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:a"] = (value, _) => new PatternOutcome(new JsonObject
            {
                ["seed"] = value!["seed"]!.GetValue<int>(),
                ["a"] = 1
            }, "SUCCESS", "completed", ["route:a"]),
            ["cell:b"] = (value, _) => new PatternOutcome(new JsonObject
            {
                ["seed"] = value!["seed"]!.GetValue<int>(),
                ["b"] = 2
            }, "SUCCESS", "completed", ["route:b"])
        });
        var pattern = Pattern("broadcast", ["cell:a", "cell:b"]);

        var result = await ExecutionPatternResolvers.ExecuteBroadcast(
            pattern,
            new JsonObject { ["seed"] = 0 },
            fake.Context);

        Assert.Equal("[{\"seed\":0,\"a\":1},{\"seed\":0,\"b\":2}]", result.Value!.ToJsonString());
        Assert.Null(result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "route:a", "route:b" }, result.Routes);
        Assert.True(JsonNode.DeepEquals(new JsonObject { ["seed"] = 0 }, fake.Calls[0].Input));
        Assert.True(JsonNode.DeepEquals(new JsonObject { ["seed"] = 0 }, fake.Calls[1].Input));
    }

    [Fact]
    public async Task Join_buffers_required_slots_and_steps_the_join_cell_with_the_sorted_buffer()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:leg-b"] = (_, _) => new PatternOutcome(JsonValue.Create(2)),
            ["cell:leg-a"] = (_, _) => new PatternOutcome(JsonValue.Create(1)),
            ["cell:join"] = (value, _) => new PatternOutcome(new JsonObject { ["joined"] = value?.DeepClone() })
        });
        var pattern = Pattern(
            "join",
            ["cell:leg-b", "cell:leg-a"],
            joinCellId: "cell:join",
            requiredSlotIds: ["b", "a"],
            policy: "all-required");

        var result = await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal(new[] { "cell:leg-b", "cell:leg-a", "cell:join" }, fake.Calls.Select(call => call.CellId));
        Assert.Equal("{\"a\":1,\"b\":2}", fake.Calls[2].Input!.ToJsonString());
        Assert.Equal("{\"joined\":{\"a\":1,\"b\":2}}", result.Value!.ToJsonString());
    }

    [Fact]
    public async Task Join_uses_the_last_participant_as_the_join_cell_when_none_is_declared()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:leg"] = (_, _) => new PatternOutcome(JsonValue.Create(7)),
            ["cell:join"] = (value, _) => new PatternOutcome(value?.DeepClone())
        });
        var pattern = Pattern(
            "join",
            ["cell:leg", "cell:join"],
            requiredSlotIds: ["value"],
            policy: "all-required");

        var result = await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal("{\"value\":7}", result.Value!.ToJsonString());
    }

    [Fact]
    public async Task Join_first_admitted_admits_the_first_completed_leg_and_ignores_later_legs()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:first"] = (_, _) => new PatternOutcome(JsonValue.Create("first")),
            ["cell:second"] = (_, _) => new PatternOutcome(JsonValue.Create("second")),
            ["cell:join"] = (value, _) => new PatternOutcome(value?.DeepClone())
        });
        var pattern = Pattern(
            "join",
            ["cell:first", "cell:second"],
            joinCellId: "cell:join",
            requiredSlotIds: ["first", "second"],
            policy: "first-admitted");

        var result = await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal("{\"first\":\"first\"}", result.Value!.ToJsonString());
        Assert.Equal(new[] { "cell:first", "cell:join" }, fake.Calls.Select(call => call.CellId));
    }

    [Fact]
    public async Task Join_first_admitted_returns_a_non_completed_first_arrival()
    {
        var rejected = new PatternOutcome(new JsonObject(), "INPUT_REJECTED", "rejected");
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:first"] = (_, _) => rejected,
            ["cell:second"] = (_, _) => new PatternOutcome(JsonValue.Create("second")),
            ["cell:join"] = (value, _) => new PatternOutcome(value?.DeepClone())
        });
        var pattern = Pattern(
            "join",
            ["cell:first", "cell:second"],
            joinCellId: "cell:join",
            requiredSlotIds: ["first", "second"],
            policy: "first-admitted");

        var result = await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal("rejected", result.Disposition);
        Assert.Equal("INPUT_REJECTED", result.Variant);
        Assert.Equal(new[] { "cell:first" }, fake.Calls.Select(call => call.CellId));
    }

    [Fact]
    public async Task Join_refuses_a_required_slot_that_no_leg_delivers()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:leg"] = (_, _) => new PatternOutcome(JsonValue.Create(1)),
            ["cell:join"] = (value, _) => new PatternOutcome(value?.DeepClone())
        });
        var pattern = Pattern(
            "join",
            ["cell:leg"],
            joinCellId: "cell:join",
            requiredSlotIds: ["a", "b"],
            policy: "all-required");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context));

        Assert.Contains("JOIN_INPUT_UNSATISFIED", error.Message);
        Assert.Equal(new[] { "cell:leg" }, fake.Calls.Select(call => call.CellId));
    }

    [Fact]
    public async Task Join_returns_a_non_completed_leg_outcome()
    {
        var rejected = new PatternOutcome(new JsonObject(), "INPUT_REJECTED", "rejected");
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:leg"] = (_, _) => rejected,
            ["cell:join"] = (value, _) => new PatternOutcome(value?.DeepClone())
        });
        var pattern = Pattern(
            "join",
            ["cell:leg"],
            joinCellId: "cell:join",
            requiredSlotIds: ["a"],
            policy: "all-required");

        var result = await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal("rejected", result.Disposition);
        Assert.Equal(new[] { "cell:leg" }, fake.Calls.Select(call => call.CellId));
    }

    [Fact]
    public async Task Recurrence_loops_on_the_continuation_variant_until_the_stop_variant()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:loop"] = (value, _) =>
            {
                var count = value!["count"]!.GetValue<int>();
                return new PatternOutcome(
                    new JsonObject { ["count"] = count + 1 },
                    count < 2 ? "CONTINUE" : "STOP");
            }
        });
        var pattern = Pattern(
            "recurrence",
            ["cell:loop"],
            continuationVariant: "CONTINUE",
            stopVariant: "STOP",
            maximumIterations: 3,
            cancellationPolicy: "immediate");

        var result = await ExecutionPatternResolvers.ExecuteRecurrence(
            pattern,
            new JsonObject { ["count"] = 0 },
            fake.Context);

        Assert.Equal("STOP", result.Variant);
        Assert.Equal(3, result.Value!["count"]!.GetValue<int>());
        Assert.Equal(new[] { 0, 1, 2 }, fake.Calls.Select(call => call.Input!["count"]!.GetValue<int>()));
    }

    [Fact]
    public async Task Recurrence_continues_on_every_declared_continuation_variant()
    {
        var variants = new[] { "RETRY", "REGENERATE", "STOP" };
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:loop"] = (value, _) =>
            {
                var step = value!["step"]!.GetValue<int>();
                return new PatternOutcome(new JsonObject { ["step"] = step + 1 }, variants[step]);
            }
        });
        var pattern = Pattern(
            "recurrence",
            ["cell:loop"],
            continuationVariant: "RETRY",
            continuationVariants: ["RETRY", "REGENERATE"],
            stopVariant: "STOP",
            maximumIterations: 5,
            cancellationPolicy: "immediate");

        var result = await ExecutionPatternResolvers.ExecuteRecurrence(
            pattern,
            new JsonObject { ["step"] = 0 },
            fake.Context);

        Assert.Equal("STOP", result.Variant);
        Assert.Equal(3, result.Value!["step"]!.GetValue<int>());
        Assert.Equal(3, fake.Calls.Count);
    }

    [Fact]
    public async Task Recurrence_throws_recurrence_bound_exceeded_past_the_declared_maximum()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:loop"] = (value, _) => new PatternOutcome(
                new JsonObject { ["count"] = value!["count"]!.GetValue<int>() + 1 },
                "CONTINUE")
        });
        var pattern = Pattern(
            "recurrence",
            ["cell:loop"],
            continuationVariant: "CONTINUE",
            stopVariant: "STOP",
            maximumIterations: 3,
            cancellationPolicy: "immediate");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await ExecutionPatternResolvers.ExecuteRecurrence(
                pattern,
                new JsonObject { ["count"] = 0 },
                fake.Context));

        Assert.Contains("RECURRENCE_BOUND_EXCEEDED", error.Message);
        Assert.Equal(4, fake.Calls.Count);
    }

    [Fact]
    public async Task Recurrence_immediate_cancellation_returns_the_carried_value_without_a_further_step()
    {
        var cancelled = false;
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:loop"] = (_, _) =>
            {
                cancelled = true;
                return new PatternOutcome(new JsonObject { ["count"] = 1 }, "CONTINUE");
            }
        }, () => cancelled);
        var pattern = Pattern(
            "recurrence",
            ["cell:loop"],
            continuationVariant: "CONTINUE",
            stopVariant: "STOP",
            maximumIterations: 3,
            cancellationPolicy: "immediate");

        var result = await ExecutionPatternResolvers.ExecuteRecurrence(
            pattern,
            new JsonObject { ["count"] = 0 },
            fake.Context);

        Assert.Equal("cancelled", result.Disposition);
        Assert.Equal("CANCELLED", result.Variant);
        Assert.Equal(1, result.Value!["count"]!.GetValue<int>());
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Recurrence_route_cancelled_cancellation_stops_at_the_iteration_boundary()
    {
        var cancelled = false;
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:loop"] = (_, _) =>
            {
                cancelled = true;
                return new PatternOutcome(new JsonObject { ["count"] = 1 }, "CONTINUE");
            }
        }, () => cancelled);
        var pattern = Pattern(
            "recurrence",
            ["cell:loop"],
            continuationVariant: "CONTINUE",
            stopVariant: "STOP",
            maximumIterations: 3,
            cancellationPolicy: "route-cancelled");

        var result = await ExecutionPatternResolvers.ExecuteRecurrence(
            pattern,
            new JsonObject { ["count"] = 0 },
            fake.Context);

        Assert.Equal("cancelled", result.Disposition);
        Assert.Equal(1, result.Value!["count"]!.GetValue<int>());
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Recurrence_complete_current_finishes_the_current_iteration_before_cancelling()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:loop"] = (_, _) => new PatternOutcome(new JsonObject { ["count"] = 9 }, "STOP")
        }, () => true);
        var pattern = Pattern(
            "recurrence",
            ["cell:loop"],
            continuationVariant: "CONTINUE",
            stopVariant: "STOP",
            maximumIterations: 3,
            cancellationPolicy: "complete-current");

        var result = await ExecutionPatternResolvers.ExecuteRecurrence(
            pattern,
            new JsonObject { ["count"] = 0 },
            fake.Context);

        Assert.Equal("cancelled", result.Disposition);
        Assert.Equal("CANCELLED", result.Variant);
        Assert.Equal(9, result.Value!["count"]!.GetValue<int>());
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Return_propagates_a_stepped_outcome_to_the_parent_scope()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:exit"] = (_, _) => new PatternOutcome(
                new JsonObject { ["done"] = true },
                "STOP",
                "completed",
                ["route:exit"])
        });
        var pattern = Pattern("return", ["cell:exit"]);

        var result = await ExecutionPatternResolvers.ExecuteReturn(pattern, JsonValue.Create("child"), fake.Context);

        Assert.True(result.Value!["done"]!.GetValue<bool>());
        Assert.Equal("STOP", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "route:exit" }, result.Routes);
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Return_propagates_an_already_resolved_outcome_without_stepping()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>());
        var pattern = Pattern("return", ["cell:exit"]);
        var source = new JsonObject
        {
            ["value"] = new JsonObject { ["done"] = true },
            ["variant"] = "STOP",
            ["disposition"] = "completed",
            ["routes"] = new JsonArray("route:exit")
        };

        var result = await ExecutionPatternResolvers.ExecuteReturn(pattern, source, fake.Context);

        Assert.True(result.Value!["done"]!.GetValue<bool>());
        Assert.Equal("STOP", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "route:exit" }, result.Routes);
        Assert.Empty(fake.Calls);
    }

    [Fact]
    public async Task Failure_disposes_the_source_outcome_as_failed_with_its_value_and_variant()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:source"] = (_, _) => new PatternOutcome(
                new JsonObject { ["code"] = "CELL_EXECUTION_FAILED" },
                "FAILURE",
                "rejected",
                ["route:failure"])
        });
        var pattern = Pattern("failure", ["cell:source"]);

        var result = await ExecutionPatternResolvers.ExecuteFailure(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal("failed", result.Disposition);
        Assert.Equal("FAILURE", result.Variant);
        Assert.Equal("CELL_EXECUTION_FAILED", result.Value!["code"]!.GetValue<string>());
        Assert.Equal(new[] { "route:failure" }, result.Routes);
    }

    [Fact]
    public async Task Cancellation_produces_a_cancelled_outcome_carrying_the_source_value()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:source"] = (_, _) => new PatternOutcome(
                new JsonObject { ["work"] = "stopped" },
                "STOP",
                "completed",
                ["route:cancel"])
        });
        var pattern = Pattern("cancellation", ["cell:source"]);

        var result = await ExecutionPatternResolvers.ExecuteCancellation(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal("cancelled", result.Disposition);
        Assert.Equal("CANCELLED", result.Variant);
        Assert.Equal("stopped", result.Value!["work"]!.GetValue<string>());
        Assert.Equal(new[] { "route:cancel" }, result.Routes);
    }

    [Fact]
    public async Task For_each_folds_a_data_refs_collection_with_its_fold_index_per_element()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:body"] = (element, iterationId) => new PatternOutcome(new JsonObject
            {
                ["doubled"] = element!["value"]!.GetValue<int>() * 2,
                ["step"] = iterationId
            })
        });
        var pattern = Pattern(
            "for-each",
            ["cell:body"],
            dataRefs: ["/nested/cases"],
            maximumIterations: 4);

        var result = await ExecutionPatternResolvers.ExecuteForEach(pattern, new JsonObject
        {
            ["nested"] = new JsonObject
            {
                ["cases"] = new JsonArray(
                    new JsonObject { ["value"] = 1 },
                    new JsonObject { ["value"] = 2 })
            }
        }, fake.Context);

        Assert.Equal(
            "[{\"doubled\":2,\"step\":\"fold:0\"},{\"doubled\":4,\"step\":\"fold:1\"}]",
            result.Value!.ToJsonString());
        Assert.Equal("SUCCESS", result.Variant);
        Assert.Equal(new[] { "fold:0", "fold:1" }, fake.Calls.Select(call => call.IterationId));
        Assert.Equal(new[] { 1, 2 }, fake.Calls.Select(call => call.Input!["value"]!.GetValue<int>()));
    }

    [Fact]
    public async Task For_each_prefers_the_declared_collection_value_path_over_data_refs()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:body"] = (element, _) => new PatternOutcome(JsonValue.Create(element!.GetValue<int>() * 2))
        });
        var pattern = Pattern(
            "for-each",
            ["cell:body"],
            dataRefs: ["/other"],
            maximumIterations: 2,
            collectionValuePath: "/cases");

        var result = await ExecutionPatternResolvers.ExecuteForEach(pattern, new JsonObject
        {
            ["cases"] = new JsonArray(1, 2),
            ["other"] = new JsonArray(9)
        }, fake.Context);

        Assert.Equal("[2,4]", result.Value!.ToJsonString());
    }

    [Fact]
    public async Task For_each_reads_escaped_json_pointer_segments_like_the_scheduler()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:body"] = (element, _) => new PatternOutcome(JsonValue.Create(element!.GetValue<int>() * 10))
        });
        var pattern = Pattern(
            "for-each",
            ["cell:body"],
            dataRefs: ["/a~1b/cases"],
            maximumIterations: 2);

        var result = await ExecutionPatternResolvers.ExecuteForEach(pattern, new JsonObject
        {
            ["a/b"] = new JsonObject { ["cases"] = new JsonArray(1, 2) }
        }, fake.Context);

        Assert.Equal("[10,20]", result.Value!.ToJsonString());
    }

    [Fact]
    public async Task For_each_refuses_a_collection_that_is_not_an_array()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:body"] = (_, _) => new PatternOutcome(JsonValue.Create("unreached"))
        });
        var pattern = Pattern("for-each", ["cell:body"], dataRefs: ["/cases"], maximumIterations: 4);

        var result = await ExecutionPatternResolvers.ExecuteForEach(
            pattern,
            new JsonObject { ["cases"] = "not-an-array" },
            fake.Context);

        Assert.Equal("failed", result.Disposition);
        Assert.Equal("FAILURE", result.Variant);
        Assert.Equal("FOR_EACH_COLLECTION_REJECTED", result.Value!["code"]!.GetValue<string>());
        Assert.Equal("/cases", result.Value!["path"]!.GetValue<string>());
        Assert.Empty(fake.Calls);
    }

    [Fact]
    public async Task For_each_throws_for_each_bound_exceeded_when_the_collection_exceeds_the_declared_bound()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:body"] = (_, _) => new PatternOutcome(JsonValue.Create("unreached"))
        });
        var pattern = Pattern("for-each", ["cell:body"], dataRefs: ["/cases"], maximumIterations: 2);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await ExecutionPatternResolvers.ExecuteForEach(pattern, new JsonObject
            {
                ["cases"] = new JsonArray(1, 2, 3)
            }, fake.Context));

        Assert.Contains("FOR_EACH_BOUND_EXCEEDED", error.Message);
        Assert.Empty(fake.Calls);
    }

    [Fact]
    public async Task Dispatcher_routes_sequence_and_refuses_undeclared_pattern_types()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:a"] = (value, _) => new PatternOutcome(value?.DeepClone())
        });

        var result = await ExecutionPatternResolvers.ExecuteAsync(
            Pattern("sequence", ["cell:a"]),
            JsonValue.Create(2),
            fake.Context);

        Assert.Equal(2, result.Value!.GetValue<int>());

        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await ExecutionPatternResolvers.ExecuteAsync(
                Pattern("teleport", ["cell:a"]),
                JsonValue.Create(2),
                fake.Context));

        Assert.Contains("UNDECLARED_EXECUTION_PATTERN", error.Message);
    }

    private static ExecutionPattern Pattern(
        string patternType,
        string[] participants,
        ExecutionPatternDecision[]? decisions = null,
        bool exhaustive = false,
        string? defaultDecisionId = null,
        string? joinCellId = null,
        string[]? requiredSlotIds = null,
        string? policy = null,
        string? continuationVariant = null,
        string[]? continuationVariants = null,
        string? stopVariant = null,
        int? maximumIterations = null,
        string? cancellationPolicy = null,
        string? collectionValuePath = null,
        string[]? dataRefs = null) =>
        new(
            PatternId: $"pattern:{patternType}",
            PatternType: patternType,
            ParticipantCellIds: participants,
            InputContractId: "input.v1",
            OutputContractId: "output.v1",
            Decisions: decisions ?? [],
            Invariants: [],
            DataRefs: dataRefs ?? [],
            Exhaustive: exhaustive,
            DefaultDecisionId: defaultDecisionId,
            JoinCellId: joinCellId,
            RequiredSlotIds: requiredSlotIds,
            Policy: policy,
            ContinuationVariant: continuationVariant,
            ContinuationVariants: continuationVariants,
            StopVariant: stopVariant,
            MaximumIterations: maximumIterations,
            CancellationPolicy: cancellationPolicy,
            CollectionValuePath: collectionValuePath);

    private static ExecutionPatternDecision Decision(
        string field,
        string[]? values = null,
        bool isDefault = false,
        string? branchCellId = null) =>
        new(field, values?.Select(value => (JsonNode?)value).ToArray(), isDefault, branchCellId);

    private sealed record StepCall(string CellId, JsonNode? Input, string? IterationId);

    private sealed class FakeContext
    {
        private readonly IReadOnlyDictionary<string, Func<JsonNode?, string?, PatternOutcome>> handlers;
        private readonly Func<bool>? cancelled;

        public FakeContext(
            IReadOnlyDictionary<string, Func<JsonNode?, string?, PatternOutcome>> handlers,
            Func<bool>? cancelled = null)
        {
            this.handlers = handlers;
            this.cancelled = cancelled;
        }

        public List<StepCall> Calls { get; } = [];

        public ExecutionPatternContext Context => new(Step, StepMany, cancelled);

        private ValueTask<PatternOutcome> Step(string cellId, JsonNode? input, string? iterationId = null) =>
            ValueTask.FromResult(Invoke(cellId, input, iterationId));

        private ValueTask<IReadOnlyList<PatternOutcome>> StepMany(IReadOnlyList<string> cellIds, JsonNode? input) =>
            ValueTask.FromResult<IReadOnlyList<PatternOutcome>>(
                cellIds.Select(cellId => Invoke(cellId, input, null)).ToArray());

        private PatternOutcome Invoke(string cellId, JsonNode? input, string? iterationId)
        {
            Calls.Add(new StepCall(cellId, input, iterationId));
            if (!handlers.TryGetValue(cellId, out var handler))
                throw new InvalidOperationException($"UNEXPECTED_STEP: '{cellId}'.");
            return handler(input, iterationId);
        }
    }
}
