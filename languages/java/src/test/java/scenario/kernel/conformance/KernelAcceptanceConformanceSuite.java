package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.install.KernelAcceptance;
import scenario.kernel.kernel.install.KernelInstall;
import scenario.kernel.kernel.install.KernelInstall.KernelInstallError;

/**
 * The declared kernel acceptance (python {@code test_kernel_install.py}'s
 * acceptance cases): the installed entry runs once per declared invocation, the
 * shared {@code kernel-acceptance} SEJ program projects and evaluates the
 * declared conditions, and a manifest-stamped receipt is written whether the
 * install is accepted or rejected.
 *
 * <p>The fake entry is a java class staged inside a digest-named install; it
 * answers from its own declared responses and exits 9 when it sees a declared
 * credential name, as python's fake entry does. Beyond python: the suite read
 * through the installed entry, the per-delivery bound, and the java kernel built
 * here installed and accepted end to end under a host provider authority that
 * binds the declared-read port to a pinned bundle (ADR-0020), and refused when
 * nothing is bound (D17).
 *
 * <p>Python's {@code KERNEL_ACCEPTANCE_CREDENTIALS_NOT_DECLARED} has no java
 * counterpart: the names it requires come from the vault roster (KV-005). Java
 * scrubs the names the manifest or the caller declares and its receipt makes no
 * vault-only claim.
 */
public final class KernelAcceptanceConformanceSuite {
    private KernelAcceptanceConformanceSuite() {}

    static final String HELLO_OBSERVED = "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba";
    static final String HELLO_CANONICAL = "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931";
    static final String HELLO_REALIZED = "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de";
    static final String EQUITY_OBSERVED = "sha256:c507678e9cd9600d502a2f86f3fbc9d0c102270be93a571926efc605c19879eb";
    static final String OBJECTIVE_OBSERVED = "sha256:26c85c04c7ed278950d5d108b8568232cb00a742ebb7f3db3c76a8fc0accfb73";
    private static final String HOST_INVARIANCE = "conformance/execution-graph/canonical-graph-host-invariance.v1.json";
    private static final String CAPABILITY = "host-locator-capability";
    private static final String RECEIPT_SCHEMA = KernelInstallConformanceSuite.RECEIPT_SCHEMA;

    private static final String FAKE_ENTRY =
        "package fake;\n"
        + "import java.nio.charset.StandardCharsets;\n"
        + "import java.nio.file.Files;\n"
        + "import java.nio.file.Path;\n"
        + "import java.util.regex.Matcher;\n"
        + "import java.util.regex.Pattern;\n"
        + "/** A fake installed entry answering declared responses from its own install. */\n"
        + "public final class AcceptanceEntry {\n"
        + "  public static void main(String[] args) throws Exception {\n"
        + "    if (System.getenv(\"DB_CONNECTION_STRING\") != null || System.getenv(\"RAPID_API_KEY\") != null) System.exit(9);\n"
        + "    String envelope = new String(System.in.readAllBytes(), StandardCharsets.UTF_8);\n"
        + "    Path root = Path.of(AcceptanceEntry.class.getProtectionDomain().getCodeSource().getLocation().toURI()).getParent();\n"
        + "    Matcher subject = Pattern.compile(\"\\\"subject\\\":\\\"([^\\\"]*)\\\"\").matcher(envelope);\n"
        + "    String key = subject.find() ? subject.group(1)\n"
        + "      : envelope.contains(\"\\\"acceptance-suite\\\"\") ? \"acceptance-suite\" : \"none\";\n"
        + "    Path response = root.resolve(\"responses\").resolve(key + \".json\");\n"
        + "    if (!Files.isRegularFile(response)) System.exit(3);\n"
        + "    if (key.equals(\"conformance-slow\")) Thread.sleep(60000);\n"
        + "    System.out.write(Files.readAllBytes(response));\n"
        + "    System.out.flush();\n"
        + "  }\n"
        + "}\n";

