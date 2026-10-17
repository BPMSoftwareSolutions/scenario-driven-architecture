using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Declared execute-grant provisioning on the governed declared-change runner:
/// the change document's grantExecuteOn is admitted only through the kind's
/// declared grantExecuteTo; after the installer succeeds each target is proven
/// against sys.objects inside the change's transaction and the one fixed GRANT
/// shape runs; the receipt names what was granted. The stub session answers
/// only the fixed statements the executor issues, so ordering and refusals are
/// proven without a driver.
/// </summary>
public sealed class DeclaredChangeGrantTests
{
    private const string Target = "analysis.dungeon_dispatch_command";

    [Fact]
    public async Task Declared_grant_runs_after_the_installer_before_guard_restore_and_names_the_receipt()
    {
        using var plan = await DeclaredChange.PrepareAsync(Authority(), Change(Target));
        Assert.Equal([Target], plan.GrantTargets);
        Assert.Equal("sidefx_reader", plan.Grantee);
        var session = new StubDeclaredChangeSession();
        session.Targets[Target] = (42L, "P ", session.ObservedAt.AddMilliseconds(6));

        var result = await DeclaredChange.ExecuteAsync(plan, session, CancellationToken.None);

        Assert.Equal(1, result.GuardsRestored);
        AssertBefore(session, "observed-at", "installer");
        AssertBefore(session, "installer", "grant:observe:" + Target);
        AssertBefore(session, "grant:observe:" + Target, "grant");
        AssertBefore(session, "grant", "guard:enable");
        Assert.Equal(
            "GRANT EXECUTE ON OBJECT::[analysis].[dungeon_dispatch_command] TO [sidefx_reader];",
            session.Granted);
        Assert.False(session.GuardDisabled);

        var grant = Assert.IsType<JsonObject>(result.Grants![0]);
        Assert.Equal(Target, grant["object"]!.GetValue<string>());
        Assert.Equal(42L, grant["objectId"]!.GetValue<long>());
        Assert.Equal("P ", grant["type"]!.GetValue<string>());
        Assert.Equal("sidefx_reader", grant["grantee"]!.GetValue<string>());

        var receipt = DeclaredChangeRunner.Receipt(plan, Pinned(), "install", committed: true,
            new JsonObject { ["disposition"] = "ADMITTED" }, result);
        Assert.Equal(grant.ToJsonString(), receipt["grants"]![0]!.ToJsonString());
        Assert.Equal("COMMITTED", receipt["disposition"]!.GetValue<string>());
        Assert.Equal("declared-change-receipt.v1", receipt["contractId"]!.GetValue<string>());
        Assert.Equal(1, receipt["guardsRestored"]!.GetValue<int>());
    }

    [Fact]
    public async Task The_rounding_tolerance_admits_a_modify_date_five_milliseconds_before_the_capture()
    {
        using var plan = await DeclaredChange.PrepareAsync(Authority(), Change(Target));
        var session = new StubDeclaredChangeSession();
        session.Targets[Target] = (11L, "P ", session.ObservedAt.AddMilliseconds(-5));

        var result = await DeclaredChange.ExecuteAsync(plan, session, CancellationToken.None);

        Assert.NotNull(result.Grants);
        Assert.Equal(11L, result.Grants![0]!["objectId"]!.GetValue<long>());
    }

