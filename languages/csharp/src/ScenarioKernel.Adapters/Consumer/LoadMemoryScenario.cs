using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// An in-memory loading provider for a native C# scenario body. Source is
/// compiled unchanged; only its storage and import boundary are different.
/// Modules are resolved from an in-memory resource map instead of the
/// filesystem, and every resource read is retained as access evidence. This is
/// not a security sandbox or an admitted replacement for the estate execution
/// surface.
/// </summary>
public static class LoadMemoryScenario
{
    public const string Origin = "sidefx-memory://body/";

    public sealed record MemoryFile(string RelativePath, string Content, string Digest);

    // The receipt shape every kernel reads: the plan the receipt carries names its scenario.
    public sealed record MemoryReceipt(string Base, MemoryReceiptPlan Plan);

    public sealed record MemoryReceiptPlan(string ScenarioId);

    public sealed record MemoryPlan(
        IReadOnlyList<MemoryFile> Files,
        IReadOnlyList<MemoryReceipt> Receipts,
        string SelectedScenarioId,
        IReadOnlyList<AdmittedDependency>? AdmittedExternalDependencies = null);

    public sealed record AdmittedDependency(string Name, string? Version = null, string? Specifier = null);

    public sealed record ResourceAccess(string Kind, string Id, string Digest);

    public sealed record ModuleEvidence(string Id, string Digest);

    public sealed record ExternalDependency(string Name, string Version);

    public sealed record MemoryScenario(
        Func<object?, object?> CreateScenario,
        IReadOnlyList<ResourceAccess> Accesses,
        IReadOnlyList<ModuleEvidence> Modules,
        IReadOnlyList<ExternalDependency> ExternalDependencies);

    public static MemoryScenario Load(MemoryPlan plan)
    {
        var files = new Dictionary<string, MemoryFile>(StringComparer.Ordinal);
        foreach (var file in plan.Files)
        {
            if (!file.RelativePath.Contains("/body/", StringComparison.Ordinal)) continue;
            var id = ResourceId(file.RelativePath);
            if (files.ContainsKey(id)) throw new InvalidOperationException("MEMORY_RESOURCE_COLLISION");
            if (Digest(file.Content) != file.Digest)
                throw new InvalidOperationException("MEMORY_RESOURCE_DIGEST_MISMATCH:" + file.RelativePath);
            files[id] = file;
        }

        var accesses = new List<ResourceAccess>();
        MemoryFile Resource(string reference)
        {
            var id = reference;
            if (!files.TryGetValue(id, out var file))
                throw new InvalidOperationException("MEMORY_RESOURCE_UNAVAILABLE:" + id);
            accesses.Add(new ResourceAccess("resource", id, file.Digest));
            return file;
        }

        var external = ExternalDependencyCheck(files.Values, plan.AdmittedExternalDependencies);

        // The plan is admitted whole (resources, dependencies, the selected
        // scenario) before any source is compiled, as every kernel's loader does.
        var entry = plan.Receipts.FirstOrDefault(receipt => receipt.Plan?.ScenarioId == plan.SelectedScenarioId);
        if (entry is null) throw new InvalidOperationException("MEMORY_SELECTED_SCENARIO_MISSING");
        var entryId = Origin + entry.Base + "/body/composition.cs";
        if (!files.ContainsKey(entryId)) throw new InvalidOperationException("MEMORY_RESOURCE_UNAVAILABLE:" + entryId);

        var trees = new List<SyntaxTree>();
        var modules = new List<ModuleEvidence>();
        foreach (var (id, file) in files)
        {
            if (!file.RelativePath.EndsWith(".cs", StringComparison.Ordinal)) continue;
            var loaded = Resource(id);
            trees.Add(CSharpSyntaxTree.ParseText(loaded.Content, new CSharpParseOptions(LanguageVersion.Latest), id));
            modules.Add(new ModuleEvidence(id, loaded.Digest));
        }
        if (trees.Count == 0) throw new InvalidOperationException("MEMORY_MODULE_TYPE_UNSUPPORTED");

        var compilation = CSharpCompilation.Create(
            "sda-memory-scenario-" + Guid.NewGuid().ToString("N"),
            trees,
            CompilationReferences(),
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary, nullableContextOptions: NullableContextOptions.Enable));
        using var assemblyBytes = new MemoryStream();
        var emit = compilation.Emit(assemblyBytes);
        if (!emit.Success)
        {
            var diagnostic = emit.Diagnostics.FirstOrDefault(item => item.Severity == DiagnosticSeverity.Error);
            throw new InvalidOperationException("MEMORY_MODULE_COMPILATION_FAILED:" + diagnostic?.ToString());
        }
        assemblyBytes.Position = 0;
        var assembly = AssemblyLoadContext.Default.LoadFromStream(assemblyBytes);


