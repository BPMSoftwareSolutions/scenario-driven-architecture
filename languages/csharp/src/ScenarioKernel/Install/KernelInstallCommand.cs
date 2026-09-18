using System.Text.Json;
using System.Text.Json.Nodes;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// The C# installer's carrier surface, dispatched by the kernel entry before
/// the capability carrier (resolver 0, not a declared operation):
///   ScenarioKernel.exe install [--rid ...] [--output-dir ...] [--allow-dirty]
///   ScenarioKernel.exe verify  --install-root <dir>
///   ScenarioKernel.exe switch  --estate <dir> (--manifest FILE | --install-root DIR)
/// </summary>
public static class KernelInstallCommand
{
    public const string Help = """
        SideFX C# kernel install (resolver 0)
        Publish the C# ScenarioKernel into a digest-named, immutable install root with
        an admission manifest and a receipt, then switch or verify an estate's process
        deliveries against it.

          ScenarioKernel.exe install [--rid <rid>] [--output-dir <dir>] [options]
          ScenarioKernel.exe verify  --install-root <dir>
          ScenarioKernel.exe switch  --estate <dir> (--manifest FILE | --install-root DIR) [--deliveries a,b]

        Options:
          --rid NAME              win-x64 | osx-x64 | osx-arm64 | linux-x64 | linux-arm64 (default: host)
          --output-dir DIR        install root (default: the host OS convention)
          --source-root DIR       SDA checkout (default: the repository above the binary)
          --kernel-language NAME  csharp (default)
          --allow-dirty           admit a working tree; the source state is recorded
          --help, -h              Show this help
        """;

    public static async Task<int> RunAsync(string[] argv, TextWriter stdout, TextWriter stderr)
    {
        try
        {
            var mode = argv.Length > 0 && argv[0] is "install" or "verify" or "switch" ? argv[0] : null;
            var options = Parse(mode is null ? argv : argv[1..]);
            if (options["help"]?.GetValue<bool>() == true)
            {
                stdout.Write(Help);
                return 0;
            }
            if (mode == "install")
            {
                var result = KernelInstaller.Install(options);
                stdout.Write(Summarize(new JsonObject
                {
                    ["status"] = result.Status,
                    ["kernelLanguage"] = result.Manifest["kernelLanguage"]?.DeepClone(),
                    ["rid"] = result.Manifest["rid"]?.DeepClone(),
                    ["outputDir"] = result.OutputDir,
                    ["installRoot"] = result.InstallDir,
                    ["manifest"] = result.ManifestPath,
                    ["manifestDigest"] = result.Manifest["manifestDigest"]?.DeepClone(),
                    ["artifactDigest"] = result.Manifest["artifactDigest"]?.DeepClone(),
                    ["sdaRevision"] = result.Manifest["sdaRevision"]?.DeepClone(),
                    ["publishCommand"] = result.Manifest["publishCommand"]?.DeepClone()
                }));
                return 0;
            }
            if (mode == "verify")
            {
                var installRoot = OptionalText(options, "installRoot")
                    ?? throw new KernelInstallException("KERNEL_INSTALL_ROOT_REQUIRED", "--install-root is required.", 2);
                var result = KernelInstaller.Verify(installRoot, OptionalText(options, "manifest"));
                stdout.Write(Summarize(new JsonObject
                {
                    ["status"] = result.Status,
                    ["installRoot"] = result.InstallRoot,
                    ["manifest"] = result.ManifestPath,
                    ["kernelLanguage"] = result.Manifest["kernelLanguage"]?.DeepClone(),
                    ["artifactDigest"] = result.ArtifactDigest,
                    ["manifestDigest"] = result.ManifestDigest
                }));
                return 0;
            }
            if (mode == "switch")
            {
                stdout.Write(Summarize(EstateSwitch.Switch(options)));
                return 0;
            }
            throw new KernelInstallException("USAGE_ERROR", "Expected install, verify or switch. Run --help.", 2);
        }
        catch (KernelInstallException error)
        {
            var record = new JsonObject { ["code"] = error.Code, ["message"] = error.Message };
            if (error.Details is not null) record["details"] = error.Details.DeepClone();
            stderr.Write(record.ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
            return error.ExitCode;
        }
        catch (Exception error)
        {
            stderr.Write(new JsonObject { ["code"] = "SIDEFX_FAILURE", ["message"] = error.Message }
                .ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n");
            return 4;
        }
    }

    private static string Summarize(JsonObject value) =>
        value.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n";

    public static JsonObject Parse(string[] argv)
    {
        var values = new JsonObject();
        for (var index = 0; index < argv.Length; index++)
        {
            var token = argv[index];
            if (token is "--help" or "-h") { values["help"] = true; continue; }
            if (token == "--allow-dirty") { values["allowDirty"] = true; continue; }
            if (!token.StartsWith("--", StringComparison.Ordinal))
                throw new KernelInstallException("USAGE_ERROR", $"Unknown operand {token}. Run --help.", 2);
            var separator = token.IndexOf('=');
            var option = separator >= 0 ? token[..separator] : token;
            var value = separator >= 0 ? token[(separator + 1)..] : index + 1 < argv.Length ? argv[++index] : null;
            if (value is null)
                throw new KernelInstallException("USAGE_ERROR", $"Option {option} requires a value.", 2);
            switch (option)
            {
                case "--rid": values["rid"] = value; break;
                case "--output-dir": values["outputDir"] = value; break;
                case "--source-root": values["sourceRoot"] = value; break;
                case "--manifest": values["manifest"] = value; break;
                case "--install-root": values["installRoot"] = value; break;
                case "--estate": values["estate"] = value; break;
                case "--kernel-language": values["kernelLanguage"] = value; break;
                case "--deliveries":
                    values["deliveries"] = new JsonArray(value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .Select(item => (JsonNode?)item).ToArray());
                    break;
                case "--allow-dirty": values["allowDirty"] = true; break;
                default: throw new KernelInstallException("USAGE_ERROR", $"Unknown option {option}. Run --help.", 2);
            }
        }
        return values;
    }
}
