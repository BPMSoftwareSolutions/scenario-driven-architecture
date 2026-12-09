package scenario.kernel.kernel.bootstrap;

import java.io.BufferedWriter;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Reader;
import java.io.UncheckedIOException;
import java.io.Writer;
import java.lang.reflect.Method;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.UnaryOperator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration.KernelBootConfiguration;
import scenario.kernel.kernel.install.KernelInstall;

/**
 * SideFX kernel physical entry for the Java target (python
 * {@code kernel/bootstrap/entry.py}).
 *
 * <p>Invoke a declared capability with no terminal required: the kernel owns the
 * carrier (arguments, input, streams, exit disposition) and interprets the
 * declared graph. The grammar is the declared operation vocabulary and the
 * declared CLI invocation contract, read through the provider the host binds to
 * the declared-read port (ADR-0020, rule D17: the Java kernel has no built-in
 * reads, no database session and no process isolation). Executing an admitted
 * envelope is the command carrier's ({@link CommandDelivery}).
 *
 * <p>Exit 0 means the delivery completed; 2 is usage or input; 4 is delivery
 * or integrity.
 */
public final class KernelEntry {
    /** The default delivery bound is the boot's request bound. */
    public static final int DEFAULT_TIMEOUT_MS = RuntimeConfiguration.DEFAULT_REQUEST_TIMEOUT_MS;
    public static final int MAXIMUM_STANDARD_INPUT_BYTES = 8 * 1024 * 1024;

    private static final Pattern ERROR_CODE_PREFIX = Pattern.compile("^([A-Z][A-Z0-9_]+)(?=:|$)");
    private static final Pattern ERROR_CODE = Pattern.compile("\\b([A-Z][A-Z0-9]*_[A-Z0-9_]+)\\b");
    private static final Pattern ERROR_WORD = Pattern.compile("\\b[A-Z][A-Z0-9_]{2,}\\b");
    private static final Pattern TIMEOUT = Pattern.compile("\\d+", Pattern.UNICODE_CHARACTER_CLASS);

    private static final String HELP_HEADER = """
        SideFX kernel entry
        Invoke a declared capability with no terminal required: the kernel owns the
        carrier (arguments, input, streams, exit disposition) and interprets the
        declared graph.""";

    private static final String HELP_OPTIONS = """
        Options:
          --config FILE      Kernel boot configuration file (default: the kernel's own boot config)
          --stdin-envelope   Read the closed sfx-command-delivery.v1 envelope from standard input
          --resident-envelopes  Serve many envelopes, one per line, on one long-lived process
          --input VALUE      Canonical JSON, @file.json, or - for standard input
          --input-type NAME  Type of a raw input scalar: json (default), text, number, boolean
          --display          Apply the capability's declared display projection
          --namespace NAME   Namespace the declared capability is selected in
          --as VIEW          Selectable view: meaning (default) or circuit
          --format NAME      Declared presentation: text (default) or markdown
          --query VALUE      Search query for find
          --scenario NAME    Select a declared scenario
          --observation-altitude NAME  Stream only the named semantic altitude (repeatable)
          --trace            Select every observation altitude; observe only
          --json             Canonical JSON on standard output
          --timeout MS       Delivery timeout in milliseconds (default 600000)
          --help, -h         Show this help

        Exit 0 means delivery completed; inspect the returned domain disposition.
        Exit 2: usage/input. Exit 3: not offered by the estate. Exit 4: delivery/integrity.
        """;

    private static final Map<String, String> VALUE_OPTIONS = new LinkedHashMap<>();
    private static final List<String> REPEATABLE = List.of("--codegen-pattern", "--observation-altitude");
    private static final Map<String, String> FLAG_OPTIONS = new LinkedHashMap<>();

    static {
        for (String option : List.of("config", "input", "input-type", "namespace", "as", "format", "query", "scenario",
            "workspace", "targets", "codegen-pattern", "observation-altitude", "timeout")) {
            VALUE_OPTIONS.put("--" + option, option);
        }
        for (String flag : List.of("stdin-envelope", "resident-envelopes", "display", "full-mechanics", "trace", "json",
            "help")) {
            FLAG_OPTIONS.put("--" + flag, flag);
        }
        FLAG_OPTIONS.put("-h", "help");
    }

    private final Function<KernelBootConfiguration, CommandDelivery> deliveries;
    private final Map<String, String> environment;
    private final Function<KernelBootConfiguration, ResidentDelivery.Slot> residentSlots;
    private final int maximumInputBytes;

    /**
     * The process's entry: the command carrier under the boot's host provider
     * authority, and the process environment.
     */
    public KernelEntry() {
        this(KernelEntry::commandCarrier, System.getenv());
    }

    /** An entry that delivers every envelope through the given carrier. */
    public KernelEntry(CommandDelivery delivery, Map<String, String> environment) {
        this(boot -> delivery, environment);
    }

    /** An entry whose carrier is chosen by the boot configuration a delivery runs under. */
    public KernelEntry(Function<KernelBootConfiguration, CommandDelivery> deliveries, Map<String, String> environment) {
        this(deliveries, environment, KernelEntry::declaredReadSlot, MAXIMUM_STANDARD_INPUT_BYTES);
    }

    private KernelEntry(
        Function<KernelBootConfiguration, CommandDelivery> deliveries,
        Map<String, String> environment,
        Function<KernelBootConfiguration, ResidentDelivery.Slot> residentSlots,
        int maximumInputBytes
    ) {
        this.deliveries = deliveries;
        this.environment = Map.copyOf(environment);
        this.residentSlots = residentSlots;
        this.maximumInputBytes = maximumInputBytes;
    }

    /** The same entry with the resident delivery's slots created by the given factory. */
    public KernelEntry withResidentSlots(Function<KernelBootConfiguration, ResidentDelivery.Slot> slots) {
        return new KernelEntry(deliveries, environment, slots, maximumInputBytes);
    }

    /** The same entry with another bound on standard input and on each resident line. */
    public KernelEntry withMaximumInputBytes(int bytes) {
        return new KernelEntry(deliveries, environment, residentSlots, bytes);
    }

