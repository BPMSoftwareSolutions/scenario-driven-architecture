using System.Text.Json;
using System.Text.Json.Nodes;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// Point an sfx-project.v1 estate's process deliveries at an admitted kernel
/// install. Every install is verified before the config is written; the config
/// names no source tree and carries no read grant.
/// </summary>
public static class EstateSwitch
{
    public static JsonObject Switch(JsonObject options)
    {
        var estateOption = OptionalText(options, "estate")
            ?? throw new KernelInstallException("ESTATE_REQUIRED", "--estate is required.", 2);
        var estate = Path.GetFullPath(estateOption);
        var configPath = Path.Combine(estate, "sfx.config.json");
        if (!File.Exists(configPath))
            throw new KernelInstallException("ESTATE_CONFIGURATION_NOT_FOUND", $"No {configPath}.");
        var config = ReadJson(configPath);
        if (config["configurationType"]?.GetValue<string>() != "sfx-project.v1")
            throw new KernelInstallException("ESTATE_CONFIGURATION_REJECTED", "Expected sfx-project.v1.");
        var manifestPath = OptionalText(options, "manifest");
        if (manifestPath is null)
        {
            var declaredRoot = OptionalText(options, "installRoot")
                ?? throw new KernelInstallException("KERNEL_INSTALL_ROOT_REQUIRED", "--manifest or --install-root is required.", 2);
            manifestPath = NewestManifest(Path.GetFullPath(declaredRoot));
        }
        manifestPath = Path.GetFullPath(manifestPath);
        var installRoot = Path.GetDirectoryName(manifestPath)!;
        var verified = KernelInstaller.Verify(installRoot, manifestPath);
        var manifest = verified.Manifest;
        var deliveries = (options["deliveries"] as JsonArray)?
            .Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToList()
            ?? (config["deliveries"] as JsonObject)?.Select(item => item.Key).ToList()
            ?? [];
        if (deliveries.Count == 0)
            throw new KernelInstallException("ESTATE_DELIVERIES_NOT_FOUND", "The estate declares no deliveries.");
        var entry = Path.Combine(installRoot, manifest["entryPoint"]!.GetValue<string>());
        if (!File.Exists(entry))
            throw new KernelInstallException("KERNEL_ENTRY_NOT_FOUND", $"No {entry}.");
        var interpreter = manifest["entryInterpreter"]?.GetValue<string>();
        var rawArgs = (manifest["entryArgs"] as JsonArray)?.Select(item => item!.GetValue<string>()).ToList() ?? [];
        var args = rawArgs.Select(value => value.Replace(InstallRootToken, installRoot)).ToArray();
        var command = string.IsNullOrEmpty(interpreter) ? entry : interpreter;
        // The manifest stays the process acceptance form; the resident delivery
        // is the same declared args with the envelope flag translated, and the
        // config record carries the delivery type the host selects on.
        var deliveryType = OptionalText(options, "deliveryType") ?? "process";
        if (deliveryType is not ("process" or "resident"))
            throw new KernelInstallException("ESTATE_DELIVERY_TYPE_UNSUPPORTED",
                $"Unsupported delivery type {deliveryType}; expected process or resident.", 2);
        if (deliveryType == "resident")
            args = args.Select(value => value == "--stdin-envelope" ? "--resident-envelopes" : value).ToArray();
        if (config["deliveries"] is not JsonObject available)
            throw new KernelInstallException("ESTATE_DELIVERIES_NOT_FOUND", "The estate declares no deliveries.");
        foreach (var id in deliveries)
        {
            if (!available.ContainsKey(id))
                throw new KernelInstallException("ESTATE_DELIVERY_NOT_FOUND", $"The estate declares no delivery {id}.");
            available[id] = new JsonObject
            {
                ["type"] = deliveryType,
                ["command"] = command,
                ["cwd"] = installRoot,
                ["args"] = new JsonArray(args.Select(item => (JsonNode?)item).ToArray())
            };
        }
        File.WriteAllText(configPath, config.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
        return new JsonObject
        {
            ["estate"] = estate,
            ["config"] = configPath,
            ["installRoot"] = installRoot,
            ["manifest"] = manifestPath,
            ["kernelLanguage"] = manifest["kernelLanguage"]?.DeepClone(),
            ["rid"] = manifest["rid"]?.DeepClone(),
            ["manifestDigest"] = verified.ManifestDigest,
            ["artifactDigest"] = verified.ArtifactDigest,
            ["deliveries"] = new JsonArray(deliveries.Select(item => (JsonNode?)item).ToArray()),
            ["deliveryType"] = deliveryType,
            ["command"] = command,
            ["args"] = new JsonArray(args.Select(item => (JsonNode?)item).ToArray())
        };
    }

    private static string NewestManifest(string installRoot)
    {
        // A digest-named install root carries its manifest directly. Switch
        // must admit it the same way accept's ResolveInstallRoot does; only an
        // output directory (which holds digest-named installs) picks the newest
        // child.
        var direct = Path.Combine(installRoot, "kernel-install-manifest.json");
        if (File.Exists(direct)) return direct;
        var candidates = Directory.Exists(installRoot)
            ? Directory.EnumerateDirectories(installRoot)
                .Select(directory => Path.Combine(directory, "kernel-install-manifest.json"))
                .Where(File.Exists)
                .Select(file => (File: file, Modified: File.GetLastWriteTimeUtc(file)))
                .OrderByDescending(item => item.Modified)
                .ToList()
            : [];
        if (candidates.Count == 0)
            throw new KernelInstallException("KERNEL_INSTALL_NOT_FOUND", $"No admitted install under {installRoot}.");
        return candidates[0].File;
    }
}
