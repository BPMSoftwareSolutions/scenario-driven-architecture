using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using ScenarioKernel.Install;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# turnkey acceptance contract (resolver 0): the declared suite is data,
/// the evaluator projects the declared observed paths and evaluates the declared
/// condition vocabulary, the credential-free child environment is exactly the
/// manifest's declared vault references, the manifest-stamped
/// <c>sfx-kernel-acceptance.v1</c> receipt is written next to the manifest, and
/// the fail-closed exit is 4. The same contract is exercised natively by the
/// Node and Python resolver homes.
/// </summary>
[Collection("live-agent-lane")]
public sealed class KernelAcceptanceContractTests
{
    private const string HelloObservedDigest =
        "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba";
    private const string HelloCanonicalDigest =
        "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931";
    private const string HelloRealizedDigest =
        "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de";
    private const string EquityObservedDigest =
        "sha256:c507678e9cd9600d502a2f86f3fbc9d0c102270be93a571926efc605c19879eb";
    private const string ObjectiveObservedDigest =
        "sha256:26c85c04c7ed278950d5d108b8568232cb00a742ebb7f3db3c76a8fc0accfb73";

    private static readonly string[] DeclaredCredentials =
        ["DB_CONNECTION_STRING", "RAPID_API_KEY", "LOC_OPENAI_API_KEY", "LOC_GEMINI_API_KEY", "sidefx-connection-string"];

    private static string CreateDeclaredEstate(string root)
    {
        var estate = Path.Combine(root, "estate");
        WriteJson(Path.Combine(estate, "config", "kernel-vault-references.json"), new JsonObject
        {
            ["declarationType"] = KernelInstaller.VaultReferencesDeclarationType,
            ["bootCredentialReference"] = DeclaredCredentials[0],
            ["credentialReferences"] = new JsonArray(DeclaredCredentials.Select(item => (JsonNode?)item).ToArray())
        });
        return estate;
    }

    private static string Delivery(string outcome) =>
        "{\"deliveryType\":\"sfx-command-delivery.v1\",\"disposition\":\"terminated\",\"outcome\":" + outcome + "}";

    private static string HelloOutcome(string observedDigest) =>
        ("""{"result":{"observedPathDigest":"__DIGEST__","outcome":{"contractId":"declared-hello-contract.v1","payload":{"message":"Hello, World!"}}},"evidence":{"graph":{"canonicalGraphDigest":"__CANONICAL__","realizedGraphDigest":"__REALIZED__"}}}""")
        .Replace("__DIGEST__", observedDigest)
        .Replace("__CANONICAL__", HelloCanonicalDigest)
        .Replace("__REALIZED__", HelloRealizedDigest);

    private static string EquityResolvedOutcome(string observedDigest) =>
        ("""{"result":{"observedPathDigest":"__DIGEST__","outcomeVariant":"EQUITY_RESOLVED_VARIANT","outcome":{"contractId":"declared-equity-contract.v1","payload":{"symbol":"DECLARED_SYMBOL","observedPrice":354.065,"marketState":"REGULAR"}}}}""")
        .Replace("__DIGEST__", observedDigest);

    private static string EquityUnavailableOutcome(string observedDigest) =>
        ("""{"result":{"observedPathDigest":"__DIGEST__","outcomeVariant":"EQUITY_UNAVAILABLE_VARIANT","outcome":{"contractId":"declared-equity-contract.v1","reasonCode":"DECLARED_REASON","providerTestimony":{"providerId":"declared-provider"}}}}""")
        .Replace("__DIGEST__", observedDigest);

    private static string ObjectiveOutcome(string observedDigest) =>
        ("""{"observedPathDigest":"__DIGEST__","overlay":{"counts":{}},"story":{"scenario":{"scenarioId":"declared-objective"}},"result":{},"evidence":{}}""")
        .Replace("__DIGEST__", observedDigest);

