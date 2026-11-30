package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.sha256Hex;

import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.install.KernelInstall;
import scenario.kernel.kernel.install.KernelInstall.KernelInstallError;
import scenario.kernel.platform.SemanticContractCatalogAdmission;

/**
 * The Java bootstrap installer contract (resolver 0), the cases of python
 * {@code tests/conformance/test_kernel_install.py} that the installer carries
 * and csharp {@code KernelInstallLinkTests}: publish, deterministic artifact,
 * versioned install root with manifest and receipt, verify and switch, fail
 * closed on digest mismatch, idempotent by digest.
 *
 * <p>Not applicable to java, recorded rather than passed:
 * {@code test_install_fails_closed_without_a_declared_vault_roster} and both
 * {@code provision} cases (KV-005: the vault roster, the credential store and
 * its realization are host concerns; java refuses {@code --estate} on install
 * and the {@code provision} verb instead), and
 * {@code test_staged_python_dependencies_are_the_installed_runtime_closure} with
 * {@code test_a_missing_declared_python_dependency_fails_staging_closed} (the
 * java kernel has no third-party runtime dependency; the staged set and its
 * fail-closed rule are the kernel's own build, proven below). Unlike python,
 * which drops its install home from the staged tree, java stages its installer
 * with the kernel as csharp and node do, and its dirty scope covers it as node's
 * does. The acceptance cases are {@link KernelAcceptanceConformanceSuite}'s.
 */
public final class KernelInstallConformanceSuite {
    private KernelInstallConformanceSuite() {}

    static final List<String> DECLARED_CREDENTIAL_REFERENCES = List.of(
        "DB_CONNECTION_STRING", "RAPID_API_KEY", "LOC_OPENAI_API_KEY", "LOC_GEMINI_API_KEY", "sidefx-connection-string");

    /** Java's copies of the shared install schemas live next to its installer, as the other kernels' do. */
    static final String INSTALL_HOME = "languages/java/src/main/java/scenario/kernel/kernel/install/";
    static final String MANIFEST_SCHEMA = "sfx-kernel-install-manifest.v1.schema.json";
    static final String RECEIPT_SCHEMA = "sfx-kernel-acceptance.v1.schema.json";

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("KERNEL INSTALL");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        suite.run("host rid and default roots follow the matrix", () -> {
            assertEquals("win-x64", KernelInstall.hostRid("Windows", "AMD64"), "windows");
            assertEquals("osx-arm64", KernelInstall.hostRid("Darwin", "arm64"), "darwin");
            assertEquals("linux-x64", KernelInstall.hostRid("Linux", "x86_64"), "linux");
            assertEquals("osx-arm64", KernelInstall.hostRid("Mac OS X", "aarch64"), "java spelling");
            assertEquals("win-x64", KernelInstall.hostRid("Windows 11", "amd64"), "java spelling");
            KernelInstallError refusal = expectThrows(KernelInstallError.class,
                () -> KernelInstall.hostRid("Plan9", "x64"), "an unknown host");
            assertEquals("KERNEL_RID_UNSUPPORTED", refusal.code(), "code");
            assertEquals(2, refusal.exitCode(), "exit");
            check(KernelInstall.defaultInstallRoot(Map.of("LOCALAPPDATA", "C:\\Users\\dev\\AppData\\Local"), "Windows")
                .toString().replace('\\', '/').endsWith("C:/Users/dev/AppData/Local/sfx/kernel"), "windows root");
            check(KernelInstall.defaultInstallRoot(Map.of("XDG_DATA_HOME", "/data"), "Linux")
                .toString().replace('\\', '/').endsWith("/data/sfx/kernel"), "linux root");
            check(KernelInstall.defaultInstallRoot(Map.of(), "Darwin").toString().replace('\\', '/')
                .endsWith("Library/Application Support/sfx/kernel"), "macos root");
        });