    private static Path fakeEntryClasses;

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("KERNEL ACCEPTANCE");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        suite.run("accept runs the installed entry and writes a manifest-stamped receipt", () -> {
            Map<String, String> environment = new LinkedHashMap<>(System.getenv());
            environment.put("RAPID_API_KEY", "acceptance-decoy-never-observed");
            Path install = fakeInstall(Files.createTempDirectory("sda-java-accept"), HELLO_OBSERVED, null, null);
            Map<String, Object> manifest = KernelInstall.readJsonObject(install.resolve(KernelInstall.MANIFEST_NAME));
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("installRoot", install.toString());
            options.put("credentialNames", KernelInstallConformanceSuite.DECLARED_CREDENTIAL_REFERENCES);
            KernelAcceptance.Accepted accepted = KernelAcceptance.accept(options, environment);
            assertEquals("ACCEPTED", accepted.status(), "status");
            Path receiptPath = install.resolve(KernelAcceptance.RECEIPT_NAME);
            assertEquals(receiptPath, accepted.receiptPath(), "receipt path");
            Map<String, Object> receipt = KernelInstall.readJsonObject(receiptPath);
            assertEquals(KernelAcceptance.RECEIPT_TYPE, receipt.get("receiptType"), "receiptType");
            assertEquals("ACCEPTED", receipt.get("status"), "receipt status");
            assertEquals(manifest.get("manifestDigest"), receipt.get("manifestDigest"), "manifest stamp");
            assertEquals(manifest.get("artifactDigest"), receipt.get("artifactDigest"), "artifact stamp");
            assertEquals("java-conformance-suite", object(receipt.get("suite")).get("suiteId"), "suiteId");
            check(string(object(receipt.get("suite")).get("suiteDigest")).startsWith("sha256:"), "suite digest");
            List<Object> invocations = array(receipt.get("invocations"));
            assertEquals(3, invocations.size(), "invocations");
            for (Object invocation : invocations) check(Boolean.TRUE.equals(object(invocation).get("matched")), "matched " + invocation);
            Map<String, Object> credentials = object(receipt.get("credentialEnvironment"));
            Conformance.assertJson(KernelInstallConformanceSuite.DECLARED_CREDENTIAL_REFERENCES, credentials.get("scrubbed"), "scrubbed");
            check(array(credentials.get("presentBeforeScrub")).contains("RAPID_API_KEY"), "the decoy was present before the scrub");
            assertEquals(false, credentials.get("vaultOnly"), "the java kernel makes no vault-only claim (KV-005)");
            assertEquals("VERIFIED", KernelInstall.verify(install, null).status(), "the acceptance receipt is install metadata");
        });

        suite.run("a java manifest declares no credential name: an undeclared name reaches the child", () -> {
            Map<String, String> environment = new LinkedHashMap<>(System.getenv());
            environment.put("RAPID_API_KEY", "acceptance-decoy");
            Path install = fakeInstall(Files.createTempDirectory("sda-java-accept-undeclared"), HELLO_OBSERVED, null, null);
            KernelInstallError refusal = expectThrows(KernelInstallError.class,
                () -> KernelAcceptance.accept(Map.of("installRoot", install.toString()), environment), "undeclared");
            assertEquals("ACCEPTANCE_REJECTED", refusal.code(), "code");
            Map<String, Object> receipt = KernelInstall.readJsonObject(install.resolve(KernelAcceptance.RECEIPT_NAME));
            assertEquals(9L, object(array(receipt.get("invocations")).get(0)).get("exitCode"), "the child saw the name");
            Conformance.assertJson(List.of(), object(receipt.get("credentialEnvironment")).get("scrubbed"), "nothing scrubbed");
        });

        suite.run("accept evaluates a declared document passed in options", () -> {
            Path install = fakeInstall(Files.createTempDirectory("sda-java-accept-document"), HELLO_OBSERVED, null, null);
            Map<String, Object> document = declaredSuite(HELLO_OBSERVED);
            array(document.get("invocations")).add(JsonDocuments.parse("""
                {"id": "declared-hello-again", "command": "capability invoke declared-hello-again", "operation": "invoke",
                 "request": {"object": "capability", "verb": "invoke", "subject": "conformance-hello", "input": {}},
                 "observed": [{"name": "observedPathDigest", "path": "result.observedPathDigest"}],
                 "expect": [{"label": "recorded-parity", "conditions": [
                   {"condition": "equals", "path": "observedPathDigest", "value": "%s"}]}]}
                """.formatted(HELLO_OBSERVED)));
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("installRoot", install.toString());
            options.put("suiteDocument", document);
            KernelAcceptance.Accepted accepted = KernelAcceptance.accept(options, Map.of());
            List<Object> invocations = array(accepted.receipt().get("invocations"));
            assertEquals(4, invocations.size(), "invocations");
            for (Object invocation : invocations) check(Boolean.TRUE.equals(object(invocation).get("matched")), "matched " + invocation);
        });