    /// <summary>
    /// The declared suite fixture. Every reading the evaluator makes comes from
    /// this document: the request envelopes, the observed paths, and the
    /// conditions. The fixture names no kernel evaluator.
    /// </summary>
    private static JsonObject Suite(string helloDigest = HelloObservedDigest,
        string equityDigest = EquityObservedDigest, string objectiveDigest = ObjectiveObservedDigest)
    {
        var document =
            """
            {
              "suiteType": "sfx-kernel-acceptance-suite.v1",
              "suiteId": "csharp-conformance-suite",
              "invocations": [
                {
                  "id": "declared-hello", "command": "capability invoke declared-hello", "operation": "invoke",
                  "request": { "object": "capability", "verb": "invoke", "subject": "conformance-hello", "input": {} },
                  "observed": [
                    { "name": "observedPathDigest", "path": "result.observedPathDigest" },
                    { "name": "canonicalGraphDigest", "path": "evidence.graph.canonicalGraphDigest" },
                    { "name": "realizedGraphDigest", "path": "evidence.graph.realizedGraphDigest" }
                  ],
                  "expect": [
                    { "label": "recorded-parity", "conditions": [
                      { "condition": "equals", "path": "observedPathDigest", "value": "__HELLO__" },
                      { "condition": "equals", "path": "canonicalGraphDigest", "value": "__CANONICAL__" },
                      { "condition": "equals", "path": "realizedGraphDigest", "value": "__REALIZED__" }
                    ] }
                  ]
                },
                {
                  "id": "declared-equity", "command": "capability invoke declared-equity", "operation": "invoke",
                  "request": { "object": "capability", "verb": "invoke", "subject": "conformance-equity", "input": {} },
                  "observed": [
                    { "name": "observedPathDigest", "path": "result.observedPathDigest" },
                    { "name": "outcomeVariant", "path": "result.outcomeVariant" },
                    { "name": "payload", "path": "result.outcome.payload" },
                    { "name": "symbol", "path": "result.outcome.payload.symbol" },
                    { "name": "observedPrice", "path": "result.outcome.payload.observedPrice" },
                    { "name": "marketState", "path": "result.outcome.payload.marketState" },
                    { "name": "reasonCode", "path": "result.outcome.reasonCode" }
                  ],
                  "expect": [
                    { "label": "resolved-live", "conditions": [
                      { "condition": "equals", "path": "observedPathDigest", "value": "__EQUITY__" },
                      { "condition": "equals", "path": "outcomeVariant", "value": "EQUITY_RESOLVED_VARIANT" },
                      { "condition": "equals", "path": "symbol", "value": "DECLARED_SYMBOL" },
                      { "condition": "number-greater-than", "path": "observedPrice", "value": 0 },
                      { "condition": "present", "path": "marketState" }
                    ] },
                    { "label": "declared-unavailable", "conditions": [
                      { "condition": "equals", "path": "observedPathDigest", "value": "__EQUITY__" },
                      { "condition": "equals", "path": "outcomeVariant", "value": "EQUITY_UNAVAILABLE_VARIANT" },
                      { "condition": "empty", "path": "payload" },
                      { "condition": "present", "path": "reasonCode" }
                    ] }
                  ]
                },
                {
                  "id": "declared-objective", "command": "capability observe declared-objective", "operation": "observe",
                  "request": { "object": "capability", "verb": "observe", "subject": "conformance-objective", "observationAltitudes": ["scenario"] },
                  "observed": [
                    { "name": "observedPathDigest", "path": "observedPathDigest" },
                    { "name": "overlay", "path": "overlay" },
                    { "name": "story", "path": "story" }
                  ],
                  "expect": [
                    { "label": "recorded-observation", "conditions": [
                      { "condition": "equals", "path": "observedPathDigest", "value": "__OBJECTIVE__" },
                      { "condition": "present", "path": "overlay" },
                      { "condition": "present", "path": "story" }
                    ] }
                  ]
                }
              ]
            }
            """;
        document = document.Replace("__HELLO__", helloDigest)
            .Replace("__CANONICAL__", HelloCanonicalDigest)
            .Replace("__REALIZED__", HelloRealizedDigest)
            .Replace("__EQUITY__", equityDigest)
            .Replace("__OBJECTIVE__", objectiveDigest);
        return (JsonObject)JsonNode.Parse(document)!;
    }