        suite.run("manifest digest is stable and excludes audit fields", () -> {
            Map<String, Object> manifest = manifest("sha256:" + "b".repeat(64), "KernelEntry.class", List.of("{installRoot}/classes"));
            assertEquals(KernelInstall.MANIFEST_TYPE, manifest.get("manifestType"), "manifestType");
            assertEquals("java", manifest.get("kernelLanguage"), "kernelLanguage");
            assertEquals(KernelInstall.manifestDigestOf(manifest), manifest.get("manifestDigest"), "manifestDigest");
            Map<String, Object> withoutAudit = new LinkedHashMap<>(manifest);
            withoutAudit.remove("publishedAt");
            assertEquals(manifest.get("manifestDigest"), KernelInstall.manifestDigestOf(withoutAudit), "audit-free digest");
            Thread.sleep(20);
            Map<String, Object> later = manifest("sha256:" + "b".repeat(64), "KernelEntry.class", List.of("{installRoot}/classes"));
            check(!later.get("publishedAt").equals(manifest.get("publishedAt")), "a later build is stamped later");
            assertEquals(manifest.get("manifestDigest"), later.get("manifestDigest"), "the digest is stable across builds");
            check(!manifest.containsKey("vaultRealization"), "the java manifest carries no vault realization (KV-005)");
            Conformance.assertJson(List.of(), manifest.get("stagedDependencies"), "no third-party dependency is staged");
        });

        suite.run("artifact digest is path and content bound", () -> {
            Path tree = Files.createTempDirectory("sda-java-install-tree");
            Files.writeString(tree.resolve("b.txt"), "second", StandardCharsets.UTF_8);
            Files.writeString(tree.resolve("a.txt"), "first", StandardCharsets.UTF_8);
            String baseline = KernelInstall.artifactDigestOf(tree);
            Files.writeString(tree.resolve("a.txt"), "changed", StandardCharsets.UTF_8);
            check(!baseline.equals(KernelInstall.artifactDigestOf(tree)), "content is bound");
            Files.writeString(tree.resolve("a.txt"), "first", StandardCharsets.UTF_8);
            assertEquals(baseline, KernelInstall.artifactDigestOf(tree), "restored");
            Files.move(tree.resolve("a.txt"), tree.resolve("c.txt"));
            check(!baseline.equals(KernelInstall.artifactDigestOf(tree)), "the path is bound");
            String expected = "sha256:" + sha256Hex("b.txt\t" + sha256Hex("second") + "\nc.txt\t" + sha256Hex("first") + "\n");
            assertEquals(expected, KernelInstall.artifactDigestOf(tree), "one path<TAB>sha256 line per file");
            Files.writeString(tree.resolve(KernelInstall.RECEIPT_NAME), "{}", StandardCharsets.UTF_8);
            assertEquals(expected, KernelInstall.artifactDigestOf(tree), "install metadata is not part of the artifact");
        });

        suite.run("installed links have shared digest and refuse uncontained targets", () -> {
            Path tree = Files.createTempDirectory("sda-java-links");
            Path link = linkTree(tree);
            String lines = "data/value.txt\t" + sha256Hex("value") + "\npackages/value\t" + sha256Hex("symlink\0../data") + "\n";
            assertEquals("sha256:" + sha256Hex(lines), KernelInstall.artifactDigestOf(tree), "shared digest");
            Files.delete(link);
            for (String target : List.of("../missing", "../../", "..", "value", tree.resolve("data").toString())) {
                Files.createSymbolicLink(link, Path.of(target));
                KernelInstallError refusal = expectThrows(KernelInstallError.class,
                    () -> KernelInstall.artifactDigestOf(tree), "link to " + target);
                assertEquals("KERNEL_INSTALL_LINK_REJECTED", refusal.code(), "code for " + target);
                Files.delete(link);
            }
        });

        suite.run("csharp KernelInstallLinkTests: links have shared digest and uncontained targets refuse", () -> {
            Path root = Files.createTempDirectory("sda-links-");
            Path link = linkTree(root);
            assertEquals("sha256:" + sha256Hex("data/value.txt\t" + sha256Hex("value") + "\npackages/value\t"
                + sha256Hex("symlink\0../data") + "\n"), KernelInstall.artifactDigestOf(root), "expected digest");
            Files.delete(link);
            for (String target : List.of("../missing", "../../", "..", "value", root.resolve("data").toString())) {
                Files.createSymbolicLink(link, Path.of(target));
                expectThrows(KernelInstallError.class, () -> KernelInstall.artifactDigestOf(root), "link to " + target);
                Files.delete(link);
            }
        });

