using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Resident session reuse, exercised through a fake connect/data-access seam:
/// one connection for many envelopes; the ground authority and model-definition
/// digest are reused while the declared reuse generation is unchanged and
/// re-read when it changes; REVERT WITH COOKIE runs before rollback; a declared
/// statement that returns no cookie fails closed; a revert that fails ends the
/// session; an envelope whose pin fails fails alone.
/// </summary>
public sealed class DatabaseResidentSessionTests
{
    private const string ReuseStatement = "SELECT u4-resident-reuse-generation";

    private sealed class FakeResidentGround : IResidentSessionGround
    {
        private readonly JsonObject authority;

        public FakeResidentGround(JsonObject authority) => this.authority = authority;

        public int Connects { get; private set; }
        public int AuthorityReads { get; private set; }
        public int DefinitionsReads { get; private set; }
        public int Begins { get; private set; }
        public int Reverts { get; private set; }
        public int RollsBack { get; private set; }
        public int Impersonations { get; private set; }
        public List<string> Events { get; } = [];
        public JsonNode ReuseKey { get; set; } = "generation-1";
        public byte[]? Cookie { get; set; } = [1, 2, 3];
        public Exception? ConnectFailure { get; set; }
        public Exception? PinFailure { get; set; }
        public Exception? RevertFailure { get; set; }

        public Task ConnectAsync(CancellationToken cancellationToken)
        {
            Connects++;
            Events.Add("connect");
            return ConnectFailure is null ? Task.CompletedTask : Task.FromException(ConnectFailure);
        }

        public Task<ResidentPinnedEnvelope> BeginEnvelopeAsync(CancellationToken cancellationToken)
        {
            Begins++;
            Events.Add("begin");
            if (PinFailure is { } pinFailure)
            {
                // The ground rolls back its own transaction when the pin fails.
                PinFailure = null;
                Events.Add("rollback");
                return Task.FromException<ResidentPinnedEnvelope>(pinFailure);
            }
            return Task.FromResult(new ResidentPinnedEnvelope
            {
                Pinned = new JsonObject
                {
                    ["estate_model_pk"] = 1L,
                    ["snapshot_id"] = "sha256:" + new string('0', 64),
                    ["projection_id"] = "sha256:" + new string('0', 64)
                },
                QuerySession = new ReadQuerySession(null!, null!, new JsonObject(), 1000)
            });
        }

        public Task<JsonObject> ReadGroundAuthorityAsync(ResidentPinnedEnvelope envelope, CancellationToken cancellationToken)
        {
            AuthorityReads++;
            Events.Add("authority");
            return Task.FromResult((JsonObject)authority.DeepClone());
        }

        public Task<JsonNode?> QueryAsync(
            ResidentPinnedEnvelope envelope, string statement, JsonNode? input, JsonObject? options,
            CancellationToken cancellationToken)
        {
            if (statement != ReuseStatement)
                throw new InvalidOperationException("FAKE_READ_NOT_DECLARED:" + statement);
            Events.Add("reuse");
            return Task.FromResult<JsonNode?>(new JsonObject
            {
                ["recordsets"] = new JsonArray(new JsonArray(new JsonObject
                {
                    ["reuse_key"] = ReuseKey.DeepClone()
                }))
            });
        }

        public Task<JsonArray> ReadModelDefinitionsAsync(
            ResidentPinnedEnvelope envelope, string statement, CancellationToken cancellationToken)
        {
            DefinitionsReads++;
            Events.Add("definitions");
            return Task.FromResult(new JsonArray(new JsonObject
            {
                ["object_name"] = "analysis.v_selected_semantic_definition",
                ["type"] = "V",
                ["definition"] = "SELECT 1"
            }));
        }

        public Task<byte[]?> ImpersonateAsync(
            ResidentPinnedEnvelope envelope, string statement, CancellationToken cancellationToken)
        {
            Impersonations++;
            Events.Add("impersonate");
            return Task.FromResult(Cookie);
        }

        public Task RevertAsync(
            ResidentPinnedEnvelope envelope, byte[] cookie, CancellationToken cancellationToken)
        {
            Reverts++;
            Events.Add("revert");
            Assert.Equal(Cookie, cookie);
            return RevertFailure is null ? Task.CompletedTask : Task.FromException(RevertFailure);
        }

        public Task EndEnvelopeAsync(ResidentPinnedEnvelope envelope, CancellationToken cancellationToken)
        {
            RollsBack++;
            Events.Add("rollback");
            return Task.CompletedTask;
        }

