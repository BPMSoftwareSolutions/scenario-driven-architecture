using System.Diagnostics;
using System.Text.Json.Nodes;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// The C# kernel's bootstrap installer body. It publishes the C# kernel with
/// <c>dotnet publish</c> for one runtime identifier, stages the declared
/// authority and boot configuration, computes the deterministic artifact
/// digest, and admits the tree into a digest-named immutable install root with
/// manifest and receipt. Re-installation verifies and refuses to overwrite.
/// </summary>
public static class KernelInstaller
{
    public static readonly IReadOnlyDictionary<string, (string HostOs, string HostArch, string EntryPoint)> Rids =
        new Dictionary<string, (string, string, string)>(StringComparer.Ordinal)
        {
            ["win-x64"] = ("windows", "x64", "KernelEntry.exe"),
            ["osx-x64"] = ("macos", "x64", "KernelEntry"),
            ["osx-arm64"] = ("macos", "arm64", "KernelEntry"),
            ["linux-x64"] = ("linux", "x64", "KernelEntry"),
            ["linux-arm64"] = ("linux", "arm64", "KernelEntry")
        };

    // The declared vault realization per host, named by the C# kernel's own
    // realization id (CredentialRealization). The manifest records this
    // language's realization, never another language's module path.
    public static readonly IReadOnlyDictionary<string, JsonObject> VaultRealizations =
        new Dictionary<string, JsonObject>(StringComparer.Ordinal)
        {
            ["windows"] = new JsonObject
            {
                ["providerProfileId"] = "windows-credential-store-provider",
                ["keystore"] = "DPAPI/CNG",
                ["storeLocator"] = "%LOCALAPPDATA%\\sfx\\vault",
                ["module"] = Bootstrap.CredentialRealization.WindowsCredentialStoreRealizationId
            },
            ["macos"] = new JsonObject
            {
                ["providerProfileId"] = "macos-keychain-credential-store-provider",
                ["keystore"] = "Keychain",
                ["storeLocator"] = "~/Library/Application Support/sfx/vault",
                ["module"] = Bootstrap.CredentialRealization.MacOsCredentialStoreRealizationId
            },
            ["linux"] = new JsonObject
            {
                ["providerProfileId"] = "linux-secret-service-credential-store-provider",
                ["keystore"] = "Secret Service/TPM",
                ["storeLocator"] = "${XDG_DATA_HOME:-~/.local/share}/sfx/vault",
                ["module"] = Bootstrap.CredentialRealization.LinuxCredentialStoreRealizationId
            }
        };

    /// <summary>
    /// The estate declaration that carries this installation's credential
    /// roster. The installer reads it from the estate root the install command
    /// received and stamps it into the manifest's <c>vaultRealization</c>; no
    /// credential name is a literal in this body.
    /// </summary>
    public const string VaultReferencesDeclaration = "config/kernel-vault-references.json";
    public const string VaultReferencesDeclarationType = "sfx-kernel-vault-references.v1";

    public sealed record DeclaredVaultReferences(IReadOnlyList<string> CredentialReferences, string BootCredentialReference);