    [Fact]
    public async Task A_grant_document_without_a_declared_grantee_refuses_at_prepare()
    {
        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredChange.PrepareAsync(Authority(withGrantee: false), Change(Target)));
        Assert.StartsWith("DECLARED_CHANGE_GRANT_NOT_GRANTED", refusal.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Malformed_grant_declarations_refuse_the_declared_codes()
    {
        foreach (var malformed in new JsonNode?[]
        {
            null,
            "analysis.dungeon_dispatch_command",
            new JsonObject(),
            new JsonArray(),
            new JsonArray("analysis"),
            new JsonArray("analysis."),
            new JsonArray(".dungeon_dispatch_command"),
            new JsonArray("a.b.c"),
            new JsonArray("analysis.dungeon-dispatch"),
            new JsonArray("analysis.dungeon_dispatch_command; DROP TABLE model.provider"),
            new JsonArray(7)
        })
        {
            var change = Change();
            change["grantExecuteOn"] = malformed?.DeepClone();
            var refusal = await Assert.ThrowsAsync<InvalidOperationException>(
                async () => await DeclaredChange.PrepareAsync(Authority(), change));
            Assert.StartsWith("DECLARED_CHANGE_GRANT_TARGET_INVALID", refusal.Message, StringComparison.Ordinal);
        }

        var malformedPrivileges = Authority();
        malformedPrivileges["changeAdmissions"]![0]!["privileges"]!["grantExecuteTo"] = 7;
        var privileges = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredChange.PrepareAsync(malformedPrivileges, Change(Target)));
        Assert.StartsWith("DECLARED_CHANGE_PRIVILEGES_REQUIRED", privileges.Message, StringComparison.Ordinal);
        foreach (var grantee in new JsonNode?[] { "", "sidefx reader", "sidefx_reader; --", null })
        {
            var mutated = Authority();
            mutated["changeAdmissions"]![0]!["privileges"]!["grantExecuteTo"] = grantee?.DeepClone();
            var refusal = await Assert.ThrowsAsync<InvalidOperationException>(
                async () => await DeclaredChange.PrepareAsync(mutated, Change()));
            Assert.StartsWith("DECLARED_CHANGE_PRIVILEGES_REQUIRED", refusal.Message, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task Missing_ambiguous_or_stale_grant_targets_refuse_and_the_grant_never_runs()
    {
        using var missingPlan = await DeclaredChange.PrepareAsync(Authority(), Change(Target));
        var missingSession = new StubDeclaredChangeSession();
        var missing = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredChange.ExecuteAsync(missingPlan, missingSession, CancellationToken.None));
        Assert.Equal("DECLARED_CHANGE_GRANT_TARGET_MISSING:" + Target + ":missing", missing.Message);
        Assert.DoesNotContain("grant", missingSession.Events);
        Assert.False(missingSession.GuardDisabled);

        using var ambiguousPlan = await DeclaredChange.PrepareAsync(Authority(), Change(Target));
        var ambiguousSession = new StubDeclaredChangeSession();
        ambiguousSession.Targets[Target] = (7L, "P ", ambiguousSession.ObservedAt.AddMilliseconds(1));
        ambiguousSession.AmbiguousTargets.Add(Target);
        var ambiguous = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredChange.ExecuteAsync(ambiguousPlan, ambiguousSession, CancellationToken.None));
        Assert.Equal("DECLARED_CHANGE_GRANT_TARGET_MISSING:" + Target + ":ambiguous", ambiguous.Message);
        Assert.DoesNotContain("grant", ambiguousSession.Events);
        Assert.False(ambiguousSession.GuardDisabled);

        using var stalePlan = await DeclaredChange.PrepareAsync(Authority(), Change(Target));
        var staleSession = new StubDeclaredChangeSession();
        staleSession.Targets[Target] = (7L, "P ", staleSession.ObservedAt.AddMilliseconds(-25));
        var stale = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredChange.ExecuteAsync(stalePlan, staleSession, CancellationToken.None));
        Assert.Equal("DECLARED_CHANGE_GRANT_TARGET_MISSING:" + Target + ":stale", stale.Message);
        Assert.DoesNotContain("grant", staleSession.Events);
        Assert.False(staleSession.GuardDisabled);

        using var noClockPlan = await DeclaredChange.PrepareAsync(Authority(), Change(Target));
        var noClockSession = new StubDeclaredChangeSession { ClockInvalid = true };
        noClockSession.Targets[Target] = (7L, "P ", noClockSession.ObservedAt.AddMilliseconds(1));
        var noClock = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredChange.ExecuteAsync(noClockPlan, noClockSession, CancellationToken.None));
        Assert.Equal("DECLARED_CHANGE_GRANT_TARGET_MISSING:" + Target + ":stale", noClock.Message);
        Assert.DoesNotContain("grant", noClockSession.Events);
    }

    [Fact]
    public async Task A_failing_grant_follows_the_failure_path_guards_restored_no_receipt()
    {
        using var plan = await DeclaredChange.PrepareAsync(Authority(), Change(Target));
        var session = new StubDeclaredChangeSession { GrantFails = true };
        session.Targets[Target] = (7L, "P ", session.ObservedAt.AddMilliseconds(1));

        var failure = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredChange.ExecuteAsync(plan, session, CancellationToken.None));

        Assert.Equal("grant exploded", failure.Message);
        Assert.False(session.GuardDisabled);
        Assert.Equal(["guard:enable", "guard:observe"], session.Events.TakeLast(2));
    }

    [Fact]
    public async Task A_change_without_a_grant_declaration_keeps_the_existing_execution()
    {
        using var plan = await DeclaredChange.PrepareAsync(Authority(), Change());
        Assert.Empty(plan.GrantTargets);
        var session = new StubDeclaredChangeSession();

        var result = await DeclaredChange.ExecuteAsync(plan, session, CancellationToken.None);

        Assert.Null(result.Grants);
        Assert.Equal(
            ["guard:observe", "guard:disable", "installer", "guard:observe", "guard:enable", "guard:observe"],
            session.Events);
        Assert.DoesNotContain(session.Statements, statement => statement.Contains("SYSDATETIME", StringComparison.Ordinal));
        Assert.DoesNotContain(session.Statements, statement => statement.Contains("GRANT EXECUTE", StringComparison.Ordinal));
        Assert.DoesNotContain(session.Statements, statement => statement.Contains("sys.objects o", StringComparison.Ordinal));
        var receipt = DeclaredChangeRunner.Receipt(plan, Pinned(), "preflight", committed: false,
            new JsonObject { ["disposition"] = "ADMITTED" }, result);
        Assert.False(receipt.ContainsKey("grants"));
        Assert.Equal("ROLLED_BACK", receipt["disposition"]!.GetValue<string>());
    }

    [Fact]
    public void The_envelope_refuses_a_malformed_grant_member_before_any_connection()
    {
        var change = Change();
        change["grantExecuteOn"] = new JsonArray("not-a-qualified-name");
        var refusal = Assert.Throws<InvalidOperationException>(() => DeclaredChange.ValidateEnvelope(change));
        Assert.StartsWith("DECLARED_CHANGE_GRANT_TARGET_INVALID", refusal.Message, StringComparison.Ordinal);
        DeclaredChange.ValidateEnvelope(Change(Target));
    }

    private static void AssertBefore(StubDeclaredChangeSession session, string first, string second)
    {
        var left = session.Events.IndexOf(first);
        var right = session.Events.IndexOf(second);
        Assert.True(left >= 0, "expected '" + first + "' in [" + string.Join(", ", session.Events) + "]");
        Assert.True(right >= 0, "expected '" + second + "' in [" + string.Join(", ", session.Events) + "]");
        Assert.True(left < right,
            "expected '" + first + "' before '" + second + "' in [" + string.Join(", ", session.Events) + "]");
    }

    private static JsonObject Pinned() => new() { ["estate_model_pk"] = 7L };

    private static JsonObject Change(params string[] grantExecuteOn)
    {
        var change = new JsonObject
        {
            ["contractId"] = "declared-change.v1",
            ["changeKind"] = "provider-binding",
            ["payload"] = new JsonObject
            {
                ["contractId"] = "provider-binding-change.v1",
                ["providerId"] = "fixture/provider",
                ["capabilityId"] = "fixture-capability",
                ["route"] = new JsonObject { ["resolvedDisposition"] = "RESOLVED" },
                ["preflight"] = new JsonObject
                {
                    ["input"] = new JsonObject { ["value"] = "O'Brien'; COMMIT; --" },
                    ["expected"] = new JsonObject { ["disposition"] = "RESOLVED" }
                }
            }
        };
        if (grantExecuteOn.Length > 0)
            change["grantExecuteOn"] = new JsonArray(grantExecuteOn.Select(target => (JsonNode)target).ToArray());
        return change;
    }

    private static JsonObject Authority(bool withGrantee = true)
    {
        var privileges = new JsonObject
        {
            ["executeProcedure"] = new JsonObject
            {
                ["sourceKind"] = "tsql",
                ["name"] = "model.install_provider_binding_change"
            },
            ["suspendGuardSets"] = new JsonArray("model-write-guards")
        };
        if (withGrantee) privileges["grantExecuteTo"] = "sidefx_reader";
        return new JsonObject
        {
            ["reads"] = new JsonArray(new JsonObject
            {
                ["readId"] = "provider-admission",
                ["sourceKind"] = "tsql",
                ["classification"] = "observation",
                ["statement"] = "SELECT 1"
            }),
            ["guardSuspensions"] = new JsonArray(new JsonObject
            {
                ["guardSetId"] = "model-write-guards",
                ["guards"] = new JsonArray(new JsonObject
                {
                    ["schema"] = "model",
                    ["table"] = "provider",
                    ["trigger"] = "guard_provider"
                }),
                ["description"] = "fixture"
            }),
            ["changeContracts"] = new JsonObject
            {
                ["provider-binding-change.v1"] = new JsonObject
                {
                    ["type"] = "object",
                    ["required"] = new JsonArray("contractId", "providerId", "capabilityId", "preflight"),
                    ["additionalProperties"] = true,
                    ["properties"] = new JsonObject
                    {
                        ["contractId"] = new JsonObject { ["const"] = "provider-binding-change.v1" },
                        ["providerId"] = new JsonObject { ["type"] = "string", ["minLength"] = 1 },
                        ["capabilityId"] = new JsonObject { ["type"] = "string", ["minLength"] = 1 },
                        ["preflight"] = new JsonObject { ["type"] = "object" }
                    }
                },
                ["provider-binding-admission.v1"] = new JsonObject
                {
                    ["type"] = "object",
                    ["required"] = new JsonArray("providerId", "capabilityId"),
                    ["additionalProperties"] = true
                },
                ["provider-change-installed.v1"] = new JsonObject
                {
                    ["type"] = "array",
                    ["items"] = new JsonObject
                    {
                        ["type"] = "array",
                        ["items"] = new JsonObject
                        {
                            ["type"] = "object",
                            ["required"] = new JsonArray("disposition"),
                            ["properties"] = new JsonObject
                            {
                                ["disposition"] = new JsonObject { ["const"] = "INSTALLED" }
                            }
                        }
                    }
                },
                ["provider-binding-admission-result.v1"] = new JsonObject
                {
                    ["type"] = "array",
                    ["items"] = new JsonObject
                    {
                        ["type"] = "array",
                        ["items"] = new JsonObject
                        {
                            ["type"] = "object",
                            ["required"] = new JsonArray("disposition"),
                            ["properties"] = new JsonObject
                            {
                                ["disposition"] = new JsonObject { ["const"] = "ADMITTED" }
                            }
                        }
                    }
                }
            },
            ["changeOperations"] = new JsonArray(new JsonObject
            {
                ["changeId"] = "install-provider-binding-change",
                ["sourceKind"] = "tsql",
                ["classification"] = "effect",
                ["operation"] = new JsonObject
                {
                    ["kind"] = "procedure",
                    ["name"] = "model.install_provider_binding_change"
                },
                ["parameters"] = new JsonArray(new JsonObject
                {
                    ["name"] = "document",
                    ["contract"] = "provider-binding-change.v1",
                    ["binding"] = "parameter",
                    ["encoding"] = "json"
                }),
                ["resultContract"] = "provider-change-installed.v1",
                ["scope"] = new JsonObject { ["transaction"] = "required", ["isolation"] = "serializable" },
                ["preconditions"] = new JsonArray(new JsonObject
                {
                    ["declaredGuardSuspension"] = "model-write-guards",
                    ["restoreRequired"] = true
                })
            }),
            ["changeKinds"] = new JsonArray(new JsonObject
            {
                ["changeKind"] = "provider-binding",
                ["payloadContract"] = "provider-binding-change.v1",
                ["admissionId"] = "provider-binding-admission",
                ["install"] = new JsonObject
                {
                    ["changeId"] = "install-provider-binding-change",
                    ["parameterName"] = "document"
                },
                ["verification"] = new JsonObject
                {
                    ["kind"] = "capability-invocation",
                    ["capabilityPath"] = "capabilityId",
                    ["inputPath"] = "preflight.input",
                    ["expectedPath"] = "preflight.expected",
                    ["dispositionPath"] = "route.resolvedDisposition"
                }
            }),
            ["changeAdmissions"] = new JsonArray(new JsonObject
            {
                ["admissionId"] = "provider-binding-admission",
                ["lifecycle"] = "ADMITTED",
                ["changeKind"] = "provider-binding",
                ["payloadContract"] = "provider-binding-change.v1",
                ["payloadAdmissionContract"] = "provider-binding-admission.v1",
                ["changeId"] = "install-provider-binding-change",
                ["parameterName"] = "document",
                ["readId"] = "provider-admission",
                ["resultContract"] = "provider-binding-admission-result.v1",
                ["privileges"] = privileges
            })
        };
    }

    /// <summary>
    /// The native executor's fixed statements, answered without a driver: the
    /// fake session serves only the statement shapes the executor issues, so an
    /// unexpected statement or ordering fails the test.
    /// </summary>
    private sealed class StubDeclaredChangeSession : IDeclaredChangeSession
    {
        public List<string> Events { get; } = [];
        public List<string> Statements { get; } = [];
        public Dictionary<string, (long ObjectId, string Type, DateTime ModifyDate)> Targets { get; } =
            new(StringComparer.Ordinal);
        public HashSet<string> AmbiguousTargets { get; } = new(StringComparer.Ordinal);
        public DateTime ObservedAt { get; } = new(2026, 10, 16, 12, 0, 0, DateTimeKind.Unspecified);
        public bool ClockInvalid { get; init; }
        public bool GrantFails { get; init; }
        public bool GuardDisabled { get; private set; }
        public int? ReturnCode { get; set; } = 0;
        public JsonArray Recordsets { get; } =
            new(new JsonArray(new JsonObject { ["disposition"] = "INSTALLED" }));
        public string? Granted { get; private set; }

        public Task<IReadOnlyList<object?[]>> QueryAsync(
            string statement, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken)
        {
            Statements.Add(statement);
            if (statement.StartsWith("SELECT @@TRANCOUNT", StringComparison.Ordinal))
                return Row(1L, 1, 4);
            if (statement.StartsWith("SELECT SYSDATETIME()", StringComparison.Ordinal))
            {
                Events.Add("observed-at");
                return ClockInvalid ? Row("not-a-date") : Row(ObservedAt);
            }
            if (statement.StartsWith("SELECT t.object_id", StringComparison.Ordinal))
            {
                Events.Add("guard:observe");
                return Row(10L, 20L, GuardDisabled, "AAA");
            }
            if (statement.StartsWith("SELECT o.object_id", StringComparison.Ordinal))
            {
                var key = Binding(bindings, "@grantSchema") + "." + Binding(bindings, "@grantName");
                Events.Add("grant:observe:" + key);
                if (!Targets.TryGetValue(key, out var target))
                    return Task.FromResult<IReadOnlyList<object?[]>>(new List<object?[]>());
                var row = new object?[] { target.ObjectId, target.Type, target.ModifyDate };
                return Task.FromResult<IReadOnlyList<object?[]>>(
                    AmbiguousTargets.Contains(key) ? new[] { row, row } : new[] { row });
            }
            throw new InvalidOperationException("STUB_STATEMENT_UNEXPECTED:" + statement);
        }

        public Task ExecuteAsync(
            string statement, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken)
        {
            Statements.Add(statement);
            if (statement.StartsWith("DISABLE TRIGGER", StringComparison.Ordinal))
            {
                Events.Add("guard:disable");
                GuardDisabled = true;
            }
            else if (statement.StartsWith("ENABLE TRIGGER", StringComparison.Ordinal))
            {
                Events.Add("guard:enable");
                GuardDisabled = false;
            }
            else if (statement.StartsWith("GRANT EXECUTE ON OBJECT::", StringComparison.Ordinal))
            {
                Events.Add("grant");
                if (GrantFails) throw new InvalidOperationException("grant exploded");
                Granted = statement;
            }
            else
            {
                throw new InvalidOperationException("STUB_STATEMENT_UNEXPECTED:" + statement);
            }
            return Task.CompletedTask;
        }

        public Task<DeclaredChangeInstallerResult> ExecuteInstallerAsync(
            string procedureName, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken)
        {
            Events.Add("installer");
            return Task.FromResult(new DeclaredChangeInstallerResult(ReturnCode, Recordsets));
        }

        private static string Binding(IReadOnlyList<DeclaredChangeBinding> bindings, string name) =>
            bindings.Single(binding => binding.Name == name).Value as string ?? string.Empty;

        private static Task<IReadOnlyList<object?[]>> Row(params object?[] values) =>
            Task.FromResult<IReadOnlyList<object?[]>>(new[] { values });
    }
}