        public ValueTask DisposeAsync()
        {
            Events.Add("dispose");
            return ValueTask.CompletedTask;
        }
    }

    private static JsonObject Authority() => new()
    {
        ["reads"] = new JsonArray(new JsonObject
        {
            ["readId"] = "reuse-generation",
            ["sourceKind"] = "tsql",
            ["statement"] = ReuseStatement
        }),
        ["sessionPolicy"] = new JsonObject
        {
            ["modelDefinitions"] = new JsonObject
            {
                ["statement"] = "SELECT u4-model-definitions",
                ["purpose"] = "test"
            },
            ["impersonation"] = new JsonObject
            {
                ["statement"] = "SELECT u4-impersonation",
                ["purpose"] = "test"
            }
        }
    };

    [Fact]
    public async Task Second_envelope_reuses_the_connection_authority_and_definitions()
    {
        var ground = new FakeResidentGround(Authority());
        await using var session = new DatabaseResidentSession(ground, 1000, 600000);

        var first = await session.BeginEnvelopeAsync(CancellationToken.None);
        await first.CompleteAsync(CancellationToken.None);
        var second = await session.BeginEnvelopeAsync(CancellationToken.None);
        await second.CompleteAsync(CancellationToken.None);

        Assert.Equal(1, ground.Connects);
        Assert.Equal(2, ground.Begins);
        Assert.Equal(1, ground.AuthorityReads);
        Assert.Equal(1, ground.DefinitionsReads);
        Assert.False(first.Evidence.Reused);
        Assert.True(second.Evidence.Reused);
        Assert.Equal(1, first.Evidence.Connections);
        Assert.Equal(0, second.Evidence.Connections);
        Assert.Equal(1, first.Evidence.Pins);
        Assert.Equal(1, second.Evidence.Pins);
        Assert.Equal(1, first.Evidence.ReaderSwitches);
        Assert.True(first.Evidence.ToJson()["reused"]!.GetValue<bool>() == false);
        Assert.True(second.Evidence.ToJson()["reused"]!.GetValue<bool>());
        Assert.Equal(
            ["connect", "begin", "authority", "reuse", "definitions", "impersonate", "revert", "rollback",
             "begin", "reuse", "impersonate", "revert", "rollback"],
            ground.Events);
    }

    [Fact]
    public async Task Changed_reuse_generation_re_reads_the_authority_and_definitions()
    {
        var ground = new FakeResidentGround(Authority());
        await using var session = new DatabaseResidentSession(ground, 1000, 600000);

        var first = await session.BeginEnvelopeAsync(CancellationToken.None);
        await first.CompleteAsync(CancellationToken.None);
        ground.ReuseKey = "generation-2";
        var second = await session.BeginEnvelopeAsync(CancellationToken.None);
        await second.CompleteAsync(CancellationToken.None);

        Assert.Equal(1, ground.Connects);
        Assert.Equal(2, ground.AuthorityReads);
        Assert.Equal(2, ground.DefinitionsReads);
        Assert.False(second.Evidence.Reused);
    }