        suite.run("install, verify, switch and fail closed", () -> {
            Path output = Files.createTempDirectory("sda-java-install").resolve("kernel");
            Map<String, Object> options = installOptions(output);
            KernelInstall.InstallResult result = KernelInstall.install(options);
            assertEquals("INSTALLED", result.status(), "status");
            assertEquals(string(result.manifest().get("artifactDigest")).substring("sha256:".length()),
                result.installDir().getFileName().toString(), "the install root is named by the artifact digest");
            assertEquals("java", result.manifest().get("kernelLanguage"), "kernelLanguage");
            assertEquals("INSTALLED", object(KernelInstall.readJsonObject(result.installDir().resolve(KernelInstall.RECEIPT_NAME)))
                .get("status"), "receipt");
            assertEquals("sfx-kernel-manifest.v1", KernelInstall.readJsonObject(
                result.installDir().resolve(KernelInstall.COMPATIBILITY_MANIFEST_NAME)).get("manifestType"), "compatibility manifest");

            check(admitted(MANIFEST_SCHEMA, KernelInstall.readJsonObject(result.manifestPath())),
                "the written manifest is admitted by " + MANIFEST_SCHEMA);

            KernelInstall.Verified verified = KernelInstall.verify(result.installDir(), null);
            assertEquals("VERIFIED", verified.status(), "verify");
            assertEquals(result.manifest().get("artifactDigest"), verified.artifactDigest(), "verified digest");

            KernelInstall.InstallResult again = KernelInstall.install(installOptions(output));
            assertEquals("ALREADY_INSTALLED", again.status(), "idempotent by digest");
            assertEquals(result.installDir(), again.installDir(), "same root");
            try (Stream<Path> children = Files.list(output)) {
                check(children.noneMatch(child -> child.getFileName().toString().startsWith(".staging-")),
                    "no staging tree is left behind");
            }

            Path estate = Files.createTempDirectory("sda-java-estate");
            Files.writeString(estate.resolve("sfx.config.json"), JsonDocuments.compact(Map.of(
                "configurationType", "sfx-project.v1",
                "deliveries", Map.of("database-memory", Map.of("type", "process", "command", "old", "cwd", ".", "args", List.of())))),
                StandardCharsets.UTF_8);
            Map<String, Object> switchOptions = new LinkedHashMap<>();
            switchOptions.put("estate", estate.toString());
            switchOptions.put("manifest", result.manifestPath().toString());
            Map<String, Object> switched = KernelInstall.switchEstate(switchOptions);
            assertEquals("java", switched.get("kernelLanguage"), "switched language");
            Map<String, Object> delivery = object(object(KernelInstall.readJsonObject(estate.resolve("sfx.config.json"))
                .get("deliveries")).get("database-memory"));
            assertEquals(KernelInstall.javaExecutable(), delivery.get("command"), "the delivery runs the installing java runtime");
            check(!String.join(" ", stringList(delivery.get("args"))).contains(KernelInstall.INSTALL_ROOT_TOKEN), "token resolved");
            check(string(delivery.get("cwd")).contains(result.installDir().toString()), "cwd is the install root");

            Map<String, Object> direct = new LinkedHashMap<>();
            direct.put("estate", estate.toString());
            direct.put("installRoot", result.installDir().toString());
            assertEquals(result.installDir().toString(), KernelInstall.switchEstate(direct).get("installRoot"),
                "the digest root itself is an admitted install");

            Files.createDirectories(result.installDir().resolve(KernelInstall.MAIN_SOURCE_ROOT).resolve("scenario/kernel/kernel/install"));
            Files.writeString(result.installDir().resolve("tampered.txt"), "tampered", StandardCharsets.UTF_8);
            KernelInstallError refusal = expectThrows(KernelInstallError.class,
                () -> KernelInstall.verify(result.installDir(), null), "a tampered tree");
            assertEquals("KERNEL_INSTALL_DIGEST_MISMATCH", refusal.code(), "code");
        });