    /**
     * The command carrier under the boot's host provider authority (D15), with
     * the trusted channel's material and the declared-change runner taken from
     * the providers the host binds to their kernel ports (H1-H3). The Java
     * kernel reads no environment credential and owns no transaction.
     */
    public static CommandDelivery commandCarrier(KernelBootConfiguration boot) {
        return CommandCarrier.delivery(HostBoundPorts.host(boot.sdaRoot(), boot.providerAuthorityPath()));
    }

    // ------------------------------------------------------------------ errors

    /** A carrier refusal: its code, its process exit and optional details. */
    public static final class KernelCarrierError extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;
        private final int exitCode;
        private final transient Object details;

        public KernelCarrierError(String code, String message, int exitCode) {
            this(code, message, exitCode, null);
        }

        public KernelCarrierError(String code, String message, int exitCode, Object details) {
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

    /** Standard output is closed (a broken pipe): the process ends with exit 0. */
    public static final class OutputClosed extends RuntimeException {
        private static final long serialVersionUID = 1L;

        OutputClosed(IOException cause) {
            super(cause.getMessage(), cause);
        }
    }

    /**
     * The failure's code: the error's own {@code code} member when it carries one,
     * else the code its message leads with, else the first code-shaped word.
     */
    public static String errorCode(Throwable error) {
        Object code = member(error, "code");
        if (code instanceof String text && !text.isEmpty()) return text;
        String message = message(error);
        Matcher prefix = ERROR_CODE_PREFIX.matcher(message);
        if (prefix.find()) return prefix.group(1);
        Matcher found = ERROR_CODE.matcher(message);
        if (found.find()) return found.group(0);
        Matcher word = ERROR_WORD.matcher(message);
        return word.find() ? word.group(0) : "SIDEFX_FAILURE";
    }

    public static Map<String, Object> errorRecord(Throwable error) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("code", errorCode(error));
        record.put("message", message(error));
        Object details = member(error, "details");
        if (details != null) record.put("details", details);
        return record;
    }

    /** The envelope delivery's one failure line, reused per resident envelope. */
    public static Map<String, Object> failureLine(Throwable error) {
        Map<String, Object> line = new LinkedHashMap<>();
        line.put("disposition", "failed");
        line.put("errorCode", errorCode(error));
        line.put("error", errorRecord(error));
        return line;
    }

    private static String message(Throwable error) {
        return error.getMessage() == null ? "" : error.getMessage();
    }

    // An error names its code and details as members of its own, whatever its type.
    private static Object member(Throwable error, String name) {
        try {
            Method method = error.getClass().getMethod(name);
            return method.getParameterCount() == 0 ? method.invoke(error) : null;
        } catch (ReflectiveOperationException | RuntimeException absent) {
            return null;
        }
    }

    // ------------------------------------------------------------------ grammar

    /** The parsed option surface: flags are true, value options are strings, repeatables are lists. */
    public record ParsedCarrier(
        Map<String, Object> values,
        boolean help,
        boolean envelope,
        boolean resident,
        String verb,
        Map<String, Object> request,
        List<String> positionals) {

        static ParsedCarrier help(Map<String, Object> values) {
            return new ParsedCarrier(values, true, false, false, null, null, List.of());
        }
    }

    private record Arguments(Map<String, Object> values, List<String> positionals) {}

    @SuppressWarnings("unchecked")
    private static Arguments parseArgv(List<String> argv) {
        Map<String, Object> values = new LinkedHashMap<>();
        List<String> positionals = new ArrayList<>();
        int index = 0;
        while (index < argv.size()) {
            String token = argv.get(index);
            if ("--".equals(token)) {
                positionals.addAll(argv.subList(index + 1, argv.size()));
                break;
            }
            if (FLAG_OPTIONS.containsKey(token)) {
                values.put(FLAG_OPTIONS.get(token), Boolean.TRUE);
                index++;
                continue;
            }
            int separator = token.indexOf('=');
            String option = separator >= 0 ? token.substring(0, separator) : token;
            String inline = separator >= 0 ? token.substring(separator + 1) : "";
            if (VALUE_OPTIONS.containsKey(option)) {
                String value;
                if (!inline.isEmpty()) {
                    value = inline;
                } else {
                    if (index + 1 >= argv.size()) {
                        throw new KernelCarrierError("USAGE_ERROR", "Option " + option + " requires a value.", 2);
                    }
                    value = argv.get(++index);
                }
                String key = VALUE_OPTIONS.get(option);
                if (REPEATABLE.contains(option)) {
                    ((List<Object>) values.computeIfAbsent(key, ignored -> new ArrayList<>())).add(value);
                } else {
                    values.put(key, value);
                }
                index++;
                continue;
            }
            if (token.startsWith("-") && !"-".equals(token)) {
                throw new KernelCarrierError("USAGE_ERROR", "Unknown option " + token + ".", 2);
            }
            positionals.add(token);
            index++;
        }
        return new Arguments(values, positionals);
    }

    /** Resolves the option surface before the declared vocabulary is consulted. */
    public static ParsedCarrier preflightCarrier(List<String> argv) {
        Arguments parsed = parseArgv(argv);
        ParsedCarrier delivery = deliveryMode(parsed);
        if (delivery != null) return delivery;
        return new ParsedCarrier(parsed.values(), false, false, false, null, null, parsed.positionals());
    }

    // The help, envelope and resident modes, decided the same way before and after
    // the vocabulary is read; null for a direct command.
    private static ParsedCarrier deliveryMode(Arguments parsed) {
        Map<String, Object> values = parsed.values();
        List<String> positionals = parsed.positionals();
        if (Boolean.TRUE.equals(values.get("help"))) return ParsedCarrier.help(values);
        boolean envelope = Boolean.TRUE.equals(values.get("stdin-envelope"));
        boolean resident = Boolean.TRUE.equals(values.get("resident-envelopes"));
        if (envelope && resident) {
            throw new KernelCarrierError("USAGE_ERROR", "--stdin-envelope and --resident-envelopes are mutually exclusive.", 2);
        }
        if (envelope) {
            if (!positionals.isEmpty()) {
                throw new KernelCarrierError("USAGE_ERROR",
                    "--stdin-envelope carries the command; no positional operands are accepted.", 2);
            }
            if (values.get("timeout") != null) validateTimeout(String.valueOf(values.get("timeout")));
            return new ParsedCarrier(values, false, true, false, null, null, List.of());
        }
        if (resident) {
            if (!positionals.isEmpty()) {
                throw new KernelCarrierError("USAGE_ERROR",
                    "--resident-envelopes carries the commands; no positional operands are accepted.", 2);
            }
            if (values.get("timeout") != null) validateTimeout(String.valueOf(values.get("timeout")));
            return new ParsedCarrier(values, false, false, true, null, null, List.of());
        }
        if (positionals.isEmpty()) return ParsedCarrier.help(values);
        return null;
    }

