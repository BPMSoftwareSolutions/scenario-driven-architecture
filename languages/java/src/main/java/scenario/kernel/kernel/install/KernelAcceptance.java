package scenario.kernel.kernel.install;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationProgram;
import scenario.kernel.adapters.SemanticTransformationRefusalException;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration;
import scenario.kernel.kernel.install.KernelInstall.KernelInstallError;

/**
 * The declared kernel acceptance evaluator for the Java resolver home (python
 * {@code kernel/install/kernel_acceptance.py}, csharp {@code Install/KernelAcceptance.cs}).
 *
 * <p>The suite is declared data ({@code sfx-kernel-acceptance-suite.v1}). Every
 * decision (suite admission, observed-path projection, the condition
 * vocabulary, delivery evaluation) is the shared {@code kernel-acceptance} SEJ
 * program, and every envelope the shared {@code command-envelope} program, both
 * loaded from the kernel's own pinned bundles; this body only runs the admitted
 * entry, stamps the receipt and fails closed. It interprets no invocation
 * identity.
 *
 * <p>The child environment is a pure filter: every declared credential name is
 * removed, case-insensitively. The names are the ones the admitted manifest
 * declares, if it declares any, and the ones the caller declares. A Java
 * manifest declares none: the vault roster is KV-005 and the Java kernel reads
 * no environment credential, so its receipt makes no vault-only claim.
 */
public final class KernelAcceptance {
    public static final String RECEIPT_TYPE = "sfx-kernel-acceptance.v1";
    public static final String RECEIPT_NAME = "kernel-acceptance-receipt.json";
    public static final String SUITE_TYPE = "sfx-kernel-acceptance-suite.v1";
    public static final String SUITE_FILE_NAME = "kernel-acceptance-suite.json";
    public static final int DEFAULT_TIMEOUT_MS = 600_000;
    private static final String CONSUMER_AUTHORITY = "kernel/semantic-authority/consumer";
    private static final Map<String, SemanticTransformationProgram> PROGRAMS = new ConcurrentHashMap<>();

    private KernelAcceptance() {}

    // ------------------------------------------------------------------ shared programs

    private static SemanticTransformationProgram program(String name) {
        return PROGRAMS.computeIfAbsent(name, KernelAcceptance::load);
    }

    private static Map<String, Object> bundle(String name) {
        try {
            Path root = RuntimeConfiguration.sdaKernelRoot().resolve(CONSUMER_AUTHORITY);
            return KernelInstall.readJsonObject(root.resolve(name + ".sej.bundle.v1.json"));
        } catch (IOException | IllegalStateException | KernelInstallError error) {
            throw new KernelInstallError("SEJ_AUTHORITY_MISSING", "Missing admitted " + name + " authority.");
        }
    }

    private static SemanticTransformationProgram load(String name) {
        Map<String, Object> bundle = bundle(name);
        Path root = RuntimeConfiguration.sdaKernelRoot().resolve(CONSUMER_AUTHORITY);
        try {
            return SemanticTransformationProgram.load(
                Files.readAllBytes(root.resolve(String.valueOf(bundle.get("authorityRef")))),
                Files.readAllBytes(root.resolve(String.valueOf(bundle.get("profileRef")))),
                bundle);
        } catch (IOException error) {
            throw new KernelInstallError("SEJ_AUTHORITY_MISSING", "Missing admitted " + name + " authority.");
        } catch (SemanticTransformationRefusalException refusal) {
            throw new KernelInstallError(refusal.getCode(), refusal.getMessage());
        }
    }

    /** The pinned digest of the acceptance decisions this evaluator executes. */
    public static String semanticAuthorityDigest() {
        return String.valueOf(bundle("kernel-acceptance").get("authorityDigest"));
    }

    private static Object decision(String name, String entry, Object value) {
        try {
            return program(name).execute(entry, value);
        } catch (SemanticTransformationRefusalException refusal) {
            throw new KernelInstallError(refusal.getCode(), refusal.getMessage());
        } catch (KernelInstallError error) {
            throw error;
        } catch (RuntimeException error) {
            throw new KernelInstallError("SEJ_EXECUTION_REJECTED", String.valueOf(error.getMessage()));
        }
    }

    private static Object acceptanceDecision(String entry, Object value) {
        return decision("kernel-acceptance", entry, value);
    }

    public static Map<String, Object> constructInvocationEnvelope(Map<String, Object> invocation) {
        return KernelInstall.cast((Map<?, ?>) decision("command-envelope", "construct-invocation-envelope", invocation));
    }

