package scenario.kernel.kernel.install;

import java.io.BufferedWriter;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.UncheckedIOException;
import java.io.Writer;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.jar.JarFile;
import java.util.stream.Stream;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.ExecutionFactEnvelope;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration;

/**
 * SideFX kernel bootstrap installer, resolver (0) for the Java kernel (python
 * {@code kernel/install/kernel_install.py}, csharp {@code Install/KernelInstaller.cs},
 * {@code KernelInstallContract.cs}, {@code EstateSwitch.cs}, {@code KernelInstallCommand.cs}).
 *
 * <p>It stages the Java kernel's own build (the compiled classes of its main
 * packages, or the jar it runs from) with the SDA root files the installed
 * kernel reads, admits the tree by digest into a versioned install root, writes
 * the install manifest and receipt, and verifies or switches an estate's
 * deliveries against it. Digest disagreement fails closed.
 *
 * <p>Not carried (docs/request-java-kernel-parity.md section 2.2): the vault
 * roster and the {@code vaultRealization} manifest member, and {@code provision}
 * (KV-005: no credential store, vault or keychain). The Java kernel has no
 * third-party runtime dependency, so nothing is staged beside its own build and
 * {@code stagedDependencies} is empty. Its declared reads are served only by the
 * provider the host binds to the declared-read port (D17); {@code --provider-authority}
 * names the host's provider authority in the installed boot configuration.
 *
 * <p>Schema: {@code sfx-kernel-install-manifest.v1} and {@code sfx-kernel-acceptance.v1},
 * the shared copies beside this class, whose java branch admits exactly the members
 * above. As in the other kernels, the installer does not read them at runtime; the
 * install and acceptance conformance suites prove what it writes against them.
 */
public final class KernelInstall {
    public static final String MANIFEST_TYPE = "sfx-kernel-install-manifest.v1";
    public static final String REFERENCE_HOST_AUTHORITY =
        "kernel/semantic-authority/consumer/java-reference-host-provider-authority.v1.json";
    public static final String CARRIER_CONTRACT = "sfx-command-delivery.v1";
    public static final String KERNEL_SPECIFICATION = "scenario-kernel.v1";
    public static final String OBSERVATION_PREFIX = "SFX_OBSERVATION";
    public static final String RECEIPT_TYPE = "sfx-kernel-install-receipt.v1";
    public static final String INSTALL_ROOT_TOKEN = "{installRoot}";
    public static final String KERNEL_LANGUAGE = "java";
    public static final String MANIFEST_NAME = "kernel-install-manifest.json";
    public static final String COMPATIBILITY_MANIFEST_NAME = "kernel-manifest.json";
    public static final String RECEIPT_NAME = "kernel-install-receipt.json";
    public static final String BOOT_CONFIGURATION_NAME = "kernel-host.json";
    public static final Set<String> METADATA_FILES = Set.of(MANIFEST_NAME, COMPATIBILITY_MANIFEST_NAME, RECEIPT_NAME,
        "kernel-acceptance-receipt.json", "kernel-acceptance-suite.json");
    public static final List<String> VERBS = List.of("install", "verify", "switch", "provision", "accept");

    /** The host matrix: runtime identifier to host OS and architecture. */
    public record Rid(String hostOs, String hostArch) {}

    public static final Map<String, Rid> RIDS = Map.of(
        "win-x64", new Rid("windows", "x64"),
        "osx-x64", new Rid("macos", "x64"),
        "osx-arm64", new Rid("macos", "arm64"),
        "linux-x64", new Rid("linux", "x64"),
        "linux-arm64", new Rid("linux", "arm64"));

    /** The kernel's main source tree; its packages name the classes an install stages. */
    public static final String MAIN_SOURCE_ROOT = "languages/java/src/main/java";
    public static final String ENTRY_CLASS = "scenario.kernel.kernel.bootstrap.KernelEntry";
    public static final String STAGED_CLASSES = "languages/java/classes";
    /** The SDA root files the installed kernel reads: its semantic authority, the execution-fact kinds mapping and the boot file's contract. */
    public static final List<String> SDA_ROOT_INPUTS = List.of("kernel/semantic-authority", ExecutionFactEnvelope.KINDS_REFERENCE,
        scenario.kernel.kernel.bootstrap.RuntimeConfiguration.BOOT_SCHEMA);

    private static final String HELP = """
        SideFX Java kernel install (resolver 0)
        Stage the Java ScenarioKernel's build into a digest-named, immutable install root
        with an admission manifest and a receipt, then switch or verify an estate's
        deliveries against it.

          KernelInstall install [--rid <rid>] [--output-dir <dir>] [--provider-authority FILE] [options]
          KernelInstall verify  --install-root <dir> [--manifest FILE]
          KernelInstall switch  --estate <dir> (--manifest FILE | --install-root DIR) [--deliveries a,b] [--delivery-type process|resident]
          KernelInstall accept  [--install-root DIR] [--manifest FILE] [--timeout MS] [--credential-names a,b]

        Options:
          --rid NAME                win-x64 | osx-x64 | osx-arm64 | linux-x64 | linux-arm64 (default: host)
          --output-dir DIR          install root (default: the host OS convention)
          --source-root DIR         SDA checkout (default: the repository above the kernel's code location)
          --class-root PATH         the kernel build to stage (default: the installer's own code location)
          --provider-authority FILE the host's provider authority, named in the installed boot configuration
          --kernel-language NAME    java (default)
          --allow-dirty             admit a working tree; the source state is recorded
          --credential-names a,b    accept: environment names the acceptance children must not inherit
          --timeout MS              accept: per-invocation bound (default: 600000)
          --help, -h                Show this help

        The Java kernel carries no credential store or vault (KV-005): install stamps no
        vault roster and provision is not carried. accept runs the declared acceptance
        suite against the admitted entry, writes a manifest-stamped sfx-kernel-acceptance.v1
        receipt next to the install manifest, and exits nonzero on any mismatch.

        Exit 0: installed/already installed/verified/switched/accepted. Exit 2: usage.
        Exit 4: source, build, integrity or acceptance failure.
        """;

    private KernelInstall() {}