    [Fact]
    public async Task The_envelope_lifetime_spans_its_reuse_generation_read_and_ends_before_the_envelope_rolls_back()
    {
        // Declared-read port rule D18: the reuse-generation read that keys the
        // envelope is made within the envelope's lifetime, and the resident
        // loop ends that lifetime after the envelope's work, before its revert
        // and rollback.
        var ground = new FakeResidentGround(Authority());
        var executor = new ResidentEnvelopeExecutor((_, lease, _, _) =>
        {
            lease.DataAccess.Lifetime.Register(() =>
            {
                ground.Events.Add("release");
                return ValueTask.CompletedTask;
            });
            return Task.FromResult(new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject() });
        });

        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = new KernelBootConfiguration(RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
                new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"), 1000, 600000),
            Input = new StringReader(new JsonObject
            {
                ["deliveryType"] = DeliveryTransport.DeliveryType,
                ["operation"] = "capability compile",
                ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "compile", ["subject"] = "lifetime" }
            }.ToJsonString() + "\n"),
            Output = new StringWriter(),
            Error = new StringWriter(),
            TimeoutMs = 60000,
            Session = new DatabaseResidentSession(ground, 1000, 600000),
            Executor = executor
        });

        Assert.Equal(0, exit);
        Assert.Equal(
            ["connect", "begin", "authority", "reuse", "definitions", "impersonate", "release", "revert", "rollback"],
            ground.Events.Where(item => item != "dispose"));
    }

    [Fact]
    public async Task Revert_is_issued_before_rollback()
    {
        var ground = new FakeResidentGround(Authority());
        await using var session = new DatabaseResidentSession(ground, 1000, 600000);

        var lease = await session.BeginEnvelopeAsync(CancellationToken.None);
        await lease.CompleteAsync(CancellationToken.None);

        Assert.Equal(1, ground.Reverts);
        Assert.Equal(1, ground.RollsBack);
        Assert.Equal("revert", ground.Events[^2]);
        Assert.Equal("rollback", ground.Events[^1]);
    }

    [Fact]
    public async Task Missing_cookie_fails_closed_with_the_declared_code()
    {
        var ground = new FakeResidentGround(Authority()) { Cookie = null };
        await using var session = new DatabaseResidentSession(ground, 1000, 600000);

        var error = await Assert.ThrowsAsync<ResidentSessionFatal>(
            () => session.BeginEnvelopeAsync(CancellationToken.None));

        Assert.Equal("SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE", error.Code);
        Assert.Equal(4, error.ExitCode);
        Assert.Equal(1, ground.Impersonations);
        Assert.Equal(0, ground.Reverts);
        Assert.Equal(1, ground.RollsBack);
    }

    [Fact]
    public async Task A_failed_revert_is_fatal_and_the_envelope_still_rolls_back()
    {
        var ground = new FakeResidentGround(Authority());
        await using var session = new DatabaseResidentSession(ground, 1000, 600000);
        var lease = await session.BeginEnvelopeAsync(CancellationToken.None);
        ground.RevertFailure = new InvalidOperationException("Invalid data type is supplied in the 'Revert' statement.");

        var error = await Assert.ThrowsAsync<ResidentSessionFatal>(() => lease.CompleteAsync(CancellationToken.None));

        Assert.Equal("SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE", error.Code);
        Assert.Equal(4, error.ExitCode);
        Assert.Same(ground.RevertFailure, error.InnerException);
        Assert.Equal(["revert", "rollback"], ground.Events[^2..]);
    }

    [Fact]
    public async Task A_failed_pin_fails_its_envelope_alone_and_the_session_serves_the_next()
    {
        var ground = new FakeResidentGround(Authority())
        {
            PinFailure = new InvalidOperationException("LOCK_TIMEOUT: the model-write applock was not granted.")
        };
        await using var session = new DatabaseResidentSession(ground, 1000, 600000);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(
            () => session.BeginEnvelopeAsync(CancellationToken.None));
        var next = await session.BeginEnvelopeAsync(CancellationToken.None);
        await next.CompleteAsync(CancellationToken.None);

        Assert.IsNotType<ResidentSessionFatal>(error);
        Assert.Equal(1, ground.Connects);
        Assert.Equal(0, next.Evidence.Connections);
        Assert.Equal(1, ground.Impersonations);
        Assert.Equal(1, ground.Reverts);
        Assert.Equal(["connect", "begin", "rollback", "begin"], ground.Events[..4]);
    }

    [Fact]
    public async Task A_failed_connect_and_an_undeclared_session_policy_are_fatal()
    {
        var unreachable = new FakeResidentGround(Authority()) { ConnectFailure = new InvalidOperationException("DATABASE_UNREACHABLE") };
        await using var unreachableSession = new DatabaseResidentSession(unreachable, 1000, 600000);
        var connect = await Assert.ThrowsAsync<ResidentSessionFatal>(
            () => unreachableSession.BeginEnvelopeAsync(CancellationToken.None));

        var authority = Authority();
        authority.Remove("sessionPolicy");
        var undeclared = new FakeResidentGround(authority);
        await using var undeclaredSession = new DatabaseResidentSession(undeclared, 1000, 600000);
        var policy = await Assert.ThrowsAsync<ResidentSessionFatal>(
            () => undeclaredSession.BeginEnvelopeAsync(CancellationToken.None));

        Assert.Equal("DATABASE_UNREACHABLE", connect.Code);
        Assert.Equal("DATA_ACCESS_SESSION_POLICY_NOT_DECLARED", policy.Code);
        Assert.Equal(0, undeclared.Impersonations);
        Assert.Equal(1, undeclared.RollsBack);
    }

    [Fact]
    public void One_shot_evidence_json_keeps_its_shape_without_a_reuse_indication()
    {
        var record = new ReadSessionEvidence().ToJson();
        Assert.False(record.ContainsKey("reused"));
    }
}