    /// <summary>
    /// Read the declared credential roster from the estate root the install
    /// command received. An absent estate path, an absent declaration, or an
    /// unusable one fails closed with <c>KERNEL_VAULT_REFERENCES_NOT_DECLARED</c>;
    /// there is no literal fallback.
    /// </summary>
    public static DeclaredVaultReferences ReadDeclaredVaultReferences(string? estateRoot)
    {
        if (string.IsNullOrWhiteSpace(estateRoot))
            throw new KernelInstallException("KERNEL_VAULT_REFERENCES_NOT_DECLARED",
                $"install needs the estate root that declares {VaultReferencesDeclaration} (--estate).", 4);
        var estate = Path.GetFullPath(estateRoot);
        var declarationPath = Path.Combine(estate, VaultReferencesDeclaration.Replace('/', Path.DirectorySeparatorChar));
        if (!File.Exists(declarationPath))
            throw new KernelInstallException("KERNEL_VAULT_REFERENCES_NOT_DECLARED",
                $"The estate {estate} declares no {VaultReferencesDeclaration}.", 4,
                new JsonObject { ["estate"] = estate, ["declaration"] = VaultReferencesDeclaration });
        JsonObject declaration;
        try
        {
            declaration = ReadJson(declarationPath);
        }
        catch (Exception error) when (error is System.Text.Json.JsonException or KernelInstallException)
        {
            throw new KernelInstallException("KERNEL_VAULT_REFERENCES_NOT_DECLARED",
                $"The estate declaration {declarationPath} is not a usable JSON object.", 4,
                new JsonObject { ["estate"] = estate, ["cause"] = error.Message });
        }
        var references = (declaration["credentialReferences"] as JsonArray)?
            .Select(node => node is JsonValue value && value.TryGetValue<string>(out var name) ? name : null)
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Select(name => name!)
            .ToList() ?? [];
        var bootReference = OptionalText(declaration, "bootCredentialReference");
        if (OptionalText(declaration, "declarationType") != VaultReferencesDeclarationType
            || references.Count == 0 || string.IsNullOrWhiteSpace(bootReference)
            || !references.Contains(bootReference, StringComparer.Ordinal))
            throw new KernelInstallException("KERNEL_VAULT_REFERENCES_NOT_DECLARED",
                $"The estate declaration {declarationPath} carries no usable credentialReferences and bootCredentialReference.", 4,
                new JsonObject { ["estate"] = estate, ["declaration"] = VaultReferencesDeclaration });
        return new DeclaredVaultReferences(references, bootReference!);
    }

    public static readonly JsonObject RecordedParity = new()
    {
        ["fixture"] = "say-hello-world",
        ["observedPathDigest"] = "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba",
        ["canonicalGraphDigest"] = "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931",
        ["realizedGraphDigest"] = "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de"
    };

    public const string KernelProject = "languages/csharp/src/ScenarioKernel/ScenarioKernel.csproj";
    public const string MechanicAuthorityRoot = "kernel/semantic-authority";
    public const string ReferenceHostAuthorityRef = MechanicAuthorityRoot + "/consumer/csharp-reference-host-provider-authority.v1.json";
    public const string BootConfigurationName = "kernel-host.json";
    public const int DefaultRequestTimeoutMs = 600_000;

    public static string HostRid()
    {
        var osName = OperatingSystem.IsWindows() ? "win" : OperatingSystem.IsMacOS() ? "osx" : OperatingSystem.IsLinux() ? "linux" : null;
        var arch = System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture switch
        {
            System.Runtime.InteropServices.Architecture.X64 => "x64",
            System.Runtime.InteropServices.Architecture.Arm64 => "arm64",
            _ => null
        };
        var rid = osName is null || arch is null ? null : $"{osName}-{arch}";
        if (rid is null || !Rids.ContainsKey(rid))
            throw new KernelInstallException("KERNEL_RID_UNSUPPORTED", $"Unsupported host {osName}/{arch}.", 2);
        return rid;
    }