    /** An installer refusal: its code, its process exit and optional details. */
    public static final class KernelInstallError extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;
        private final int exitCode;
        private final transient Object details;

        public KernelInstallError(String code, String message) {
            this(code, message, 4, null);
        }

        public KernelInstallError(String code, String message, int exitCode) {
            this(code, message, exitCode, null);
        }

        public KernelInstallError(String code, String message, int exitCode, Object details) {
            super(message);
            this.code = code;
            this.exitCode = exitCode;
            this.details = details;
        }

        public String code() {
            return code;
        }

        public int exitCode() {
            return exitCode;
        }

        public Object details() {
            return details;
        }
    }

    // ------------------------------------------------------------------ digests

    public static String sha256Hex(byte[] value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Sorted-key compact JSON, the manifest and suite digest form (csharp StableJson). */
    public static String stableJson(Object value) {
        return JsonDocuments.canonicalize(value);
    }

    /** The manifest digest: every member except the audit fields {@code manifestDigest} and {@code publishedAt}. */
    public static String manifestDigestOf(Map<String, Object> manifest) {
        Map<String, Object> digestible = new LinkedHashMap<>(manifest);
        digestible.remove("manifestDigest");
        digestible.remove("publishedAt");
        return "sha256:" + sha256Hex(stableJson(digestible).getBytes(StandardCharsets.UTF_8));
    }

    /** Every regular file and link under the root, as sorted posix paths; links are listed, not followed. */
    public static List<String> listFiles(Path root) throws IOException {
        Path base = root.toAbsolutePath().normalize();
        List<String> found = new ArrayList<>();
        Files.walkFileTree(base, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attributes) {
                if (attributes.isSymbolicLink() || attributes.isRegularFile()) found.add(posix(base.relativize(file)));
                return FileVisitResult.CONTINUE;
            }
        });
        found.sort(Comparator.naturalOrder());
        return found;
    }

    public static String artifactDigestOf(Path root) throws IOException {
        return artifactDigestOf(root, METADATA_FILES);
    }

    /**
     * The artifact digest binds every path to its content: one {@code path<TAB>sha256}
     * line per file. A link contributes its contained relative target, so the
     * same tree digests the same on every host; a link that is absolute, dangling,
     * a cycle or escapes the installation fails closed.
     */
    public static String artifactDigestOf(Path root, Set<String> excluded) throws IOException {
        Path base = root.toAbsolutePath().normalize();
        Path real = base.toRealPath();
        List<String> lines = new ArrayList<>();
        for (String relative : listFiles(base)) {
            if (excluded.contains(relative)) continue;
            Path file = base.resolve(relative);
            byte[] content = Files.isSymbolicLink(file)
                ? ("symlink\0" + containedLinkTarget(base, real, file, relative)).getBytes(StandardCharsets.UTF_8)
                : Files.readAllBytes(file);
            lines.add(relative + "\t" + sha256Hex(content));
        }
        return "sha256:" + sha256Hex((String.join("\n", lines) + "\n").getBytes(StandardCharsets.UTF_8));
    }

    private static String containedLinkTarget(Path base, Path real, Path file, String relative) {
        try {
            Path target = Files.readSymbolicLink(file);
            Path parent = file.getParent();
            Path lexical = parent.resolve(target).normalize();
            Path resolved = file.toRealPath();
            if (target.isAbsolute() || !lexical.startsWith(base) || lexical.equals(base)
                || !resolved.startsWith(real) || resolved.equals(real)
                || (Files.isDirectory(resolved) && parent.startsWith(lexical))) {
                throw new IOException("uncontained link");
            }
            return posix(parent.relativize(lexical));
        } catch (IOException | SecurityException | UnsupportedOperationException error) {
            throw new KernelInstallError("KERNEL_INSTALL_LINK_REJECTED",
                "Installed link " + relative + " must resolve inside the installation without a cycle.");
        }
    }

    // ------------------------------------------------------------------ host

    public static String hostRid() {
        return hostRid(System.getProperty("os.name"), System.getProperty("os.arch"));
    }

    /** The runtime identifier of a host named by its system and machine (python, Java or .NET spellings). */
    public static String hostRid(String system, String machine) {
        String name = String.valueOf(system).toLowerCase(Locale.ROOT);
        String architecture = String.valueOf(machine).toLowerCase(Locale.ROOT);
        String os = name.startsWith("windows") ? "win"
            : name.equals("darwin") || name.startsWith("mac") ? "osx"
            : name.equals("linux") ? "linux" : null;
        String arch = switch (architecture) {
            case "x86_64", "amd64", "x64" -> "x64";
            case "arm64", "aarch64" -> "arm64";
            default -> null;
        };
        String rid = os == null || arch == null ? null : os + "-" + arch;
        if (rid == null || !RIDS.containsKey(rid)) {
            throw new KernelInstallError("KERNEL_RID_UNSUPPORTED", "Unsupported host " + system + "/" + machine + ".", 2);
        }
        return rid;
    }

    public static Path defaultInstallRoot() {
        return defaultInstallRoot(System.getenv(), System.getProperty("os.name"));
    }

    /** The host OS convention for install roots. */
    public static Path defaultInstallRoot(Map<String, String> environment, String system) {
        String name = String.valueOf(system).toLowerCase(Locale.ROOT);
        Path home = Path.of(System.getProperty("user.home"));
        if (name.startsWith("windows")) {
            String local = environment.get("LOCALAPPDATA");
            Path base = local == null || local.isEmpty() ? home.resolve("AppData").resolve("Local") : Path.of(local);
            return base.resolve("sfx").resolve("kernel");
        }
        if (name.equals("darwin") || name.startsWith("mac")) {
            return home.resolve("Library").resolve("Application Support").resolve("sfx").resolve("kernel");
        }
        String data = environment.get("XDG_DATA_HOME");
        Path base = data == null || data.isEmpty() ? home.resolve(".local").resolve("share") : Path.of(data);
        return base.resolve("sfx").resolve("kernel");
    }

    private static String git(Path sourceRoot, List<String> arguments) {
        List<String> command = new ArrayList<>(List.of("git", "-C", sourceRoot.toString()));
        command.addAll(arguments);
        try {
            Process process = new ProcessBuilder(command).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            process.getOutputStream().close();
            String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            return process.waitFor() == 0 ? output.strip() : null;
        } catch (IOException error) {
            return null;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    private static boolean windowsHost() {
        return String.valueOf(System.getProperty("os.name")).toLowerCase(Locale.ROOT).startsWith("windows");
    }

    private static String dirty(Path sourceRoot) {
        List<String> scope = new ArrayList<>(List.of("status", "--porcelain", "--", MAIN_SOURCE_ROOT));
        scope.addAll(SDA_ROOT_INPUTS);
        return git(sourceRoot, scope);
    }

    // ------------------------------------------------------------------ manifests

    /**
     * The install manifest. The Java manifest carries no vault realization
     * (KV-005), no staged dependency, and no recorded parity or conformance
     * receipt: no live Java run has recorded one, and the other kernels' recorded
     * digests are not this kernel's evidence.
     */
    public static Map<String, Object> buildManifest(String rid, String revision, String sourceState, String publishCommand,
        String artifactDigest, String entryPoint, String entryInterpreter, List<String> entryArgs) {
        Rid profile = RIDS.get(rid);
        if (profile == null) throw new KernelInstallError("KERNEL_RID_UNSUPPORTED", "Unsupported rid " + rid + ".", 2);
        Map<String, Object> channel = new LinkedHashMap<>();
        channel.put("stream", "stderr");
        channel.put("prefix", OBSERVATION_PREFIX);
        channel.put("status", "OFFERED");
        Map<String, Object> manifest = new LinkedHashMap<>();
        manifest.put("manifestType", MANIFEST_TYPE);
        manifest.put("kernelLanguage", KERNEL_LANGUAGE);
        manifest.put("kernelSpecification", KERNEL_SPECIFICATION);
        manifest.put("hostOs", profile.hostOs());
        manifest.put("hostArch", profile.hostArch());
        manifest.put("rid", rid);
        manifest.put("entryPoint", entryPoint);
        manifest.put("entryInterpreter", entryInterpreter);
        manifest.put("entryArgs", new ArrayList<>(entryArgs));
        manifest.put("carrierContract", CARRIER_CONTRACT);
        manifest.put("observationChannel", channel);
        manifest.put("sdaRevision", revision);
        manifest.put("sourceState", sourceState);
        manifest.put("publishCommand", publishCommand);
        manifest.put("artifactDigest", artifactDigest);
        manifest.put("manifestDigest", null);
        manifest.put("stagedDependencies", new ArrayList<>());
        manifest.put("publishedAt", Instant.now().toString());
        manifest.put("manifestDigest", manifestDigestOf(manifest));
        return manifest;
    }

    public static Map<String, Object> buildCompatibilityManifest(
        String rid, String revision, String artifactDigest, String manifestDigest, String entryPoint) {
        Map<String, Object> four = new LinkedHashMap<>();
        four.put("kernelVersion", revision);
        four.put("rid", rid);
        four.put("entryExecutable", entryPoint);
        four.put("outputDigest", artifactDigest);
        Map<String, Object> manifest = new LinkedHashMap<>();
        manifest.put("manifestType", "sfx-kernel-manifest.v1");
        manifest.putAll(four);
        manifest.put("manifestDigest", manifestDigest);
        manifest.put("compatibilityManifestDigest", "sha256:" + sha256Hex(stableJson(four).getBytes(StandardCharsets.UTF_8)));
        return manifest;
    }

    // ------------------------------------------------------------------ publish

    /** Where the installer's own build lives: a class directory or a jar. */
    public static Path codeSource() {
        try {
            return Path.of(KernelInstall.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toAbsolutePath();
        } catch (URISyntaxException | SecurityException | NullPointerException error) {
            throw new KernelInstallError("KERNEL_BUILD_NOT_FOUND", "The kernel's code location cannot be resolved.");
        }
    }

    /**
     * Stages the kernel's build and returns its class path relative to the
     * staging root. A jar is staged byte for byte; a class directory contributes
     * the compiled classes of every package the main source tree declares (the
     * installer's own included, as csharp's assembly and node's kernel tree carry
     * theirs, so the installed entry can dispatch the verbs it offers). A main
     * source without its compiled class fails closed: the build is incomplete.
     */
    public static String stageKernelClasses(Path classRoot, Path mainSources, Path staging) throws IOException {
        if (Files.isRegularFile(classRoot)) {
            try (JarFile jar = new JarFile(classRoot.toFile())) {
                if (jar.getEntry(ENTRY_CLASS.replace('.', '/') + ".class") == null) {
                    throw new KernelInstallError("KERNEL_BUILD_OUTPUT_MISSING", "The jar " + classRoot + " carries no " + ENTRY_CLASS + ".",
                        4, Map.of("missing", List.of(ENTRY_CLASS)));
                }
            }
            String relative = "languages/java/" + classRoot.getFileName();
            Files.createDirectories(staging.resolve("languages/java"));
            Files.copy(classRoot, staging.resolve(relative));
            return relative;
        }
        if (!Files.isDirectory(classRoot) || !Files.isDirectory(mainSources)) {
            throw new KernelInstallError("KERNEL_BUILD_NOT_FOUND", "No kernel build at " + classRoot + " for " + mainSources + ".");
        }
        List<String> missing = new ArrayList<>();
        List<Path> packages;
        try (Stream<Path> walk = Files.walk(mainSources)) {
            packages = walk.filter(Files::isDirectory).sorted().toList();
        }
        for (Path directory : packages) {
            String packagePath = posix(mainSources.relativize(directory));
            List<Path> sources;
            try (Stream<Path> listing = Files.list(directory)) {
                sources = listing.filter(file -> file.getFileName().toString().endsWith(".java")).sorted().toList();
            }
            if (sources.isEmpty()) continue;
            Path compiled = classRoot.resolve(packagePath);
            for (Path source : sources) {
                String name = source.getFileName().toString();
                if (!Files.isRegularFile(compiled.resolve(name.substring(0, name.length() - ".java".length()) + ".class"))) {
                    missing.add(packagePath + "/" + name);
                }
            }
            if (!Files.isDirectory(compiled)) continue;
            Path target = Files.createDirectories(staging.resolve(STAGED_CLASSES).resolve(packagePath));
            try (Stream<Path> listing = Files.list(compiled)) {
                for (Path file : listing.filter(file -> Files.isRegularFile(file)
                    && file.getFileName().toString().endsWith(".class")).sorted().toList()) {
                    Files.copy(file, target.resolve(file.getFileName().toString()));
                }
            }
        }
        if (!missing.isEmpty()) {
            throw new KernelInstallError("KERNEL_BUILD_OUTPUT_MISSING",
                "The kernel build at " + classRoot + " is missing the classes of " + String.join(", ", missing) + ".",
                4, Map.of("missing", missing));
        }
        return STAGED_CLASSES;
    }

    private static String publish(Path sourceRoot, Path classRoot, Path staging, Path providerAuthority) throws IOException {
        for (String input : SDA_ROOT_INPUTS) {
            Path source = sourceRoot.resolve(input);
            if (!Files.exists(source)) {
                throw new KernelInstallError("KERNEL_SOURCE_ASSET_MISSING", "Missing " + input + " under the source root.");
            }
            copy(source, staging.resolve(input));
        }
        String classPath = stageKernelClasses(classRoot, sourceRoot.resolve(MAIN_SOURCE_ROOT), staging);
        Files.createDirectories(staging.resolve("languages"));
        Files.writeString(staging.resolve("languages/.kernel-install-root"), "sfx-kernel-install-root\n", StandardCharsets.UTF_8);
        Map<String, Object> boot = new LinkedHashMap<>();
        boot.put("configurationType", RuntimeConfiguration.RUNTIME_CONFIGURATION_TYPE);
        boot.put("sdaRoot", ".");
        // The installed host binds the host-owned ports through its provider authority: the
        // host's own when given, else the reference host's default published with the root.
        boot.put("providerAuthorityPath", providerAuthority != null ? providerAuthority.toString()
            : REFERENCE_HOST_AUTHORITY);
        writeJson(staging.resolve(BOOT_CONFIGURATION_NAME), boot);
        return classPath;
    }

    private static void copy(Path source, Path target) throws IOException {
        if (!Files.isDirectory(source)) {
            Files.createDirectories(target.getParent());
            Files.copy(source, target);
            return;
        }
        List<Path> files;
        try (Stream<Path> walk = Files.walk(source)) {
            files = walk.filter(Files::isRegularFile).sorted().toList();
        }
        for (Path file : files) {
            Path destination = target.resolve(posix(source.relativize(file)));
            Files.createDirectories(destination.getParent());
            Files.copy(file, destination);
        }
    }

    // ------------------------------------------------------------------ install

    public record InstallResult(String status, Path outputDir, Path installDir, Path manifestPath,
        Map<String, Object> manifest, Map<String, Object> receipt) {}

    public static InstallResult install(Map<String, Object> options) throws IOException {
        String language = text(options, "kernelLanguage");
        if (language != null && !language.equals(KERNEL_LANGUAGE)) {
            throw new KernelInstallError("KERNEL_LANGUAGE_UNSUPPORTED", "Unsupported kernel language " + language + ".", 2);
        }
        if (text(options, "estate") != null) {
            throw new KernelInstallError("KERNEL_VAULT_REFERENCES_NOT_APPLICABLE",
                "The java installer stamps no vault roster (KV-005): install takes no --estate.", 2);
        }
        String rid = text(options, "rid") == null ? hostRid() : text(options, "rid");
        if (!RIDS.containsKey(rid)) throw new KernelInstallError("KERNEL_RID_UNSUPPORTED", "Unsupported rid " + rid + ".", 2);
        Path outputDir = absolute(text(options, "outputDir") == null ? defaultInstallRoot() : Path.of(text(options, "outputDir")));
        String declaredSource = text(options, "sourceRoot") != null ? text(options, "sourceRoot") : System.getenv("SDA_ROOT");
        Path sourceRoot = absolute(declaredSource == null || declaredSource.isEmpty()
            ? RuntimeConfiguration.sdaKernelRoot() : Path.of(declaredSource));
        Path entry = sourceRoot.resolve(MAIN_SOURCE_ROOT).resolve(ENTRY_CLASS.replace('.', '/') + ".java");
        if (!Files.isRegularFile(entry)) throw new KernelInstallError("KERNEL_SOURCE_NOT_FOUND", "No " + entry + " under " + sourceRoot + ".");
        Path classRoot = text(options, "classRoot") == null ? codeSource() : absolute(Path.of(text(options, "classRoot")));
        Path providerAuthority = null;
        if (text(options, "providerAuthority") != null) {
            providerAuthority = absolute(Path.of(text(options, "providerAuthority")));
            if (!Files.isRegularFile(providerAuthority)) {
                throw new KernelInstallError("KERNEL_PROVIDER_AUTHORITY_NOT_FOUND", "No host provider authority at " + providerAuthority + ".");
            }
        }
        boolean allowDirty = Boolean.TRUE.equals(options.get("allowDirty"));
        String dirty = dirty(sourceRoot);
        if (dirty == null) throw new KernelInstallError("KERNEL_SOURCE_NOT_A_REPOSITORY", sourceRoot + " is not a git checkout.");
        if (!dirty.isEmpty() && !allowDirty) {
            throw new KernelInstallError("KERNEL_SOURCE_DIRTY", "The published inputs are dirty:\n" + dirty);
        }
        String revision = git(sourceRoot, List.of("rev-parse", "HEAD"));
        if (revision == null || revision.isEmpty()) {
            throw new KernelInstallError("KERNEL_SOURCE_REVISION_UNKNOWN", "Cannot resolve the source revision.");
        }
        String sourceState = dirty.isEmpty() ? "clean" : "working-tree";
        Files.createDirectories(outputDir);
        Path staging = Files.createTempDirectory(outputDir, ".staging-");
        try {
            String classPath = publish(sourceRoot, classRoot, staging, providerAuthority);
            String artifactDigest = artifactDigestOf(staging);
            Path installDir = outputDir.resolve(artifactDigest.substring("sha256:".length()));
            String publishCommand = "java -cp " + classRoot + " " + KernelInstall.class.getName() + " install --rid " + rid
                + " --output-dir " + outputDir + " --source-root " + sourceRoot + " --kernel-language " + KERNEL_LANGUAGE
                + (providerAuthority == null ? "" : " --provider-authority " + providerAuthority)
                + (allowDirty ? " --allow-dirty" : "");
            String entryPoint = classPath.equals(STAGED_CLASSES)
                ? classPath + "/" + ENTRY_CLASS.replace('.', '/') + ".class" : classPath;
            List<String> entryArgs = List.of("-cp", INSTALL_ROOT_TOKEN + "/" + classPath, ENTRY_CLASS,
                "--stdin-envelope", "--config", BOOT_CONFIGURATION_NAME);
            Map<String, Object> manifest = buildManifest(rid, revision, sourceState, publishCommand, artifactDigest,
                entryPoint, javaExecutable(), entryArgs);
            Map<String, Object> compatibility = buildCompatibilityManifest(rid, revision, artifactDigest,
                String.valueOf(manifest.get("manifestDigest")), entryPoint);
            Path manifestPath = text(options, "manifest") == null ? installDir.resolve(MANIFEST_NAME)
                : absolute(Path.of(text(options, "manifest")));
            Path actualManifest = installDir.resolve(MANIFEST_NAME);
            if (Files.exists(installDir)) {
                if (!Files.isRegularFile(actualManifest)) {
                    throw new KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH", "Install root " + installDir + " has no manifest.");
                }
                Map<String, Object> existing = readJsonObject(actualManifest);
                String recomputed = artifactDigestOf(installDir);
                if (!artifactDigest.equals(existing.get("artifactDigest"))
                    || !manifestDigestOf(existing).equals(existing.get("manifestDigest"))
                    || !recomputed.equals(artifactDigest) || !rid.equals(existing.get("rid"))
                    || !KERNEL_LANGUAGE.equals(existing.get("kernelLanguage"))) {
                    throw new KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH",
                        "Existing install " + installDir + " does not verify against " + artifactDigest + ".", 4,
                        Map.of("expectedArtifactDigest", artifactDigest, "recomputedArtifactDigest", recomputed));
                }
                Map<String, Object> receipt = receiptOf("ALREADY_INSTALLED", existing, installDir, actualManifest);
                writeJson(installDir.resolve(RECEIPT_NAME), receipt);
                return new InstallResult("ALREADY_INSTALLED", outputDir, installDir, actualManifest, existing, receipt);
            }
            Files.move(staging, installDir);
            writeJson(actualManifest, manifest);
            writeJson(installDir.resolve(COMPATIBILITY_MANIFEST_NAME), compatibility);
            String verified = artifactDigestOf(installDir);
            if (!verified.equals(artifactDigest)) {
                throw new KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH",
                    "Installed tree " + installDir + " does not verify against " + artifactDigest + ".", 4,
                    Map.of("expectedArtifactDigest", artifactDigest, "recomputedArtifactDigest", verified));
            }
            Map<String, Object> receipt = receiptOf("INSTALLED", manifest, installDir, actualManifest);
            writeJson(installDir.resolve(RECEIPT_NAME), receipt);
            if (!manifestPath.equals(actualManifest)) writeJson(manifestPath, manifest);
            return new InstallResult("INSTALLED", outputDir, installDir, manifestPath, manifest, receipt);
        } finally {
            if (Files.exists(staging)) deleteTree(staging);
        }
    }

    /** The installing JVM's launcher: the installed entry runs under the same Java runtime (python records sys.executable). */
    public static String javaExecutable() {
        return Path.of(System.getProperty("java.home"), "bin", windowsHost() ? "java.exe" : "java").toString();
    }

    private static Map<String, Object> receiptOf(String status, Map<String, Object> manifest, Path installDir, Path manifestPath) {
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("receiptType", RECEIPT_TYPE);
        receipt.put("status", status);
        for (String member : List.of("rid", "kernelLanguage", "entryPoint", "entryInterpreter")) receipt.put(member, manifest.get(member));
        receipt.put("manifestPath", manifestPath.toString());
        for (String member : List.of("manifestDigest", "artifactDigest", "sdaRevision")) receipt.put(member, manifest.get(member));
        receipt.put("sourceState", manifest.getOrDefault("sourceState", "clean"));
        receipt.put("publishCommand", manifest.get("publishCommand"));
        receipt.put("installRoot", installDir.toString());
        receipt.put("verified", true);
        receipt.put("observationChannelStatus", manifest.get("observationChannel") instanceof Map<?, ?> channel ? channel.get("status") : null);
        receipt.put("vaultRealizationStatus", manifest.get("vaultRealization") instanceof Map<?, ?> vault ? vault.get("status") : null);
        receipt.put("publishedAt", Instant.now().toString());
        return receipt;
    }

    // ------------------------------------------------------------------ verify

    public record Verified(String status, Path installRoot, Path manifestPath, Map<String, Object> manifest,
        String artifactDigest, String manifestDigest) {}

    public static Verified verify(Path installRoot, Path manifestFile) throws IOException {
        Path root = absolute(installRoot);
        Path manifestPath = manifestFile == null ? root.resolve(MANIFEST_NAME) : absolute(manifestFile);
        if (!Files.isRegularFile(manifestPath)) throw new KernelInstallError("KERNEL_INSTALL_NOT_FOUND", "No " + manifestPath + ".");
        Map<String, Object> manifest = readJsonObject(manifestPath);
        if (!MANIFEST_TYPE.equals(manifest.get("manifestType"))) {
            throw new KernelInstallError("KERNEL_MANIFEST_REJECTED", "Expected " + MANIFEST_TYPE + ".");
        }
        if (!(manifest.get("artifactDigest") instanceof String artifactDigest) || !artifactDigest.startsWith("sha256:")) {
            throw new KernelInstallError("KERNEL_MANIFEST_REJECTED", "Manifest carries no artifact digest.");
        }
        if (root.getFileName() == null || !root.getFileName().toString().equals(artifactDigest.substring("sha256:".length()))) {
            throw new KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH", "Install root " + root + " is not named by " + artifactDigest + ".");
        }
        if (!manifestDigestOf(manifest).equals(manifest.get("manifestDigest"))) {
            throw new KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH", "Manifest " + manifestPath + " does not verify.");
        }
        String recomputed = artifactDigestOf(root);
        if (!recomputed.equals(artifactDigest)) {
            throw new KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH",
                "Install tree " + root + " does not verify against " + artifactDigest + ".", 4,
                Map.of("expectedArtifactDigest", artifactDigest, "recomputedArtifactDigest", recomputed));
        }
        return new Verified("VERIFIED", root, manifestPath, manifest, artifactDigest, String.valueOf(manifest.get("manifestDigest")));
    }

    // ------------------------------------------------------------------ switch

    /**
     * Points an sfx-project.v1 estate's deliveries at an admitted install. This
     * writes the estate's local configuration file only; it touches no estate
     * database. The install is verified first; the delivery type selects the
     * envelope flag while the manifest keeps the process form acceptance runs.
     */
    public static Map<String, Object> switchEstate(Map<String, Object> options) throws IOException {
        String estateOption = text(options, "estate");
        if (estateOption == null) throw new KernelInstallError("ESTATE_REQUIRED", "--estate is required.", 2);
        Path estate = absolute(Path.of(estateOption));
        Path configPath = estate.resolve("sfx.config.json");
        if (!Files.isRegularFile(configPath)) throw new KernelInstallError("ESTATE_CONFIGURATION_NOT_FOUND", "No " + configPath + ".");
        Map<String, Object> config = readJsonObject(configPath);
        if (!"sfx-project.v1".equals(config.get("configurationType"))) {
            throw new KernelInstallError("ESTATE_CONFIGURATION_REJECTED", "Expected sfx-project.v1.");
        }
        String deliveryType = text(options, "deliveryType") == null ? "process" : text(options, "deliveryType");
        if (!deliveryType.equals("process") && !deliveryType.equals("resident")) {
            throw new KernelInstallError("ESTATE_DELIVERY_TYPE_UNSUPPORTED", "--delivery-type must be process or resident.", 2,
                Map.of("deliveryType", deliveryType));
        }
        Path manifestPath;
        if (text(options, "manifest") != null) {
            manifestPath = absolute(Path.of(text(options, "manifest")));
        } else if (text(options, "installRoot") != null) {
            manifestPath = newestManifest(absolute(Path.of(text(options, "installRoot"))));
        } else {
            throw new KernelInstallError("KERNEL_INSTALL_ROOT_REQUIRED", "--manifest or --install-root is required.", 2);
        }
        Path installRoot = manifestPath.getParent();
        Verified verified = verify(installRoot, manifestPath);
        Map<String, Object> manifest = verified.manifest();
        Map<String, Object> available = config.get("deliveries") instanceof Map<?, ?> declared ? cast(declared) : new LinkedHashMap<>();
        List<String> deliveries = options.get("deliveries") instanceof List<?> requested && !requested.isEmpty()
            ? requested.stream().map(String::valueOf).toList() : new ArrayList<>(available.keySet());
        if (deliveries.isEmpty()) throw new KernelInstallError("ESTATE_DELIVERIES_NOT_FOUND", "The estate declares no deliveries.");
        Path entry = installRoot.resolve(String.valueOf(manifest.get("entryPoint")));
        if (!Files.exists(entry)) throw new KernelInstallError("KERNEL_ENTRY_NOT_FOUND", "No " + entry + ".");
        List<String> args = new ArrayList<>();
        for (Object value : manifest.get("entryArgs") instanceof List<?> list ? list : List.of()) {
            String argument = String.valueOf(value).replace(INSTALL_ROOT_TOKEN, installRoot.toString());
            args.add(deliveryType.equals("resident") && argument.equals("--stdin-envelope") ? "--resident-envelopes" : argument);
        }
        String interpreter = manifest.get("entryInterpreter") instanceof String text && !text.isEmpty() ? text : null;
        String command = interpreter == null ? entry.toString() : interpreter;
        for (String delivery : deliveries) {
            if (!available.containsKey(delivery)) {
                throw new KernelInstallError("ESTATE_DELIVERY_NOT_FOUND", "The estate declares no delivery " + delivery + ".");
            }
            Map<String, Object> record = new LinkedHashMap<>();
            record.put("type", deliveryType);
            record.put("command", command);
            record.put("cwd", installRoot.toString());
            record.put("args", args);
            available.put(delivery, record);
        }
        config.put("deliveries", available);
        writeJson(configPath, config);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("estate", estate.toString());
        result.put("config", configPath.toString());
        result.put("installRoot", installRoot.toString());
        result.put("manifest", manifestPath.toString());
        result.put("kernelLanguage", manifest.get("kernelLanguage"));
        result.put("rid", manifest.get("rid"));
        result.put("manifestDigest", verified.manifestDigest());
        result.put("artifactDigest", verified.artifactDigest());
        result.put("deliveries", deliveries);
        result.put("deliveryType", deliveryType);
        result.put("command", command);
        result.put("args", args);
        return result;
    }

    /** A digest-named install root carries its manifest; an output directory yields its newest admitted install. */
    private static Path newestManifest(Path installRoot) throws IOException {
        Path direct = installRoot.resolve(MANIFEST_NAME);
        if (Files.isRegularFile(direct)) return direct;
        Path newest = null;
        if (Files.isDirectory(installRoot)) {
            try (Stream<Path> children = Files.list(installRoot)) {
                for (Path candidate : children.map(child -> child.resolve(MANIFEST_NAME)).filter(Files::isRegularFile).toList()) {
                    if (newest == null || Files.getLastModifiedTime(candidate).compareTo(Files.getLastModifiedTime(newest)) > 0) {
                        newest = candidate;
                    }
                }
            }
        }
        if (newest == null) throw new KernelInstallError("KERNEL_INSTALL_NOT_FOUND", "No admitted install under " + installRoot + ".");
        return newest;
    }

    // ------------------------------------------------------------------ acceptance seams

    public record InstallLocation(Path installRoot, Path manifestPath) {}

    /** The admitted install an acceptance runs against: an explicit manifest, an install root, or the newest under the default root. */
    public static InstallLocation resolveInstallRoot(Map<String, Object> options) throws IOException {
        if (text(options, "manifest") != null) {
            Path manifestPath = absolute(Path.of(text(options, "manifest")));
            return new InstallLocation(manifestPath.getParent(), manifestPath);
        }
        Path root = absolute(text(options, "installRoot") == null ? defaultInstallRoot() : Path.of(text(options, "installRoot")));
        if (!Files.isRegularFile(root.resolve(MANIFEST_NAME)) && !Files.isDirectory(root)) {
            throw new KernelInstallError("KERNEL_INSTALL_NOT_FOUND", "No " + root + ".");
        }
        Path manifestPath = newestManifest(root);
        return new InstallLocation(manifestPath.getParent(), manifestPath);
    }

    public record DeliveryCommand(String command, List<String> arguments, Path entryPath) {}

    /** The admitted entry's declared delivery command, with the install root token resolved. */
    public static DeliveryCommand deliveryCommand(Map<String, Object> manifest, Path installRoot) {
        if (!(manifest.get("entryPoint") instanceof String entryPoint) || entryPoint.isEmpty()) {
            throw new KernelInstallError("KERNEL_MANIFEST_REJECTED", "The manifest carries no entry point.");
        }
        Path entryPath = absolute(installRoot.resolve(entryPoint));
        List<String> arguments = new ArrayList<>();
        for (Object value : manifest.get("entryArgs") instanceof List<?> list ? list : List.of()) {
            arguments.add(String.valueOf(value).replace(INSTALL_ROOT_TOKEN, installRoot.toString()));
        }
        if (arguments.isEmpty()) {
            throw new KernelInstallError("KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED",
                "The manifest records no entry arguments; the declared delivery command cannot be run for acceptance.");
        }
        String interpreter = manifest.get("entryInterpreter") instanceof String text && !text.isEmpty() ? text : null;
        return new DeliveryCommand(interpreter == null ? entryPath.toString() : interpreter, arguments, entryPath);
    }

    // ------------------------------------------------------------------ files

    public static Map<String, Object> readJsonObject(Path file) throws IOException {
        Object parsed;
        try {
            String text = Files.readString(file, StandardCharsets.UTF_8);
            parsed = JsonDocuments.parse(text.startsWith("﻿") ? text.substring(1) : text);
        } catch (IllegalArgumentException error) {
            parsed = null;
        }
        if (!(parsed instanceof Map<?, ?> object)) throw new KernelInstallError("KERNEL_MANIFEST_REJECTED", "No JSON object at " + file + ".");
        return cast(object);
    }

    public static void writeJson(Path file, Object value) throws IOException {
        Files.createDirectories(file.toAbsolutePath().getParent());
        Files.writeString(file, pretty(value) + "\n", StandardCharsets.UTF_8);
    }

    /** Two-space indented JSON with members in their own order (the other kernels' written form). */
    public static String pretty(Object value) {
        StringBuilder output = new StringBuilder();
        pretty(value, output, "");
        return output.toString();
    }

    private static void pretty(Object value, StringBuilder output, String indent) {
        String inner = indent + "  ";
        if (value instanceof Map<?, ?> map && !map.isEmpty()) {
            output.append("{\n");
            int index = 0;
            for (Map.Entry<?, ?> member : map.entrySet()) {
                output.append(inner).append(JsonDocuments.compact(String.valueOf(member.getKey()))).append(": ");
                pretty(member.getValue(), output, inner);
                output.append(++index < map.size() ? ",\n" : "\n");
            }
            output.append(indent).append('}');
        } else if (value instanceof List<?> list && !list.isEmpty()) {
            output.append("[\n");
            for (int index = 0; index < list.size(); index++) {
                output.append(inner);
                pretty(list.get(index), output, inner);
                output.append(index + 1 < list.size() ? ",\n" : "\n");
            }
            output.append(indent).append(']');
        } else {
            output.append(JsonDocuments.compact(value));
        }
    }

    static void deleteTree(Path root) throws IOException {
        Files.walkFileTree(root, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attributes) throws IOException {
                Files.delete(file);
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult postVisitDirectory(Path directory, IOException error) throws IOException {
                if (error != null) throw error;
                Files.delete(directory);
                return FileVisitResult.CONTINUE;
            }
        });
    }

    static String text(Map<String, Object> options, String key) {
        return options.get(key) instanceof String text && !text.isEmpty() ? text : null;
    }

    private static Path absolute(Path path) {
        return path.toAbsolutePath().normalize();
    }

    private static String posix(Path relative) {
        return relative.toString().replace('\\', '/');
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> cast(Map<?, ?> value) {
        return (Map<String, Object>) value;
    }

    // ------------------------------------------------------------------ carrier

    /** Parses the installer's options (one vocabulary for every verb, as the csharp carrier does). */
    public static Map<String, Object> parse(List<String> argv) {
        Map<String, Object> values = new LinkedHashMap<>();
        int start = 0;
        if (!argv.isEmpty() && VERBS.contains(argv.get(0))) {
            values.put("mode", argv.get(0));
            start = 1;
        }
        if ("switch".equals(values.get("mode"))) values.put("deliveryType", "process");
        for (int index = start; index < argv.size(); index++) {
            String token = argv.get(index);
            if (token.equals("--help") || token.equals("-h")) {
                values.put("help", true);
                continue;
            }
            if (token.equals("--allow-dirty")) {
                values.put("allowDirty", true);
                continue;
            }
            if (!token.startsWith("--")) throw new KernelInstallError("USAGE_ERROR", "Unknown operand " + token + ". Run --help.", 2);
            int separator = token.indexOf('=');
            String option = separator >= 0 ? token.substring(0, separator) : token;
            String value = separator >= 0 ? token.substring(separator + 1) : index + 1 < argv.size() ? argv.get(++index) : null;
            if (value == null) throw new KernelInstallError("USAGE_ERROR", "Option " + option + " requires a value.", 2);
            switch (option) {
                case "--rid" -> values.put("rid", value);
                case "--output-dir" -> values.put("outputDir", value);
                case "--source-root" -> values.put("sourceRoot", value);
                case "--class-root" -> values.put("classRoot", value);
                case "--kernel-language" -> values.put("kernelLanguage", value);
                case "--manifest" -> values.put("manifest", value);
                case "--install-root" -> values.put("installRoot", value);
                case "--estate" -> values.put("estate", value);
                case "--provider-authority" -> values.put("providerAuthority", value);
                case "--deliveries" -> values.put("deliveries", list(value));
                case "--credential-names" -> values.put("credentialNames", list(value));
                case "--delivery-type" -> {
                    if (!value.equals("process") && !value.equals("resident")) {
                        throw new KernelInstallError("USAGE_ERROR", "--delivery-type must be process or resident.", 2);
                    }
                    values.put("deliveryType", value);
                }
                case "--timeout" -> {
                    long timeout;
                    try {
                        timeout = Long.parseLong(value);
                    } catch (NumberFormatException error) {
                        timeout = 0;
                    }
                    if (timeout < 1 || timeout > Integer.MAX_VALUE) {
                        throw new KernelInstallError("USAGE_ERROR", "--timeout needs a positive integer.", 2);
                    }
                    values.put("timeout", timeout);
                }
                default -> throw new KernelInstallError("USAGE_ERROR", "Unknown option " + option + ". Run --help.", 2);
            }
        }
        return values;
    }

    private static List<String> list(String value) {
        List<String> items = new ArrayList<>();
        for (String item : value.split(",")) if (!item.strip().isEmpty()) items.add(item.strip());
        return items;
    }

    public static int run(List<String> argv, Writer out, Writer err) {
        return run(argv, out, err, System.getenv());
    }

    /** Runs one installer command; the environment is the one acceptance children inherit, less the declared names. */
    public static int run(List<String> argv, Writer out, Writer err, Map<String, String> environment) {
        try {
            try {
                if (argv.isEmpty() || argv.get(0).equals("--help") || argv.get(0).equals("-h")) {
                    out.write(HELP);
                    return 0;
                }
                Map<String, Object> options = parse(argv);
                if (Boolean.TRUE.equals(options.get("help"))) {
                    out.write(HELP);
                    return 0;
                }
                Object mode = options.get("mode");
                if ("install".equals(mode)) {
                    InstallResult result = install(options);
                    Map<String, Object> summary = new LinkedHashMap<>();
                    summary.put("status", result.status());
                    summary.put("kernelLanguage", result.manifest().get("kernelLanguage"));
                    summary.put("rid", result.manifest().get("rid"));
                    summary.put("outputDir", result.outputDir().toString());
                    summary.put("installRoot", result.installDir().toString());
                    summary.put("manifest", result.manifestPath().toString());
                    for (String member : List.of("manifestDigest", "artifactDigest", "sdaRevision", "publishCommand")) {
                        summary.put(member, result.manifest().get(member));
                    }
                    out.write(pretty(summary) + "\n");
                    return 0;
                }
                if ("verify".equals(mode)) {
                    if (text(options, "installRoot") == null) {
                        throw new KernelInstallError("KERNEL_INSTALL_ROOT_REQUIRED", "--install-root is required.", 2);
                    }
                    Verified verified = verify(Path.of(text(options, "installRoot")),
                        text(options, "manifest") == null ? null : Path.of(text(options, "manifest")));
                    Map<String, Object> summary = new LinkedHashMap<>();
                    summary.put("status", verified.status());
                    summary.put("installRoot", verified.installRoot().toString());
                    summary.put("manifest", verified.manifestPath().toString());
                    summary.put("kernelLanguage", verified.manifest().get("kernelLanguage"));
                    summary.put("artifactDigest", verified.artifactDigest());
                    summary.put("manifestDigest", verified.manifestDigest());
                    out.write(pretty(summary) + "\n");
                    return 0;
                }
                if ("switch".equals(mode)) {
                    out.write(pretty(switchEstate(options)) + "\n");
                    return 0;
                }
                if ("provision".equals(mode)) {
                    throw new KernelInstallError("KERNEL_PROVISION_NOT_APPLICABLE",
                        "The java kernel carries no credential store, vault or keychain (KV-005); a credential reaches it only"
                            + " through a provider the host binds.", 2);
                }
                if ("accept".equals(mode)) {
                    KernelAcceptance.Accepted accepted = KernelAcceptance.accept(options, environment);
                    Map<String, Object> summary = new LinkedHashMap<>();
                    summary.put("status", accepted.status());
                    summary.put("kernelLanguage", accepted.manifest().get("kernelLanguage"));
                    summary.put("rid", accepted.manifest().get("rid"));
                    summary.put("installRoot", accepted.installRoot().toString());
                    summary.put("manifest", accepted.manifestPath().toString());
                    summary.put("manifestDigest", accepted.manifest().get("manifestDigest"));
                    summary.put("artifactDigest", accepted.manifest().get("artifactDigest"));
                    summary.put("receipt", accepted.receiptPath().toString());
                    summary.put("invocations", accepted.receipt().get("invocations"));
                    out.write(pretty(summary) + "\n");
                    return 0;
                }
                throw new KernelInstallError("USAGE_ERROR", "Expected install, verify, switch, provision or accept. Run --help.", 2);
            } catch (KernelInstallError error) {
                Map<String, Object> record = new LinkedHashMap<>();
                record.put("code", error.code());
                record.put("message", error.getMessage());
                if (error.details() != null) record.put("details", error.details());
                err.write(JsonDocuments.compact(record) + "\n");
                return error.exitCode();
            } catch (IOException | RuntimeException error) {
                Map<String, Object> record = new LinkedHashMap<>();
                record.put("code", "SIDEFX_FAILURE");
                record.put("message", String.valueOf(error.getMessage()));
                err.write(JsonDocuments.compact(record) + "\n");
                return 4;
            } finally {
                out.flush();
                err.flush();
            }
        } catch (IOException closed) {
            throw new UncheckedIOException(closed);
        }
    }

    /** The installer's process entry: UTF-8 on every stream, the exit code is the command's. */
    public static void main(String[] args) {
        Writer out = new BufferedWriter(new OutputStreamWriter(new FileOutputStream(FileDescriptor.out), StandardCharsets.UTF_8));
        Writer err = new OutputStreamWriter(new FileOutputStream(FileDescriptor.err), StandardCharsets.UTF_8);
        System.exit(run(List.of(args), out, err, System.getenv()));
    }
}
