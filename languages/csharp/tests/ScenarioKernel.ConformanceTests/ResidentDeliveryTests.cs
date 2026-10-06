using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The resident transport framing: one compact result line per envelope, in
/// order; blank lines ignored; EOF exits 0; a protocol rejection exits 2; a
/// per-envelope timeout exits 4. The carrier path is the existing compile
/// harness, so the loop is exercised against real carrier output without a
/// database.
/// </summary>
public sealed class ResidentDeliveryTests
{
    private sealed class StubResidentSession : IResidentSession
    {
        private readonly ResidentEnvelopeLease lease;

        public StubResidentSession(ResidentEnvelopeLease lease) => this.lease = lease;

        public int Begins { get; private set; }
        public bool Disposed { get; private set; }

        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken)
        {
            Begins++;
            return Task.FromResult(lease);
        }

        public ValueTask DisposeAsync()
        {
            Disposed = true;
            return ValueTask.CompletedTask;
        }
    }

    private static KernelBootConfiguration BootConfiguration() => new(
        RepositoryPaths.RepositoryRoot,
        "DB_CONNECTION_STRING",
        new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"),
        1000,
        600000);

    private static async Task<(StubResidentSession Session, JsonObject Vocabulary)> CompileSessionAsync()
    {
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
            "graph-compilation.sources.json")))!;
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());
        var lease = new ResidentEnvelopeLease
        {
            Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
            Evidence = new ReadSessionEvidence(),
            DataAccess = dataAccess,
            SetupMs = 0,
            CompleteAsync = _ => Task.CompletedTask
        };
        return (new StubResidentSession(lease), DeclaredCompileHarness.CompileVocabulary());
    }

    private static string Envelope(string subject) => new JsonObject
    {
        ["deliveryType"] = "sfx-command-delivery.v1",
        ["operation"] = "capability compile",
        ["request"] = new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "compile",
            ["subject"] = subject
        }
    }.ToJsonString(new JsonSerializerOptions { WriteIndented = false });

    private static ResidentDeliveryRequest Request(
        TextReader input,
        TextWriter output,
        StubResidentSession session,
        JsonObject vocabulary,
        int timeoutMs = 60000,
        ResidentEnvelopeExecutor? executor = null) => new()
        {
            BootConfiguration = BootConfiguration(),
            Input = input,
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = timeoutMs,
            Session = session,
            CommandOperations = vocabulary,
            Executor = executor,
            OutputContext = new JsonObject
            {
                ["json"] = false,
                ["envelope"] = true,
                ["developerEvidence"] = true,
                ["displayExplicit"] = false,
                ["compactOutput"] = true
            }
        };

    [Fact]
    public async Task Two_envelopes_produce_two_ordered_compact_lines()
    {
        var (session, vocabulary) = await CompileSessionAsync();
        var output = new StringWriter();
        var input = new StringReader(Envelope("resident-a") + "\n" + Envelope("resident-b") + "\n");

        var exit = await ResidentDelivery.RunAsync(Request(input, output, session, vocabulary));

        Assert.Equal(0, exit);
        var lines = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(2, lines.Length);
        Assert.Contains("\"disposition\":\"terminated\"", lines[0]);
        Assert.Contains("\"capabilityId\":\"resident-a\"", lines[0]);
        Assert.Contains("\"capabilityId\":\"resident-b\"", lines[1]);
        using var first = JsonDocument.Parse(lines[0]);
        using var second = JsonDocument.Parse(lines[1]);
        Assert.Equal(2, session.Begins);
        Assert.True(session.Disposed);
    }

    [Fact]
    public async Task Blank_lines_and_a_first_line_bom_are_skipped()
    {
        var (session, vocabulary) = await CompileSessionAsync();
        var output = new StringWriter();
        var input = new StringReader(
            "\uFEFF\n   \n\t\n" + Envelope("resident-a") + "\r\n\r\n" + Envelope("resident-b") + "\n");

        var exit = await ResidentDelivery.RunAsync(Request(input, output, session, vocabulary));

        Assert.Equal(0, exit);
        var lines = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(2, lines.Length);
        Assert.Contains("\"capabilityId\":\"resident-a\"", lines[0]);
        Assert.Contains("\"capabilityId\":\"resident-b\"", lines[1]);
    }

    [Fact]
    public async Task Protocol_rejection_writes_the_failure_and_exits_two()
    {
        var (session, vocabulary) = await CompileSessionAsync();
        var output = new StringWriter();

        var exit = await ResidentDelivery.RunAsync(
            Request(new StringReader("{ not json }\n"), output, session, vocabulary));

        Assert.Equal(2, exit);
        Assert.Contains("\"disposition\":\"failed\"", output.ToString());
        Assert.Contains("\"errorCode\":\"DELIVERY_PROTOCOL_REJECTED\"", output.ToString());
        Assert.Equal(0, session.Begins);
    }

    [Fact]
    public async Task Eof_exits_zero_with_no_output()
    {
        var (session, vocabulary) = await CompileSessionAsync();
        var output = new StringWriter();

        var exit = await ResidentDelivery.RunAsync(
            Request(new StringReader(string.Empty), output, session, vocabulary));

        Assert.Equal(0, exit);
        Assert.Equal(string.Empty, output.ToString());
        Assert.Equal(0, session.Begins);
    }

    [Fact]
    public async Task Per_envelope_timeout_writes_the_failure_and_exits_four()
    {
        var (session, vocabulary) = await CompileSessionAsync();
        var output = new StringWriter();
        var executor = new ResidentEnvelopeExecutor(async (_, _, cancellationToken) =>
        {
            await Task.Delay(TimeSpan.FromSeconds(30), cancellationToken);
            return new JsonObject();
        });

        var exit = await ResidentDelivery.RunAsync(
            Request(new StringReader(Envelope("resident-a") + "\n"), output, session, vocabulary,
                timeoutMs: 150, executor: executor));

        Assert.Equal(4, exit);
        Assert.Contains("\"disposition\":\"failed\"", output.ToString());
        Assert.Contains("\"errorCode\":\"DELIVERY_TIMEOUT\"", output.ToString());
        Assert.True(session.Disposed);
    }

    [Fact]
    public async Task An_oversized_line_writes_input_too_large_and_exits_two()
    {
        var (session, vocabulary) = await CompileSessionAsync();
        var output = new StringWriter();
        var oversized = new string('x', ResidentDelivery.MaximumEnvelopeLineBytes + 1);

        var exit = await ResidentDelivery.RunAsync(
            Request(new StringReader(oversized), output, session, vocabulary));

        Assert.Equal(2, exit);
        Assert.Contains("\"errorCode\":\"INPUT_TOO_LARGE\"", output.ToString());
        Assert.Equal(0, session.Begins);
    }
}