    private static String alternatives(List<?> values) {
        if (values.size() == 1) return String.valueOf(values.get(0));
        List<String> head = new ArrayList<>();
        for (Object value : values.subList(0, values.size() - 1)) head.add(String.valueOf(value));
        return String.join(", ", head) + " or " + values.get(values.size() - 1);
    }

    /**
     * Parses a direct command against the declared operation vocabulary and the
     * declared CLI invocation contract. The entity and operation are resolved by
     * the contract's declared selection: a new entity is a row, not a grammar
     * branch, and an operation the vocabulary does not declare is refused by that
     * absence.
     */
    @SuppressWarnings("unchecked")
    public static ParsedCarrier parseCarrier(
        List<String> argv, Map<String, Object> commandOperations, Map<String, Object> cliInvocationContract
    ) {
        if (!(commandOperations.get("operations") instanceof Map<?, ?>)) {
            throw new KernelCarrierError("COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED",
                "The declared operation vocabulary is absent.", 2);
        }
        Arguments parsed = parseArgv(argv);
        ParsedCarrier delivery = deliveryMode(parsed);
        if (delivery != null) return delivery;
        Map<String, Object> values = parsed.values();
        List<String> positionals = parsed.positionals();
        if (values.get("timeout") != null) validateTimeout(String.valueOf(values.get("timeout")));
        Map<String, Object> contract = CliInvocationContract.contractDocument(cliInvocationContract);
        Object inputType = values.get("input-type");
        if (inputType != null && !CliInvocationContract.inputTypeOffered(inputType, contract)) {
            throw new KernelCarrierError("USAGE_ERROR",
                "--input-type must be " + alternatives((List<?>) contract.get("inputTypes")) + ".", 2);
        }
        String objectName = positionals.get(0);
        String verb = positionals.size() > 1 ? positionals.get(1) : null;
        List<String> operands = positionals.size() > 2 ? positionals.subList(2, positionals.size()) : List.of();
        String unknown = "Unknown operation " + objectName + " " + (verb == null ? "" : verb) + ". Run --help.";
        if (verb == null) throw new KernelCarrierError("COMMAND_REJECTED", unknown, 2);
        Map<String, Object> selector = new LinkedHashMap<>();
        selector.put("object", objectName);
        selector.put("verb", verb);
        Map<String, Object> declared = CliInvocationContract.resolveOperation(commandOperations, selector, contract);
        Object operation = declared == null ? null : declared.get("key");
        Object found = declared == null ? null : declared.get("value");
        if (!(found instanceof Map<?, ?>) || !(operation instanceof String operationName)) {
            throw new KernelCarrierError("COMMAND_REJECTED", unknown, 2);
        }
        Map<String, Object> spec = (Map<String, Object>) found;
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("object", objectName);
        request.put("verb", truthy(spec.get("verb")) ? spec.get("verb") : operationName);
        if (truthy(spec.get("subject"))) {
            if (operands.size() != 1 || !CliInvocationContract.declaredIdentityAdmitted(contract, spec.get("object"), operands.get(0))) {
                throw new KernelCarrierError("USAGE_ERROR",
                    "Supply one " + spec.get("object") + " identity for " + objectName + " " + verb + ".", 2);
            }
            request.put("subject", operands.get(0));
        } else if (truthy(spec.get("query"))) {
            if (operands.isEmpty()) {
                throw new KernelCarrierError("USAGE_ERROR", "Supply a query for " + objectName + " " + verb + ".", 2);
            }
            request.put("query", String.join(" ", operands));
        } else if (!operands.isEmpty()) {
            throw new KernelCarrierError("USAGE_ERROR", objectName + " " + verb + " takes no identity.", 2);
        }
        String[][] fields = {
            {"namespace", "namespace"}, {"as", "as"}, {"format", "format"}, {"query", "query"},
            {"scenario", "scenario"}, {"inputType", "input-type"},
        };
        for (String[] field : fields) {
            Object value = values.get(field[1]);
            if ("query".equals(field[0]) && !truthy(spec.get("query"))) value = null;
            if (value != null) request.put(field[0], value);
        }
        for (String projection : List.of("workspace", "targets", "full-mechanics", "codegen-pattern")) {
            if (values.get(projection) != null) {
                throw new KernelCarrierError("OPTION_NOT_APPLICABLE", "Projection options apply only to capability project.", 2);
            }
        }
        if (values.get("display") != null) request.put("display", values.get("display"));
        boolean isObservation = Boolean.TRUE.equals(spec.get("observationAltitudes"));
        if (Boolean.TRUE.equals(values.get("trace")) && !isObservation) {
            throw new KernelCarrierError("OPTION_NOT_APPLICABLE", "--trace applies only to observation operations.", 2);
        }
        if (values.get("observation-altitude") != null && !isObservation) {
            throw new KernelCarrierError("OPTION_NOT_APPLICABLE",
                "--observation-altitude applies only to observation operations.", 2);
        }
        Object altitudes = values.get("observation-altitude");
        if (altitudes != null && !CliInvocationContract.observationAltitudesOffered(altitudes, contract)) {
            List<String> offered = new ArrayList<>();
            for (Object altitude : (List<?>) contract.get("observationAltitudes")) offered.add(String.valueOf(altitude));
            throw new KernelCarrierError("OPTION_NOT_APPLICABLE",
                "--observation-altitude names a semantic altitude: " + String.join(", ", offered) + ".", 2);
        }
        if (isObservation) {
            if (altitudes == null) {
                String selected = Boolean.TRUE.equals(values.get("trace"))
                    ? "traceObservationAltitudes" : "defaultObservationAltitudes";
                request.put("observationAltitudes", new ArrayList<>((List<Object>) contract.get(selected)));
            } else {
                request.put("observationAltitudes", altitudes);
            }
        }
        return new ParsedCarrier(values, false, false, false, operationName, request, positionals);
    }