    private static JsonObject Invocation(int index, JsonObject suite) => suite["invocations"]!.AsArray()[index]!.AsObject();

    [Fact]
    public void Declared_conditions_evaluate_against_the_projected_paths()
    {
        var suite = Suite();
        var hello = KernelAcceptance.EvaluateDelivery(Invocation(0, suite), 0,
            Delivery(HelloOutcome(HelloObservedDigest)));
        Assert.True(hello.Matched, hello.Failure);
        Assert.Equal("recorded-parity", hello.MatchedExpectation);
        Assert.Equal(HelloObservedDigest, hello.Observed["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(HelloCanonicalDigest, hello.Observed["canonicalGraphDigest"]!.GetValue<string>());
        Assert.Equal(HelloRealizedDigest, hello.Observed["realizedGraphDigest"]!.GetValue<string>());

        var resolved = KernelAcceptance.EvaluateDelivery(Invocation(1, suite), 0,
            Delivery(EquityResolvedOutcome(EquityObservedDigest)));
        Assert.True(resolved.Matched, resolved.Failure);
        Assert.Equal("resolved-live", resolved.MatchedExpectation);

        var unavailable = KernelAcceptance.EvaluateDelivery(Invocation(1, suite), 0,
            Delivery(EquityUnavailableOutcome(EquityObservedDigest)));
        Assert.True(unavailable.Matched, unavailable.Failure);
        Assert.Equal("declared-unavailable", unavailable.MatchedExpectation);

        var objective = KernelAcceptance.EvaluateDelivery(Invocation(2, suite), 0,
            Delivery(ObjectiveOutcome(ObjectiveObservedDigest)));
        Assert.True(objective.Matched, objective.Failure);
        Assert.Equal("recorded-observation", objective.MatchedExpectation);
    }

    [Fact]
    public void A_mismatched_digest_a_dead_payload_or_a_failed_delivery_is_rejected()
    {
        var suite = Suite();
        var hello = KernelAcceptance.EvaluateDelivery(Invocation(0, suite), 0,
            Delivery(HelloOutcome("sha256:" + new string('0', 64))));
        Assert.False(hello.Matched);
        Assert.Contains("observedPathDigest", hello.Failure);

        var equity = KernelAcceptance.EvaluateDelivery(Invocation(1, suite), 0,
            Delivery("""{"result":{"observedPathDigest":"sha256:0000000000000000000000000000000000000000000000000000000000000000"}}"""));
        Assert.False(equity.Matched);

        // A resolved variant with a dead price matches neither declared alternative.
        var deadPrice = KernelAcceptance.EvaluateDelivery(Invocation(1, suite), 0,
            Delivery("""{"result":{"observedPathDigest":"__DIGEST__","outcomeVariant":"EQUITY_RESOLVED_VARIANT","outcome":{"payload":{"symbol":"DECLARED_SYMBOL","observedPrice":0,"marketState":"REGULAR"}}}}"""
                .Replace("__DIGEST__", EquityObservedDigest)));
        Assert.False(deadPrice.Matched);
        Assert.Contains("number-greater-than", deadPrice.Failure);

        var failed = KernelAcceptance.EvaluateDelivery(Invocation(0, suite), 4,
            """{"disposition":"failed","errorCode":"VAULT_SEALED"}""");
        Assert.False(failed.Matched);
        Assert.Equal("VAULT_SEALED", failed.ErrorCode);

        var noStory = KernelAcceptance.EvaluateDelivery(Invocation(2, suite), 0,
            Delivery("""{"observedPathDigest":"__DIGEST__","overlay":{},"result":{},"evidence":{}}"""
                .Replace("__DIGEST__", ObjectiveObservedDigest)));
        Assert.False(noStory.Matched);

        // An unavailable variant that still carries a payload is not the declared hold.
        var dishonestHold = KernelAcceptance.EvaluateDelivery(Invocation(1, suite), 0,
            Delivery("""{"result":{"observedPathDigest":"__DIGEST__","outcomeVariant":"EQUITY_UNAVAILABLE_VARIANT","outcome":{"payload":{"symbol":"DECLARED_SYMBOL"},"reasonCode":"DECLARED_REASON"}}}"""
                .Replace("__DIGEST__", EquityObservedDigest)));
        Assert.False(dishonestHold.Matched);
        Assert.Contains("empty", dishonestHold.Failure);
    }

    [Fact]
    public void Adding_an_invocation_is_a_document_change_only()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-accept-suite-" + Guid.NewGuid());
        try
        {
            var install = CreateFakeInstall(root, Suite());
            var accepted = KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir });
            Assert.Equal(3, accepted.Receipt["invocations"]!.AsArray().Count);

            // The same installed kernel with one more declared invocation: no
            // evaluator change, no rebuild. The suite file is install metadata,
            // so the admitted artifact digest still verifies.
            var extended = Suite();
            extended["invocations"]!.AsArray().Add(JsonNode.Parse(
                """
                {
                  "id": "declared-hello-again", "command": "capability invoke declared-hello-again", "operation": "invoke",
                  "request": { "object": "capability", "verb": "invoke", "subject": "conformance-hello", "input": {} },
                  "observed": [ { "name": "observedPathDigest", "path": "result.observedPathDigest" } ],
                  "expect": [ { "label": "recorded-parity", "conditions": [
                    { "condition": "equals", "path": "observedPathDigest", "value": "__HELLO__" } ] } ]
                }
                """.Replace("__HELLO__", HelloObservedDigest))!);
            File.WriteAllText(Path.Combine(install.InstallDir, KernelAcceptance.SuiteFileName),
                extended.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }) + "\n");

            var reaccepted = KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir });
            var invocations = reaccepted.Receipt["invocations"]!.AsArray();
            Assert.Equal(4, invocations.Count);
            Assert.All(invocations, invocation => Assert.True(invocation!["matched"]!.GetValue<bool>()));
            Assert.Equal("VERIFIED", KernelInstaller.Verify(install.InstallDir).Status);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Accept_runs_the_installed_entry_and_writes_a_manifest_stamped_receipt()
    {
        var decoy = Environment.GetEnvironmentVariable("RAPID_API_KEY");
        var root = Path.Combine(Path.GetTempPath(), "sfx-accept-test-" + Guid.NewGuid());
        Environment.SetEnvironmentVariable("RAPID_API_KEY", "acceptance-decoy-never-observed");
        try
        {
            var install = CreateFakeInstall(root, Suite());
            var result = KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir });

            Assert.Equal("ACCEPTED", result.Status);
            Assert.True(File.Exists(result.ReceiptPath));
            var receipt = ReadJson(result.ReceiptPath);
            Assert.Equal("sfx-kernel-acceptance.v1", receipt["receiptType"]!.GetValue<string>());
            Assert.Equal("ACCEPTED", receipt["status"]!.GetValue<string>());
            Assert.Equal(install.Manifest["manifestDigest"]!.GetValue<string>(), receipt["manifestDigest"]!.GetValue<string>());
            Assert.Equal(install.Manifest["artifactDigest"]!.GetValue<string>(), receipt["artifactDigest"]!.GetValue<string>());
            Assert.Equal("csharp-conformance-suite", receipt["suite"]!["suiteId"]!.GetValue<string>());
            Assert.StartsWith("sha256:", receipt["suite"]!["suiteDigest"]!.GetValue<string>());
            var invocations = receipt["invocations"]!.AsArray();
            Assert.Equal(3, invocations.Count);
            Assert.All(invocations, item => Assert.True(item!["matched"]!.GetValue<bool>()));
            var scrubbed = receipt["credentialEnvironment"]!["scrubbed"]!.AsArray().Select(item => item!.GetValue<string>()).ToList();
            Assert.Equal(5, scrubbed.Count);
            Assert.Equal(DeclaredCredentials, scrubbed);
            Assert.Contains("RAPID_API_KEY", scrubbed);
            Assert.Contains("RAPID_API_KEY",
                receipt["credentialEnvironment"]!["presentBeforeScrub"]!.AsArray().Select(item => item!.GetValue<string>()));
            Assert.True(receipt["credentialEnvironment"]!["vaultOnly"]!.GetValue<bool>());

            // The acceptance receipt is install metadata: verifying the admitted
            // tree still succeeds with the receipt written next to the manifest.
            Assert.Equal("VERIFIED", KernelInstaller.Verify(install.InstallDir).Status);
        }
        finally
        {
            Environment.SetEnvironmentVariable("RAPID_API_KEY", decoy);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task The_physical_entry_dispatches_accept_before_the_carrier()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-accept-entry-" + Guid.NewGuid());
        try
        {
            var install = CreateFakeInstall(root, Suite());
            var host = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet";
            var startInfo = new ProcessStartInfo(host)
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false
            };
            startInfo.ArgumentList.Add("exec");
            startInfo.ArgumentList.Add(typeof(KernelEntry).Assembly.Location);
            startInfo.ArgumentList.Add("accept");
            startInfo.ArgumentList.Add("--install-root");
            startInfo.ArgumentList.Add(install.InstallDir);
            using var process = Process.Start(startInfo)!;
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            using var cancellation = new CancellationTokenSource(TimeSpan.FromMinutes(2));
            await process.WaitForExitAsync(cancellation.Token);
            Assert.True(process.ExitCode == 0, await stderr);
            var summary = JsonNode.Parse(await stdout)!.AsObject();
            Assert.Equal("ACCEPTED", summary["status"]!.GetValue<string>());
            Assert.True(File.Exists(Path.Combine(install.InstallDir, KernelAcceptance.ReceiptFileName)));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Accept_fails_closed_on_a_mismatch_and_records_the_rejection()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-accept-test-" + Guid.NewGuid());
        try
        {
            var install = CreateFakeInstall(root, Suite(helloDigest: "sha256:" + new string('0', 64)));
            var error = Assert.Throws<KernelInstallException>(() =>
                KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir }));
            Assert.Equal("ACCEPTANCE_REJECTED", error.Code);
            Assert.Equal(4, error.ExitCode);
            var receiptPath = Path.Combine(install.InstallDir, KernelAcceptance.ReceiptFileName);
            Assert.True(File.Exists(receiptPath));
            var receipt = ReadJson(receiptPath);
            Assert.Equal("REJECTED", receipt["status"]!.GetValue<string>());
            Assert.All(receipt["invocations"]!.AsArray(),
                invocation => Assert.True(invocation!["observed"]!["observedPathDigest"] is not null));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void An_entry_with_no_declared_arguments_is_not_driven()
    {
        var error = Assert.Throws<KernelInstallException>(() => KernelAcceptance.DeliveryCommand(new JsonObject
        {
            ["entryPoint"] = "KernelEntry.exe",
            ["entryInterpreter"] = null,
            ["entryArgs"] = new JsonArray()
        }, Path.GetTempPath()));
        Assert.Equal("KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED", error.Code);
        Assert.Equal(4, error.ExitCode);
    }

    [Fact]
    public void An_install_without_declared_credential_references_fails_closed()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-accept-credentials-" + Guid.NewGuid());
        try
        {
            var install = CreateFakeInstall(root, Suite());
            // A manifest that predates the declaration cannot prove credential
            // non-disclosure: acceptance refuses rather than running unscoped.
            install.Manifest["vaultRealization"]!.AsObject().Remove("credentialReferences");
            install.Manifest["manifestDigest"] = ManifestDigestOf(install.Manifest);
            WriteJson(Path.Combine(install.InstallDir, "kernel-install-manifest.json"), install.Manifest);
            var error = Assert.Throws<KernelInstallException>(() =>
                KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir }));
            Assert.Equal("KERNEL_ACCEPTANCE_CREDENTIALS_NOT_DECLARED", error.Code);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Resolve_install_root_prefers_a_manifest_then_the_newest_admitted_install()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-accept-resolve-" + Guid.NewGuid());
        try
        {
            var older = Path.Combine(root, new string('a', 64));
            var newer = Path.Combine(root, new string('b', 64));
            Directory.CreateDirectory(older);
            Directory.CreateDirectory(newer);
            WriteJson(Path.Combine(older, "kernel-install-manifest.json"), new JsonObject { ["manifestType"] = ManifestType });
            WriteJson(Path.Combine(newer, "kernel-install-manifest.json"), new JsonObject { ["manifestType"] = ManifestType });
            File.SetLastWriteTimeUtc(Path.Combine(older, "kernel-install-manifest.json"), DateTime.UtcNow.AddMinutes(-5));
            File.SetLastWriteTimeUtc(Path.Combine(newer, "kernel-install-manifest.json"), DateTime.UtcNow);

            var newest = KernelAcceptance.ResolveInstallRoot(new JsonObject { ["installRoot"] = root });
            Assert.Equal(newer, newest.InstallRoot);

            var requested = KernelAcceptance.ResolveInstallRoot(new JsonObject
            {
                ["manifest"] = Path.Combine(older, "kernel-install-manifest.json")
            });
            Assert.Equal(older, requested.InstallRoot);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    /// <summary>
    /// The guard: the acceptance evaluators are generic. Adding an invocation is
    /// a document change; no acceptance source names a capability id, request
    /// input literal, objective string, digest, or credential name.
    /// </summary>
    [Fact]
    public void The_acceptance_evaluators_name_no_domain_literal_digest_or_credential()
    {
        var sources = new[]
        {
            Path.Combine(RepositoryPaths.RepositoryRoot, "languages", "csharp", "src", "ScenarioKernel", "Install", "KernelAcceptance.cs"),
            Path.Combine(RepositoryPaths.RepositoryRoot, "languages", "python", "src", "scenario_kernel", "kernel", "install", "kernel_acceptance.py"),
            Path.Combine(RepositoryPaths.RepositoryRoot, "languages", "typescript", "src", "kernel", "install", "kernel-acceptance.mjs")
        };
        var forbidden = new[]
        {
            "say-hello-world", "resolve-equity-market-price-evidence", "request-capability-from-objective",
            "AVGO", "Broadcom", "DB_CONNECTION_STRING", "RAPID_API_KEY", "LOC_OPENAI_API_KEY",
            "LOC_GEMINI_API_KEY", "sidefx-connection-string",
            "EvaluateSayHello", "EvaluateEquity", "EvaluateObjective"
        };
        foreach (var source in sources)
        {
            Assert.True(File.Exists(source), $"{source} exists");
            var text = File.ReadAllText(source);
            foreach (var literal in forbidden)
                Assert.DoesNotContain(literal, text, StringComparison.Ordinal);
            Assert.DoesNotMatch("sha256:[0-9a-f]{64}", text);
        }
    }

    [Trait("Cost", "High")]
    [Fact]
    public void The_installed_csharp_kernel_passes_the_declared_acceptance_against_the_live_ground()
    {
        if (!ConnectionAvailable) return;
        var output = Path.Combine(Path.GetTempPath(), "sfx-accept-live-" + Guid.NewGuid());
        try
        {
            var install = KernelInstaller.Install(new JsonObject
            {
                ["rid"] = KernelInstaller.HostRid(),
                ["outputDir"] = output,
                ["sourceRoot"] = RepositoryPaths.RepositoryRoot,
                ["estate"] = CreateDeclaredEstate(output),
                ["allowDirty"] = true
            });
            var accepted = KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir });
            Assert.Equal("ACCEPTED", accepted.Status);
            Assert.All(accepted.Receipt["invocations"]!.AsArray(),
                invocation => Assert.True(invocation!["matched"]!.GetValue<bool>(), invocation.ToJsonString()));

            var evidence = Environment.GetEnvironmentVariable("SFX_ACCEPTANCE_EVIDENCE");
            if (!string.IsNullOrEmpty(evidence))
            {
                Directory.CreateDirectory(evidence);
                File.Copy(accepted.ReceiptPath,
                    Path.Combine(evidence, "windows-csharp.kernel-acceptance-receipt.json"), overwrite: true);
                File.Copy(install.ManifestPath,
                    Path.Combine(evidence, "windows-csharp.kernel-install-manifest.json"), overwrite: true);
            }
        }
        finally
        {
            if (Directory.Exists(output)) Directory.Delete(output, recursive: true);
        }
    }

    private static bool ConnectionAvailable
    {
        get
        {
            try
            {
                var boot = RuntimeConfiguration.ReadKernelBootConfiguration();
                BootCredential.Release(boot.ConnectionCredentialReference, boot.CredentialVault);
                return true;
            }
            catch
            {
                return false;
            }
        }
    }

    private sealed record FakeInstall(string InstallDir, JsonObject Manifest);

    private static FakeInstall CreateFakeInstall(string root, JsonObject suite)
    {
        var staging = Path.Combine(root, "staging");
        Directory.CreateDirectory(staging);
        var scriptName = OperatingSystem.IsWindows() ? "fake-entry.ps1" : "fake-entry.sh";
        File.WriteAllText(Path.Combine(staging, KernelAcceptance.SuiteFileName),
            suite.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }) + "\n");
        var responses = new JsonObject
        {
            ["conformance-hello"] = Delivery(HelloOutcome(HelloObservedDigest)),
            ["conformance-equity"] = Delivery(EquityResolvedOutcome(EquityObservedDigest)),
            ["conformance-objective"] = Delivery(ObjectiveOutcome(ObjectiveObservedDigest))
        };
        File.WriteAllText(Path.Combine(staging, "responses.json"),
            responses.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }) + "\n");
        File.WriteAllText(Path.Combine(staging, scriptName),
            OperatingSystem.IsWindows() ? WindowsFakeEntry() : UnixFakeEntry());
        var artifactDigest = ArtifactDigestOf(staging);
        var installDir = Path.Combine(root, artifactDigest["sha256:".Length..]);
        Directory.Move(staging, installDir);

        var manifest = KernelInstaller.BuildManifest("win-x64", new string('a', 40), "clean", "publish",
            artifactDigest, DeclaredCredentials, DeclaredCredentials[0]);
        manifest["entryPoint"] = scriptName;
        manifest["entryInterpreter"] = OperatingSystem.IsWindows() ? "powershell.exe" : "/bin/sh";
        manifest["entryArgs"] = OperatingSystem.IsWindows()
            ? new JsonArray("-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", $"{InstallRootToken}/{scriptName}")
            : new JsonArray($"{InstallRootToken}/{scriptName}");
        manifest["manifestDigest"] = ManifestDigestOf(manifest);
        WriteJson(Path.Combine(installDir, "kernel-install-manifest.json"), manifest);
        return new FakeInstall(installDir, manifest);
    }

    private static string WindowsFakeEntry() => """
        if ($env:DB_CONNECTION_STRING -ne $null -or $env:RAPID_API_KEY -ne $null) { exit 9 }
        $delivery = [Console]::In.ReadToEnd() | ConvertFrom-Json
        $root = Split-Path -Parent $MyInvocation.MyCommand.Path
        $responses = Get-Content (Join-Path $root 'responses.json') -Raw | ConvertFrom-Json
        $response = $responses.($delivery.request.subject)
        if ($response -eq $null) { exit 3 }
        [Console]::Out.Write($response)
        """;

    private static string UnixFakeEntry() => """
        if [ -n "$DB_CONNECTION_STRING" ] || [ -n "$RAPID_API_KEY" ]; then exit 9; fi
        envelope=$(cat)
        root=$(dirname "$0")
        subject=$(printf '%s' "$envelope" | sed -n 's/.*"subject":"\([^"]*\)".*/\1/p')
        python3 -c "import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]], end='')" "$root/responses.json" "$subject"
        """;
}