        var composition = assembly.GetExportedTypes()
            .FirstOrDefault(type => type.Name == "Composition")
            ?? throw new InvalidOperationException("MEMORY_COMPOSITION_ENTRY_MISSING");
        var method = composition.GetMethod("CreateScenario", BindingFlags.Public | BindingFlags.Static)
            ?? throw new InvalidOperationException("MEMORY_COMPOSITION_ENTRY_MISSING");
        var parameters = method.GetParameters();
        object? CreateScenario(object? argument)
        {
            var arguments = parameters.Length == 0 ? null : new[] { argument };
            return method.Invoke(null, arguments);
        }

        return new MemoryScenario(CreateScenario, accesses, modules, external);
    }

    private static string ResourceId(string relativePath)
    {
        if (relativePath.StartsWith("/", StringComparison.Ordinal) ||
            relativePath.Split('/').Contains("..", StringComparer.Ordinal) ||
            relativePath.Contains('?', StringComparison.Ordinal) ||
            relativePath.Contains('#', StringComparison.Ordinal))
            throw new InvalidOperationException("MEMORY_RESOURCE_PATH_INVALID");
        return Origin + relativePath;
    }

    private static string Digest(string content) =>
        "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(content)));

    private static IEnumerable<MetadataReference> CompilationReferences()
    {
        var trusted = (AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string)?
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries) ?? Array.Empty<string>();
        var locations = new HashSet<string>(trusted, StringComparer.OrdinalIgnoreCase)
        {
            typeof(LoadMemoryScenario).Assembly.Location
        };
        return locations.Where(File.Exists).Select(location => MetadataReference.CreateFromFile(location));
    }

    private static IReadOnlyList<ExternalDependency> ExternalDependencyCheck(
        IEnumerable<MemoryFile> files,
        IReadOnlyList<AdmittedDependency>? admittedDeclarations)
    {
        var admitted = (admittedDeclarations ?? Array.Empty<AdmittedDependency>())
            .ToDictionary(entry => entry.Name, StringComparer.OrdinalIgnoreCase);
        var evidence = new List<ExternalDependency>();
        foreach (var (name, declared) in DeclaredDependencies(files))
        {
            if (!admitted.TryGetValue(name, out var entry))
                throw new InvalidOperationException("MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:" + name);
            var observed = ResolveAssemblyVersion(name);
            if (observed is null)
                throw new InvalidOperationException("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + name);
            if ((declared is not null && !string.Equals(observed, declared, StringComparison.Ordinal)) ||
                (entry.Version is not null && !string.Equals(observed, entry.Version, StringComparison.Ordinal)))
                throw new InvalidOperationException("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + name);
            evidence.Add(new ExternalDependency(entry.Name, observed));
        }
        return evidence;
    }

    private static IEnumerable<(string Name, string? Version)> DeclaredDependencies(IEnumerable<MemoryFile> files)
    {
        var declared = new List<(string Name, string? Version)>();
        foreach (var file in files.Where(file => file.RelativePath.EndsWith(".csproj", StringComparison.Ordinal)))
        {
            XDocument document;
            try { document = XDocument.Parse(file.Content); }
            catch (System.Xml.XmlException) { continue; }
            foreach (var reference in document.Descendants()
                .Where(element => element.Name.LocalName is "PackageReference" or "Reference"))
            {
                var include = reference.Attribute("Include")?.Value;
                if (string.IsNullOrEmpty(include)) continue;
                var name = include.Split(',')[0].Trim();
                var version = reference.Attribute("Version")?.Value
                    ?? reference.Elements().FirstOrDefault(element => element.Name.LocalName == "Version")?.Value;
                declared.Add((name, version));
            }
        }
        return declared;
    }

    private static string? ResolveAssemblyVersion(string name)
    {
        var assembly = AppDomain.CurrentDomain.GetAssemblies()
            .FirstOrDefault(loaded => string.Equals(loaded.GetName().Name, name, StringComparison.OrdinalIgnoreCase));
        if (assembly is null)
        {
            try { assembly = Assembly.Load(name); }
            catch (Exception) { return null; }
        }
        var informational = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (!string.IsNullOrEmpty(informational)) return informational.Split('+')[0];
        return assembly.GetName().Version?.ToString(3);
    }
}