    private static void validateTimeout(String value) {
        if (!TIMEOUT.matcher(value).matches()) throw invalidTimeout();
        BigInteger timeout = new BigInteger(value);
        if (timeout.signum() <= 0 || timeout.compareTo(BigInteger.valueOf(Integer.MAX_VALUE)) > 0) throw invalidTimeout();
    }

    // The delivery bound as given: a direct command's option is validated with its
    // grammar, inside the delivery, so a value outside the range only bounds the
    // wait until then. Text that is not an integer fails the delivery.
    private static int timeoutMilliseconds(Object value) {
        BigInteger timeout = new BigInteger(String.valueOf(value).strip());
        return timeout.max(BigInteger.valueOf(Integer.MIN_VALUE)).min(BigInteger.valueOf(Integer.MAX_VALUE)).intValue();
    }

    private static KernelCarrierError invalidTimeout() {
        return new KernelCarrierError("INVALID_TIMEOUT", "--timeout must be a positive integer below 2147483648.", 2);
    }

    /**
     * Renders the carrier surface from the declared operation vocabulary. Every
     * operation line is a declared row; the entry contributes only the framing.
     * A caller whose estate is unreachable renders the option surface alone
     * rather than a second, hand-kept operation table.
     */
    public static String renderHelp(Map<String, Object> commandOperations) {
        List<String> lines = new ArrayList<>();
        lines.add(HELP_HEADER);
        lines.add("");
        Object operations = commandOperations == null ? null : commandOperations.get("operations");
        if (operations instanceof Map<?, ?> vocabulary && !vocabulary.isEmpty()) {
            for (Map.Entry<?, ?> entry : vocabulary.entrySet()) {
                if (!(entry.getValue() instanceof Map<?, ?> spec)) continue;
                String objectName = spec.get("object") instanceof String text ? text : String.valueOf(entry.getKey());
                String verb = spec.get("verb") instanceof String text ? text : String.valueOf(entry.getKey());
                String line = "  <entry> " + objectName + " " + verb;
                if (Boolean.TRUE.equals(spec.get("subject"))) line += " <identity>";
                if (Boolean.TRUE.equals(spec.get("query"))) line += " <query>";
                lines.add(line + " [options]");
            }
        } else {
            lines.add("  (the declared operation vocabulary is not reachable; options below)");
        }
        lines.add("  <entry> --stdin-envelope [--config FILE] [--timeout MS]");
        lines.add("  <entry> --resident-envelopes [--config FILE] [--timeout MS]");
        lines.add("");
        return String.join("\n", lines) + HELP_OPTIONS;
    }

    // ------------------------------------------------------------------ input

    private String readStandardInput(Reader stdin) throws IOException {
        StringBuilder text = new StringBuilder();
        char[] chunk = new char[65536];
        long size = 0;
        while (true) {
            int read = stdin.read(chunk, 0, chunk.length);
            if (read <= 0) break;
            for (int index = 0; index < read; index++) size += ResidentDelivery.utf8Bytes(chunk[index]);
            if (size > maximumInputBytes) throw new KernelCarrierError("INPUT_TOO_LARGE", "Standard input exceeds 8 MiB.", 2);
            text.append(chunk, 0, read);
        }
        return text.toString();
    }

    private static String withoutByteOrderMarks(String text) {
        int start = 0;
        while (start < text.length() && text.charAt(start) == '﻿') start++;
        return text.substring(start);
    }