    public static Map<String, Object> constructSuiteReadEnvelope() {
        return KernelInstall.cast((Map<?, ?>) decision("command-envelope", "construct-suite-read-envelope", new LinkedHashMap<>()));
    }

    @SuppressWarnings("unchecked")
    public static List<String> conditionVocabulary() {
        return (List<String>) acceptanceDecision("condition-vocabulary", null);
    }

    // ------------------------------------------------------------------ value seams over the shared decisions

    public static Map<String, Object> validateSuite(Object suite) {
        return KernelInstall.cast((Map<?, ?>) acceptanceDecision("validate-suite", suite));
    }

    public static Object walk(Object root, Object path) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("root", root);
        input.put("path", path);
        return acceptanceDecision("walk", input);
    }

    public static Map<String, Object> projectObserved(Object outcome, Object observed) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("outcome", outcome);
        input.put("observed", observed);
        return KernelInstall.cast((Map<?, ?>) acceptanceDecision("project-observed", input));
    }

    public static String evaluateCondition(Map<String, Object> observed, Object condition) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("observed", observed);
        input.put("condition", condition);
        return (String) acceptanceDecision("evaluate-condition", input);
    }

    public record ExpectationResult(String matchedExpectation, String failure) {}

    public static ExpectationResult evaluateExpectations(Map<String, Object> observed, Object expect) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("observed", observed);
        input.put("expect", expect);
        Map<String, Object> result = KernelInstall.cast((Map<?, ?>) acceptanceDecision("evaluate-expectations", input));
        return new ExpectationResult((String) result.get("matchedExpectation"), (String) result.get("failure"));
    }

    /** One declared invocation against one delivery: projected observed paths, then the declared alternatives. */
    public static Map<String, Object> evaluateDelivery(Map<String, Object> invocation, int exitCode, String standardOutput) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("invocation", invocation);
        input.put("exitCode", (long) exitCode);
        input.put("standardOutput", standardOutput);
        return KernelInstall.cast((Map<?, ?>) acceptanceDecision("evaluate-delivery", input));
    }

    // ------------------------------------------------------------------ environment

    public record ScrubbedEnvironment(Map<String, String> environment, List<String> presentBeforeScrub) {}

    /** The child environment with every declared name removed, case-insensitively, so the same names are absent on every host. */
    public static ScrubbedEnvironment acceptanceEnvironment(Map<String, String> environment, List<String> credentialNames) {
        Set<String> forbidden = new LinkedHashSet<>();
        for (String name : credentialNames) forbidden.add(name.toUpperCase(Locale.ROOT));
        Map<String, String> scrubbed = new TreeMap<>();
        List<String> present = new ArrayList<>();
        for (Map.Entry<String, String> entry : environment.entrySet()) {
            if (forbidden.contains(entry.getKey().toUpperCase(Locale.ROOT))) present.add(entry.getKey());
            else scrubbed.put(entry.getKey(), entry.getValue());
        }
        present.sort(String::compareTo);
        return new ScrubbedEnvironment(scrubbed, present);
    }

    /** The names the manifest declares (when it carries a vault realization) and the names the caller declares. */
    private static List<String> declaredCredentialNames(Map<String, Object> manifest, Map<String, Object> options) {
        Set<String> names = new LinkedHashSet<>();
        if (manifest.get("vaultRealization") instanceof Map<?, ?> vault && vault.get("credentialReferences") instanceof List<?> declared) {
            for (Object name : declared) if (name instanceof String text && !text.isEmpty()) names.add(text);
        }
        if (options.get("credentialNames") instanceof List<?> declared) {
            for (Object name : declared) if (name instanceof String text && !text.isEmpty()) names.add(text);
        }
        return new ArrayList<>(names);
    }

    // ------------------------------------------------------------------ delivery

    public record Run(int exitCode, String standardOutput, String standardError) {}

    /** Runs the admitted entry once with one envelope on standard input; a run past its bound is killed and fails closed. */
    public static Run runDelivery(String command, List<String> arguments, Path workingDirectory, Map<String, Object> envelope,
        Map<String, String> environment, long timeoutMs) {
        List<String> commandLine = new ArrayList<>();
        commandLine.add(command);
        commandLine.addAll(arguments);
        ProcessBuilder builder = new ProcessBuilder(commandLine).directory(workingDirectory.toFile());
        builder.environment().clear();
        builder.environment().putAll(environment);
        Process process;
        try {
            process = builder.start();
        } catch (IOException error) {
            throw new KernelInstallError("ACCEPTANCE_DELIVERY_FAILED", command + " could not start.");
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ByteArrayOutputStream err = new ByteArrayOutputStream();
        Thread drainOut = drain(process.getInputStream(), out);
        Thread drainErr = drain(process.getErrorStream(), err);
        try (OutputStream in = process.getOutputStream()) {
            in.write(JsonDocuments.compact(envelope).getBytes(StandardCharsets.UTF_8));
        } catch (IOException closed) {
            // The entry closed its input early; its exit and output are the outcome.
        }
        try {
            if (!process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                process.descendants().forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly();
                Map<String, Object> details = new LinkedHashMap<>();
                details.put("command", command);
                details.put("timeoutMs", timeoutMs);
                throw new KernelInstallError("ACCEPTANCE_TIMEOUT", "The acceptance delivery exceeded " + timeoutMs + "ms.", 4, details);
            }
            drainOut.join();
            drainErr.join();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            process.destroyForcibly();
            throw new KernelInstallError("ACCEPTANCE_DELIVERY_FAILED", "The acceptance delivery was interrupted.");
        }
        return new Run(process.exitValue(), out.toString(StandardCharsets.UTF_8), err.toString(StandardCharsets.UTF_8));
    }

    private static Thread drain(InputStream stream, ByteArrayOutputStream sink) {
        Thread thread = new Thread(() -> {
            try (stream) {
                stream.transferTo(sink);
            } catch (IOException ignored) {
                // The process's own exit is the outcome.
            }
        });
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    /**
     * The declared suite for this run: an explicit document, a named suite file,
     * the install root's suite file, or the installed kernel's declared
     * acceptance-suite read, which keeps the document estate-owned.
     */
    public static Map<String, Object> resolveSuite(Map<String, Object> options, Path installRoot, String command,
        List<String> arguments, Map<String, String> environment, long timeoutMs) throws IOException {
        if (options.get("suiteDocument") != null) return validateSuite(options.get("suiteDocument"));
        if (KernelInstall.text(options, "suite") != null) {
            return validateSuite(KernelInstall.readJsonObject(Path.of(KernelInstall.text(options, "suite")).toAbsolutePath()));
        }
        Path local = installRoot.resolve(SUITE_FILE_NAME);
        if (Files.isRegularFile(local)) return validateSuite(KernelInstall.readJsonObject(local));
        Run run = runDelivery(command, arguments, installRoot, constructSuiteReadEnvelope(), environment, timeoutMs);
        Object delivery;
        try {
            String output = run.standardOutput();
            delivery = JsonDocuments.parse(output.startsWith("﻿") ? output.substring(1) : output);
        } catch (IllegalArgumentException unparsed) {
            delivery = null;
        }
        Object suite = null;
        if (delivery instanceof Map<?, ?> document && document.get("outcome") instanceof Map<?, ?> outcome
            && outcome.get("result") instanceof Map<?, ?> result) {
            suite = result.get("outcome") instanceof Map<?, ?> inner ? inner : result;
        }
        if (!(suite instanceof Map<?, ?>) || run.exitCode() != 0
            || !"terminated".equals(((Map<?, ?>) delivery).get("disposition"))) {
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("exitCode", (long) run.exitCode());
            details.put("errorCode", delivery instanceof Map<?, ?> document ? document.get("errorCode") : null);
            throw new KernelInstallError("KERNEL_ACCEPTANCE_SUITE_NOT_RESOLVED",
                "The installed kernel did not serve the declared acceptance suite; install the estate suite and retry.", 4, details);
        }
        return validateSuite(suite);
    }

    // ------------------------------------------------------------------ accept

    public record Accepted(String status, Path installRoot, Path manifestPath, Path receiptPath,
        Map<String, Object> manifest, Map<String, Object> receipt) {}

    /**
     * Runs the declared acceptance suite against the admitted entry's delivery
     * command, writes the manifest-stamped receipt next to the manifest, and fails
     * closed on any mismatch, after recording the rejection.
     */
    public static Accepted accept(Map<String, Object> options, Map<String, String> environment) throws IOException {
        Object declaredTimeout = options.get("timeout");
        long timeoutMs = declaredTimeout == null ? DEFAULT_TIMEOUT_MS : -1;
        if (declaredTimeout instanceof Integer || declaredTimeout instanceof Long) timeoutMs = ((Number) declaredTimeout).longValue();
        if (timeoutMs < 1) throw new KernelInstallError("USAGE_ERROR", "--timeout needs a positive integer.", 2);
        KernelInstall.InstallLocation location = KernelInstall.resolveInstallRoot(options);
        Path installRoot = location.installRoot();
        KernelInstall.Verified verified = KernelInstall.verify(installRoot, location.manifestPath());
        Map<String, Object> manifest = verified.manifest();
        KernelInstall.DeliveryCommand delivery = KernelInstall.deliveryCommand(manifest, installRoot);
        if (!Files.exists(delivery.entryPath())) {
            throw new KernelInstallError("KERNEL_ENTRY_NOT_FOUND", "No " + delivery.entryPath() + ".");
        }
        List<String> credentialNames = declaredCredentialNames(manifest, options);
        ScrubbedEnvironment child = acceptanceEnvironment(environment, credentialNames);

        Map<String, Object> suite = resolveSuite(options, installRoot, delivery.command(), delivery.arguments(),
            child.environment(), timeoutMs);
        String suiteDigest = "sha256:" + KernelInstall.sha256Hex(KernelInstall.stableJson(suite).getBytes(StandardCharsets.UTF_8));

        List<Object> invocations = new ArrayList<>();
        List<String> failures = new ArrayList<>();
        for (Object raw : (List<?>) suite.get("invocations")) {
            Map<String, Object> invocation = KernelInstall.cast((Map<?, ?>) raw);
            Map<String, Object> envelope = constructInvocationEnvelope(invocation);
            long started = System.nanoTime();
            Run run = runDelivery(delivery.command(), delivery.arguments(), installRoot, envelope, child.environment(), timeoutMs);
            Map<String, Object> evaluation = evaluateDelivery(invocation, run.exitCode(), run.standardOutput());
            Map<String, Object> record = new LinkedHashMap<>();
            record.put("id", invocation.get("id"));
            record.put("command", invocation.get("command") != null ? invocation.get("command") : invocation.get("id"));
            record.put("exitCode", (long) run.exitCode());
            record.put("durationMilliseconds", (System.nanoTime() - started) / 1_000_000.0);
            for (String member : List.of("disposition", "errorCode", "observed", "expected", "matched")) {
                record.put(member, evaluation.get(member));
            }
            if (evaluation.get("matchedExpectation") != null) record.put("matchedExpectation", evaluation.get("matchedExpectation"));
            if (evaluation.get("failure") != null) {
                record.put("failure", evaluation.get("failure"));
                failures.add(invocation.get("id") + ": " + evaluation.get("failure"));
            }
            invocations.add(record);
        }

        Map<String, Object> suiteRecord = new LinkedHashMap<>();
        suiteRecord.put("suiteId", suite.get("suiteId"));
        suiteRecord.put("suiteDigest", suiteDigest);
        Map<String, Object> credentialEnvironment = new LinkedHashMap<>();
        credentialEnvironment.put("scrubbed", credentialNames);
        credentialEnvironment.put("presentBeforeScrub", child.presentBeforeScrub());
        credentialEnvironment.put("vaultOnly", false);
        credentialEnvironment.put("meaning", "the acceptance child processes ran with every declared credential environment name"
            + " absent; the java kernel carries no credential store, vault or environment credential (KV-005), so this"
            + " receipt makes no vault-only claim: a credential reaches the kernel only through a provider the host binds");
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("receiptType", RECEIPT_TYPE);
        receipt.put("status", failures.isEmpty() ? "ACCEPTED" : "REJECTED");
        receipt.put("kernelLanguage", manifest.get("kernelLanguage"));
        receipt.put("rid", manifest.get("rid"));
        receipt.put("installRoot", installRoot.toString());
        receipt.put("manifestPath", verified.manifestPath().toString());
        receipt.put("manifestDigest", verified.manifestDigest());
        receipt.put("artifactDigest", verified.artifactDigest());
        receipt.put("sdaRevision", manifest.get("sdaRevision"));
        receipt.put("sourceState", manifest.getOrDefault("sourceState", "clean"));
        receipt.put("vaultRealization", manifest.get("vaultRealization"));
        receipt.put("parity", manifest.get("parity"));
        receipt.put("suite", suiteRecord);
        receipt.put("credentialEnvironment", credentialEnvironment);
        receipt.put("invocations", invocations);
        receipt.put("acceptedAt", Instant.now().toString());
        Path receiptPath = installRoot.resolve(RECEIPT_NAME);
        KernelInstall.writeJson(receiptPath, receipt);
        if (!failures.isEmpty()) {
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("receipt", receiptPath.toString());
            details.put("failures", failures);
            throw new KernelInstallError("ACCEPTANCE_REJECTED",
                "The installed " + manifest.get("kernelLanguage") + " kernel failed acceptance: " + String.join("; ", failures), 4, details);
        }
        return new Accepted("ACCEPTED", installRoot, verified.manifestPath(), receiptPath, manifest, receipt);
    }
}