        suite.run("accept fails closed on a mismatch and records the rejection", () -> {
            Path install = fakeInstall(Files.createTempDirectory("sda-java-accept-mismatch"), HELLO_OBSERVED, "sha256:" + "0".repeat(64), null);
            KernelInstallError refusal = expectThrows(KernelInstallError.class,
                () -> KernelAcceptance.accept(Map.of("installRoot", install.toString()), Map.of()), "a mismatch");
            assertEquals("ACCEPTANCE_REJECTED", refusal.code(), "code");
            assertEquals(4, refusal.exitCode(), "exit");
            Map<String, Object> receipt = KernelInstall.readJsonObject(install.resolve(KernelAcceptance.RECEIPT_NAME));
            assertEquals("REJECTED", receipt.get("status"), "status");
            assertEquals(false, object(array(receipt.get("invocations")).get(0)).get("matched"), "first invocation");
        });

        suite.run("the acceptance receipt schema admits the java receipts acceptance writes, and refuses a vault-only claim", () -> {
            Path install = fakeInstall(Files.createTempDirectory("sda-java-receipt-schema"), HELLO_OBSERVED, null, null);
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("installRoot", install.toString());
            options.put("credentialNames", KernelInstallConformanceSuite.DECLARED_CREDENTIAL_REFERENCES);
            KernelAcceptance.accept(options, Map.of());
            Map<String, Object> receipt = KernelInstall.readJsonObject(install.resolve(KernelAcceptance.RECEIPT_NAME));
            check(KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, receipt), "the written ACCEPTED receipt is admitted");

            Path mismatched = fakeInstall(Files.createTempDirectory("sda-java-receipt-schema-rejected"), HELLO_OBSERVED,
                "sha256:" + "0".repeat(64), null);
            expectThrows(KernelInstallError.class,
                () -> KernelAcceptance.accept(Map.of("installRoot", mismatched.toString()), Map.of()), "a mismatch");
            Map<String, Object> rejected = KernelInstall.readJsonObject(mismatched.resolve(KernelAcceptance.RECEIPT_NAME));
            assertEquals("REJECTED", rejected.get("status"), "status");
            check(KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, rejected), "the written REJECTED receipt is admitted");

