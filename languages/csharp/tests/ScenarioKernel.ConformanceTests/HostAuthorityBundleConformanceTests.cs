using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// A host's own authority as a pinned bundle (ADR-0020): a recorded bundle
/// serves the same delivery with no estate envelope begun, names itself and
/// every document it used, refuses a read it does not hold, leaves deliveries
/// it does not serve on the estate, and refuses admission with a named code.
/// The carrier path is the compile harness, so no database is reached.
/// </summary>
public sealed class HostAuthorityBundleConformanceTests
{
    private sealed class CountingSession(ResidentEnvelopeLease lease) : IResidentSession
    {
        public int Begins { get; private set; }

        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken)
        {
            Begins++;
            return Task.FromResult(lease);
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static async Task<CountingSession> CompileSessionAsync()
    {
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
            "graph-compilation.sources.json")))!;
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());
        return new CountingSession(new ResidentEnvelopeLease
        {
            Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
            Evidence = new ReadSessionEvidence(),
            DataAccess = dataAccess,
            SetupMs = 0,
            CompleteAsync = _ => Task.CompletedTask
        });
    }

    private static string Envelope(string subject) => new JsonObject
    {
        ["deliveryType"] = "sfx-command-delivery.v1",
        ["operation"] = "capability compile",
        ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "compile", ["subject"] = subject }
    }.ToJsonString(new JsonSerializerOptions { WriteIndented = false });

    private static async Task<(int Exit, string[] Lines, string Error)> DeliverAsync(
        CountingSession session, string input, HostAuthorityBundle? bundle = null, HostAuthorityRecorder? recorder = null)
    {
        var output = new StringWriter();
        var error = new StringWriter();
        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = new KernelBootConfiguration(
                RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
                new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"),
                1000, 600000),
            Input = new StringReader(input),
            Output = output,
            Error = error,
            TimeoutMs = 60000,
            Session = session,
            CommandOperations = DeclaredCompileHarness.CompileVocabulary(),
            HostAuthority = bundle,
            HostRecorder = recorder,
            OutputContext = new JsonObject
            {
                ["json"] = false, ["envelope"] = true, ["developerEvidence"] = true,
                ["displayExplicit"] = false, ["compactOutput"] = true
            }
        });
        return (exit, output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries), error.ToString());
    }

    // The host's side of recording: the last recorded delivery carries the whole
    // bundle in its evidence, and the host writes every file and pins the digest.
    private static async Task<string> RecordAsync(string directory, IReadOnlySet<string> serves, string input)
    {
        var recorder = new HostAuthorityRecorder("conformance-host-authority", serves);
        var (exit, lines, _) = await DeliverAsync(await CompileSessionAsync(), input, recorder: recorder);
        Assert.Equal(0, exit);
        Assert.All(lines, line => Assert.Contains("\"disposition\":\"terminated\"", line));
        var recording = JsonNode.Parse(lines.Last())!["outcome"]!["evidence"]!["hostAuthorityRecording"]!;
        foreach (var file in recording["files"]!.AsArray())
        {
            var bytes = Convert.FromBase64String(file!["base64"]!.GetValue<string>());
            Assert.Equal(file["digest"]!.GetValue<string>(), HostAuthorityBundle.Digest(bytes));
            var path = Path.Combine(directory, file["path"]!.GetValue<string>());
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllBytes(path, bytes);
        }
        var digest = recording["manifestDigest"]!.GetValue<string>();
        Assert.Equal(digest, HostAuthorityBundle.Digest(File.ReadAllBytes(Path.Combine(directory, "manifest.json"))));
        return digest;
    }

    private static string TemporaryDirectory()
    {
        var directory = Path.Combine(Path.GetTempPath(), "sda-host-authority-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        return directory;
    }

    private static JsonObject WithoutEvidence(string line)
    {
        var outcome = (JsonObject)JsonNode.Parse(line)!["outcome"]!.DeepClone();
        outcome.Remove("evidence");
        return outcome;
    }

    [Fact]
    public void The_shared_vectors_hold()
    {
        var corpus = Path.Combine(RepositoryPaths.RepositoryRoot, "conformance", "corpus", "host-authority-bundle");
        var vectors = JsonNode.Parse(File.ReadAllText(Path.Combine(corpus, "vectors.v1.json")))!;
        foreach (var vector in vectors["admission"]!.AsArray())
        {
            string outcome;
            try
            {
                HostAuthorityBundle.Admit(Path.Combine(corpus, vector!["manifest"]!.GetValue<string>()), vector["digest"]!.GetValue<string>());
                outcome = "ADMITTED";
            }
            catch (KernelEntry.CarrierError refused) { outcome = refused.Code; }
            Assert.True(vector["expect"]!.GetValue<string>() == outcome, vector["vectorId"] + ": " + outcome);
        }
        var admitted = vectors["admittedBundle"]!;
        var bundle = HostAuthorityBundle.Admit(Path.Combine(corpus, admitted["manifest"]!.GetValue<string>()), admitted["digest"]!.GetValue<string>());
        Assert.Equal(admitted["bundleId"]!.GetValue<string>(), bundle.BundleId);
        foreach (var vector in vectors["resolution"]!.AsArray())
        {
            var answer = bundle.Find(vector!["read"]!.GetValue<string>(), vector["input"]?.DeepClone());
            Assert.True(vector["expect"]!.GetValue<string>() == (answer?.Digest ?? "HOST_AUTHORITY_READ_NOT_DECLARED"),
                vector["vectorId"]!.GetValue<string>());
        }
        foreach (var vector in vectors["serves"]!.AsArray())
            Assert.True(vector!["expect"]!.GetValue<bool>() == bundle.ServesEnvelope(vector["envelope"]!.AsObject()),
                vector["vectorId"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_recorded_bundle_serves_the_same_delivery_with_no_estate_envelope()
    {
        var directory = TemporaryDirectory();
        try
        {
            var digest = await RecordAsync(directory, new HashSet<string> { "resident-a" }, Envelope("resident-a") + "\n");
            var recorded = await DeliverAsync(await CompileSessionAsync(), Envelope("resident-a") + "\n");
            var bundle = HostAuthorityBundle.Admit(Path.Combine(directory, "manifest.json"), digest);
            var session = await CompileSessionAsync();

            var (exit, lines, _) = await DeliverAsync(session, Envelope("resident-a") + "\n", bundle);

            Assert.Equal(0, exit);
            Assert.Equal(0, session.Begins);
            var line = Assert.Single(lines);
            Assert.True(JsonNode.DeepEquals(WithoutEvidence(recorded.Lines[0]), WithoutEvidence(line)));
            var hosted = JsonNode.Parse(line)!["outcome"]!["evidence"]!["hostAuthority"]!.AsObject();
            Assert.Equal("conformance-host-authority", hosted["bundleId"]!.GetValue<string>());
            Assert.Equal(digest, hosted["bundleDigest"]!.GetValue<string>());
            var held = JsonNode.Parse(File.ReadAllText(Path.Combine(directory, "manifest.json")))!["documents"]!.AsArray()
                .Select(document => document!["digest"]!.GetValue<string>()).ToHashSet();
            var resolutions = hosted["resolutions"]!.AsArray();
            Assert.NotEmpty(resolutions);
            Assert.All(resolutions, resolution => Assert.Contains(resolution!["digest"]!.GetValue<string>(), held));
        }
        finally { Directory.Delete(directory, true); }
    }

    [Fact]
    public async Task A_delivery_the_bundle_does_not_serve_resolves_from_the_estate()
    {
        var directory = TemporaryDirectory();
        try
        {
            var digest = await RecordAsync(directory, new HashSet<string> { "resident-a" }, Envelope("resident-a") + "\n");
            var bundle = HostAuthorityBundle.Admit(Path.Combine(directory, "manifest.json"), digest);
            var session = await CompileSessionAsync();

            var (exit, lines, _) = await DeliverAsync(session, Envelope("resident-b") + "\n", bundle);

            Assert.Equal(0, exit);
            Assert.Equal(1, session.Begins);
            Assert.Null(JsonNode.Parse(Assert.Single(lines))!["outcome"]!["evidence"]!["hostAuthority"]);
        }
        finally { Directory.Delete(directory, true); }
    }

    [Fact]
    public async Task A_served_read_the_bundle_does_not_hold_is_refused_without_the_estate()
    {
        var directory = TemporaryDirectory();
        try
        {
            // Both subjects are served, but only resident-a was delivered while
            // recording: resident-b's authority read is not in the bundle.
            var digest = await RecordAsync(directory, new HashSet<string> { "resident-a", "resident-b" }, Envelope("resident-a") + "\n");
            var bundle = HostAuthorityBundle.Admit(Path.Combine(directory, "manifest.json"), digest);
            var session = await CompileSessionAsync();

            var (exit, lines, _) = await DeliverAsync(session, Envelope("resident-b") + "\n" + Envelope("resident-a") + "\n", bundle);

            Assert.Equal(0, exit);
            Assert.Equal(0, session.Begins);
            Assert.Equal(2, lines.Length);
            Assert.Contains("HOST_AUTHORITY_READ_NOT_DECLARED", lines[0]);
            Assert.Contains("\"disposition\":\"terminated\"", lines[1]);
        }
        finally { Directory.Delete(directory, true); }
    }

    [Fact]
    public async Task Admission_refuses_with_a_named_code()
    {
        var directory = TemporaryDirectory();
        try
        {
            var digest = await RecordAsync(directory, new HashSet<string> { "resident-a" }, Envelope("resident-a") + "\n");
            var manifestPath = Path.Combine(directory, "manifest.json");
            string Refusal(string path, string pinned) =>
                Assert.Throws<KernelEntry.CarrierError>(() => HostAuthorityBundle.Admit(path, pinned)).Code;

            Assert.Equal("HOST_AUTHORITY_NOT_FOUND", Refusal(Path.Combine(directory, "absent.json"), digest));
            Assert.Equal("HOST_AUTHORITY_DIGEST_MISMATCH", Refusal(manifestPath, "sha256:" + new string('0', 64)));

            string Pinned(JsonObject manifest, string name)
            {
                var bytes = System.Text.Encoding.UTF8.GetBytes(manifest.ToJsonString());
                var path = Path.Combine(directory, name);
                File.WriteAllBytes(path, bytes);
                return HostAuthorityBundle.Digest(bytes);
            }
            var original = JsonNode.Parse(File.ReadAllText(manifestPath))!.AsObject();
            var escaping = (JsonObject)original.DeepClone();
            escaping["documents"]![0]!["path"] = "../outside.json";
            Assert.Equal("HOST_AUTHORITY_MALFORMED", Refusal(Path.Combine(directory, "escaping.json"), Pinned(escaping, "escaping.json")));
            var mistyped = (JsonObject)original.DeepClone();
            mistyped["bundleType"] = "host-authority-bundle.v0";
            Assert.Equal("HOST_AUTHORITY_MALFORMED", Refusal(Path.Combine(directory, "mistyped.json"), Pinned(mistyped, "mistyped.json")));
            var duplicated = (JsonObject)original.DeepClone();
            duplicated["documents"]!.AsArray().Add(duplicated["documents"]![0]!.DeepClone());
            Assert.Equal("HOST_AUTHORITY_MALFORMED", Refusal(Path.Combine(directory, "duplicated.json"), Pinned(duplicated, "duplicated.json")));

            var document = Path.Combine(directory, original["documents"]![0]!["path"]!.GetValue<string>());
            File.AppendAllText(document, " ");
            Assert.Equal("HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH", Refusal(manifestPath, digest));
        }
        finally { Directory.Delete(directory, true); }
    }

    [Fact]
    public void A_recording_that_is_empty_or_incoherent_produces_no_bundle()
    {
        var empty = new HostAuthorityRecorder("conformance-host-authority", new HashSet<string> { "resident-a" });
        Assert.Equal("HOST_AUTHORITY_RECORDING_EMPTY", Assert.Throws<KernelEntry.CarrierError>(() => empty.Snapshot()).Code);

        var incoherent = new HostAuthorityRecorder("conformance-host-authority", new HashSet<string> { "resident-a" });
        incoherent.RecordAuthority(new JsonObject { ["reads"] = new JsonArray() });
        incoherent.Record("capability-authority", new JsonObject { ["capabilityId"] = "resident-a" }, new JsonObject { ["recordsets"] = new JsonArray() });
        incoherent.Record("capability-authority", new JsonObject { ["capabilityId"] = "resident-a" }, new JsonObject { ["recordsets"] = new JsonArray(new JsonArray()) });
        Assert.Equal("HOST_AUTHORITY_RECORDING_INCOHERENT", Assert.Throws<KernelEntry.CarrierError>(() => incoherent.Snapshot()).Code);
        var result = new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject { ["evidence"] = new JsonObject() } };
        incoherent.AttachTo(result);
        var recording = result["outcome"]!["evidence"]!["hostAuthorityRecording"]!;
        Assert.Equal("HOST_AUTHORITY_RECORDING_INCOHERENT", recording["refused"]!.GetValue<string>());
        Assert.Null(recording["files"]);
    }

    [Fact]
    public void The_runtime_configuration_declares_a_bundle_to_serve_or_to_record()
    {
        var directory = TemporaryDirectory();
        try
        {
            KernelBootConfiguration Read(JsonNode? host)
            {
                var file = Path.Combine(directory, "runtime.json");
                var declared = new JsonObject { ["configurationType"] = RuntimeConfiguration.RuntimeConfigurationType };
                if (host is not null) declared["hostAuthority"] = host;
                File.WriteAllText(file, declared.ToJsonString());
                return RuntimeConfiguration.ReadRuntimeConfiguration(file);
            }

            Assert.Null(Read(null).HostAuthority);
            var served = Read(new JsonObject { ["path"] = "bundle/manifest.json", ["digest"] = "sha256:" + new string('a', 64) }).HostAuthority!;
            Assert.Equal(Path.Combine(directory, "bundle", "manifest.json"), served.ManifestPath);
            Assert.Null(served.Serves);
            var recording = Read(new JsonObject
            {
                ["record"] = new JsonObject { ["bundleId"] = "host", ["serves"] = new JsonArray("capability-a") }
            }).HostAuthority!;
            Assert.Equal("host", recording.BundleId);
            Assert.Equal(["capability-a"], recording.Serves!);
            Assert.Null(recording.ManifestPath);
            foreach (var refused in new JsonNode[]
                     {
                         new JsonObject { ["path"] = "bundle/manifest.json" },
                         new JsonObject { ["path"] = "bundle/manifest.json", ["digest"] = "sha256:x", ["serves"] = new JsonArray("a") },
                         new JsonObject { ["record"] = "bundle" },
                         new JsonObject { ["record"] = new JsonObject { ["bundleId"] = "host" } },
                         new JsonObject { ["record"] = new JsonObject { ["bundleId"] = "host", ["serves"] = new JsonArray() } },
                         new JsonObject { ["record"] = new JsonObject { ["bundleId"] = "host", ["serves"] = new JsonArray(1) } },
                         new JsonObject { ["record"] = new JsonObject { ["bundleId"] = "host", ["serves"] = new JsonArray("a"), ["directory"] = "x" } },
                         new JsonObject { ["record"] = new JsonObject { ["bundleId"] = "host", ["serves"] = new JsonArray("a") }, ["path"] = "x" },
                         new JsonArray()
                     })
                Assert.Equal("RUNTIME_CONFIGURATION_REJECTED", Assert.Throws<InvalidOperationException>(() => Read(refused)).Message);
        }
        finally { Directory.Delete(directory, true); }
    }
}
