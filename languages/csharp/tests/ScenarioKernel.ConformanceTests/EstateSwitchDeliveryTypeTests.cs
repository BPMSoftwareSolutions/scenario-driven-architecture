using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Install;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The installer switch's delivery-type option: the manifest stays the process
/// acceptance form, the estate config records the selected type, and the
/// resident args replace --stdin-envelope with --resident-envelopes.
/// </summary>
public sealed class EstateSwitchDeliveryTypeTests
{
    private static (string Root, string Estate, string Manifest) CreateEstate()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-resident-switch-" + Guid.NewGuid().ToString("N"));
        var staging = Path.Combine(root, "staging");
        Directory.CreateDirectory(staging);
        File.WriteAllText(Path.Combine(staging, "KernelEntry.exe"), "kernel");
        var artifactDigest = KernelInstallContract.ArtifactDigestOf(staging);
        var installRoot = Path.Combine(root, artifactDigest["sha256:".Length..]);
        Directory.Move(staging, installRoot);
        var manifest = new JsonObject
        {
            ["manifestType"] = "sfx-kernel-install-manifest.v1",
            ["kernelLanguage"] = "csharp",
            ["rid"] = "win-x64",
            ["entryPoint"] = "KernelEntry.exe",
            ["entryInterpreter"] = null,
            ["entryArgs"] = new JsonArray("--stdin-envelope", "--config", "kernel-host.json"),
            ["artifactDigest"] = artifactDigest
        };
        manifest["manifestDigest"] = KernelInstallContract.ManifestDigestOf(manifest);
        var manifestPath = Path.Combine(installRoot, "kernel-install-manifest.json");
        File.WriteAllText(manifestPath, manifest.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
        var estate = Path.Combine(root, "estate");
        Directory.CreateDirectory(estate);
        var config = new JsonObject
        {
            ["configurationType"] = "sfx-project.v1",
            ["deliveries"] = new JsonObject
            {
                ["cli"] = new JsonObject
                {
                    ["type"] = "process",
                    ["command"] = "node",
                    ["cwd"] = ".",
                    ["args"] = new JsonArray()
                }
            }
        };
        File.WriteAllText(Path.Combine(estate, "sfx.config.json"),
            config.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
        return (root, estate, manifestPath);
    }

    [Fact]
    public void Switch_resident_translates_the_envelope_flag_and_records_the_type()
    {
        var (root, estate, manifestPath) = CreateEstate();
        try
        {
            var result = EstateSwitch.Switch(new JsonObject
            {
                ["estate"] = estate,
                ["manifest"] = manifestPath,
                ["deliveryType"] = "resident"
            });

            Assert.Equal("resident", result["deliveryType"]!.GetValue<string>());
            var config = KernelInstallContract.ReadJson(Path.Combine(estate, "sfx.config.json"));
            var delivery = config["deliveries"]!["cli"]!.AsObject();
            Assert.Equal("resident", delivery["type"]!.GetValue<string>());
            Assert.Equal(Path.GetDirectoryName(manifestPath), delivery["cwd"]!.GetValue<string>());
            var args = delivery["args"]!.AsArray().Select(item => item!.GetValue<string>()).ToList();
            Assert.Equal(["--resident-envelopes", "--config", "kernel-host.json"], args);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void Switch_defaults_to_the_process_form()
    {
        var (root, estate, manifestPath) = CreateEstate();
        try
        {
            var result = EstateSwitch.Switch(new JsonObject
            {
                ["estate"] = estate,
                ["manifest"] = manifestPath
            });

            Assert.Equal("process", result["deliveryType"]!.GetValue<string>());
            var config = KernelInstallContract.ReadJson(Path.Combine(estate, "sfx.config.json"));
            var delivery = config["deliveries"]!["cli"]!.AsObject();
            Assert.Equal("process", delivery["type"]!.GetValue<string>());
            var args = delivery["args"]!.AsArray().Select(item => item!.GetValue<string>()).ToList();
            Assert.Equal(["--stdin-envelope", "--config", "kernel-host.json"], args);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void Switch_refuses_an_unknown_delivery_type()
    {
        var (root, estate, manifestPath) = CreateEstate();
        try
        {
            var error = Assert.Throws<KernelInstallException>(() => EstateSwitch.Switch(new JsonObject
            {
                ["estate"] = estate,
                ["manifest"] = manifestPath,
                ["deliveryType"] = "socket"
            }));
            Assert.Equal("ESTATE_DELIVERY_TYPE_UNSUPPORTED", error.Code);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void Install_command_parses_the_delivery_type_option()
    {
        var options = KernelInstallCommand.Parse(["--estate", "estate", "--delivery-type", "resident"]);
        Assert.Equal("resident", options["deliveryType"]!.GetValue<string>());
        var usage = Assert.Throws<KernelInstallException>(
            () => KernelInstallCommand.Parse(["--delivery-type", "socket"]));
        Assert.Equal("USAGE_ERROR", usage.Code);
    }
}