        suite.run("the staged set is the kernel's own build and the SDA root files it reads", () -> {
            Path output = Files.createTempDirectory("sda-java-install-set").resolve("kernel");
            KernelInstall.InstallResult result = KernelInstall.install(installOptions(output));
            Path root = result.installDir();
            Path classes = root.resolve(KernelInstall.STAGED_CLASSES);
            check(Files.isRegularFile(root.resolve(string(result.manifest().get("entryPoint")))), "the entry point is staged");
            check(Files.isRegularFile(classes.resolve("scenario/kernel/adapters/JsonDocuments.class")), "kernel classes are staged");
            check(Files.isRegularFile(classes.resolve(KernelInstall.class.getName().replace('.', '/') + ".class")),
                "the installer travels with the entry that dispatches its verbs");
            check(!Files.exists(classes.resolve("scenario/kernel/conformance")), "no test class is staged");
            for (String input : KernelInstall.SDA_ROOT_INPUTS) check(Files.exists(root.resolve(input)), input + " is staged");
            check(Files.isRegularFile(root.resolve("languages/.kernel-install-root")), "install-root marker");
            try (Stream<Path> files = Files.walk(root)) {
                check(files.noneMatch(file -> file.getFileName().toString().endsWith(".jar")), "no third-party jar is staged");
            }
            Map<String, Object> boot = KernelInstall.readJsonObject(root.resolve(KernelInstall.BOOT_CONFIGURATION_NAME));
            assertEquals(".", boot.get("sdaRoot"), "the installed kernel's root is its install root");
            check(!boot.containsKey("providerAuthorityPath"), "nothing is bound unless the host names its authority");
            Conformance.assertJson(List.of("-cp", KernelInstall.INSTALL_ROOT_TOKEN + "/" + KernelInstall.STAGED_CLASSES,
                KernelInstall.ENTRY_CLASS, "--stdin-envelope", "--config", KernelInstall.BOOT_CONFIGURATION_NAME),
                result.manifest().get("entryArgs"), "entry args");
            Process self = new ProcessBuilder(KernelInstall.javaExecutable(), "-cp", classes.toString(),
                KernelInstall.class.getName(), "verify", "--install-root", root.toString())
                .directory(root.toFile()).redirectErrorStream(true).start();
            self.getOutputStream().close();
            String answer = new String(self.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            check(self.waitFor(120, java.util.concurrent.TimeUnit.SECONDS), "the installed installer finished");
            assertEquals(0, self.exitValue(), "the installed tree verifies itself: " + answer);
            assertEquals("VERIFIED", object(JsonDocuments.parse(answer)).get("status"), "self-verification");
        });

        suite.run("a kernel build missing a main class fails staging closed", () -> {
            Path sources = Files.createTempDirectory("sda-java-main");
            Path classes = Files.createTempDirectory("sda-java-classes");
            Path staging = Files.createTempDirectory("sda-java-staging");
            Files.createDirectories(sources.resolve("scenario/kernel/sample"));
            Files.writeString(sources.resolve("scenario/kernel/sample/Present.java"), "", StandardCharsets.UTF_8);
            Files.writeString(sources.resolve("scenario/kernel/sample/Absent.java"), "", StandardCharsets.UTF_8);
            Files.createDirectories(sources.resolve("scenario/kernel/empty"));
            Files.createDirectories(classes.resolve("scenario/kernel/sample"));
            Files.writeString(classes.resolve("scenario/kernel/sample/Present.class"), "class", StandardCharsets.UTF_8);
            KernelInstallError refusal = expectThrows(KernelInstallError.class,
                () -> KernelInstall.stageKernelClasses(classes, sources, staging), "an incomplete build");
            assertEquals("KERNEL_BUILD_OUTPUT_MISSING", refusal.code(), "code");
            Conformance.assertJson(Map.of("missing", List.of("scenario/kernel/sample/Absent.java")), refusal.details(),
                "only the main class without output is missing");
            Files.writeString(classes.resolve("scenario/kernel/sample/Absent.class"), "class", StandardCharsets.UTF_8);
            Files.writeString(classes.resolve("scenario/kernel/sample/Absent$Inner.class"), "inner", StandardCharsets.UTF_8);
            Path complete = Files.createTempDirectory("sda-java-staging");
            assertEquals(KernelInstall.STAGED_CLASSES, KernelInstall.stageKernelClasses(classes, sources, complete), "class path");
            check(Files.isRegularFile(complete.resolve(KernelInstall.STAGED_CLASSES).resolve("scenario/kernel/sample/Absent$Inner.class")),
                "nested classes travel with their package");
        });

        suite.run("install refuses an estate vault roster it cannot stamp, and another kernel language (KV-005)", () -> {
            Map<String, Object> options = installOptions(Files.createTempDirectory("sda-java-install-estate").resolve("kernel"));
            options.put("estate", Files.createTempDirectory("sda-java-estate").toString());
            KernelInstallError refusal = expectThrows(KernelInstallError.class, () -> KernelInstall.install(options), "--estate");
            assertEquals("KERNEL_VAULT_REFERENCES_NOT_APPLICABLE", refusal.code(), "code");
            assertEquals(2, refusal.exitCode(), "exit");
            Map<String, Object> python = installOptions(Files.createTempDirectory("sda-java-install-language").resolve("kernel"));
            python.put("kernelLanguage", "python");
            assertEquals("KERNEL_LANGUAGE_UNSUPPORTED", expectThrows(KernelInstallError.class,
                () -> KernelInstall.install(python), "python").code(), "language");
            Map<String, Object> unbound = installOptions(Files.createTempDirectory("sda-java-install-host").resolve("kernel"));
            unbound.put("providerAuthority", Files.createTempDirectory("sda-java-host").resolve("absent.json").toString());
            assertEquals("KERNEL_PROVIDER_AUTHORITY_NOT_FOUND", expectThrows(KernelInstallError.class,
                () -> KernelInstall.install(unbound), "an absent host authority").code(), "host authority");
        });

        suite.run("switch selects process or resident delivery type", () -> {
            Path install = KernelAcceptanceConformanceSuite.fakeInstall(Files.createTempDirectory("sda-java-switch"),
                KernelAcceptanceConformanceSuite.HELLO_OBSERVED, null,
                List.of("-cp", "{installRoot}/classes", "fake.AcceptanceEntry", "--stdin-envelope", "--config", "kernel-host.json"));
            Path estate = Files.createTempDirectory("sda-java-switch-estate");
            Path config = estate.resolve("sfx.config.json");
            Files.writeString(config, JsonDocuments.compact(Map.of(
                "configurationType", "sfx-project.v1",
                "deliveries", Map.of("database-memory", Map.of("type", "process", "command", "old", "cwd", ".", "args", List.of())))),
                StandardCharsets.UTF_8);
            String manifestPath = install.resolve(KernelInstall.MANIFEST_NAME).toString();
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("estate", estate.toString());
            options.put("manifest", manifestPath);

            assertEquals("process", KernelInstall.switchEstate(options).get("deliveryType"), "default delivery type");
            Map<String, Object> delivery = object(object(KernelInstall.readJsonObject(config).get("deliveries")).get("database-memory"));
            assertEquals("process", delivery.get("type"), "process type");
            Conformance.assertJson(List.of("--stdin-envelope", "--config", "kernel-host.json"),
                stringList(delivery.get("args")).subList(3, 6), "process args");

            options.put("deliveryType", "resident");
            assertEquals("resident", KernelInstall.switchEstate(options).get("deliveryType"), "resident");
            delivery = object(object(KernelInstall.readJsonObject(config).get("deliveries")).get("database-memory"));
            assertEquals("resident", delivery.get("type"), "resident type");
            check(stringList(delivery.get("args")).contains("--resident-envelopes"), "resident flag");
            check(!stringList(delivery.get("args")).contains("--stdin-envelope"), "no one-shot flag");
            check(KernelInstall.readJsonObject(install.resolve(KernelInstall.MANIFEST_NAME)).toString().contains("--stdin-envelope"),
                "the manifest keeps the process form acceptance runs");

            options.put("deliveryType", "loopback");
            KernelInstallError refusal = expectThrows(KernelInstallError.class, () -> KernelInstall.switchEstate(options), "loopback");
            assertEquals("ESTATE_DELIVERY_TYPE_UNSUPPORTED", refusal.code(), "code");
            assertEquals(2, refusal.exitCode(), "exit");

            assertEquals("process", KernelInstall.parse(List.of("switch", "--estate", estate.toString())).get("deliveryType"),
                "parsed default");
            assertEquals("resident", KernelInstall.parse(List.of("switch", "--estate", estate.toString(), "--delivery-type",
                "resident")).get("deliveryType"), "parsed resident");
            options.put("deliveryType", "process");
            options.put("deliveries", List.of("absent-delivery"));
            assertEquals("ESTATE_DELIVERY_NOT_FOUND", expectThrows(KernelInstallError.class,
                () -> KernelInstall.switchEstate(options), "an undeclared delivery").code(), "undeclared delivery");
        });

        suite.run("verify refuses a foreign manifest, a misnamed root and a tampered manifest", () -> {
            Path install = KernelAcceptanceConformanceSuite.fakeInstall(Files.createTempDirectory("sda-java-verify"),
                KernelAcceptanceConformanceSuite.HELLO_OBSERVED, null, null);
            Path manifestPath = install.resolve(KernelInstall.MANIFEST_NAME);
            Map<String, Object> manifest = KernelInstall.readJsonObject(manifestPath);
            assertEquals("VERIFIED", KernelInstall.verify(install, null).status(), "baseline");

            Path misnamed = install.resolveSibling("misnamed");
            Files.move(install, misnamed);
            assertEquals("KERNEL_INSTALL_DIGEST_MISMATCH", expectThrows(KernelInstallError.class,
                () -> KernelInstall.verify(misnamed, null), "misnamed").code(), "misnamed root");
            Files.move(misnamed, install);

            Map<String, Object> tampered = new LinkedHashMap<>(manifest);
            tampered.put("rid", "linux-x64");
            KernelInstall.writeJson(manifestPath, tampered);
            assertEquals("KERNEL_INSTALL_DIGEST_MISMATCH", expectThrows(KernelInstallError.class,
                () -> KernelInstall.verify(install, null), "tampered manifest").code(), "tampered manifest");

            Map<String, Object> foreign = new LinkedHashMap<>(manifest);
            foreign.put("manifestType", "sfx-kernel-manifest.v1");
            KernelInstall.writeJson(manifestPath, foreign);
            assertEquals("KERNEL_MANIFEST_REJECTED", expectThrows(KernelInstallError.class,
                () -> KernelInstall.verify(install, null), "foreign manifest").code(), "foreign manifest");
            Files.delete(manifestPath);
            assertEquals("KERNEL_INSTALL_NOT_FOUND", expectThrows(KernelInstallError.class,
                () -> KernelInstall.verify(install, null), "no manifest").code(), "no manifest");
        });

        suite.run("the install manifest schema admits the java manifest it writes, and refuses what java cannot claim", () -> {
            Path install = KernelAcceptanceConformanceSuite.fakeInstall(Files.createTempDirectory("sda-java-manifest-schema"),
                KernelAcceptanceConformanceSuite.HELLO_OBSERVED, null, null);
            Map<String, Object> written = KernelInstall.readJsonObject(install.resolve(KernelInstall.MANIFEST_NAME));
            check(admitted(MANIFEST_SCHEMA, written), "the written java manifest is admitted");
            check(!written.containsKey("parity") && !written.containsKey("conformanceReceipt"),
                "no parity or conformance receipt is recorded: no live java run has recorded one");

            Map<String, Object> vault = copyOf(written);
            vault.put("vaultRealization", vaultRealization());
            check(!admitted(MANIFEST_SCHEMA, vault), "a java manifest claiming a vault realization is refused (KV-005)");
            Map<String, Object> staged = copyOf(written);
            staged.put("stagedDependencies", List.of(Map.of("name", "ScenarioKernel", "kind", "dotnet-assembly")));
            check(!admitted(MANIFEST_SCHEMA, staged), "a java manifest staging a dependency is refused");
            Map<String, Object> unknown = copyOf(written);
            unknown.put("kernelLanguage", "go");
            check(!admitted(MANIFEST_SCHEMA, unknown), "an undeclared kernel language is refused");
        });

        suite.run("the install manifest schema keeps every constraint of the csharp, node and python manifests", () -> {
            Map<String, Object> java = manifest("sha256:" + "b".repeat(64), "KernelEntry.class", List.of("{installRoot}/classes"));
            Map<String, Object> csharp = copyOf(java);
            csharp.put("kernelLanguage", "csharp");
            csharp.put("stagedDependencies", List.of(Map.of("name", "ScenarioKernel", "kind", "dotnet-assembly")));
            csharp.put("vaultRealization", vaultRealization());
            csharp.put("parity", Map.of("fixture", "hello", "observedPathDigest", KernelAcceptanceConformanceSuite.HELLO_OBSERVED,
                "canonicalGraphDigest", KernelAcceptanceConformanceSuite.HELLO_CANONICAL,
                "realizedGraphDigest", KernelAcceptanceConformanceSuite.HELLO_REALIZED));
            csharp.put("conformanceReceipt", "evidence/kernel-install/live-invoke.csharp.receipt.json");
            check(admitted(MANIFEST_SCHEMA, csharp), "a complete csharp manifest is admitted");
            for (String member : List.of("vaultRealization", "parity", "conformanceReceipt", "stagedDependencies")) {
                Map<String, Object> without = copyOf(csharp);
                without.remove(member);
                check(!admitted(MANIFEST_SCHEMA, without), "a csharp manifest without " + member + " is refused");
            }
            for (String language : List.of("csharp", "node", "python")) {
                Map<String, Object> other = copyOf(csharp);
                other.put("kernelLanguage", language);
                other.put("stagedDependencies", List.of());
                check(!admitted(MANIFEST_SCHEMA, other), "a " + language + " manifest staging nothing is refused");
                Map<String, Object> javaShaped = copyOf(java);
                javaShaped.put("kernelLanguage", language);
                check(!admitted(MANIFEST_SCHEMA, javaShaped), "a " + language + " manifest shaped like java's is refused");
            }
        });

        suite.run("java's install schemas are the shared contract, not a fork", () -> {
            Map<String, Object> canonical = object(Conformance.json("kernel/schemas/" + RECEIPT_SCHEMA));
            Map<String, Object> projected = object(Conformance.json(INSTALL_HOME + RECEIPT_SCHEMA));
            assertEquals("kernel/schemas/" + RECEIPT_SCHEMA, projected.remove("x-projected-from"), "projection marker");
            Conformance.assertJson(canonical, projected, "the receipt schema is the canonical projection");
            for (String home : List.of("languages/python/src/scenario_kernel/kernel/install/", "languages/typescript/src/kernel/install/",
                "languages/csharp/src/ScenarioKernel/Install/")) {
                for (String name : List.of(MANIFEST_SCHEMA, RECEIPT_SCHEMA)) {
                    assertEquals(sha256Hex(Conformance.bytes(home + name)), sha256Hex(Conformance.bytes(INSTALL_HOME + name)),
                        home + name + " is java's copy byte for byte");
                }
            }
        });

        suite.run("the installer carrier: help, verify, usage refusals and provision not carried", () -> {
            Path install = KernelAcceptanceConformanceSuite.fakeInstall(Files.createTempDirectory("sda-java-carrier"),
                KernelAcceptanceConformanceSuite.HELLO_OBSERVED, null, null);
            Carried help = carry(List.of("--help"));
            assertEquals(0, help.exit(), "help exit");
            check(help.out().contains("KernelInstall install"), "help text");
            Carried verify = carry(List.of("verify", "--install-root", install.toString()));
            assertEquals(0, verify.exit(), "verify exit: " + verify.err());
            assertEquals("VERIFIED", object(JsonDocuments.parse(verify.out())).get("status"), "verify summary");
            for (List<String> argv : List.of(List.of("verify"), List.of("frobnicate"), List.of("switch", "--delivery-type", "loopback"),
                List.of("accept", "--timeout", "0"), List.of("install", "--unknown", "x"), List.of("provision"))) {
                Carried refused = carry(argv);
                assertEquals(2, refused.exit(), "exit for " + argv);
                Map<String, Object> record = object(JsonDocuments.parse(refused.err().strip()));
                check(record.get("code") instanceof String && record.get("message") instanceof String, "error record for " + argv);
            }
            assertEquals("KERNEL_PROVISION_NOT_APPLICABLE",
                object(JsonDocuments.parse(carry(List.of("provision", "--estate", "x")).err().strip())).get("code"), "provision");
            Carried missing = carry(List.of("verify", "--install-root", install.resolveSibling("absent").toString()));
            assertEquals(4, missing.exit(), "integrity exit");
            assertEquals("KERNEL_INSTALL_NOT_FOUND", object(JsonDocuments.parse(missing.err().strip())).get("code"), "code");
        });
    }