    private Object canonicalInput(Map<String, Object> values, Reader stdin) throws IOException {
        if (values.get("input") == null) return null;
        String value = String.valueOf(values.get("input"));
        String text;
        boolean carried;
        if (value.startsWith("@")) {
            text = Files.readString(Path.of(value.substring(1)), StandardCharsets.UTF_8);
            carried = true;
        } else if ("-".equals(value)) {
            text = readStandardInput(stdin);
            carried = true;
        } else {
            text = value;
            carried = false;
        }
        Object inputType = values.get("input-type");
        if (inputType != null && !"json".equals(inputType)) return text;
        if ("json".equals(inputType) || carried) {
            try {
                return JsonDocuments.parse(withoutByteOrderMarks(text));
            } catch (IllegalArgumentException error) {
                throw new KernelCarrierError("INPUT_JSON_REJECTED", "Input must be valid JSON: " + error.getMessage(), 2);
            }
        }
        return text;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> readEnvelope(Reader stdin) throws IOException {
        String text = readStandardInput(stdin);
        Object envelope;
        try {
            envelope = JsonDocuments.parse(withoutByteOrderMarks(text));
        } catch (IllegalArgumentException error) {
            throw new KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", "Envelope must be valid JSON: " + error.getMessage(), 2);
        }
        if (!(envelope instanceof Map<?, ?> map) || !DeliveryTransport.DELIVERY_TYPE.equals(map.get("deliveryType"))) {
            throw new KernelCarrierError("DELIVERY_PROTOCOL_REJECTED",
                "Expected a closed " + DeliveryTransport.DELIVERY_TYPE + " envelope.", 2);
        }
        return (Map<String, Object>) map;
    }

    // ------------------------------------------------------------------ delivery

    /**
     * Runs the work on its own thread and waits at most the delivery bound. A
     * delivery that outlives it fails DELIVERY_TIMEOUT and is abandoned, not
     * cancelled: its thread may still hold effects in flight. The work inherits
     * the caller's timing span.
     */
    @SuppressWarnings("unchecked")
    public static <T> T withTimeout(int timeoutMs, CommandTimeline.Work<T> work) throws Exception {
        CountDownLatch finished = new CountDownLatch(1);
        Object[] value = new Object[1];
        Throwable[] failure = new Throwable[1];
        Thread thread = new Thread(() -> {
            try {
                value[0] = work.call();
            } catch (Throwable error) {
                failure[0] = error;
            } finally {
                finished.countDown();
            }
        }, "sfx-delivery");
        thread.setDaemon(true);
        thread.start();
        if (!finished.await(timeoutMs, TimeUnit.MILLISECONDS)) {
            throw new KernelCarrierError("DELIVERY_TIMEOUT",
                "Delivery exceeded " + timeoutMs + "ms; external effects may be incomplete.", 4);
        }
        if (failure[0] instanceof Exception exception) throw exception;
        if (failure[0] instanceof Error error) throw error;
        if (failure[0] != null) throw new IllegalStateException(failure[0]);
        return (T) value[0];
    }

    /**
     * One delivery's declared reads: the provider the host binds to the
     * declared-read port, under the process's declaration cache. No source the
     * Java kernel can read reports a declared generation (the estate's generation
     * read is a database session's, KV-001), so the envelope resolves fresh.
     */
    public static DeclaredReadPort.DeclaredReads declaredReads(KernelBootConfiguration boot) {
        return new DeclaredReadPort.DeclaredReads(
            DeclaredReadPort.resolve(boot.sdaRoot(), boot.providerAuthorityPath()),
            DeclarationCache.PROCESS.begin(null));
    }

    /**
     * The resident delivery's slot: each envelope begins its own declared reads
     * under the generation the bound provider reports for it (D11), so a warm
     * envelope reuses the declarations an earlier one resolved.
     */
    public static ResidentDelivery.Slot declaredReadSlot(KernelBootConfiguration boot) {
        return new ResidentDelivery.Slot() {
            public DeclaredReadPort.DeclaredReads begin() throws Exception { return begin(null); }

            public DeclaredReadPort.DeclaredReads begin(String requested) throws Exception {
                var provider = DeclaredReadPort.resolve(boot.sdaRoot(), boot.providerAuthorityPath());
                DeliveryLifetime lifetime = new DeliveryLifetime();
                try {
                    var pinned = DeclaredReadPort.pin(provider, requested, lifetime);
                    var generation = declarationGeneration(pinned, lifetime);
                    if (generation != null && pinned != null && pinned.authorityRevision() != null)
                        generation.put("authorityRevision", pinned.authorityRevision());
                    return new DeclaredReadPort.DeclaredReads(pinned, DeclarationCache.PROCESS.begin(generation), lifetime);
                } catch (Exception failure) {
                    lifetime.end();
                    throw failure;
                }
            }
        };
    }

    /** The estate's declared generation read; python {@code resident_session.REUSE_GENERATION_READ_ID}. */
    public static final String REUSE_GENERATION_READ_ID = "reuse-generation";

    /**
     * The generation an envelope's declarations are keyed on: the declared
     * {@code reuse-generation} read's {@code declaration_generation}, joined with
     * the pin the provider reports in the result's identity fields (D6), as
     * python joins it with its session's pin. No bound provider, an undeclared
     * read or a row without the declared column reports none, and the envelope
     * resolves fresh; a row without its {@code reuse_key} is a declaration defect
     * and ends the process rather than reusing.
     */
    public static Map<String, Object> declarationGeneration(DeclaredReadPort.Provider provider) throws Exception {
        DeliveryLifetime lifetime = new DeliveryLifetime();
        try {
            return declarationGeneration(provider, lifetime);
        } finally {
            lifetime.end();
        }
    }

    /** The generation read sent within one envelope's lifetime (D18). */
    public static Map<String, Object> declarationGeneration(DeclaredReadPort.Provider provider, DeliveryLifetime lifetime)
        throws Exception {
        if (provider == null) return null;
        Map<String, Object> result;
        try {
            Map<String, Object> context = new LinkedHashMap<>();
            context.put(DeliveryLifetime.CONTEXT_MEMBER, lifetime);
            result = DeclaredReadPort.read(provider, REUSE_GENERATION_READ_ID, Map.of(), Map.of("rowLimit", 1), context);
        } catch (RuntimeException error) {
            if (String.valueOf(error.getMessage()).startsWith("DATA_ACCESS_READ_NOT_DECLARED:")) return null;
            throw error;
        }
        Object recordsets = result.get("recordsets");
        Object rows = recordsets instanceof List<?> sets && !sets.isEmpty() ? sets.get(0) : null;
        Object row = rows instanceof List<?> list && !list.isEmpty() ? list.get(0) : null;
        if (!(row instanceof Map<?, ?> fields) || fields.get("reuse_key") == null) {
            throw new ResidentDelivery.ResidentFatal(
                "DATA_ACCESS_REUSE_GENERATION_MALFORMED:" + REUSE_GENERATION_READ_ID,
                "The declared " + REUSE_GENERATION_READ_ID + " read returned no reuse_key.", 4);
        }
        Object generation = fields.get("declaration_generation");
        if (generation == null) return null;
        Map<String, Object> key = new LinkedHashMap<>();
        key.put("declarationGeneration", generation);
        key.put("snapshotId", result.get("snapshotId"));
        key.put("projectionDigest", result.get("projectionDigest"));
        key.put("viewDefinitionDigest", result.get("viewDefinitionDigest"));
        return key;
    }

    /** Builds a direct command's envelope once the vocabulary and the contract are read. */
    @FunctionalInterface
    public interface Prepare {
        Map<String, Object> envelope(Map<String, Object> commandOperations, Map<String, Object> cliInvocationContract)
            throws Exception;
    }

    private record Prepared(Map<String, Object> operations, Map<String, Object> contract, Map<String, Object> envelope) {}

    /** The declared operation vocabulary a direct invocation's help renders, read through the port. */
    public Map<String, Object> loadCommandOperationsForEntry(KernelBootConfiguration boot) throws Exception {
        return CommandTimeline.timed("command-vocabulary",
            () -> {
                DeclaredReadPort.DeclaredReads reads = declaredReads(boot);
                try {
                    return deliveries.apply(boot).readCommandOperations(reads);
                } finally {
                    reads.end();
                }
            });
    }

    /**
     * Only declared telemetry leaves the observation channel. The allowlist is
     * declared authority, read once per sampled delivery through the same
     * declared invocation path; a delivery that is not sampled resolves nothing.
     */
    private static UnaryOperator<Map<String, Object>> readObservationTelemetry(
        CommandDelivery delivery,
        KernelBootConfiguration boot,
        DeclaredReadPort.DeclaredReads reads,
        Map<String, Object> commandOperations,
        Map<String, Object> cliInvocationContract
    ) throws Exception {
        Map<String, Object> contract = cliInvocationContract != null
            ? cliInvocationContract : delivery.readCliInvocationContract(reads);
        Map<String, Object> telemetry = delivery.execute(
            CliInvocationContract.telemetryEnvelope(contract),
            new CommandDelivery.Request(boot.sdaRoot(), reads, commandOperations, contract, null, null));
        return KernelObservation.createObservationFilter(CommandCarrier.telemetryAuthority(telemetry));
    }

    /**
     * One command envelope on one delivery's declared reads. The one-shot carrier
     * and the resident carrier both drive this path; only who begins the reads
     * differs.
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> executeInScope(
        Map<String, Object> envelope,
        KernelBootConfiguration boot,
        DeclaredReadPort.DeclaredReads reads,
        Map<String, Object> commandOperations,
        Consumer<Object> onObservation,
        Prepare prepare,
        Map<String, Object> outputContext,
        double setupMilliseconds,
        long startedNanos,
        Boolean declaredTelemetry
    ) throws Exception {
        CommandDelivery delivery = deliveries.apply(boot);
        Map<String, Object> delivered = envelope;
        Map<String, Object> operations = commandOperations;
        Map<String, Object> contract = null;
        if (prepare != null) {
            // Resolve grammar and delivery on the same declared reads.
            Prepared prepared = CommandTimeline.timed("command-vocabulary", () -> {
                Map<String, Object> vocabulary = delivery.readCommandOperations(reads);
                Map<String, Object> declared = delivery.readCliInvocationContract(reads);
                return new Prepared(vocabulary, declared, prepare.envelope(vocabulary, declared));
            });
            operations = prepared.operations();
            contract = prepared.contract();
            delivered = prepared.envelope();
        }
        // Declared crossings execute through a resident kernel's host (resident
        // delivery R6). A delivery outside one cannot make them, and never runs
        // them in-process instead.
        if (delivered != null && delivered.get("request") instanceof Map<?, ?> crossingRequest
            && crossingRequest.containsKey("crossings") && DeliveryScope.current() == null) {
            throw new IllegalStateException("HOST_INVOCATION_NOT_BOUND");
        }
        // A released credential never reaches the observation channel: every record
        // is redacted before anything else reads it, the declared telemetry filter
        // included, so no payload digest covers a credential (C3).
        Consumer<Map<String, Object>> sink = onObservation == null
            ? null : value -> onObservation.accept(ReleasedCredentials.PROCESS_CREDENTIALS.redact(value));
        boolean telemetryDeclared = declaredTelemetry != null
            ? declaredTelemetry : "1".equals(environment.get("SIDEFX_OBSERVE"));
        if (onObservation != null && telemetryDeclared) {
            UnaryOperator<Map<String, Object>> filter = readObservationTelemetry(delivery, boot, reads, operations, contract);
            sink = value -> onObservation.accept(filter.apply(ReleasedCredentials.PROCESS_CREDENTIALS.redact(value)));
        }
        Map<String, Object> result = delivery.execute(delivered,
            new CommandDelivery.Request(boot.sdaRoot(), reads, operations, contract, sink, outputContext));
        if (result != null && result.get("outcome") instanceof Map<?, ?> outcome
            && outcome.get("evidence") instanceof Map<?, ?> declaredEvidence) {
            Map<String, Object> evidence = (Map<String, Object>) declaredEvidence;
            evidence.put("declarations", reads.declarations().evidence());
            Map<String, Object> timings;
            if (evidence.get("timings") instanceof Map<?, ?> declaredTimings) {
                timings = (Map<String, Object>) declaredTimings;
            } else {
                timings = new LinkedHashMap<>();
                timings.put("unit", "milliseconds");
                timings.put("queries", new LinkedHashMap<>());
                evidence.put("timings", timings);
            }
            timings.put("processSetup", setupMilliseconds);
            timings.put("processTotal", (System.nanoTime() - startedNanos) / 1_000_000.0);
            // The Java kernel runs no process isolation (KV-006): no child call is recorded.
            Map<String, Object> process = new LinkedHashMap<>();
            process.put("childCalls", new ArrayList<>());
            evidence.put("process", process);
        }
        return result;
    }

    /**
     * The resident delivery's executor: each envelope on its slot's reads, with
     * the observation its admission decided, through this entry's carrier.
     */
    public ResidentDelivery.Executor residentExecutor(KernelBootConfiguration boot, Map<String, Object> outputContext) {
        return (envelope, reads, observation, setup, started) -> executeInScope(
            envelope, boot, reads, null, observation.observe(), null, outputContext, setup, started, observation.sampled());
    }

    /** One command envelope as a one-shot delivery: its own declared reads. */
    public Map<String, Object> executeKernelCommand(
        Map<String, Object> envelope,
        KernelBootConfiguration boot,
        Map<String, Object> commandOperations,
        Consumer<Object> onObservation,
        Prepare prepare,
        Map<String, Object> outputContext,
        Boolean declaredTelemetry
    ) throws Exception {
        return CommandTimeline.timed("command-delivery", () -> {
            long started = System.nanoTime();
            DeclaredReadPort.DeclaredReads reads = declaredReads(boot);
            try {
                double setup = (System.nanoTime() - started) / 1_000_000.0;
                return executeInScope(envelope, boot, reads, commandOperations, onObservation, prepare, outputContext,
                    setup, started, declaredTelemetry);
            } finally {
                reads.end();
            }
        });
    }

    // ------------------------------------------------------------------ streams

    /** Writes one whole text and flushes; a closed stream is {@link OutputClosed}. */
    static void writeLine(Writer stream, String text) {
        try {
            stream.write(text);
            stream.flush();
        } catch (IOException closed) {
            throw new OutputClosed(closed);
        }
    }

    private static void writeDiagnostic(Writer stream, String text) {
        try {
            stream.write(text);
            stream.flush();
        } catch (IOException ignored) {
            // A diagnostic that cannot be written cannot change the disposition.
        }
    }

    // The observation channel's writer on a text stream.
    private static Consumer<String> textWriter(Writer stream) {
        return line -> {
            try {
                stream.write(line);
                stream.flush();
            } catch (IOException error) {
                throw new UncheckedIOException(error);
            }
        };
    }

    // The channel is the last guard: a record that carries a released credential
    // is redacted, and one that cannot be redacted is refused, never written (C3, C6).
    @SuppressWarnings("unchecked")
    private static Map<String, Object> guarded(Object value) {
        try {
            return ReleasedCredentials.PROCESS_CREDENTIALS.redact((Map<String, Object>) value);
        } catch (RuntimeException unredactable) {
            return null;
        }
    }

    private Map<String, Object> outputContext(boolean json, boolean envelope, boolean trace) {
        Map<String, Object> context = new LinkedHashMap<>();
        context.put("json", json);
        context.put("envelope", envelope);
        context.put("trace", trace);
        context.put("profile", environment.get("SFX_OUTPUT_PROFILE"));
        context.put("setting", environment.get("SFX_TIMING"));
        context.put("environment", "1".equals(environment.get("SIDEFX_OBSERVE")));
        return context;
    }

    // ------------------------------------------------------------------ carrier

    /** The physical entry on the given streams; returns the process exit code. */
    @SuppressWarnings("unchecked")
    public int run(List<String> argv, Reader stdin, Writer stdout, Writer stderr) {
        boolean jsonOutput = argv.contains("--json");
        CommandTimeline.Span commandSpan = null;
        DeliveryObservation admittedDelivery = null;
        ObservationChannel observationChannel = null;
        try {
            // The bootstrap installer commands are resolver (0), not declared
            // operations: they are dispatched before the capability carrier, as the
            // python, node and csharp entries do.
            if (!argv.isEmpty() && KernelInstall.VERBS.contains(argv.get(0))) {
                return KernelInstall.run(argv, stdout, stderr, environment);
            }
            ParsedCarrier preflight = preflightCarrier(argv);
            boolean trace = Boolean.TRUE.equals(preflight.values().get("trace"));
            boolean processObservation = "1".equals(environment.get("SIDEFX_OBSERVE"));
            CommandTimeline timeline = null;
            if (CommandTimeline.enabled(preflight.positionals(), trace, processObservation, preflight.help())) {
                timeline = new CommandTimeline(stderr, jsonOutput, CommandTimeline.moduleStartupMilliseconds(), null,
                    trace, processObservation, environment.get("SFX_TIMING"),
                    "1".equals(environment.get("SFX_TIMING_CAPTURE")));
                commandSpan = timeline.open("kernel-command");
                commandSpan.includeStartup();
                timeline.recordStartup("module-startup");
            }
            KernelBootConfiguration boot = RuntimeConfiguration.readKernelBootConfiguration();
            Map<String, Object> values = preflight.values();
            if (preflight.help()) {
                KernelBootConfiguration helpConfiguration = values.get("config") == null
                    ? boot : RuntimeConfiguration.readRuntimeConfiguration(Path.of(String.valueOf(values.get("config"))));
                Map<String, Object> helpOperations;
                try {
                    helpOperations = loadCommandOperationsForEntry(helpConfiguration);
                } catch (Exception unreachable) {
                    helpOperations = null;
                }
                writeLine(stdout, renderHelp(helpOperations));
                return 0;
            }
            KernelBootConfiguration bootConfiguration = values.get("config") == null
                ? boot : RuntimeConfiguration.readRuntimeConfiguration(Path.of(String.valueOf(values.get("config"))));
            // The observation channel is the SFX_OBSERVATION stream. An envelope
            // delivery decides per envelope whether it writes there; the process
            // default decides for an envelope that does not say and for a direct
            // command. The channel is one bounded queue drained by its own writer,
            // so recording never waits on the reader (S11).
            if (processObservation || preflight.envelope() || preflight.resident()) {
                observationChannel = new ObservationChannel(textWriter(stderr), bootConfiguration.observation());
            }
            ObservationChannel channel = observationChannel;
            ObservationChannel.ObservationSinks sinks = new ObservationChannel.ObservationSinks(
                value -> {
                    Map<String, Object> observed = guarded(value);
                    // A record another kernel could not carry is written as its identifying members (R7).
                    return channel != null && observed != null && channel.record(observed);
                },
                value -> {
                    if (channel != null) channel.frame(ObservationChannel.machineLine(value));
                });
            Predicate<Object> observe = null;
            if (processObservation) {
                if (jsonOutput) {
                    observe = sinks.record();
                } else {
                    // The declared display entry owns the streamed bytes; the terminal
                    // renders the glyph, time and framing. --json keeps the machine
                    // stream exactly as the estate reports it.
                    DisplayOutput.StreamClock clock = new DisplayOutput.StreamClock();
                    observe = value -> {
                        Map<String, Object> observed = guarded(value);
                        return channel != null && observed != null
                            && channel.record(DisplayOutput.observationLine(observed, clock.gap(observed)) + "\n");
                    };
                }
            }
            int timeoutMs = values.get("timeout") == null ? DEFAULT_TIMEOUT_MS : timeoutMilliseconds(values.get("timeout"));
            if (preflight.resident()) {
                RuntimeConfiguration.ResidentBounds resident = bootConfiguration.resident() == null
                    ? RuntimeConfiguration.ResidentBounds.DEFAULT : bootConfiguration.resident();
                Map<String, Object> residentOutput = outputContext(jsonOutput, true, trace);
                return ResidentDelivery.run(new ResidentDelivery.Request(
                    stdin, stdout, timeoutMs, resident.concurrentEnvelopes(), resident.detachedDeliveries(),
                    bootConfiguration.resident() == null ? maximumInputBytes : resident.lineBound(),
                    bootConfiguration.sdaRoot(),
                    () -> residentSlots.apply(bootConfiguration),
                    residentExecutor(bootConfiguration, residentOutput),
                    processObservation, observe, sinks));
            }
            ParsedCarrier[] parsed = {preflight};
            Prepare prepare = (operations, contract) -> {
                parsed[0] = parseCarrier(argv, operations, contract);
                if (parsed[0].request() == null) {
                    throw new KernelCarrierError("USAGE_ERROR", "A command operand is required.", 2);
                }
                Map<String, Object> request = new LinkedHashMap<>(parsed[0].request());
                Object declaredSpec = operations.get("operations") instanceof Map<?, ?> vocabulary
                    ? vocabulary.get(parsed[0].verb()) : null;
                if (declaredSpec instanceof Map<?, ?> spec && Boolean.TRUE.equals(spec.get("observationAltitudes"))
                    && request.get("display") == null) {
                    request.put("display", Boolean.TRUE);
                } else if (!jsonOutput && request.get("display") == null && declaredSpec instanceof Map<?, ?> spec
                    && Boolean.TRUE.equals(spec.get("display"))) {
                    // A human invocation asks for the capability's declared display
                    // document; --json carries the canonical result and asks only what
                    // was requested.
                    request.put("display", Boolean.TRUE);
                }
                if (values.get("input") != null) request.put("input", canonicalInput(values, stdin));
                Map<String, Object> envelope = new LinkedHashMap<>();
                envelope.put("deliveryType", contract.get("deliveryType"));
                envelope.put("operation", parsed[0].verb());
                envelope.put("request", request);
                return envelope;
            };
            Map<String, Object> envelope = preflight.envelope() ? readEnvelope(stdin) : new LinkedHashMap<>();
            if (preflight.envelope()) {
                admittedDelivery = DeliveryObservation.admit(envelope, processObservation, observe, sinks);
                admittedDelivery.open();
            }
            DeliveryObservation admitted = admittedDelivery;
            Predicate<Object> processSink = observe;
            Map<String, Object> result = withTimeout(timeoutMs, () -> executeKernelCommand(
                envelope,
                bootConfiguration,
                null,
                admitted != null ? admitted.observe() : processSink == null ? null : processSink::test,
                preflight.envelope() ? null : prepare,
                outputContext(jsonOutput, preflight.envelope(), trace),
                admitted != null ? admitted.sampled() : processObservation));
            if (admitted != null) admitted.close();
            if (timeline != null && result != null && result.get("outcome") instanceof Map<?, ?> outcome) {
                Object evidence = ((Map<String, Object>) outcome).computeIfAbsent("evidence", ignored -> new LinkedHashMap<>());
                if (evidence instanceof Map<?, ?> map) ((Map<String, Object>) map).put("commandSpansBeforeOutput", timeline.snapshot());
            }
            Map<String, Object> delivered = result;
            CommandTimeline.timed("render-and-write-output", () -> {
                if (parsed[0].envelope()) {
                    writeLine(stdout, JsonDocuments.compact(delivered) + "\n");
                } else {
                    // The envelope is the wire protocol; a direct invocation reads the
                    // declared output: --json is the canonical result, human mode is the
                    // declared display document. No raw result is dumped as a human reading.
                    Object outcome = delivered != null && delivered.containsKey("outcome") ? delivered.get("outcome") : delivered;
                    if (jsonOutput) {
                        writeLine(stdout, DisplayOutput.pretty(outcome) + "\n");
                    } else {
                        Object format = values.get("format");
                        writeLine(stdout, DisplayOutput.emitDisplay(outcome, format instanceof String text ? text : null) + "\n");
                    }
                }
                return null;
            });
            if (commandSpan != null) commandSpan.setStatus("completed");
            return 0;
        } catch (OutputClosed closed) {
            return 0;
        } catch (Throwable error) {
            if (commandSpan != null) commandSpan.setStatus("failed");
            String errorCode = errorCode(error);
            Map<String, Object> errorRecord = errorRecord(error);
            // A one-shot delivery queues its closing frame with its own failure line
            // and the line does not wait for it; a timeout abandons the delivery and
            // leaves the stream open (S5, S7).
            if (admittedDelivery != null && !"DELIVERY_TIMEOUT".equals(errorCode)) admittedDelivery.close();
            boolean envelopeDelivery = argv.contains("--stdin-envelope") || argv.contains("--resident-envelopes");
            // A direct command's diagnostics follow its observations on the same
            // stream, so the process-end drain comes first there.
            if (!envelopeDelivery && observationChannel != null) observationChannel.drain();
            try {
                if (envelopeDelivery) {
                    writeLine(stdout, JsonDocuments.compact(failureLine(error)) + "\n");
                } else if (jsonOutput) {
                    Map<String, Object> diagnostic = new LinkedHashMap<>();
                    diagnostic.put("error", errorRecord);
                    writeDiagnostic(stderr, JsonDocuments.compact(diagnostic) + "\n");
                } else {
                    String text = errorCode + ": " + errorRecord.get("message");
                    if (errorRecord.get("details") != null) text += "\n" + DisplayOutput.pretty(errorRecord.get("details"));
                    writeDiagnostic(stderr, text + "\n");
                }
            } catch (OutputClosed closed) {
                return 0;
            }
            return error instanceof KernelCarrierError carrier ? carrier.exitCode() : 4;
        } finally {
            // Process end: the writer drains for at most the drain deadline; a stream
            // left without its closing frame reads as incomplete (S7, S11).
            if (observationChannel != null) observationChannel.drain();
            if (commandSpan != null) commandSpan.close();
        }
    }

    /**
     * The process entry. Command delivery is UTF-8 on every stream, whatever the
     * platform's default encoding, and the exit code is the delivery's.
     */
    public static void main(String[] args) {
        Writer out = new BufferedWriter(new OutputStreamWriter(new FileOutputStream(FileDescriptor.out), StandardCharsets.UTF_8));
        Writer err = new OutputStreamWriter(new FileOutputStream(FileDescriptor.err), StandardCharsets.UTF_8);
        Reader in = new InputStreamReader(new FileInputStream(FileDescriptor.in), StandardCharsets.UTF_8);
        int code = new KernelEntry().run(List.of(args), in, out, err);
        writeDiagnostic(out, "");
        writeDiagnostic(err, "");
        System.exit(code);
    }

    private static boolean truthy(Object value) {
        if (value == null || Boolean.FALSE.equals(value)) return false;
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Number number) return number.doubleValue() != 0;
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof List<?> list) return !list.isEmpty();
        return true;
    }
}
