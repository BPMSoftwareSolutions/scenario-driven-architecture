package scenario.kernel.kernel.bootstrap;

import java.io.StringReader;
import java.io.StringWriter;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Supplier;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The delivery's session as one generic operation on the provider the host binds
 * to {@link #HOST_SESSION_PORT_ID} (ADR-0020; rules S1-S7 of
 * kernel/semantic-authority/execution/host-session-port.semantic-authority.json).
 * The binding resolves through the generic resolver; each operation is sent as
 * host-session-request.v1 and its host-session-result.v1 is mapped back. The
 * kernel opens no connection, pins no source and holds no credential: how a host
 * opens, pins, reads, changes, reverts and closes its session is the provider's.
 */
public final class HostSession {
    public static final String HOST_SESSION_PORT_ID = "sda-kernel-host-session-port.v1";

    /** The generic provider call with the operation named: S2-S6. */
    @FunctionalInterface
    public interface Send {
        Object send(String operation, String session, Object input, Map<String, Object> configuration) throws Exception;
    }

    private final Send send;

    public HostSession(Send send) {
        this.send = send;
    }

    /**
     * The session the host's provider authority binds to the port. With nothing
     * bound, every operation refuses HOST_SESSION_PORT_NOT_BOUND:&lt;operation&gt;: the
     * kernel has no built-in session and no fallback (S1).
     */
    public static HostSession resolve(Path sdaRoot, Object providerAuthorityPath) {
        Map<String, Object> registry = MechanicRegistry.read(sdaRoot, providerAuthorityPath);
        MechanicRegistry.Binding binding = MechanicRegistry.resolvePlatformBinding(
            Map.of("platformCapabilityId", HOST_SESSION_PORT_ID), registry, "configuration", sdaRoot);
        return new HostSession((operation, session, input, changeConfiguration) -> {
            if (binding == null) throw new IllegalStateException("HOST_SESSION_PORT_NOT_BOUND:" + operation);
            Map<String, Object> request = new LinkedHashMap<>();
            request.put("operation", operation);
            if (session != null) request.put("session", session);
            if (input != null) request.put("input", DeclarationCache.copyJson(input));
            if (changeConfiguration != null) request.put("configuration", DeclarationCache.copyJson(changeConfiguration));
            Object declared = binding.entry().get("configuration");
            Map<String, Object> configuration = declared instanceof Map<?, ?> map ? AuthorityRead.cast(map) : Map.of();
            Map<String, Object> context = new LinkedHashMap<>();
            if (sdaRoot != null) context.put("sdaRoot", sdaRoot.toString());
            if (providerAuthorityPath != null) context.put("providerAuthorityPath", String.valueOf(providerAuthorityPath));
            return binding.invoke(DeclarationCache.copyJson(configuration), request, context);
        });
    }

    /** One session for one envelope's work; the answer names it (S2). */
    public String open() throws Exception {
        Object result = send.send("open", null, null, null);
        if (result instanceof Map<?, ?> map && map.get("session") instanceof String name && !name.isEmpty()) return name;
        throw new IllegalStateException("HOST_SESSION_RESULT_INVALID:open");
    }

    /** A declared read on the session: declared-read-request.v1 in, declared-read-result.v1 out (S3). */
    public Map<String, Object> read(String session, Map<String, Object> request) throws Exception {
        Object result = send.send("read", session, request, null);
        if (result instanceof Map<?, ?> map && map.get("recordsets") instanceof List<?>) return AuthorityRead.cast(map);
        throw new IllegalStateException("DECLARED_READ_RESULT_INVALID:" + request.get("readId"));
    }

    /** A declared change on the session: the generic operation envelope in, the provider's result envelope out, unchanged (S4). */
    public Map<String, Object> change(String session, Map<String, Object> envelope, Map<String, Object> configuration) throws Exception {
        Object result = send.send("change", session, envelope, configuration);
        if (result instanceof Map<?, ?> map) return AuthorityRead.cast(map);
        throw new IllegalStateException("HOST_SESSION_RESULT_INVALID:change");
    }

    /** The envelope's work on the session is over: the host reverts whatever it holds for it (S5). */
    public void settle(String session) throws Exception {
        send.send("settle", session, null, null);
    }

