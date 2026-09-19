using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using ScenarioKernel.Install;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# turnkey acceptance contract (resolver 0): the three recorded
/// invocations, the credential-free child environment, the manifest-stamped
/// <c>sfx-kernel-acceptance.v1</c> receipt next to the install manifest, and
/// the fail-closed exit. The same contract is exercised natively by the Node
/// and Python resolver homes.
/// </summary>
[Collection("live-agent-lane")]
public sealed class KernelAcceptanceContractTests
{
    private static string Delivery(string outcome) =>
        "{\"deliveryType\":\"sfx-command-delivery.v1\",\"disposition\":\"terminated\",\"outcome\":" + outcome + "}";

    private static string HelloOutcome(string observedDigest) =>
        ("""{"result":{"observedPathDigest":"__DIGEST__","outcome":{"contractId":"hello-world-greeting.v1","payload":{"message":"Hello, World!"}}},"evidence":{"graph":{"canonicalGraphDigest":"__CANONICAL__","realizedGraphDigest":"__REALIZED__"}}}""")
        .Replace("__DIGEST__", observedDigest)
        .Replace("__CANONICAL__", KernelAcceptance.SayHelloWorldCanonicalGraphDigest)
        .Replace("__REALIZED__", KernelAcceptance.SayHelloWorldRealizedGraphDigest);

    private static string EquityOutcome(string observedDigest) =>
        ("""{"result":{"observedPathDigest":"__DIGEST__","outcomeVariant":"EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED","outcome":{"contractId":"equity-market-price-evidence.v1","payload":{"symbol":"AVGO","region":"US","observedPrice":354.065,"marketState":"REGULAR"}}}}""")
        .Replace("__DIGEST__", observedDigest);

    private static string ObjectiveOutcome(string observedDigest) =>
        ("""{"observedPathDigest":"__DIGEST__","overlay":{"counts":{}},"story":{"scenario":{"scenarioId":"request-capability-from-objective"}},"result":{},"evidence":{}}""")
        .Replace("__DIGEST__", observedDigest);