            Map<String, Object> vaultOnly = KernelInstallConformanceSuite.copyOf(receipt);
            object(vaultOnly.get("credentialEnvironment")).put("vaultOnly", true);
            check(!KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, vaultOnly),
                "a java receipt claiming vaultOnly is refused: the java kernel holds no credential store (KV-005)");
            Map<String, Object> vault = KernelInstallConformanceSuite.copyOf(receipt);
            vault.put("vaultRealization", KernelInstallConformanceSuite.vaultRealization());
            check(!KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, vault), "a java receipt carrying a vault realization is refused");

            for (String language : List.of("csharp", "node", "python")) {
                Map<String, Object> other = KernelInstallConformanceSuite.copyOf(vaultOnly);
                other.put("kernelLanguage", language);
                check(KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, other), "a vault-only " + language + " receipt is admitted");
                object(other.get("credentialEnvironment")).put("vaultOnly", false);
                check(!KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, other),
                    "a " + language + " receipt without the vault-only claim is still refused");
            }
        });

        suite.run("declared conditions evaluate projected paths", () -> {
            Map<String, Object> invocation = object(array(declaredSuite(HELLO_OBSERVED).get("invocations")).get(1));
            Map<String, Object> resolved = KernelAcceptance.evaluateDelivery(invocation, 0, delivery("""
                {"result": {"observedPathDigest": "%s", "outcomeVariant": "EQUITY_RESOLVED_VARIANT",
                 "outcome": {"payload": {"symbol": "DECLARED_SYMBOL", "observedPrice": 1.5, "marketState": "REGULAR"}}}}
                """.formatted(EQUITY_OBSERVED)));
            assertEquals(true, resolved.get("matched"), "resolved");
            assertEquals("resolved-live", resolved.get("matchedExpectation"), "resolved label");
            Map<String, Object> unavailable = KernelAcceptance.evaluateDelivery(invocation, 0, delivery("""
                {"result": {"observedPathDigest": "%s", "outcomeVariant": "EQUITY_UNAVAILABLE_VARIANT",
                 "outcome": {"reasonCode": "DECLARED_REASON"}}}
                """.formatted(EQUITY_OBSERVED)));
            assertEquals(true, unavailable.get("matched"), "unavailable");
            assertEquals("declared-unavailable", unavailable.get("matchedExpectation"), "unavailable label");
            Map<String, Object> dead = KernelAcceptance.evaluateDelivery(invocation, 0, delivery("""
                {"result": {"observedPathDigest": "%s", "outcomeVariant": "EQUITY_RESOLVED_VARIANT",
                 "outcome": {"payload": {"symbol": "DECLARED_SYMBOL", "observedPrice": 0, "marketState": "REGULAR"}}}}
                """.formatted(EQUITY_OBSERVED)));
            assertEquals(false, dead.get("matched"), "dead");
            check(string(dead.get("failure")).contains("number-greater-than"), "failure names the condition: " + dead.get("failure"));
            Conformance.assertJson(List.of("equals", "present", "number-greater-than", "empty", "one-of"),
                KernelAcceptance.conditionVocabulary(), "the declared vocabulary");
        });

        suite.run("acceptance environment scrubs every declared credential name", () -> {
            Map<String, String> source = new LinkedHashMap<>();
            source.put("PATH", "/bin");
            source.put("RAPID_API_KEY", "decoy");
            source.put("db_connection_string", "decoy");
            KernelAcceptance.ScrubbedEnvironment scrubbed = KernelAcceptance.acceptanceEnvironment(source,
                List.of("RAPID_API_KEY", "DB_CONNECTION_STRING"));
            Conformance.assertJson(Map.of("PATH", "/bin"), scrubbed.environment(), "environment");
            Conformance.assertJson(List.of("RAPID_API_KEY", "db_connection_string"), scrubbed.presentBeforeScrub(), "present");
            Path root = Files.createTempDirectory("sda-java-resolve");
            Files.writeString(root.resolve(KernelInstall.MANIFEST_NAME), "{}", StandardCharsets.UTF_8);
            KernelInstall.InstallLocation location = KernelInstall.resolveInstallRoot(Map.of("installRoot", root.toString()));
            assertEquals(KernelInstall.MANIFEST_NAME, location.manifestPath().getFileName().toString(), "manifest");
            assertEquals(location.manifestPath().getParent(), location.installRoot(), "root");
            assertEquals(root.getFileName(), location.installRoot().getFileName(), "named root");
            KernelInstallError refusal = expectThrows(KernelInstallError.class, () -> KernelInstall.deliveryCommand(
                Map.of("entryPoint", "KernelEntry.class", "entryArgs", List.of()), root), "no entry args");
            assertEquals("KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED", refusal.code(), "code");
        });

        suite.run("accept reads the suite through the installed entry's acceptance-suite read, and fails closed without one", () -> {
            Path served = Files.createTempDirectory("sda-java-accept-suite-read");
            Path install = fakeInstall(served, HELLO_OBSERVED, null, null, false, true);
            KernelAcceptance.Accepted accepted = KernelAcceptance.accept(Map.of("installRoot", install.toString()), Map.of());
            assertEquals("java-conformance-suite", object(accepted.receipt().get("suite")).get("suiteId"), "served suite");
            Path unserved = fakeInstall(Files.createTempDirectory("sda-java-accept-no-suite"), HELLO_OBSERVED, null, null, false, false);
            KernelInstallError refusal = expectThrows(KernelInstallError.class,
                () -> KernelAcceptance.accept(Map.of("installRoot", unserved.toString()), Map.of()), "no suite");
            assertEquals("KERNEL_ACCEPTANCE_SUITE_NOT_RESOLVED", refusal.code(), "code");
            assertEquals(3L, object(refusal.details()).get("exitCode"), "the entry's exit");
            check(!Files.exists(unserved.resolve(KernelAcceptance.RECEIPT_NAME)), "no receipt without a suite");
        });

        suite.run("accept bounds each delivery: a run past its timeout is killed and refused", () -> {
            Path install = fakeInstall(Files.createTempDirectory("sda-java-accept-timeout"), HELLO_OBSERVED, null, null);
            Map<String, Object> document = object(JsonDocuments.parse("""
                {"suiteType": "sfx-kernel-acceptance-suite.v1", "suiteId": "slow",
                 "invocations": [{"id": "slow", "command": "capability invoke slow", "operation": "invoke",
                   "request": {"object": "capability", "verb": "invoke", "subject": "conformance-slow", "input": {}},
                   "observed": [{"name": "result", "path": "result"}],
                   "expect": [{"label": "answered", "conditions": [{"condition": "present", "path": "result"}]}]}]}
                """));
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("installRoot", install.toString());
            options.put("suiteDocument", document);
            options.put("timeout", 1500L);
            long started = System.nanoTime();
            KernelInstallError refusal = expectThrows(KernelInstallError.class, () -> KernelAcceptance.accept(options, Map.of()), "slow");
            assertEquals("ACCEPTANCE_TIMEOUT", refusal.code(), "code");
            check((System.nanoTime() - started) / 1_000_000L < 30_000L, "the run was killed at its bound");
        });

        Map<String, Object> corpus = Conformance.corpus(HOST_INVARIANCE, "canonical-graph-host-invariance.v1");
        Map<String, Object> fixture = object(Conformance.json(string(object(corpus.get("fixtureRefs")).get("hostLocator"))));
        String pinned = null;
        for (Object raw : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(raw);
            if ("declared-locator-one-digest".equals(vector.get("vectorId"))) {
                pinned = string(object(vector.get("outcome")).get("canonicalGraphDigest"));
            }
        }
        String pinnedDigest = pinned;

        suite.run("the java kernel built here installs, boots under a host binding and is accepted against the pinned digest", () -> {
            Path host = KernelBootConformanceSuite.hostInstallation(object(fixture.get("sources")));
            Map<String, Object> options = KernelInstallConformanceSuite.installOptions(
                Files.createTempDirectory("sda-java-installed-kernel").resolve("kernel"));
            options.put("providerAuthority", host.resolve("host.providers.json").toString());
            KernelInstall.InstallResult installed = KernelInstall.install(options);
            Map<String, Object> accept = new LinkedHashMap<>();
            accept.put("installRoot", installed.installDir().toString());
            accept.put("suiteDocument", compileSuite(pinnedDigest));
            accept.put("timeout", 120_000L);
            KernelAcceptance.Accepted accepted = KernelAcceptance.accept(accept, System.getenv());
            assertEquals("ACCEPTED", accepted.status(), "status");
            Map<String, Object> invocation = object(array(accepted.receipt().get("invocations")).get(0));
            assertEquals(pinnedDigest, object(invocation.get("observed")).get("canonicalGraphDigest"), "the installed kernel's digest");
            assertEquals("pinned-host-invariance", invocation.get("matchedExpectation"), "matched");
            assertEquals("java", accepted.receipt().get("kernelLanguage"), "kernelLanguage");
            assertEquals(installed.manifest().get("manifestDigest"), accepted.receipt().get("manifestDigest"), "manifest stamp");
            check(KernelInstallConformanceSuite.admitted(KernelInstallConformanceSuite.MANIFEST_SCHEMA,
                KernelInstall.readJsonObject(installed.manifestPath())), "the installed kernel's manifest is admitted");
            check(KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, KernelInstall.readJsonObject(accepted.receiptPath())),
                "the installed kernel's receipt is admitted");
        });

        suite.run("an installed java kernel with nothing bound is rejected (D17), and the rejection is recorded", () -> {
            KernelInstall.InstallResult installed = KernelInstall.install(KernelInstallConformanceSuite.installOptions(
                Files.createTempDirectory("sda-java-installed-unbound").resolve("kernel")));
            Map<String, Object> accept = new LinkedHashMap<>();
            accept.put("installRoot", installed.installDir().toString());
            accept.put("suiteDocument", compileSuite(pinnedDigest));
            accept.put("timeout", 120_000L);
            KernelInstallError refusal = expectThrows(KernelInstallError.class,
                () -> KernelAcceptance.accept(accept, System.getenv()), "an unbound kernel");
            assertEquals("ACCEPTANCE_REJECTED", refusal.code(), "code");
            Map<String, Object> receipt = KernelInstall.readJsonObject(installed.installDir().resolve(KernelAcceptance.RECEIPT_NAME));
            assertEquals("REJECTED", receipt.get("status"), "status");
            Map<String, Object> invocation = object(array(receipt.get("invocations")).get(0));
            assertEquals("DECLARED_READ_PORT_NOT_BOUND", invocation.get("errorCode"), "the refusal names the unbound port");
            assertEquals(false, invocation.get("matched"), "matched");
            check(KernelInstallConformanceSuite.admitted(RECEIPT_SCHEMA, receipt), "the recorded rejection is admitted");
        });
    }

    // ------------------------------------------------------------------ fixtures

    private static Map<String, Object> compileSuite(String digest) {
        return object(JsonDocuments.parse("""
            {"suiteType": "sfx-kernel-acceptance-suite.v1", "suiteId": "java-installed-kernel",
             "invocations": [{"id": "declared-compile", "command": "capability compile %s", "operation": "invoke",
               "request": {"object": "capability", "verb": "compile", "subject": "%s"},
               "observed": [{"name": "canonicalGraphDigest", "path": "result.canonicalGraphDigest"}],
               "expect": [{"label": "pinned-host-invariance", "conditions": [
                 {"condition": "equals", "path": "canonicalGraphDigest", "value": "%s"}]}]}]}
            """.formatted(CAPABILITY, CAPABILITY, digest)));
    }

    private static String delivery(String outcome) {
        Map<String, Object> delivery = new LinkedHashMap<>();
        delivery.put("deliveryType", "sfx-command-delivery.v1");
        delivery.put("disposition", "terminated");
        delivery.put("outcome", JsonDocuments.parse(outcome));
        return JsonDocuments.compact(delivery);
    }

    static Map<String, Object> declaredSuite(String helloDigest) {
        return object(JsonDocuments.parse("""
            {"suiteType": "sfx-kernel-acceptance-suite.v1", "suiteId": "java-conformance-suite",
             "invocations": [
              {"id": "declared-hello", "command": "capability invoke declared-hello", "operation": "invoke",
               "request": {"object": "capability", "verb": "invoke", "subject": "conformance-hello", "input": {}},
               "observed": [
                 {"name": "observedPathDigest", "path": "result.observedPathDigest"},
                 {"name": "canonicalGraphDigest", "path": "evidence.graph.canonicalGraphDigest"},
                 {"name": "realizedGraphDigest", "path": "evidence.graph.realizedGraphDigest"}],
               "expect": [{"label": "recorded-parity", "conditions": [
                 {"condition": "equals", "path": "observedPathDigest", "value": "@HELLO@"},
                 {"condition": "equals", "path": "canonicalGraphDigest", "value": "@CANONICAL@"},
                 {"condition": "equals", "path": "realizedGraphDigest", "value": "@REALIZED@"}]}]},
              {"id": "declared-equity", "command": "capability invoke declared-equity", "operation": "invoke",
               "request": {"object": "capability", "verb": "invoke", "subject": "conformance-equity", "input": {}},
               "observed": [
                 {"name": "observedPathDigest", "path": "result.observedPathDigest"},
                 {"name": "outcomeVariant", "path": "result.outcomeVariant"},
                 {"name": "payload", "path": "result.outcome.payload"},
                 {"name": "symbol", "path": "result.outcome.payload.symbol"},
                 {"name": "observedPrice", "path": "result.outcome.payload.observedPrice"},
                 {"name": "marketState", "path": "result.outcome.payload.marketState"},
                 {"name": "reasonCode", "path": "result.outcome.reasonCode"}],
               "expect": [
                 {"label": "resolved-live", "conditions": [
                   {"condition": "equals", "path": "observedPathDigest", "value": "@EQUITY@"},
                   {"condition": "equals", "path": "outcomeVariant", "value": "EQUITY_RESOLVED_VARIANT"},
                   {"condition": "equals", "path": "symbol", "value": "DECLARED_SYMBOL"},
                   {"condition": "number-greater-than", "path": "observedPrice", "value": 0},
                   {"condition": "present", "path": "marketState"}]},
                 {"label": "declared-unavailable", "conditions": [
                   {"condition": "equals", "path": "observedPathDigest", "value": "@EQUITY@"},
                   {"condition": "equals", "path": "outcomeVariant", "value": "EQUITY_UNAVAILABLE_VARIANT"},
                   {"condition": "empty", "path": "payload"},
                   {"condition": "present", "path": "reasonCode"}]}]},
              {"id": "declared-objective", "command": "capability observe declared-objective", "operation": "observe",
               "request": {"object": "capability", "verb": "observe", "subject": "conformance-objective",
                           "observationAltitudes": ["scenario"]},
               "observed": [
                 {"name": "observedPathDigest", "path": "observedPathDigest"},
                 {"name": "overlay", "path": "overlay"},
                 {"name": "story", "path": "story"}],
               "expect": [{"label": "recorded-observation", "conditions": [
                 {"condition": "equals", "path": "observedPathDigest", "value": "@OBJECTIVE@"},
                 {"condition": "present", "path": "overlay"},
                 {"condition": "present", "path": "story"}]}]}]}
            """.replace("@HELLO@", helloDigest).replace("@CANONICAL@", HELLO_CANONICAL).replace("@REALIZED@", HELLO_REALIZED)
            .replace("@EQUITY@", EQUITY_OBSERVED).replace("@OBJECTIVE@", OBJECTIVE_OBSERVED)));
    }

    static Path fakeInstall(Path tmp, String helloObservedDigest, String responseHelloDigest, List<String> entryArgs) throws Exception {
        return fakeInstall(tmp, helloObservedDigest, responseHelloDigest, entryArgs, true, false);
    }

    /** A digest-named install of the fake entry, admitted with a java-built manifest (python {@code _fake_install}). */
    static Path fakeInstall(Path tmp, String helloObservedDigest, String responseHelloDigest, List<String> entryArgs,
        boolean suiteFile, boolean servesSuite) throws Exception {
        String responseDigest = responseHelloDigest == null ? helloObservedDigest : responseHelloDigest;
        Path staging = Files.createDirectories(tmp.resolve("staging"));
        Path entry = Files.createDirectories(staging.resolve("classes/fake")).resolve("AcceptanceEntry.class");
        Files.copy(fakeEntryClasses().resolve("fake/AcceptanceEntry.class"), entry);
        Map<String, Object> suite = declaredSuite(helloObservedDigest);
        if (suiteFile) {
            Files.writeString(staging.resolve(KernelAcceptance.SUITE_FILE_NAME), JsonDocuments.compact(suite), StandardCharsets.UTF_8);
        }
        Path responses = Files.createDirectories(staging.resolve("responses"));
        Files.writeString(responses.resolve("conformance-hello.json"), delivery("""
            {"result": {"observedPathDigest": "%s",
              "outcome": {"contractId": "declared-hello-contract.v1", "payload": {"message": "Hello, World!"}}},
             "evidence": {"graph": {"canonicalGraphDigest": "%s", "realizedGraphDigest": "%s"}}}
            """.formatted(responseDigest, HELLO_CANONICAL, HELLO_REALIZED)), StandardCharsets.UTF_8);
        Files.writeString(responses.resolve("conformance-equity.json"), delivery("""
            {"result": {"observedPathDigest": "%s", "outcomeVariant": "EQUITY_RESOLVED_VARIANT",
              "outcome": {"contractId": "declared-equity-contract.v1",
                          "payload": {"symbol": "DECLARED_SYMBOL", "observedPrice": 354.065, "marketState": "REGULAR"}}}}
            """.formatted(EQUITY_OBSERVED)), StandardCharsets.UTF_8);
        Files.writeString(responses.resolve("conformance-objective.json"), delivery("""
            {"observedPathDigest": "%s", "overlay": {"counts": {"plannedCells": 716, "observedCells": 716}},
             "story": {"scenario": {"scenarioId": "declared-objective"}}, "result": {}, "evidence": {}}
            """.formatted(OBJECTIVE_OBSERVED)), StandardCharsets.UTF_8);
        Files.writeString(responses.resolve("conformance-slow.json"), delivery("{}"), StandardCharsets.UTF_8);
        if (servesSuite) {
            Files.writeString(responses.resolve("acceptance-suite.json"),
                delivery("{\"result\": " + JsonDocuments.compact(suite) + "}"), StandardCharsets.UTF_8);
        }
        String artifactDigest = KernelInstall.artifactDigestOf(staging);
        Path install = tmp.resolve(artifactDigest.substring("sha256:".length()));
        Files.move(staging, install);
        Map<String, Object> manifest = KernelInstall.buildManifest("win-x64", "a".repeat(40), "clean", "publish", artifactDigest,
            "classes/fake/AcceptanceEntry.class", KernelInstall.javaExecutable(),
            entryArgs != null ? entryArgs : List.of("-cp", KernelInstall.INSTALL_ROOT_TOKEN + "/classes", "fake.AcceptanceEntry"));
        KernelInstall.writeJson(install.resolve(KernelInstall.MANIFEST_NAME), manifest);
        return install;
    }

    private static synchronized Path fakeEntryClasses() throws Exception {
        if (fakeEntryClasses == null) fakeEntryClasses = HostModules.compile("fake.AcceptanceEntry", FAKE_ENTRY);
        return fakeEntryClasses;
    }
}