    /** The provider's own resources are released; the loop ends (S5). */
    public void close() throws Exception {
        send.send("close", null, null, null);
    }

    /**
     * A declared change is one generic provider operation (S4): the provider the
     * cell's binding names receives exactly {operation, input} under the binding's
     * own configuration, and its result envelope is the call's result unchanged.
     * The kernel interprets no change kind, receipt, transaction or grant; a
     * provider's failure is the call's refusal.
     */
    public static Map<String, Object> dispatchDeclaredChange(
        BiFunction<Map<String, Object>, Map<String, Object>, Object> provider,
        Map<String, Object> configuration, String operation, Object input) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("operation", operation);
        envelope.put("input", DeclarationCache.copyJson(input));
        Object result = provider.apply(AuthorityRead.cast(DeclarationCache.copyJson(configuration == null ? Map.of() : configuration)), envelope);
        if (result instanceof Map<?, ?> map) return AuthorityRead.cast(DeclarationCache.copyJson(map));
        throw new IllegalStateException("DECLARED_CHANGE_RESULT_INVALID");
    }

    /**
     * The resident loop over a host session (S5, S6): framing, admission and
     * refusal envelopes are the loop's; each envelope's work runs on its own
     * session, opened and settled around the executor. The provider is closed
     * once, when the loop ends, whatever its exit. A refusal that carries an exit
     * code ends the loop with it, after its failed line.
     */
    public static int serveResidentSession(
        java.io.Reader input, java.io.Writer output, int timeoutMs,
        BiFunction<Map<String, Object>, String, Map<String, Object>> executor,
        Supplier<String> open, Consumer<String> settle, Runnable close) throws Exception {
        Map<DeclaredReadPort.DeclaredReads, String> handles = Collections.synchronizedMap(new IdentityHashMap<>());
        ResidentDelivery.Slot slot = () -> {
            String handle = open.get();
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(
                (request, context) -> { throw new IllegalStateException("HOST_SESSION_READ_NOT_SERVED"); },
                DeclarationCache.uncachedDeclarations());
            reads.lifetime().accept(() -> settle.accept(handle));
            handles.put(reads, handle);
            return reads;
        };
        ResidentDelivery.Executor run = (envelope, reads, observation, setup, started) -> {
            try {
                return executor.apply(envelope, handles.get(reads));
            } catch (RuntimeException error) {
                Integer exitCode = exitCodeOf(error);
                if (exitCode == null) throw error;
                throw new ResidentDelivery.ResidentFatal(KernelEntry.failureLine(error).get("errorCode").toString(),
                    String.valueOf(error.getMessage()), exitCode);
            }
        };
        try {
            return ResidentDelivery.run(new ResidentDelivery.Request(input, output, timeoutMs, 1, 0,
                KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES, RuntimeConfiguration.sdaKernelRoot(), () -> slot, run,
                false, null, null));
        } finally {
            close.run();
        }
    }

    /** The loop's receipt at the JSON boundary: its exit, everything it wrote, and each written line parsed. */
    public static Map<String, Object> residentSessionReceipt(
        String stdin, Integer timeoutMs,
        BiFunction<Map<String, Object>, String, Map<String, Object>> executor,
        Supplier<String> open, Consumer<String> settle, Runnable close) throws Exception {
        StringWriter output = new StringWriter();
        int exit = serveResidentSession(new StringReader(stdin == null ? "" : stdin), output,
            timeoutMs == null ? 600000 : timeoutMs, executor, open, settle, close);
        String text = output.toString().replace("\r\n", "\n");
        List<Object> lines = new ArrayList<>();
        for (String line : text.split("\n")) if (!line.isEmpty()) lines.add(JsonDocuments.parse(line));
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("exit", exit);
        receipt.put("stdout", text);
        receipt.put("lines", lines);
        return receipt;
    }

    // A refusal names its exit code as a member of its own, whatever its type.
    private static Integer exitCodeOf(Throwable error) {
        try {
            Object value = error.getClass().getMethod("exitCode").invoke(error);
            return value instanceof Integer exitCode ? exitCode : null;
        } catch (ReflectiveOperationException | RuntimeException absent) {
            return null;
        }
    }
}