    // ------------------------------------------------------------------ helpers

    record Carried(int exit, String out, String err) {}

    static Carried carry(List<String> argv) {
        StringWriter out = new StringWriter();
        StringWriter err = new StringWriter();
        int exit = KernelInstall.run(argv, out, err, Map.of());
        return new Carried(exit, out.toString(), err.toString());
    }

    /**
     * Whether java's copy of a shared install schema admits the document, judged
     * by the kernel's schema adapter. The projection marker is dropped first, as
     * the other kernels' projected-schema loaders drop it; a mechanic the adapter
     * cannot judge fails the case instead of reading as a refusal.
     */
    static boolean admitted(String schemaName, Object document) throws Exception {
        Map<String, Object> schema = new LinkedHashMap<>(object(Conformance.json(INSTALL_HOME + schemaName)));
        schema.remove("x-projected-from");
        return SemanticContractCatalogAdmission.matchesSchema(schema, document);
    }

    static Map<String, Object> copyOf(Map<String, Object> document) {
        return object(Conformance.copy(document));
    }

    /** The shape of another kernel's vault realization; java has none to claim (KV-005). */
    static Map<String, Object> vaultRealization() {
        Map<String, Object> vault = new LinkedHashMap<>();
        vault.put("providerProfileId", "sfx-vault-provider.v1");
        vault.put("keystore", "keychain");
        vault.put("storeLocator", "sfx-kernel");
        vault.put("module", "vault-provider");
        vault.put("credentialReferences", DECLARED_CREDENTIAL_REFERENCES);
        vault.put("status", "OBSERVED");
        return vault;
    }

    static Map<String, Object> manifest(String artifactDigest, String entryPoint, List<String> entryArgs) {
        return KernelInstall.buildManifest("win-x64", "a".repeat(40), "clean", "publish", artifactDigest, entryPoint,
            "java", entryArgs);
    }

    /** Options for installing the kernel built here from this checkout; the working tree is admitted and recorded. */
    static Map<String, Object> installOptions(Path output) {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("outputDir", output.toString());
        options.put("sourceRoot", Conformance.root().toString());
        options.put("allowDirty", true);
        options.put("kernelLanguage", "java");
        return options;
    }

    private static Path linkTree(Path root) throws Exception {
        Files.createDirectories(root.resolve("data"));
        Files.createDirectories(root.resolve("packages"));
        Files.writeString(root.resolve("data/value.txt"), "value", StandardCharsets.UTF_8);
        Path link = root.resolve("packages/value");
        Files.createSymbolicLink(link, Path.of("../data"));
        return link;
    }

    static String string(Object value) {
        return Conformance.string(value);
    }

    static List<String> stringList(Object value) {
        List<String> values = new ArrayList<>();
        for (Object item : array(value)) values.add(String.valueOf(item));
        return values;
    }
}