    public static string DefaultInstallRoot()
    {
        if (OperatingSystem.IsWindows())
        {
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(localAppData, "sfx", "kernel");
        }
        if (OperatingSystem.IsMacOS())
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Library", "Application Support", "sfx", "kernel");
        var dataHome = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
        if (string.IsNullOrEmpty(dataHome))
            dataHome = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "share");
        return Path.Combine(dataHome, "sfx", "kernel");
    }

    public static JsonObject BuildManifest(
        string rid, string revision, string sourceState, string publishCommand, string artifactDigest,
        IReadOnlyList<string> credentialReferences, string bootCredentialReference,
        JsonArray? stagedDependencies = null)
    {
        if (credentialReferences.Count == 0 || string.IsNullOrWhiteSpace(bootCredentialReference)
            || !credentialReferences.Contains(bootCredentialReference, StringComparer.Ordinal))
            throw new KernelInstallException("KERNEL_VAULT_REFERENCES_NOT_DECLARED",
                "The manifest needs the estate-declared vault credential references; none were supplied.", 4);
        var profile = Rids[rid];
        var manifest = new JsonObject
        {
            ["manifestType"] = ManifestType,
            ["kernelLanguage"] = "csharp",
            ["kernelSpecification"] = KernelSpecification,
            ["hostOs"] = profile.HostOs,
            ["hostArch"] = profile.HostArch,
            ["rid"] = rid,
            ["entryPoint"] = profile.EntryPoint,
            ["entryInterpreter"] = null,
            ["entryArgs"] = new JsonArray("--stdin-envelope", "--config", BootConfigurationName),
            ["carrierContract"] = CarrierContract,
            ["observationChannel"] = new JsonObject { ["stream"] = "stderr", ["prefix"] = ObservationPrefix, ["status"] = "OFFERED" },
            ["sdaRevision"] = revision,
            ["sourceState"] = sourceState,
            ["publishCommand"] = publishCommand,
            ["artifactDigest"] = artifactDigest,
            ["manifestDigest"] = null,
            ["vaultRealization"] = new JsonObject
            {
                ["providerProfileId"] = VaultRealizations[profile.HostOs]["providerProfileId"]!.DeepClone(),
                ["keystore"] = VaultRealizations[profile.HostOs]["keystore"]!.DeepClone(),
                ["storeLocator"] = VaultRealizations[profile.HostOs]["storeLocator"]!.DeepClone(),
                ["module"] = VaultRealizations[profile.HostOs]["module"]!.DeepClone(),
                ["credentialReferences"] = new JsonArray(credentialReferences.Select(name => (JsonNode?)name).ToArray()),
                ["bootCredentialReference"] = bootCredentialReference,
                ["status"] = profile.HostOs == "windows" ? "OBSERVED" : "OWED"
            },
            ["parity"] = RecordedParity.DeepClone(),
            ["conformanceReceipt"] = "evidence/vault-20260916/kernel-install/live-invoke.csharp.receipt.json",
            ["stagedDependencies"] = stagedDependencies?.DeepClone() ?? new JsonArray(),
            ["publishedAt"] = DateTimeOffset.UtcNow.ToString("o")
        };
        manifest["manifestDigest"] = ManifestDigestOf(manifest);
        return manifest;
    }

    public static JsonObject BuildCompatibilityManifest(string rid, string revision, string artifactDigest, string manifestDigest, string entryPoint)
    {
        var manifest = new JsonObject
        {
            ["manifestType"] = "sfx-kernel-manifest.v1",
            ["kernelVersion"] = revision,
            ["rid"] = rid,
            ["entryExecutable"] = entryPoint,
            ["outputDigest"] = artifactDigest,
            ["manifestDigest"] = manifestDigest
        };
        var four = new JsonObject
        {
            ["kernelVersion"] = revision,
            ["rid"] = rid,
            ["entryExecutable"] = entryPoint,
            ["outputDigest"] = artifactDigest
        };
        manifest["compatibilityManifestDigest"] = $"sha256:{Sha256Hex(System.Text.Encoding.UTF8.GetBytes(StableJson(four)))}";
        return manifest;
    }

    public sealed record InstallResult(string Status, string OutputDir, string InstallDir, string ManifestPath, JsonObject Manifest, JsonObject Receipt);

    public static InstallResult Install(JsonObject options)
    {
        var language = OptionalText(options, "kernelLanguage") ?? "csharp";
        if (language != "csharp")
            throw new KernelInstallException("KERNEL_LANGUAGE_UNSUPPORTED", $"Unsupported kernel language {language}.", 2);
        var rid = OptionalText(options, "rid") ?? HostRid();
        if (!Rids.TryGetValue(rid, out var profile))
            throw new KernelInstallException("KERNEL_RID_UNSUPPORTED", $"Unsupported rid {rid}.", 2);
        var vaultReferences = ReadDeclaredVaultReferences(OptionalText(options, "estate"));
        var outputDir = Path.GetFullPath(OptionalText(options, "outputDir") ?? DefaultInstallRoot());
        var sourceRoot = Path.GetFullPath(OptionalText(options, "sourceRoot")
            ?? Environment.GetEnvironmentVariable("SDA_ROOT")
            ?? FindSourceRoot());
        if (!File.Exists(Path.Combine(sourceRoot, KernelProject.Replace('/', Path.DirectorySeparatorChar))))
            throw new KernelInstallException("KERNEL_SOURCE_NOT_FOUND", $"No {KernelProject} under {sourceRoot}.");
        var dirtyScope = new[] { "languages/csharp", MechanicAuthorityRoot };        var dirty = Git(sourceRoot, ["status", "--porcelain", "--", ":(exclude)languages/csharp/src/ScenarioKernel/Install", .. dirtyScope]);
        if (dirty is null)
            throw new KernelInstallException("KERNEL_SOURCE_NOT_A_REPOSITORY", $"{sourceRoot} is not a git checkout.");
        var allowDirty = options["allowDirty"]?.GetValue<bool>() == true;
        var declaredChangeMode = OptionalText(options, "declaredChangeMode") ?? "preflight";
        if (declaredChangeMode is not ("preflight" or "install"))
            throw new KernelInstallException("DECLARED_CHANGE_RUNNER_MODE_INVALID",
                "--declared-change-mode must be preflight or install.", 2);
        if (dirty.Length > 0 && !allowDirty)
            throw new KernelInstallException("KERNEL_SOURCE_DIRTY", $"The published inputs are dirty:\n{dirty}", 4,
                new JsonObject { ["dirtyScope"] = new JsonArray(dirtyScope.Select(item => (JsonNode?)item).ToArray()) });
        var revision = Git(sourceRoot, ["rev-parse", "HEAD"])
            ?? throw new KernelInstallException("KERNEL_SOURCE_REVISION_UNKNOWN", "Cannot resolve the source revision.");
        var sourceState = dirty.Length > 0 ? "working-tree" : "clean";
        Directory.CreateDirectory(outputDir);
        var staging = Path.Combine(outputDir, ".staging-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        var artifactsDir = Path.Combine(outputDir, ".artifacts-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(artifactsDir);
        try
        {
            var publish = Publish(sourceRoot, rid, staging, artifactsDir, profile.EntryPoint);
            Assemble(sourceRoot, staging, profile.HostOs, declaredChangeMode);
            var stagedDependencies = InspectStagedDependencies(staging, rid, profile.EntryPoint);
            var artifactDigest = ArtifactDigestOf(staging);
            var digestHex = artifactDigest["sha256:".Length..];
            var installDir = Path.Combine(outputDir, digestHex);
            var publishCommand = $"dotnet publish {KernelProject} -c Release -r {rid} --self-contained -o <staging> -p:ArtifactsPath=<artifacts> -p:PathMap=<source>=/_/ -p:Deterministic=true -p:ContinuousIntegrationBuild=true -p:DebugType=None -p:DebugSymbols=false --nologo";
            var manifest = BuildManifest(rid, revision, sourceState, publishCommand, artifactDigest,
                vaultReferences.CredentialReferences, vaultReferences.BootCredentialReference, stagedDependencies);
            var compatibility = BuildCompatibilityManifest(rid, revision, artifactDigest, manifest["manifestDigest"]!.GetValue<string>(), profile.EntryPoint);
            var manifestPath = Path.GetFullPath(OptionalText(options, "manifest") ?? Path.Combine(installDir, "kernel-install-manifest.json"));
            if (Directory.Exists(installDir))
            {
                var existingManifestPath = Path.Combine(installDir, "kernel-install-manifest.json");
                if (!File.Exists(existingManifestPath))
                    throw new KernelInstallException("KERNEL_INSTALL_DIGEST_MISMATCH", $"Install root {installDir} has no manifest.");
                var existing = ReadJson(existingManifestPath);
                var recomputedArtifact = ArtifactDigestOf(installDir);
                if (existing["artifactDigest"]?.GetValue<string>() != artifactDigest
                    || ManifestDigestOf(existing) != existing["manifestDigest"]?.GetValue<string>()
                    || recomputedArtifact != artifactDigest
                    || existing["rid"]?.GetValue<string>() != rid
                    || existing["kernelLanguage"]?.GetValue<string>() != "csharp")
                    throw new KernelInstallException("KERNEL_INSTALL_DIGEST_MISMATCH",
                        $"Existing install {installDir} does not verify against {artifactDigest}.", 4,
                        new JsonObject { ["expectedArtifactDigest"] = artifactDigest, ["recomputedArtifactDigest"] = recomputedArtifact });
                var existingReceipt = ReceiptOf("ALREADY_INSTALLED", existing, installDir, existingManifestPath);
                WriteJson(Path.Combine(installDir, "kernel-install-receipt.json"), existingReceipt);
                return new InstallResult("ALREADY_INSTALLED", outputDir, installDir, existingManifestPath, existing, existingReceipt);
            }
            Directory.Move(staging, installDir);
            WriteJson(Path.Combine(installDir, "kernel-install-manifest.json"), manifest);
            WriteJson(Path.Combine(installDir, "kernel-manifest.json"), compatibility);
            var verifiedArtifact = ArtifactDigestOf(installDir);
            if (verifiedArtifact != artifactDigest)
                throw new KernelInstallException("KERNEL_INSTALL_DIGEST_MISMATCH",
                    $"Installed tree {installDir} does not verify against {artifactDigest}.", 4,
                    new JsonObject { ["expectedArtifactDigest"] = artifactDigest, ["recomputedArtifactDigest"] = verifiedArtifact });
            var actualManifestPath = Path.Combine(installDir, "kernel-install-manifest.json");
            var receipt = ReceiptOf("INSTALLED", manifest, installDir, actualManifestPath);
            WriteJson(Path.Combine(installDir, "kernel-install-receipt.json"), receipt);
            if (manifestPath != actualManifestPath) WriteJson(manifestPath, manifest);
            return new InstallResult("INSTALLED", outputDir, installDir, manifestPath, manifest, receipt);
        }
        catch
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, recursive: true);
            throw;
        }
        finally
        {
            if (Directory.Exists(artifactsDir)) Directory.Delete(artifactsDir, recursive: true);
        }
    }

    private static string FindSourceRoot() =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "..", ".."));

    private static (string Command, string Log) Publish(string sourceRoot, string rid, string staging, string artifactsDir, string entryPoint)
    {
        var arguments = new List<string>
        {
            "publish", KernelProject, "-c", "Release", "-r", rid, "--self-contained", "-o", staging,
            $"-p:ArtifactsPath={artifactsDir}", $"-p:PathMap={sourceRoot}=/_/",
            "-p:Deterministic=true", "-p:ContinuousIntegrationBuild=true", "-p:DebugType=None", "-p:DebugSymbols=false", "--nologo"
        };
        var start = new ProcessStartInfo("dotnet")
        {
            WorkingDirectory = sourceRoot,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false
        };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        using var process = Process.Start(start)
            ?? throw new KernelInstallException("KERNEL_PUBLISH_FAILED", "dotnet publish could not start.");
        var log = process.StandardOutput.ReadToEnd() + process.StandardError.ReadToEnd();
        process.WaitForExit();
        if (process.ExitCode != 0)
            throw new KernelInstallException("KERNEL_PUBLISH_FAILED", $"dotnet publish failed with exit {process.ExitCode}.", 4,
                new JsonObject { ["rid"] = rid, ["log"] = log.Length > 8192 ? log[^8192..] : log });
        var hostApp = rid.StartsWith("win-", StringComparison.Ordinal) ? "ScenarioKernel.exe" : "ScenarioKernel";
        var published = Path.Combine(staging, hostApp);
        if (!File.Exists(published))
            throw new KernelInstallException("KERNEL_PUBLISH_OUTPUT_MISSING", $"dotnet publish produced no {hostApp}.", 4);
        File.Move(published, Path.Combine(staging, entryPoint), overwrite: true);
        return ($"dotnet publish {KernelProject} -c Release -r {rid} --self-contained -o <staging>", log);
    }

    /// <summary>
    /// The published set the installed entry needs to start, connect and load
    /// the adapter assemblies. An absent required file fails the install closed
    /// before any tree is admitted; the manifest then records what was staged.
    /// </summary>
    public static readonly IReadOnlyList<string> RequiredPublishedAssemblies = new[]
    {
        "Microsoft.Data.SqlClient.dll",
        "ScenarioKernel.Adapters.dll"
    };

    public static JsonArray InspectStagedDependencies(string staging, string rid, string entryPoint)
    {
        var profile = Rids[rid];
        var hostLibrary = profile.HostOs switch
        {
            "windows" => "hostfxr.dll",
            "macos" => "libhostfxr.dylib",
            _ => "libhostfxr.so"
        };
        var required = new List<(string Name, string[] Candidates, bool Native)>
        {
            (entryPoint, [Path.Combine(staging, entryPoint)], false),
            (hostLibrary, [Path.Combine(staging, hostLibrary)], true)
        };
        required.AddRange(RequiredPublishedAssemblies.Select(assembly =>
            (assembly, new[] { Path.Combine(staging, assembly) }, false)));
        if (profile.HostOs == "windows")
            required.Add(("Microsoft.Data.SqlClient.SNI.dll",
                [
                    Path.Combine(staging, "runtimes", rid, "native", "Microsoft.Data.SqlClient.SNI.dll"),
                    Path.Combine(staging, "Microsoft.Data.SqlClient.SNI.dll")
                ], true));
        var records = new JsonArray();
        var missing = new JsonArray();
        foreach (var (name, candidates, native) in required)
        {
            var file = candidates.FirstOrDefault(File.Exists);
            if (file is not null)
            {
                var version = native ? null : AssemblyVersionOf(file);
                JsonNode? versionNode = version is null ? null : JsonValue.Create(version);
                records.Add(new JsonObject
                {
                    ["name"] = name,
                    ["version"] = versionNode,
                    ["kind"] = "dotnet-assembly"
                });
            }
            else
            {
                missing.Add(name);
            }
        }
        if (missing.Count > 0)
            throw new KernelInstallException("KERNEL_RUNTIME_DEPENDENCY_MISSING",
                $"The published self-contained set is missing: {string.Join(", ", missing.Select(item => item!.GetValue<string>()))}.", 4,
                new JsonObject { ["missing"] = missing.DeepClone() });
        return records;
    }

    private static string? AssemblyVersionOf(string file)
    {
        try
        {
            return System.Reflection.AssemblyName.GetAssemblyName(file).Version?.ToString();
        }
        catch
        {
            try { return FileVersionInfo.GetVersionInfo(file).FileVersion; }
            catch { return null; }
        }
    }

    private static void Assemble(string sourceRoot, string staging, string hostOs, string declaredChangeMode)
    {
        var authoritySource = Path.Combine(sourceRoot, MechanicAuthorityRoot.Replace('/', Path.DirectorySeparatorChar));
        if (!Directory.Exists(authoritySource))
            throw new KernelInstallException("KERNEL_SOURCE_ASSET_MISSING", $"Missing {MechanicAuthorityRoot} under the source root.");
        CopyDirectory(authoritySource, Path.Combine(staging, "kernel", "semantic-authority"));
        Directory.CreateDirectory(Path.Combine(staging, "languages"));
        File.WriteAllText(Path.Combine(staging, "languages", ".kernel-install-root"), "sfx-kernel-install-root\n");
        File.WriteAllText(Path.Combine(staging, BootConfigurationName), new JsonObject
        {
            ["configurationType"] = "sfx-database-memory-runtime.v1",
            ["sdaRoot"] = ".",
            // The installed host binds the host-owned ports through its provider
            // authority: the reference host's default, published with the install
            // root. A host that supplies its own authority points this at it.
            ["providerAuthorityPath"] = ReferenceHostAuthorityRef,
            ["declaredChangeMode"] = declaredChangeMode,
            ["credentialVaultStoreLocator"] = VaultRealizations[hostOs]["storeLocator"]!.DeepClone(),
            ["credentialVaultLocatorBindings"] = new JsonObject
            {
                [VaultRealizations["windows"]["storeLocator"]!.GetValue<string>()] = VaultRealizations[hostOs]["storeLocator"]!.DeepClone()
            },
            ["credentialStoreRealization"] = new JsonObject
            {
                ["providerProfileId"] = VaultRealizations[hostOs]["providerProfileId"]!.DeepClone()
            }
        }.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }) + "\n");
    }

    private static void CopyDirectory(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
        {
            var relative = Path.GetRelativePath(source, file);
            var target = Path.Combine(destination, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.Copy(file, target, overwrite: true);
        }
    }

    private static JsonObject ReceiptOf(string status, JsonObject manifest, string installDir, string manifestPath) => new()
    {
        ["receiptType"] = ReceiptType,
        ["status"] = status,
        ["rid"] = manifest["rid"]?.DeepClone(),
        ["kernelLanguage"] = manifest["kernelLanguage"]?.DeepClone(),
        ["entryPoint"] = manifest["entryPoint"]?.DeepClone(),
        ["entryInterpreter"] = manifest["entryInterpreter"]?.DeepClone(),
        ["manifestPath"] = manifestPath,
        ["manifestDigest"] = manifest["manifestDigest"]?.DeepClone(),
        ["artifactDigest"] = manifest["artifactDigest"]?.DeepClone(),
        ["sdaRevision"] = manifest["sdaRevision"]?.DeepClone(),
        ["sourceState"] = manifest["sourceState"]?.DeepClone(),
        ["publishCommand"] = manifest["publishCommand"]?.DeepClone(),
        ["installRoot"] = installDir,
        ["verified"] = true,
        ["observationChannelStatus"] = manifest["observationChannel"]?["status"]?.DeepClone(),
        ["vaultRealizationStatus"] = manifest["vaultRealization"]?["status"]?.DeepClone(),
        ["publishedAt"] = DateTimeOffset.UtcNow.ToString("o")
    };

    public sealed record VerifyResult(string Status, string InstallRoot, string ManifestPath, JsonObject Manifest, string ArtifactDigest, string ManifestDigest);

    public static VerifyResult Verify(string installRoot, string? manifestFile = null)
    {
        installRoot = Path.GetFullPath(installRoot);
        var manifestPath = Path.GetFullPath(manifestFile ?? Path.Combine(installRoot, "kernel-install-manifest.json"));
        if (!File.Exists(manifestPath))
            throw new KernelInstallException("KERNEL_INSTALL_NOT_FOUND", $"No {manifestPath}.");
        var manifest = ReadJson(manifestPath);
        if (manifest["manifestType"]?.GetValue<string>() != ManifestType)
            throw new KernelInstallException("KERNEL_MANIFEST_REJECTED", $"Expected {ManifestType}.");
        var artifactDigest = manifest["artifactDigest"]?.GetValue<string>()
            ?? throw new KernelInstallException("KERNEL_MANIFEST_REJECTED", "Manifest carries no artifact digest.");
        if (Path.GetFileName(installRoot) != artifactDigest["sha256:".Length..])
            throw new KernelInstallException("KERNEL_INSTALL_DIGEST_MISMATCH", $"Install root {installRoot} is not named by {artifactDigest}.");
        if (ManifestDigestOf(manifest) != manifest["manifestDigest"]?.GetValue<string>())
            throw new KernelInstallException("KERNEL_INSTALL_DIGEST_MISMATCH", $"Manifest {manifestPath} does not verify.");
        var recomputed = ArtifactDigestOf(installRoot);
        if (recomputed != artifactDigest)
            throw new KernelInstallException("KERNEL_INSTALL_DIGEST_MISMATCH",
                $"Install tree {installRoot} does not verify against {artifactDigest}.", 4,
                new JsonObject { ["expectedArtifactDigest"] = artifactDigest, ["recomputedArtifactDigest"] = recomputed });
        return new VerifyResult("VERIFIED", installRoot, manifestPath, manifest, artifactDigest, manifest["manifestDigest"]!.GetValue<string>());
    }

    private static string? Git(string sourceRoot, string[] args)
    {
        var start = new ProcessStartInfo("git")
        {
            WorkingDirectory = sourceRoot,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false
        };
        start.ArgumentList.Add("-C");
        start.ArgumentList.Add(sourceRoot);
        foreach (var argument in args) start.ArgumentList.Add(argument);
        using var process = Process.Start(start);
        if (process is null) return null;
        var output = process.StandardOutput.ReadToEnd();
        process.StandardError.ReadToEnd();
        process.WaitForExit();
        return process.ExitCode == 0 ? output.Trim() : null;
    }

}
