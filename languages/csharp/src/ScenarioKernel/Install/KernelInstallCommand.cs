using System.Text.Json;
using System.Text.Json.Nodes;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// The C# installer's carrier surface, dispatched by the kernel entry before
/// the capability carrier (resolver 0, not a declared operation):
///   ScenarioKernel.exe install   [--rid ...] [--output-dir ...] [--allow-dirty]
///   ScenarioKernel.exe verify    --install-root <dir>
///   ScenarioKernel.exe switch    --estate <dir> (--manifest FILE | --install-root DIR)
///   ScenarioKernel.exe provision [--install-root DIR] [options]   (secret on stdin)
///   ScenarioKernel.exe accept    [--install-root DIR] [options]
/// </summary>
public static class KernelInstallCommand
{
    public const string Help = """
        SideFX C# kernel install (resolver 0)
        Publish the C# ScenarioKernel into a digest-named, immutable install root with
        an admission manifest and a receipt, then switch or verify an estate's process
        deliveries against it.

          ScenarioKernel.exe install [--rid <rid>] [--estate <dir>] [--output-dir <dir>] [options]
          ScenarioKernel.exe verify  --install-root <dir>
          ScenarioKernel.exe switch  --estate <dir> (--manifest FILE | --install-root DIR) [--deliveries a,b] [--delivery-type process|resident]
          ScenarioKernel.exe provision [--install-root DIR] [--estate DIR] [options]   (secret on stdin)
          ScenarioKernel.exe accept  [--install-root DIR] [--manifest FILE] [--timeout MS]
          ScenarioKernel.exe provider add|update --input <spec.json> [--sda-root DIR] [--dry-run]

        Options:
          --rid NAME              win-x64 | osx-x64 | osx-arm64 | linux-x64 | linux-arm64 (default: host)
          --estate DIR            the estate root declaring config/kernel-vault-references.json; install stamps its roster and provision resolves its boot reference
          --output-dir DIR        install root (default: the host OS convention)
          --source-root DIR       SDA checkout (default: the repository above the binary)
          --kernel-language NAME  csharp (default)
          --allow-dirty           admit a working tree; the source state is recorded
          --declared-change-mode MODE  preflight (default) or install: the installed
                                  kernel-host.json mode for the governed declared-change
                                  execution class
          --reference-name NAME   provision: credential reference (default: the estate's declared boot credential reference)
          --replace               provision: explicitly overwrite an existing vault entry
          --store-locator LOC     provision: declared vault locator (default: the host profile location)
          --maximum-secret-bytes N  provision: bound on the secret size (default: 8192)
          --timeout MS            accept: per-invocation bound (default: 600000)
          --help, -h              Show this help

        provision stores the ground credential directly in the declared vault through
        the host's credential-store realization (resolver 0). The secret is read from
        standard input; the command never reads it from the environment and refuses to
        overwrite an existing entry without --replace. A host whose realization is
        unavailable fails closed with VAULT_SEALED.

        accept runs the three recorded acceptance invocations against the admitted
        entry's declared delivery command with every credential environment name
        absent, compares the outcome digests, writes a manifest-stamped
        sfx-kernel-acceptance.v1 receipt next to the install manifest, and exits
        nonzero on any mismatch.

        provider add authors one provider-binding-change.v1 document through the
        declared provider set read, renders the install migration that calls the
        declared model.install_provider_binding_change mechanic, drives the
        standard lifecycle (dry run, from-transaction preflight, install) and
        verifies the installed route with a live invocation. A HELD authoring
        result installs nothing. provider update drives the same lifecycle for an
        intentional revision that names the binding version it supersedes.
        Run `provider add --help` or `provider update --help` for their options.
        """;

    public static async Task<int> RunAsync(string[] argv, TextWriter stdout, TextWriter stderr)
    {
        try
        {
            var mode = argv.Length > 0 && argv[0] is "install" or "verify" or "switch" or "provision" or "accept" ? argv[0] : null;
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
            if (mode == "provision")
            {
                if (!Console.IsInputRedirected)
                    throw new KernelInstallException("CREDENTIAL_SECRET_REQUIRED", "provision reads the secret from stdin; pipe it and re-run.", 2);
                var secret = KernelProvision.ReadSecretFromStandardInput(Console.In);
                stdout.Write(Summarize(KernelProvision.Provision(options, secret)));
                return 0;
            }
            if (mode == "accept")
            {
                var result = KernelAcceptance.Accept(options);
                stdout.Write(Summarize(new JsonObject
                {
                    ["status"] = result.Status,
                    ["kernelLanguage"] = result.Manifest["kernelLanguage"]?.DeepClone(),
                    ["rid"] = result.Manifest["rid"]?.DeepClone(),
                    ["installRoot"] = result.InstallRoot,
                    ["manifest"] = result.ManifestPath,
                    ["manifestDigest"] = result.Manifest["manifestDigest"]?.DeepClone(),
                    ["artifactDigest"] = result.Manifest["artifactDigest"]?.DeepClone(),
                    ["receipt"] = result.ReceiptPath,
                    ["invocations"] = result.Receipt["invocations"]?.DeepClone()
                }));
                return 0;
            }
            throw new KernelInstallException("USAGE_ERROR", "Expected install, verify, switch, provision or accept. Run --help.", 2);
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
            if (token == "--replace") { values["replace"] = true; continue; }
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
                case "--reference-name": values["referenceName"] = value; break;
                case "--store-locator": values["storeLocator"] = value; break;
                case "--maximum-secret-bytes":
                    if (!int.TryParse(value, out var maximumSecretBytes) || maximumSecretBytes < 1)
                        throw new KernelInstallException("USAGE_ERROR", "--maximum-secret-bytes needs a positive integer.", 2);
                    values["maximumSecretBytes"] = maximumSecretBytes;
                    break;
                case "--timeout":
                    if (!int.TryParse(value, out var timeout) || timeout < 1)
                        throw new KernelInstallException("USAGE_ERROR", "--timeout needs a positive integer.", 2);
                    values["timeout"] = timeout;
                    break;
                case "--deliveries":
                    values["deliveries"] = new JsonArray(value.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .Select(item => (JsonNode?)item).ToArray());
                    break;
                case "--delivery-type":
                    if (value is not ("process" or "resident"))
                        throw new KernelInstallException("USAGE_ERROR", "--delivery-type must be process or resident.", 2);
                    values["deliveryType"] = value;
                    break;
                case "--allow-dirty": values["allowDirty"] = true; break;
                case "--replace": values["replace"] = true; break;
                case "--declared-change-mode":
                    if (value is not ("preflight" or "install"))
                        throw new KernelInstallException("USAGE_ERROR", "--declared-change-mode must be preflight or install.", 2);
                    values["declaredChangeMode"] = value;
                    break;
                default: throw new KernelInstallException("USAGE_ERROR", $"Unknown option {option}. Run --help.", 2);
            }
        }
        return values;
    }
}