    [Fact]
    public void Recorded_invocations_evaluate_against_the_parity_facts()
    {
        var hello = KernelAcceptance.EvaluateDelivery("invoke-say-hello-world", 0,
            Delivery(HelloOutcome(KernelAcceptance.SayHelloWorldObservedPathDigest)));
        Assert.True(hello.Matched, hello.Failure);
        Assert.Equal(KernelAcceptance.SayHelloWorldObservedPathDigest, hello.Observed["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(KernelAcceptance.SayHelloWorldCanonicalGraphDigest, hello.Observed["canonicalGraphDigest"]!.GetValue<string>());
        Assert.Equal(KernelAcceptance.SayHelloWorldRealizedGraphDigest, hello.Observed["realizedGraphDigest"]!.GetValue<string>());

        var equity = KernelAcceptance.EvaluateDelivery("invoke-resolve-equity-market-price-evidence", 0,
            Delivery(EquityOutcome(KernelAcceptance.EquityObservedPathDigest)));
        Assert.True(equity.Matched, equity.Failure);

        var objective = KernelAcceptance.EvaluateDelivery("observe-request-capability-from-objective", 0,
            Delivery(ObjectiveOutcome(KernelAcceptance.ObjectiveObservedPathDigest)));
        Assert.True(objective.Matched, objective.Failure);
    }

    [Fact]
    public void A_mismatched_digest_a_dead_payload_or_a_failed_delivery_is_rejected()
    {
        var hello = KernelAcceptance.EvaluateDelivery("invoke-say-hello-world", 0,
            Delivery(HelloOutcome("sha256:" + new string('0', 64))));
        Assert.False(hello.Matched);
        Assert.Contains("observedPathDigest", hello.Failure);

        var equity = KernelAcceptance.EvaluateDelivery("invoke-resolve-equity-market-price-evidence", 0,
            Delivery("""{"result":{"observedPathDigest":"sha256:0000000000000000000000000000000000000000000000000000000000000000"}}"""));
        Assert.False(equity.Matched);

        var deadPrice = KernelAcceptance.EvaluateDelivery("invoke-resolve-equity-market-price-evidence", 0,
            Delivery("""{"result":{"observedPathDigest":"__DIGEST__","outcome":{"payload":{"symbol":"AVGO","observedPrice":0,"marketState":"REGULAR"}}}}"""
                .Replace("__DIGEST__", KernelAcceptance.EquityObservedPathDigest)));
        Assert.False(deadPrice.Matched);
        Assert.Contains("live AVGO quote", deadPrice.Failure);

        var failed = KernelAcceptance.EvaluateDelivery("invoke-say-hello-world", 4,
            """{"disposition":"failed","errorCode":"VAULT_SEALED"}""");
        Assert.False(failed.Matched);
        Assert.Equal("VAULT_SEALED", failed.ErrorCode);

        var noStory = KernelAcceptance.EvaluateDelivery("observe-request-capability-from-objective", 0,
            Delivery("""{"observedPathDigest":"__DIGEST__","overlay":{},"result":{},"evidence":{}}"""
                .Replace("__DIGEST__", KernelAcceptance.ObjectiveObservedPathDigest)));
        Assert.False(noStory.Matched);
    }

    [Fact]
    public void Accept_runs_the_installed_entry_and_writes_a_manifest_stamped_receipt()
    {
        var decoy = Environment.GetEnvironmentVariable("RAPID_API_KEY");
        var root = Path.Combine(Path.GetTempPath(), "sfx-accept-test-" + Guid.NewGuid());
        Environment.SetEnvironmentVariable("RAPID_API_KEY", "acceptance-decoy-never-observed");
        try
        {
            var install = CreateFakeInstall(root, KernelAcceptance.SayHelloWorldObservedPathDigest);
            var result = KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir });

            Assert.Equal("ACCEPTED", result.Status);
            Assert.True(File.Exists(result.ReceiptPath));
            var receipt = ReadJson(result.ReceiptPath);
            Assert.Equal("sfx-kernel-acceptance.v1", receipt["receiptType"]!.GetValue<string>());
            Assert.Equal("ACCEPTED", receipt["status"]!.GetValue<string>());
            Assert.Equal(install.Manifest["manifestDigest"]!.GetValue<string>(), receipt["manifestDigest"]!.GetValue<string>());
            Assert.Equal(install.Manifest["artifactDigest"]!.GetValue<string>(), receipt["artifactDigest"]!.GetValue<string>());
            var invocations = receipt["invocations"]!.AsArray();
            Assert.Equal(3, invocations.Count);
            Assert.All(invocations, item => Assert.True(item!["matched"]!.GetValue<bool>()));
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
            var install = CreateFakeInstall(root, KernelAcceptance.SayHelloWorldObservedPathDigest);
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
            var install = CreateFakeInstall(root, "sha256:" + new string('0', 64));
            var error = Assert.Throws<KernelInstallException>(() =>
                KernelAcceptance.Accept(new JsonObject { ["installRoot"] = install.InstallDir }));
            Assert.Equal("ACCEPTANCE_REJECTED", error.Code);
            Assert.Equal(4, error.ExitCode);
            var receiptPath = Path.Combine(install.InstallDir, KernelAcceptance.ReceiptFileName);
            Assert.True(File.Exists(receiptPath));
            var receipt = ReadJson(receiptPath);
            Assert.Equal("REJECTED", receipt["status"]!.GetValue<string>());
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

    [Fact]
    public void Installed_csharp_kernel_passes_the_recorded_acceptance_against_the_live_ground()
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

    private static FakeInstall CreateFakeInstall(string root, string helloObservedDigest)
    {
        var staging = Path.Combine(root, "staging");
        Directory.CreateDirectory(staging);
        var scriptName = OperatingSystem.IsWindows() ? "fake-entry.ps1" : "fake-entry.sh";
        File.WriteAllText(Path.Combine(staging, "hello.json"),
            Delivery(HelloOutcome(helloObservedDigest)));
        File.WriteAllText(Path.Combine(staging, "equity.json"),
            Delivery(EquityOutcome(KernelAcceptance.EquityObservedPathDigest)));
        File.WriteAllText(Path.Combine(staging, "objective.json"),
            Delivery(ObjectiveOutcome(KernelAcceptance.ObjectiveObservedPathDigest)));
        File.WriteAllText(Path.Combine(staging, scriptName),
            OperatingSystem.IsWindows() ? WindowsFakeEntry() : UnixFakeEntry());
        var artifactDigest = ArtifactDigestOf(staging);
        var installDir = Path.Combine(root, artifactDigest["sha256:".Length..]);
        Directory.Move(staging, installDir);

        var manifest = KernelInstaller.BuildManifest("win-x64", new string('a', 40), "clean", "publish", artifactDigest);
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
        if ($delivery.request.subject -eq 'say-hello-world') {
          [Console]::Out.Write((Get-Content (Join-Path $root 'hello.json') -Raw))
        } elseif ($delivery.request.subject -eq 'resolve-equity-market-price-evidence') {
          [Console]::Out.Write((Get-Content (Join-Path $root 'equity.json') -Raw))
        } else {
          [Console]::Out.Write((Get-Content (Join-Path $root 'objective.json') -Raw))
        }
        """;

    private static string UnixFakeEntry() => """
        if [ -n "$DB_CONNECTION_STRING" ] || [ -n "$RAPID_API_KEY" ]; then exit 9; fi
        envelope=$(cat)
        root=$(dirname "$0")
        case "$envelope" in
          *'"say-hello-world"'*) cat "$root/hello.json" ;;
          *'resolve-equity-market-price-evidence'*) cat "$root/equity.json" ;;
          *) cat "$root/objective.json" ;;
        esac
        """;
}
