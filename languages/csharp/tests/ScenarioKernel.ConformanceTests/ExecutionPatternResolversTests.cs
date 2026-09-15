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
            ]);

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
            ]);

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
            defaultDecisionId: "route:right");

        var result = await ExecutionPatternResolvers.ExecuteSelection(pattern, new JsonObject(), fake.Context);

        Assert.Equal("OTHER", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "route:right" }, result.Routes);
        Assert.Single(fake.Calls);
    }

    [Fact]
    public async Task Selection_refuses_an_unmatched_variant_without_a_declared_default()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => new PatternOutcome(new JsonObject(), "OTHER")
        });
        var pattern = Pattern(
            "selection",
            ["cell:route"],
            decisions: [Decision("cell:admit", ["ADMIT"])]);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await ExecutionPatternResolvers.ExecuteSelection(pattern, new JsonObject(), fake.Context));

        Assert.Contains("SELECTION_BRANCH_UNMATCHED", error.Message);
    }

    [Fact]
    public async Task Selection_carries_the_decision_field_as_a_route_when_it_is_not_a_participant()
    {
        var routed = new PatternOutcome(new JsonObject { ["request"] = "x" }, "ADMIT");
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:route"] = (_, _) => routed
        });
        var pattern = Pattern(
            "selection",
            ["cell:route"],
            decisions: [Decision("selectsVariant", ["ADMIT"])]);

        var result = await ExecutionPatternResolvers.ExecuteSelection(pattern, new JsonObject(), fake.Context);

        Assert.Equal("ADMIT", result.Variant);
        Assert.Equal("completed", result.Disposition);
        Assert.Equal(new[] { "selectsVariant" }, result.Routes);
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
            decisions: [Decision("cell:admit", ["ADMIT"])]);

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
            join: new ExecutionPatternJoin("all-required", ["b", "a"], "cell:join"));

        var result = await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal(new[] { "cell:leg-b", "cell:leg-a", "cell:join" }, fake.Calls.Select(call => call.CellId));
        Assert.Equal("{\"a\":1,\"b\":2}", fake.Calls[2].Input!.ToJsonString());
        Assert.Equal("{\"joined\":{\"a\":1,\"b\":2}}", result.Value!.ToJsonString());
    }

    [Fact]
    public async Task Join_excludes_the_join_cell_from_its_legs()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:leg"] = (_, _) => new PatternOutcome(JsonValue.Create(7)),
            ["cell:join"] = (value, _) => new PatternOutcome(value?.DeepClone())
        });
        var pattern = Pattern(
            "join",
            ["cell:leg", "cell:join"],
            join: new ExecutionPatternJoin("all-required", ["value"], "cell:join"));

        var result = await ExecutionPatternResolvers.ExecuteJoin(pattern, JsonValue.Create("input"), fake.Context);

        Assert.Equal("{\"value\":7}", result.Value!.ToJsonString());
        Assert.Equal(new[] { "cell:leg", "cell:join" }, fake.Calls.Select(call => call.CellId));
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
            join: new ExecutionPatternJoin("first-admitted", ["first", "second"], "cell:join"));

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
            join: new ExecutionPatternJoin("first-admitted", ["first", "second"], "cell:join"));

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
            join: new ExecutionPatternJoin("all-required", ["a", "b"], "cell:join"));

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
            join: new ExecutionPatternJoin("all-required", ["a"], "cell:join"));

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
            recurrence: new ExecutionPatternRecurrence(["CONTINUE"], "STOP", 3, "immediate"));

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
            recurrence: new ExecutionPatternRecurrence(["RETRY", "REGENERATE"], "STOP", 5, "immediate"));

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
            recurrence: new ExecutionPatternRecurrence(["CONTINUE"], "STOP", 3, "immediate"));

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
            recurrence: new ExecutionPatternRecurrence(["CONTINUE"], "STOP", 3, "immediate"));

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
            recurrence: new ExecutionPatternRecurrence(["CONTINUE"], "STOP", 3, "route-cancelled"));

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
            recurrence: new ExecutionPatternRecurrence(["CONTINUE"], "STOP", 3, "complete-current"));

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
    public async Task For_each_folds_the_declared_collection_with_its_fold_index_per_element()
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
            forEach: new ExecutionPatternForEach("/nested/cases", "case.v1", 4, "cell:body"));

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
    public async Task For_each_steps_the_declared_body_cell_instead_of_the_first_participant()
    {
        var fake = new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>
        {
            ["cell:body"] = (element, _) => new PatternOutcome(JsonValue.Create(element!.GetValue<int>() * 2))
        });
        var pattern = Pattern(
            "for-each",
            ["cell:each"],
            forEach: new ExecutionPatternForEach("/cases", "case.v1", 2, "cell:body"));

        var result = await ExecutionPatternResolvers.ExecuteForEach(pattern, new JsonObject
        {
            ["cases"] = new JsonArray(1, 2)
        }, fake.Context);

        Assert.Equal("[2,4]", result.Value!.ToJsonString());
        Assert.Equal(new[] { "cell:body", "cell:body" }, fake.Calls.Select(call => call.CellId));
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
            forEach: new ExecutionPatternForEach("/a~1b/cases", "case.v1", 2, "cell:body"));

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
        var pattern = Pattern(
            "for-each",
            ["cell:body"],
            forEach: new ExecutionPatternForEach("/cases", "case.v1", 4, "cell:body"));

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
        var pattern = Pattern(
            "for-each",
            ["cell:body"],
            forEach: new ExecutionPatternForEach("/cases", "case.v1", 2, "cell:body"));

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

    [Fact]
    public async Task Broadcast_join_and_failure_resolvers_compose_over_one_topology_graph()
    {
        var executions = new List<string>();
        PatternOutcome Step(string cellId, JsonNode? input)
        {
            executions.Add(cellId);
            return cellId switch
            {
                "cell:left" => new PatternOutcome(JsonValue.Create(1), "SUCCESS"),
                "cell:right" => new PatternOutcome(JsonValue.Create(2), "SUCCESS"),
                "cell:merge" => new PatternOutcome(
                    new JsonObject { ["merged"] = input?.DeepClone() },
                    "FAILURE",
                    "failed",
                    ["route:merge-failed"]),
                _ => throw new InvalidOperationException($"UNEXPECTED_STEP: '{cellId}'.")
            };
        }

        var broadcast = Pattern("broadcast", ["cell:left", "cell:right"]);
        var broadcastContext = new ExecutionPatternContext(
            (cellId, input, _) => ValueTask.FromResult(Step(cellId, input)),
            null,
            null);
        var broadcastOutcome = await ExecutionPatternResolvers.ExecuteBroadcast(
            broadcast,
            JsonValue.Create("seed"),
            broadcastContext);

        Assert.Equal(new[] { "cell:left", "cell:right" }, executions);
        Assert.Equal("[1,2]", broadcastOutcome.Value!.ToJsonString());

        var join = Pattern(
            "join",
            ["cell:left", "cell:right"],
            join: new ExecutionPatternJoin("all-required", ["left", "right"], "cell:merge"));
        var buffered = new Queue<PatternOutcome>(broadcastOutcome.Value!.AsArray()
            .Select(item => new PatternOutcome(item?.DeepClone())));
        var joinContext = new ExecutionPatternContext(
            (cellId, input, _) => string.Equals(cellId, "cell:merge", StringComparison.Ordinal)
                ? ValueTask.FromResult(Step(cellId, input))
                : ValueTask.FromResult(buffered.Dequeue()),
            null,
            null);
        var joinOutcome = await ExecutionPatternResolvers.ExecuteJoin(
            join,
            JsonValue.Create("seed"),
            joinContext);

        Assert.Equal(new[] { "cell:left", "cell:right", "cell:merge" }, executions);
        Assert.Equal("failed", joinOutcome.Disposition);
        Assert.Equal("FAILURE", joinOutcome.Variant);
        Assert.Equal("{\"merged\":{\"left\":1,\"right\":2}}", joinOutcome.Value!.ToJsonString());

        var failure = Pattern("failure", ["cell:merge"]);
        var resolved = new JsonObject
        {
            ["value"] = joinOutcome.Value?.DeepClone(),
            ["variant"] = joinOutcome.Variant,
            ["disposition"] = joinOutcome.Disposition,
            ["routes"] = new JsonArray("route:merge-failed")
        };
        var failureOutcome = await ExecutionPatternResolvers.ExecuteFailure(
            failure,
            resolved,
            new FakeContext(new Dictionary<string, Func<JsonNode?, string?, PatternOutcome>>()).Context);

        Assert.Equal("failed", failureOutcome.Disposition);
        Assert.Equal("FAILURE", failureOutcome.Variant);
        Assert.Equal(new[] { "route:merge-failed" }, failureOutcome.Routes);
        Assert.Equal(1, failureOutcome.Value!["merged"]!["left"]!.GetValue<int>());
    }

    private static ExecutionPattern Pattern(
        string patternType,
        string[] participants,
        ExecutionPatternDecision[]? decisions = null,
        string? defaultDecisionId = null,
        ExecutionPatternJoin? join = null,
        ExecutionPatternRecurrence? recurrence = null,
        ExecutionPatternDecomposition? decomposition = null,
        ExecutionPatternForEach? forEach = null,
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
            Selection: defaultDecisionId is null ? null : new ExecutionPatternSelection(defaultDecisionId),
            Join: join,
            Recurrence: recurrence,
            Decomposition: decomposition,
            ForEach: forEach);

    private static ExecutionPatternDecision Decision(
        string field,
        string[]? values = null,
        bool isDefault = false) =>
        new(field, values?.Select(value => (JsonNode?)value).ToArray(), isDefault ? true : null);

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
