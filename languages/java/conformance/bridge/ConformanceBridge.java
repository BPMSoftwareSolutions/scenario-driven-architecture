// The java target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation from the
// target's conformance bindings (a class and a method or constructor, by
// reflection), invokes it, and answers conformance-bridge-answer.v1 lines on
// stdout. It holds no comparison, no schema knowledge, no suite and no
// operation identity: everything it resolves is declared in the bindings
// document. JSON values cross in the kernel's own representation
// (scenario.kernel.adapters.JsonDocuments).
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.io.PrintWriter;
import java.io.StringReader;
import java.io.StringWriter;
import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Executable;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Proxy;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.BiFunction;
import java.util.function.BooleanSupplier;
import java.util.function.DoubleSupplier;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;

public final class ConformanceBridge {
    private static final Pattern LEADING_CODE = Pattern.compile("^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])");
    private static final Path ROOT = Path.of(System.getenv().getOrDefault("SDA_CONFORMANCE_ROOT", ".")).toAbsolutePath().normalize();
    // Every stub call, observer emission and gate opening, in order, since the last answer.
    private static final List<String> SEQUENCE = new ArrayList<>();
    // Guards the records collaborators make from any thread.
    private static final Object SYNC = new Object();
    // The native results steps kept, by instance, then by name.
    private static final Map<String, Map<String, Object>> KEPT = new HashMap<>();
    // Cancellation tokens waiting for a gate to open, by gate.
    private static final Map<String, List<Runnable>> ON_GATE_OPEN = new HashMap<>();
    // A gated step opens the next declared gate once it has been idle this long; a hold waits
    // at most its bound, and an abandoned call is given this long to unwind.
    private static final long QUIET_NANOS = TimeUnit.MILLISECONDS.toNanos(100);
    private static final long POLL_MILLIS = 5;
    private static final long HOLD_BOUND_SECONDS = 30;
    private static final long ABANDON_MILLIS = 5000;
    private static final DateTimeFormatter TEXT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);
    // Held calls of an asynchronous answer wait here, never on the caller's thread.
    private static final ExecutorService HOLDERS = Executors.newCachedThreadPool(runnable -> {
        Thread thread = new Thread(runnable);
        thread.setDaemon(true);
        return thread;
    });
    // The step being answered: its request, its operation, its own collaborators, its gates, and a
    // fault a collaborator raised inside the provider (reported instead of its outcome).
    private static Map<String, Object> currentRequest;
    private static Map<String, Object> currentOperation;
    private static List<Collaborator> currentCollaborators = new ArrayList<>();
    private static GateState gates;
    private static Fault stepFault;
    // The vectors' created instances, for an argument from instance.
    private static Map<String, Object> createdInstances = new HashMap<>();

    private final Map<String, Map<String, Object>> operations = new HashMap<>();
    private final Map<String, Object> instances = new HashMap<>();
    // The collaborators that live as long as an instance (declared in its factory or initialize arguments).
    private static final Map<String, List<Collaborator>> INSTANCE_COLLABORATORS = new HashMap<>();

    private static final class Fault extends Exception {
        private static final long serialVersionUID = 1L;
        final String code;
        Fault(String code, String message) { super(message); this.code = code; }
    }

    @FunctionalInterface
    private interface Call { Object call() throws Throwable; }

    /** A declared stub collaborator's refusal; its code is the message's leading code, and it carries any declared details and exit code. */
    public static final class StubRefusal extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;
        private final transient Object details;
        private final Integer exitCode;
        StubRefusal(String message) { this(message, null, null); }
        StubRefusal(String message, Object details, Integer exitCode) {
            super(message);
            Matcher leading = Pattern.compile("^[A-Z][A-Z0-9_]*").matcher(message);
            this.code = leading.find() ? leading.group() : "STUB_REFUSAL";
            this.details = details;
            this.exitCode = exitCode;
        }
        public String code() { return code; }
        public Object details() { return details; }
        public Integer exitCode() { return exitCode; }
    }

    /** The gates of the step being answered. */
    private static final class GateState {
        final ArrayDeque<String> order;
        final Set<String> open = new HashSet<>();
        final Map<String, CompletableFuture<Void>> waiters = new HashMap<>();
        final List<String> held = new ArrayList<>();
        long last = System.nanoTime();
        boolean abandoned;
        GateState(List<String> order) { this.order = new ArrayDeque<>(order); }
        CompletableFuture<Void> waiter(String name) { return waiters.computeIfAbsent(name, key -> new CompletableFuture<>()); }
    }

    /** A declared collaborator of a step or an instance: a stub, an observer, a captured stream or a clock. */
    private abstract static class Collaborator {
        final String kind;
        final String id;
        final List<Object> received = new ArrayList<>();
        Map<String, Collaborator> members;
        Collaborator(String kind, String id) { this.kind = kind; this.id = id; }
        abstract Object answer(Object[] arguments, Class<?> returnType);
    }

    /** A declared stub: answers from its table and records every call. */
    private static final class StubSpec extends Collaborator {
        final List<Object> answers;
        int count;
        StubSpec(String id, List<Object> answers) {
            super("stub", id);
            this.answers = answers == null ? List.of() : answers;
        }

        // Records the call and selects its answer entry.
        @SuppressWarnings("unchecked")
        Map<String, Object> entryFor(Object[] arguments) {
            List<Object> call = new ArrayList<>();
            for (Object argument : arguments) call.add(recorded(argument));
            int index;
            synchronized (SYNC) {
                index = count++;
                received.add(call);
                SEQUENCE.add(id);
                touch();
            }
            String key = JsonDocuments.canonicalize(call);
            Map<String, Object> byCallAndMatch = null;
            Map<String, Object> byCall = null;
            Map<String, Object> byMatch = null;
            Map<String, Object> unconditional = null;
            for (Object candidate : answers) {
                Map<String, Object> declared = (Map<String, Object>) candidate;
                boolean matches = declared.containsKey("match") && JsonDocuments.canonicalize(declared.get("match")).equals(key);
                boolean hasCall = declared.containsKey("call");
                boolean atCall = hasCall && ((Number) declared.get("call")).intValue() == index;
                if (atCall && matches && byCallAndMatch == null) byCallAndMatch = declared;
                if (atCall && !declared.containsKey("match") && byCall == null) byCall = declared;
                if (!hasCall && matches && byMatch == null) byMatch = declared;
                if (!hasCall && !declared.containsKey("match")) unconditional = declared;
            }
            Map<String, Object> entry = byCallAndMatch != null ? byCallAndMatch : byCall != null ? byCall : byMatch != null ? byMatch : unconditional;
            if (entry == null) throw new StubRefusal("STUB_UNANSWERED: " + id + " " + key);
            return entry;
        }

        // After its hold: the entry advances its clocks, opens its gates, then answers
        // its value, its refusal, or what the native callable it names answers.
        @SuppressWarnings("unchecked")
        Object produce(Map<String, Object> entry, Object[] arguments) {
            if (entry.get("advance") instanceof Map<?, ?> advance) advanceClocks((Map<String, Object>) advance);
            if (entry.get("release") instanceof List<?> release) for (Object gate : release) openGate((String) gate);
            if (entry.get("invoke") instanceof Number index) return invokeArgument(id, entry, arguments[index.intValue()]);
            if (entry.get("refusal") instanceof String refusal) throw new StubRefusal(refusal);
            if (entry.get("refusal") instanceof Map<?, ?> refusal) {
                Object exitCode = refusal.get("exitCode");
                throw new StubRefusal((String) refusal.get("message"), copy(refusal.get("details")),
                    exitCode instanceof Number number ? number.intValue() : null);
            }
            return copy(entry.get("value"));
        }

        // A refusal fails a returned future, or throws; a held call answers once its gate opens.
        @Override
        Object answer(Object[] arguments, Class<?> returnType) {
            Map<String, Object> entry;
            try { entry = entryFor(arguments); } catch (StubRefusal refused) { return returned(id, null, refused, returnType); }
            String hold = entry.get("hold") instanceof String name ? name : null;
            if (hold != null && returnsFuture(returnType)) {
                return CompletableFuture.supplyAsync(() -> { hold(hold); return produce(entry, arguments); }, HOLDERS);
            }
            Object value;
            try {
                if (hold != null) hold(hold);
                value = produce(entry, arguments);
            } catch (RuntimeException refused) {
                return returned(id, null, refused, returnType);
            }
            return returned(id, value, null, returnType);
        }
    }

    /** A declared observer: records each emission and answers nothing. */
    private static final class ObserverSpec extends Collaborator {
        ObserverSpec(String id) { super("observer", id); }

        @Override
        Object answer(Object[] arguments, Class<?> returnType) {
            Object emission;
            if (arguments.length == 1) emission = recorded(arguments[0]);
            else {
                List<Object> list = new ArrayList<>();
                for (Object argument : arguments) list.add(recorded(argument));
                emission = list;
            }
            synchronized (SYNC) {
                received.add(emission);
                SEQUENCE.add(id);
                touch();
            }
            return returned(id, null, null, returnType);
        }
    }

    /** A captured text stream: a reader of declared text, or a writer whose text is captured. */
    private static final class StreamSpec extends Collaborator {
        final String text;
        Supplier<String> written;
        int taken;
        StreamSpec(String id, String text) { super("stream", id); this.text = text; }

        @Override
        Object answer(Object[] arguments, Class<?> returnType) { throw new IllegalStateException("a stream is not callable"); }
    }

    /** A declared clock: each reading answers the next instant (the last repeats), or at plus step per earlier reading, plus what stubs advanced it by. */
    private static final class ClockSpec extends Collaborator {
        final List<Object> instants;
        final Object at;
        final double step;
        final String form;
        int readings;
        double advanced;
        ClockSpec(String id, List<Object> instants, Object at, double step, String reads) {
            super("clock", id);
            this.instants = instants;
            this.at = at;
            this.step = step;
            Object first = instants != null ? instants.get(0) : at;
            this.form = reads != null ? reads : first instanceof Number ? "milliseconds" : "text";
        }

        double milliseconds() {
            synchronized (SYNC) {
                int reading = readings++;
                double base = instants != null ? instantMilliseconds(instants.get(Math.min(reading, instants.size() - 1))) : instantMilliseconds(at) + reading * step;
                return base + advanced;
            }
        }

        // A numeric reading in the declared unit.
        double number() {
            double now = milliseconds();
            return "seconds".equals(form) ? now / 1000 : "nanoseconds".equals(form) || "timestamp".equals(form) ? now * 1e6 : now;
        }

        Instant instant() {
            double now = milliseconds();
            long whole = (long) Math.floor(now);
            return Instant.ofEpochMilli(whole).plusNanos(Math.round((now - whole) * 1e6));
        }

        String text() { return TEXT.format(instant()); }

        // A reading in the type the reader returns; a type that does not decide takes the declared form.
        Object reading(Class<?> type) {
            if (type == long.class || type == Long.class) return Math.round(number());
            if (type == double.class || type == Double.class) return number();
            if (type == Instant.class) return instant();
            if (type == String.class) return text();
            return "instant".equals(form) ? instant() : "text".equals(form) ? text() : (Object) number();
        }

        @Override
        Object answer(Object[] arguments, Class<?> returnType) { throw new IllegalStateException("a clock is read through its native form"); }
    }

    /** A clock object: its instant is the declared reading. */
    private static final class DeclaredClock extends Clock {
        private final ClockSpec clock;
        DeclaredClock(ClockSpec clock) { this.clock = clock; }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return clock.instant(); }
    }

    /** A cancellation token: cancelled, never, or once a gate opens. */
    private static final class CancellationToken {
        volatile boolean cancelled;
    }

    // ---- gates ----

    private static void touch() { if (gates != null) gates.last = System.nanoTime(); }

    // A collaborator's fault inside the provider: the step answers it, and the
    // collaborator refuses so the provider unwinds.
    private static StubRefusal faultInside(String code, String message) {
        synchronized (SYNC) { if (stepFault == null) stepFault = new Fault(code, message); }
        return new StubRefusal(code + ": " + message);
    }

    private static void openGate(String name) {
        List<Runnable> fire;
        synchronized (SYNC) {
            fire = ON_GATE_OPEN.remove(name);
            GateState state = gates;
            if (state != null && state.open.add(name)) {
                SEQUENCE.add("release:" + name);
                touch();
                CompletableFuture<Void> waiter = state.waiters.remove(name);
                if (waiter != null) waiter.complete(null);
            }
        }
        if (fire != null) for (Runnable action : fire) action.run();
    }

    private static void hold(String name) {
        GateState state;
        CompletableFuture<Void> waiter;
        synchronized (SYNC) {
            state = gates;
            if (state == null) throw faultInside("GATE_NOT_DECLARED", "a call holds at '" + name + "' in a step that declares no gates");
            if (state.open.contains(name)) return;
            state.held.add(name);
            touch();
            waiter = state.waiter(name);
        }
        boolean opened;
        try {
            waiter.get(HOLD_BOUND_SECONDS, TimeUnit.SECONDS);
            opened = true;
        } catch (Exception timedOut) {
            opened = false;
        }
        synchronized (SYNC) {
            state.held.remove(name);
            state.last = System.nanoTime();
            if (!opened && stepFault == null) stepFault = new Fault("GATE_NEVER_RELEASED", "'" + name + "' did not open within " + HOLD_BOUND_SECONDS + " s");
        }
        if (!opened || state.abandoned) throw new StubRefusal("GATE_NEVER_RELEASED: '" + name + "'");
    }

    // A gated step: the call runs on its own thread while this one opens the declared
    // gates in order, each once the step is idle (the call has not settled, a call is
    // held, and nothing happened for the quiet interval). Idle with the order exhausted
    // and a call still held, the step faults GATE_NEVER_RELEASED.
    private static Object gated(List<String> order, Call run) throws Throwable {
        GateState state = new GateState(order);
        synchronized (SYNC) { gates = state; }
        Object[] result = new Object[1];
        Throwable[] failure = new Throwable[1];
        Thread call = new Thread(null, () -> {
            try { result[0] = run.call(); } catch (Throwable error) { failure[0] = error; }
        }, "conformance-gated-step", 16L * 1024 * 1024);
        call.setDaemon(true);
        call.start();
        boolean abandoned = false;
        while (true) {
            call.join(POLL_MILLIS);
            if (!call.isAlive()) break;
            synchronized (SYNC) {
                if (state.held.isEmpty() || System.nanoTime() - state.last < QUIET_NANOS) continue;
                while (!state.order.isEmpty() && state.open.contains(state.order.peek())) state.order.poll();
                if (!state.order.isEmpty()) { openGate(state.order.poll()); continue; }
                if (stepFault == null) stepFault = new Fault("GATE_NEVER_RELEASED", "held at " + new LinkedHashSet<>(state.held));
                state.abandoned = true;
                for (CompletableFuture<Void> waiter : state.waiters.values()) waiter.complete(null);
                state.waiters.clear();
            }
            call.join(ABANDON_MILLIS);
            abandoned = call.isAlive();
            break;
        }
        synchronized (SYNC) { gates = null; }
        if (abandoned) return null;
        if (failure[0] != null) throw failure[0];
        return result[0];
    }

    // ---- clocks ----

    private static double duration(Object declared) {
        if (declared == null) return 0;
        if (declared instanceof Number number) return number.doubleValue();
        double total = 0;
        Matcher part = Pattern.compile("(\\d+(?:\\.\\d+)?)([HMS])").matcher((String) declared);
        while (part.find()) total += Double.parseDouble(part.group(1)) * switch (part.group(2)) { case "H" -> 3_600_000; case "M" -> 60_000; default -> 1000; };
        return total;
    }

    private static double instantMilliseconds(Object instant) {
        if (instant instanceof Number number) return number.doubleValue();
        Instant parsed = OffsetDateTime.parse((String) instant).toInstant();
        return parsed.getEpochSecond() * 1000.0 + parsed.getNano() / 1e6;
    }

    @SuppressWarnings("unchecked")
    private static ClockSpec clockOf(Map<String, Object> declared, Map<String, Object> request, List<Collaborator> collaborators) throws Fault {
        Object instants = declared.get("instants") instanceof Map<?, ?> selected
            ? copy(select(request.get((String) selected.get("from")), (String) selected.get("path")))
            : copy(declared.get("instants"));
        if (declared.containsKey("instants") && !(instants instanceof List<?> list && !list.isEmpty())) throw new Fault("CLOCK_NOT_DECLARED", "its instants select no list");
        ClockSpec clock = new ClockSpec(declared.get("id") instanceof String id ? id : "clock", (List<Object>) instants,
            declared.get("at"), duration(declared.get("step")), (String) declared.get("reads"));
        collaborators.add(clock);
        return clock;
    }

    private static void advanceClocks(Map<String, Object> advance) {
        List<Collaborator> every = new ArrayList<>();
        synchronized (SYNC) {
            if (currentRequest != null) every.addAll(INSTANCE_COLLABORATORS.getOrDefault((String) currentRequest.get("instance"), List.of()));
            every.addAll(currentCollaborators);
        }
        for (Map.Entry<String, Object> by : advance.entrySet()) {
            ClockSpec found = null;
            for (Collaborator collaborator : every) if (collaborator instanceof ClockSpec clock && clock.id.equals(by.getKey())) found = clock;
            if (found == null) throw faultInside("CLOCK_NOT_DECLARED", "a stub advances the undeclared clock '" + by.getKey() + "'");
            synchronized (SYNC) { found.advanced += duration(by.getValue()); }
        }
    }

    // A clock in the native form the parameter takes: a java.time.Clock (an InstantSource), or
    // a proxy of a functional interface whose method takes nothing and returns the reading in
    // its own type; a parameter that does not decide takes DoubleSupplier for a numeric
    // reading and Supplier for an instant or text.
    private static Object clockFor(ClockSpec clock, Class<?> parameter) {
        if (parameter != Object.class && parameter.isAssignableFrom(DeclaredClock.class)) return new DeclaredClock(clock);
        Class<?> face = parameter == Object.class
            ? ("milliseconds".equals(clock.form) || "seconds".equals(clock.form) || "nanoseconds".equals(clock.form) || "timestamp".equals(clock.form) ? DoubleSupplier.class : Supplier.class)
            : parameter;
        Method reader = functionalMethod(face);
        if (reader == null || reader.getParameterCount() != 0) return null;
        ClassLoader loader = face.getClassLoader() != null ? face.getClassLoader() : ConformanceBridge.class.getClassLoader();
        return Proxy.newProxyInstance(loader, new Class<?>[] { face }, (proxy, method, args) -> {
            if (method.getDeclaringClass() == Object.class) return objectMethod(proxy, method, args, "clock " + clock.id);
            if (method.isDefault()) return InvocationHandler.invokeDefault(proxy, method, args);
            return clock.reading(method.getReturnType());
        });
    }

    // ---- cancellation ----

    private static CancellationToken cancellationOf(Object declared) {
        CancellationToken token = new CancellationToken();
        if ("cancelled".equals(declared)) token.cancelled = true;
        if (declared instanceof Map<?, ?> gated && gated.get("gate") instanceof String gate) {
            synchronized (SYNC) { ON_GATE_OPEN.computeIfAbsent(gate, key -> new ArrayList<>()).add(() -> token.cancelled = true); }
        }
        return token;
    }

    // A token is a proxy of the parameter's functional interface answering whether it is cancelled.
    private static Object cancellationFor(CancellationToken token, Class<?> parameter) {
        Class<?> face = parameter == Object.class ? BooleanSupplier.class : parameter;
        if (!face.isInterface()) return null;
        ClassLoader loader = face.getClassLoader() != null ? face.getClassLoader() : ConformanceBridge.class.getClassLoader();
        return Proxy.newProxyInstance(loader, new Class<?>[] { face }, (proxy, method, args) -> {
            if (method.getDeclaringClass() == Object.class) return objectMethod(proxy, method, args, "cancellation");
            if (method.isDefault()) return InvocationHandler.invokeDefault(proxy, method, args);
            return method.getReturnType() == boolean.class || method.getReturnType() == Boolean.class ? token.cancelled : null;
        });
    }

    private static Object objectMethod(Object proxy, Method method, Object[] args, String name) {
        return switch (method.getName()) {
            case "equals" -> proxy == args[0];
            case "hashCode" -> System.identityHashCode(proxy);
            default -> name;
        };
    }

    // The single abstract method of a functional interface, or null.
    private static Method functionalMethod(Class<?> face) {
        if (!face.isInterface()) return null;
        Method found = null;
        for (Method method : face.getMethods()) {
            if (!Modifier.isAbstract(method.getModifiers())) continue;
            try {
                Object.class.getMethod(method.getName(), method.getParameterTypes());
                continue;
            } catch (NoSuchMethodException notObjects) {
                // an abstract method of the interface itself
            }
            if (found != null) return null;
            found = method;
        }
        return found;
    }

    // ---- act-stubs ----

    // An answer that calls back into a native callable the stub received (or a member of it).
    @SuppressWarnings("unchecked")
    private static Object invokeArgument(String id, Map<String, Object> entry, Object owner) {
        Map<String, Object> request;
        Map<String, Object> operation;
        List<Collaborator> collaborators;
        synchronized (SYNC) { request = currentRequest; operation = currentOperation; collaborators = currentCollaborators; }
        String declared = (String) entry.get("member");
        Class<?> type = owner == null ? null : owner.getClass();
        String member = declared;
        if (owner != null && declared == null) {
            for (Class<?> face : interfacesOf(owner.getClass())) {
                Method method = functionalMethod(face);
                if (method != null && Modifier.isPublic(face.getModifiers())) { type = face; member = method.getName(); break; }
            }
        }
        if (owner == null || member == null || methods(type, member).isEmpty()) {
            throw faultInside("ARGUMENT_NOT_CALLABLE", id + " invokes argument " + entry.get("invoke") + (declared == null ? "" : "." + declared) + ", which is not callable");
        }
        try {
            List<Object> arguments = argumentsOf(entry.get("arguments") == null ? List.of() : (List<Object>) entry.get("arguments"), request, null, operation, collaborators);
            return call(type, owner, member, arguments, (String) operation.get("providerProfileId"), false);
        } catch (Fault fault) {
            throw faultInside(fault.code, fault.getMessage());
        } catch (RuntimeException | Error refused) {
            throw refused;
        } catch (Throwable checked) {
            throw new StubRefusal(String.valueOf(checked.getMessage()));
        }
    }

    private static List<Class<?>> interfacesOf(Class<?> type) {
        List<Class<?>> found = new ArrayList<>();
        for (Class<?> current = type; current != null; current = current.getSuperclass()) found.addAll(List.of(current.getInterfaces()));
        return found;
    }

    // ---- answers and conversions ----

    private static boolean returnsFuture(Class<?> returnType) {
        return returnType != Object.class && returnType.isAssignableFrom(CompletableFuture.class);
    }

    // An answer in the declared return type; a refusal fails a returned future, or throws.
    private static Object returned(String id, Object value, RuntimeException refusal, Class<?> returnType) {
        if (returnsFuture(returnType)) {
            return refusal == null ? CompletableFuture.completedFuture(value) : CompletableFuture.failedFuture(refusal);
        }
        if (refusal != null) throw refusal;
        if (returnType == void.class) return null;
        Object converted = convert(value, returnType);
        if (converted == null) {
            if (!returnType.isPrimitive()) return null;
            if (returnType == boolean.class) return Boolean.FALSE;
            return convert(0L, returnType);
        }
        if (box(returnType).isInstance(converted)) return converted;
        throw new StubRefusal("STUB_ANSWER_NOT_CONVERTIBLE: " + id + " answers " + converted.getClass().getSimpleName() + " for " + returnType.getName());
    }

    // A stub or observer becomes a proxy of the parameter's interface: its functional method, or each member by name.
    private static Object proxyFor(Collaborator collaborator, Class<?> parameter) {
        if (!parameter.isInterface()) return null;
        ClassLoader loader = parameter.getClassLoader() != null ? parameter.getClassLoader() : ConformanceBridge.class.getClassLoader();
        InvocationHandler handler = (proxy, method, args) -> {
            if (method.getDeclaringClass() == Object.class) return objectMethod(proxy, method, args, collaborator.kind + " " + collaborator.id);
            if (method.isDefault()) return InvocationHandler.invokeDefault(proxy, method, args);
            Collaborator answering = collaborator.members == null ? collaborator : collaborator.members.get(method.getName());
            if (answering == null) throw new StubRefusal("STUB_UNANSWERED: " + collaborator.id + "." + method.getName());
            return answering.answer(args == null ? new Object[0] : args, method.getReturnType());
        };
        return Proxy.newProxyInstance(loader, new Class<?>[] { parameter }, handler);
    }

    // A stream becomes the reader or writer kind the parameter takes.
    private static Object streamFor(StreamSpec stream, Class<?> parameter) {
        if (stream.text != null) {
            if (parameter.isAssignableFrom(BufferedReader.class)) return new BufferedReader(new StringReader(stream.text));
            if (parameter.isAssignableFrom(ByteArrayInputStream.class)) return new ByteArrayInputStream(stream.text.getBytes(StandardCharsets.UTF_8));
            return null;
        }
        if (parameter.isAssignableFrom(PrintWriter.class)) {
            StringWriter text = new StringWriter();
            PrintWriter writer = new PrintWriter(text, true);
            stream.written = () -> { writer.flush(); return text.toString(); };
            return writer;
        }
        if (parameter.isAssignableFrom(PrintStream.class)) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            PrintStream printer = new PrintStream(bytes, true, StandardCharsets.UTF_8);
            stream.written = () -> { printer.flush(); return bytes.toString(StandardCharsets.UTF_8); };
            return printer;
        }
        return null;
    }

    /** A map of declared stubs, by key: each value becomes a proxy of the map's value type. */
    private static final class StubMap {
        final Map<String, Collaborator> stubs;
        StubMap(Map<String, Collaborator> stubs) { this.stubs = stubs; }
    }

    /** A typed value declared as data: it becomes the native value of the parameter's own type, component by component. */
    private static final class TypedSpec {
        final Object value;
        TypedSpec(Object value) { this.value = value; }
    }

    // The value in the parameter's record type, each declared member converted to its component's type
    // and an omitted one taking its type's default; null when the parameter is not a record of such members.
    private static Object typedFor(TypedSpec typed, Class<?> parameter) {
        if (!parameter.isRecord() || !(typed.value instanceof Map<?, ?>)) return null;
        Object built = convert(typed.value, parameter);
        return parameter.isInstance(built) ? built : null;
    }

    /** An options bag of member arguments: it becomes a record of the parameter's record type. */
    private static final class ObjectSpec {
        final Map<String, Object> members;
        ObjectSpec(Map<String, Object> members) { this.members = members; }
    }

    // Each component converted to its declared type (collaborators included); one the bag does not declare is null.
    // A class that is not a record is built through the public constructor that takes the declared members
    // positionally, in the order they are declared.
    private static Object classFor(ObjectSpec spec, Class<?> parameter) {
        List<Object> members = new ArrayList<>(spec.members.values());
        for (Constructor<?> constructor : parameter.getConstructors()) {
            Class<?>[] types = constructor.getParameterTypes();
            if (types.length != members.size()) continue;
            Object[] values = new Object[types.length];
            boolean fits = true;
            int index = 0;
            for (Map.Entry<String, Object> member : spec.members.entrySet()) {
                Object given = member.getValue();
                Object value = given == null ? null : nativeFor(given, types[index], constructor.getGenericParameterTypes()[index]);
                if (given != null && value == null) { fits = false; break; }
                values[index++] = value;
            }
            if (!fits) continue;
            try {
                return constructor.newInstance(values);
            } catch (ReflectiveOperationException unbuilt) {
                // try the next constructor
            }
        }
        return null;
    }

    private static Object recordFor(ObjectSpec spec, Class<?> parameter) {
        if (!parameter.isRecord()) return classFor(spec, parameter);
        RecordComponent[] components = parameter.getRecordComponents();
        Class<?>[] types = new Class<?>[components.length];
        Object[] values = new Object[components.length];
        for (int index = 0; index < components.length; index++) {
            types[index] = components[index].getType();
            Object given = spec.members.get(components[index].getName());
            Object value = given == null ? null : nativeFor(given, types[index], components[index].getGenericType());
            if (given != null && value == null) return null;
            values[index] = value == null && types[index].isPrimitive() ? convert(0L, types[index]) : value;
        }
        try {
            return parameter.getDeclaredConstructor(types).newInstance(values);
        } catch (ReflectiveOperationException unbuilt) {
            return null;
        }
    }

    // A declared argument in the native form a parameter of this type takes, or null when it cannot be.
    private static Object nativeFor(Object given, Class<?> parameter, Type generic) {
        Object argument = given instanceof StreamSpec stream ? streamFor(stream, parameter)
            : given instanceof ClockSpec clock ? clockFor(clock, parameter)
            : given instanceof CancellationToken token ? cancellationFor(token, parameter)
            : given instanceof StubMap map ? stubMapFor(map, generic)
            : given instanceof ObjectSpec spec ? recordFor(spec, parameter)
            : given instanceof Collaborator collaborator ? proxyFor(collaborator, parameter)
            : convert(given, parameter);
        return argument != null && box(parameter).isInstance(argument) ? argument : null;
    }

    private static Object stubMapFor(StubMap map, Type parameter) {
        if (!(parameter instanceof ParameterizedType generic) || !(generic.getRawType() instanceof Class<?> raw) || !raw.isAssignableFrom(LinkedHashMap.class)) return null;
        Type valueType = generic.getActualTypeArguments()[1];
        if (!(valueType instanceof Class<?> value)) return null;
        Map<String, Object> natives = new LinkedHashMap<>();
        for (Map.Entry<String, Collaborator> entry : map.stubs.entrySet()) {
            Object proxy = proxyFor(entry.getValue(), value);
            if (proxy == null) return null;
            natives.put(entry.getKey(), proxy);
        }
        return natives;
    }

    // A value as JSON by the bridges' one rule: a record as its components, a plain object
    // as its public fields, a path as its string with / separators, a pattern as its
    // pattern, an enum as its name, an optional as its value or null. A value without a
    // JSON form is {"$native": true} when recorded, and a fault when answered.
    private static Object jsonForm(Object value, boolean recording) throws Fault {
        if (value == null || value instanceof String || value instanceof Boolean || value instanceof Number) return value;
        if (value instanceof Character character) return character.toString();
        if (value instanceof Enum<?> constant) return constant.name();
        if (value instanceof Path path) return path.toString().replace('\\', '/');
        if (value instanceof Pattern pattern) return pattern.pattern();
        if (value instanceof Optional<?> optional) return jsonForm(optional.orElse(null), recording);
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> members = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!(entry.getKey() instanceof String key)) return noForm(value, recording);
                members.put(key, jsonForm(entry.getValue(), recording));
            }
            return members;
        }
        if (value instanceof Iterable<?> items) {
            List<Object> list = new ArrayList<>();
            for (Object item : items) list.add(jsonForm(item, recording));
            return list;
        }
        if (value.getClass().isArray()) {
            List<Object> list = new ArrayList<>();
            for (int index = 0; index < Array.getLength(value); index++) list.add(jsonForm(Array.get(value, index), recording));
            return list;
        }
        if (value.getClass().isRecord()) {
            Map<String, Object> members = new LinkedHashMap<>();
            for (RecordComponent component : value.getClass().getRecordComponents()) {
                try {
                    Method accessor = component.getAccessor();
                    accessor.setAccessible(true);
                    members.put(component.getName(), jsonForm(accessor.invoke(value), recording));
                } catch (ReflectiveOperationException | RuntimeException inaccessible) {
                    return noForm(value, recording);
                }
            }
            return members;
        }
        if (!(value instanceof Proxy) && !(value instanceof Runnable)) {
            Map<String, Object> members = new LinkedHashMap<>();
            for (Field field : value.getClass().getFields()) {
                if (Modifier.isStatic(field.getModifiers())) continue;
                try {
                    members.put(field.getName(), jsonForm(field.get(value), recording));
                } catch (IllegalAccessException inaccessible) {
                    return noForm(value, recording);
                }
            }
            if (!members.isEmpty()) return members;
        }
        return noForm(value, recording);
    }

    private static Object noForm(Object value, boolean recording) throws Fault {
        if (recording) return Map.of("$native", Boolean.TRUE);
        throw new Fault("VALUE_NOT_JSON", value.getClass().getName() + " has no JSON form");
    }

    // The JSON a collaborator records for a value; a value without a JSON form is {"$native": true}.
    private static Object recorded(Object value) {
        try {
            return jsonForm(value, true);
        } catch (Fault impossible) {
            return Map.of("$native", Boolean.TRUE);
        }
    }

    @SuppressWarnings("unchecked")
    private ConformanceBridge(Map<String, Object> bindings) {
        for (Object operation : (List<Object>) bindings.get("operations")) {
            Map<String, Object> declared = (Map<String, Object>) operation;
            operations.put((String) declared.get("providerProfileId"), declared);
        }
    }

    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        Map<String, Object> bindings = (Map<String, Object>) JsonDocuments.parse(
            Files.readString(Path.of(System.getenv("SDA_CONFORMANCE_BINDINGS")), StandardCharsets.UTF_8));
        ConformanceBridge bridge = new ConformanceBridge(bindings);
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintStream output = new PrintStream(System.out, false, StandardCharsets.UTF_8);
        String line;
        while ((line = input.readLine()) != null) {
            if (line.isBlank()) continue;
            Map<String, Object> answer;
            try {
                answer = bridge.answer((Map<String, Object>) JsonDocuments.parse(line));
            } catch (RuntimeException malformed) {
                answer = report(1L, "fault", "REQUEST_NOT_JSON", String.valueOf(malformed.getMessage()));
            }
            output.print(JsonDocuments.canonicalize(answer));
            output.print('\n');
            output.flush();
        }
    }

    @SuppressWarnings("unchecked")
    // The sources compiled so far, by absolute source path: the class directory each compiled into.
    private static final Map<String, String> COMPILED = new HashMap<>();

    // The java variants of a vector's directories (files named java.<File>.java) are compiled, once, into
    // their own directory (class directory, packages as directories); a string of the request's
    // configuration or input that names one crosses as that class directory.
    @SuppressWarnings("unchecked")
    private static void compileVariants(Map<String, Object> request) throws Fault {
        if (!(request.get("directories") instanceof Map<?, ?> directories)) return;
        for (Object named : directories.values()) {
            Path directory = Path.of((String) named);
            if (!Files.isDirectory(directory)) continue;
            List<Path> sources;
            try (java.util.stream.Stream<Path> walk = Files.walk(directory)) {
                sources = walk.filter(file -> file.getFileName().toString().startsWith("java.") && file.toString().endsWith(".java")
                    && !COMPILED.containsKey(file.toString())).toList();
            } catch (java.io.IOException unreadable) {
                throw new Fault("VARIANT_NOT_COMPILED", directory + ": " + unreadable.getMessage());
            }
            for (Path source : sources) {
                try {
                    // A public class lives in a file of its own name: the variant is staged under it.
                    Path staged = Files.createDirectories(directory.resolve(".variant-" + COMPILED.size()))
                        .resolve(source.getFileName().toString().substring("java.".length()));
                    Files.copy(source, staged, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                    javax.tools.JavaCompiler compiler = javax.tools.ToolProvider.getSystemJavaCompiler();
                    StringWriter diagnostics = new StringWriter();
                    int status = compiler.getTask(diagnostics, null, null,
                        List.of("--release", "17", "-encoding", "UTF-8", "-cp", System.getProperty("java.class.path"), "-d", directory.toString()),
                        null, compiler.getStandardFileManager(null, null, StandardCharsets.UTF_8).getJavaFileObjects(staged)).call() ? 0 : 1;
                    if (status != 0) throw new Fault("VARIANT_NOT_COMPILED", source + ": " + diagnostics);
                    COMPILED.put(source.toString(), directory.toString());
                } catch (java.io.IOException unwritten) {
                    throw new Fault("VARIANT_NOT_COMPILED", source + ": " + unwritten.getMessage());
                }
            }
        }
        for (String member : new String[] { "configuration", "input" }) {
            if (request.get(member) != null) request.put(member, rewriteVariants(request.get(member)));
        }
    }

    private static Object rewriteVariants(Object node) {
        if (node instanceof String text) return COMPILED.getOrDefault(text, text);
        if (node instanceof Map<?, ?> members) {
            Map<String, Object> rewritten = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : members.entrySet()) rewritten.put((String) entry.getKey(), rewriteVariants(entry.getValue()));
            return rewritten;
        }
        if (node instanceof List<?> items) {
            List<Object> rewritten = new ArrayList<>();
            for (Object item : items) rewritten.add(rewriteVariants(item));
            return rewritten;
        }
        return node;
    }

    private Map<String, Object> answer(Map<String, Object> request) {
        Object requestId = request.get("requestId");
        if (request.containsKey("release")) {
            instances.remove((String) request.get("release"));
            INSTANCE_COLLABORATORS.remove((String) request.get("release"));
            KEPT.remove((String) request.get("release"));
            Map<String, Object> released = new LinkedHashMap<>();
            released.put("requestId", requestId);
            released.put("released", Boolean.TRUE);
            return released;
        }
        Object value;
        List<Collaborator> collaborators = new ArrayList<>();
        createdInstances = instances;
        try {
            compileVariants(request);
        } catch (Fault fault) {
            Map<String, Object> faulted = new LinkedHashMap<>();
            faulted.put("requestId", requestId);
            faulted.put("fault", new LinkedHashMap<>(Map.of("code", fault.code, "message", String.valueOf(fault.getMessage()))));
            return faulted;
        }
        synchronized (SYNC) {
            currentRequest = request;
            currentOperation = operations.get((String) request.get("operation"));
            currentCollaborators = collaborators;
            stepFault = null;
        }
        List<Collaborator> every = new ArrayList<>();
        try {
            Call run = () -> {
                Object result = invoke(request, collaborators);
                if (request.get("keep") instanceof String keep) KEPT.computeIfAbsent((String) request.get("instance"), key -> new HashMap<>()).put(keep, result);
                return result;
            };
            value = request.get("gates") instanceof List<?> order ? gated((List<String>) order, run) : run.call();
            if (stepFault != null) return faulted(requestId, stepFault);
            value = decoded(currentOperation, value);
        } catch (Fault fault) {
            return faulted(requestId, stepFault != null ? stepFault : fault);
        } catch (Throwable error) {
            if (stepFault != null) return faulted(requestId, stepFault);
            Throwable refusal = error;
            while (refusal instanceof InvocationTargetException && refusal.getCause() != null) refusal = refusal.getCause();
            every.addAll(INSTANCE_COLLABORATORS.getOrDefault((String) request.get("instance"), List.of()));
            every.addAll(collaborators);
            return drained(refused(requestId, refusal), every);
        }
        every.addAll(INSTANCE_COLLABORATORS.getOrDefault((String) request.get("instance"), List.of()));
        every.addAll(collaborators);
        Map<String, Object> answered = new LinkedHashMap<>();
        answered.put("requestId", requestId);
        try {
            answered.put("value", jsonForm(value, request.containsKey("keep")));
            JsonDocuments.canonicalize(answered);
        } catch (Fault fault) {
            synchronized (SYNC) { SEQUENCE.clear(); }
            return report(requestId, "fault", fault.code, fault.getMessage());
        } catch (RuntimeException unencodable) {
            synchronized (SYNC) { SEQUENCE.clear(); }
            return report(requestId, "fault", "VALUE_NOT_JSON", String.valueOf(unencodable.getMessage()));
        }
        return drained(answered, every);
    }

    private static Map<String, Object> faulted(Object requestId, Fault fault) {
        synchronized (SYNC) { SEQUENCE.clear(); }
        return report(requestId, "fault", fault.code, fault.getMessage());
    }

    // A refusal: its code and message, and the details and exit code it carries.
    private static Map<String, Object> refused(Object requestId, Throwable refusal) {
        Map<String, Object> answer = report(requestId, "refusal", codeOf(refusal), String.valueOf(refusal.getMessage()));
        @SuppressWarnings("unchecked")
        Map<String, Object> report = (Map<String, Object>) answer.get("refusal");
        Object details = accessor(refusal, "details", "getDetails");
        if (details != null) report.put("details", recorded(details));
        if (accessor(refusal, "exitCode", "getExitCode") instanceof Integer exitCode) report.put("exitCode", exitCode);
        return answer;
    }

    private static Object accessor(Throwable error, String... names) {
        for (String name : names) {
            try {
                Method method = error.getClass().getMethod(name);
                if (method.getParameterCount() == 0) return method.invoke(error);
            } catch (ReflectiveOperationException absent) {
                // no accessor of this name
            }
        }
        return null;
    }

    // What the step's collaborators received while it was answered: calls of its stubs,
    // emissions of its observers, the order of both, and the text of its out streams;
    // nothing for a kind the step does not have.
    private static Map<String, Object> drained(Map<String, Object> answer, List<Collaborator> collaborators) {
        synchronized (SYNC) {
            List<Object> order = new ArrayList<>(SEQUENCE);
            SEQUENCE.clear();
            Map<String, Object> calls = received(collaborators, "stub");
            Map<String, Object> observed = received(collaborators, "observer");
            if (calls != null) answer.put("calls", calls);
            if (observed != null) answer.put("observed", observed);
            if (calls != null || observed != null) answer.put("sequence", order);
            List<StreamSpec> streams = new ArrayList<>();
            for (Collaborator collaborator : collaborators) if (collaborator instanceof StreamSpec stream && stream.text == null) streams.add(stream);
            if (!streams.isEmpty()) {
                Map<String, Object> texts = new LinkedHashMap<>();
                for (StreamSpec stream : streams) {
                    if (stream.written == null) continue;
                    String text = stream.written.get();
                    if (text.length() <= stream.taken) continue;
                    texts.put(stream.id, (texts.get(stream.id) instanceof String before ? before : "") + text.substring(stream.taken));
                    stream.taken = text.length();
                }
                answer.put("streams", texts);
            }
            return answer;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> received(List<Collaborator> collaborators, String kind) {
        Map<String, Object> byId = null;
        for (Collaborator collaborator : collaborators) {
            if (!collaborator.kind.equals(kind)) continue;
            if (byId == null) byId = new LinkedHashMap<>();
            if (collaborator.received.isEmpty()) continue;
            ((List<Object>) byId.computeIfAbsent(collaborator.id, id -> new ArrayList<>())).addAll(collaborator.received);
            collaborator.received.clear();
        }
        return byId;
    }

    private static Map<String, Object> report(Object requestId, String kind, String code, String message) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("code", code);
        detail.put("message", message);
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("requestId", requestId);
        answer.put(kind, detail);
        return answer;
    }

    @SuppressWarnings("unchecked")
    private Object created(Map<String, Object> request, Map<String, Object> operation, Class<?> type, String export, boolean pure, boolean construct) throws Throwable {
        String operationId = (String) operation.get("providerProfileId");
        String instance = (String) request.get("instance");
        if (!instances.containsKey(instance)) {
            List<Collaborator> lasting = new ArrayList<>();
            INSTANCE_COLLABORATORS.put(instance, lasting);
            List<Object> factoryArguments = argumentsOf((List<Object>) operation.get("factoryArguments"), request, "configuration", operation, lasting);
            Object created = construct
                ? call(type, null, null, factoryArguments, operationId, pure)
                : call(type, null, export, factoryArguments, operationId, pure);
            if (operation.get("initialize") instanceof Map<?, ?> initialize) {
                List<Object> initializeArguments = argumentsOf((List<Object>) initialize.get("arguments"), request, null, operation, lasting);
                call(created.getClass(), created, (String) initialize.get("member"), initializeArguments, operationId, pure);
            }
            instances.put(instance, created);
        }
        return instances.get(instance);
    }

    @SuppressWarnings("unchecked")
    private Object invoke(Map<String, Object> request, List<Collaborator> collaborators) throws Throwable {
        String operationId = (String) request.get("operation");
        Map<String, Object> operation = operations.get(operationId);
        if (operation == null) throw new Fault("OPERATION_NOT_BOUND", operationId);
        Class<?> type;
        try {
            type = Class.forName((String) operation.get("providerModule"));
        } catch (ClassNotFoundException missing) {
            throw new Fault("PROVIDER_NOT_RESOLVED", operationId + ": class " + operation.get("providerModule"));
        }
        String export = (String) operation.get("providerExport");
        String instance = (String) request.get("instance");
        boolean pure = "pure".equals(operation.get("effectClassification"));
        boolean construct = Boolean.TRUE.equals(operation.get("construct"));
        boolean factory = Boolean.TRUE.equals(operation.get("factory"));
        // A step's member call: the member the binding declares for the name, on its target.
        if (request.get("invoke") instanceof String name) {
            Map<String, Object> declared = operation.get("members") instanceof Map<?, ?> members && members.get(name) instanceof Map<?, ?> member ? (Map<String, Object>) member : null;
            if (factory) created(request, operation, type, export, pure, construct);
            // A member naming another export calls it with the member's arguments: the vector's
            // own action, not the provider's, so the purity rule does not hold it.
            if (declared != null && declared.get("providerExport") instanceof String otherExport) {
                Object module = declared.get("providerModule") != null ? declared.get("providerModule") : operation.get("providerModule");
                Class<?> otherType;
                try {
                    otherType = Class.forName((String) module);
                } catch (ClassNotFoundException missing) {
                    throw new Fault("PROVIDER_NOT_RESOLVED", operationId + ": class " + module);
                }
                List<Object> exportArguments = argumentsOf(declared.get("arguments") == null ? List.of() : (List<Object>) declared.get("arguments"), request, null, operation, collaborators);
                if (methods(otherType, otherExport).isEmpty() && staticField(otherType, otherExport) != null) {
                    if (!exportArguments.isEmpty()) throw new Fault("MEMBER_NOT_CALLABLE", operationId + ": " + otherExport);
                    return staticField(otherType, otherExport).get(null);
                }
                return call(otherType, null, otherExport, exportArguments, operationId, false);
            }
            Object target;
            if (declared != null && declared.get("target") != null) target = nativeOf(argumentsOf(List.of(declared.get("target")), request, null, operation, collaborators).get(0));
            else if (factory) target = created(request, operation, type, export, pure, construct);
            else throw new Fault("MEMBER_NO_TARGET", operationId + ": " + name + " names no target and the operation creates no instance");
            String member = declared != null && declared.get("member") instanceof String native_ ? native_ : name;
            List<Object> arguments = declared == null
                ? argumentsOf((List<Object>) operation.get("arguments"), request, "input", operation, collaborators)
                : argumentsOf(declared.get("arguments") == null ? List.of() : (List<Object>) declared.get("arguments"), request, null, operation, collaborators);
            // A dotted member reads each segment but the last (a field, or a method that takes nothing) and calls the last.
            String[] segments = member.split("[.]");
            for (int segment = 0; segment < segments.length - 1; segment++) {
                if (target == null) throw new Fault("MEMBER_NOT_CALLABLE", operationId + ": " + segments[segment] + " of null");
                target = callOrRead(target.getClass(), target, segments[segment], List.of(), operationId, false);
            }
            member = segments[segments.length - 1];
            if (target == null) throw new Fault("MEMBER_NOT_CALLABLE", operationId + ": " + member + " of null");
            Object answered = callOrRead(target.getClass(), target, member, arguments, operationId, pure);
            // A declared select reads a dotted path of the native result.
            if (declared != null && declared.get("select") instanceof String selected) {
                for (String segment : selected.split("[.]")) {
                    if (answered == null) break;
                    answered = callOrRead(answered.getClass(), answered, segment, List.of(), operationId, false);
                }
            }
            return answered;
        }
        if (factory) {
            Object created = created(request, operation, type, export, pure, construct);
            List<Object> arguments = argumentsOf((List<Object>) operation.get("arguments"), request, "input", operation, collaborators);
            if (operation.get("invoke") instanceof String member) return call(created.getClass(), created, member, arguments, operationId, pure);
            if (created instanceof Function<?, ?> function && arguments.size() == 1)
                return unchanged(pure, arguments, operationId, () -> settle(((Function<Object, Object>) function).apply(arguments.get(0))));
            if (created instanceof BiFunction<?, ?, ?> function && arguments.size() == 2)
                return unchanged(pure, arguments, operationId, () -> settle(((BiFunction<Object, Object, Object>) function).apply(arguments.get(0), arguments.get(1))));
            throw new Fault("FACTORY_RESULT_NOT_CALLABLE", operationId);
        }
        List<Object> arguments = argumentsOf((List<Object>) operation.get("arguments"), request, "input", operation, collaborators);
        // Without factory, construct makes each step's result a constructed value.
        if (construct) return call(type, null, null, arguments, operationId, pure);
        // A static field or constant is read as the operation's value.
        if (methods(type, export).isEmpty() && staticField(type, export) != null) {
            if (!arguments.isEmpty()) throw new Fault("MEMBER_NOT_CALLABLE", operationId + ": " + export);
            return staticField(type, export).get(null);
        }
        if (!instances.containsKey(instance)) instances.put(instance, staticTarget(type, export) ? null : type.getDeclaredConstructor().newInstance());
        return call(type, instances.get(instance), export, arguments, operationId, pure);
    }

    private static Field staticField(Class<?> type, String name) {
        try {
            Field field = type.getField(name);
            return Modifier.isStatic(field.getModifiers()) ? field : null;
        } catch (NoSuchFieldException absent) {
            return null;
        }
    }

    // A member that is not callable (a public field) is read; it takes no arguments.
    private static Object callOrRead(Class<?> type, Object target, String member, List<Object> arguments, String operationId, boolean pure) throws Throwable {
        if (!methods(type, member).isEmpty()) return call(type, target, member, arguments, operationId, pure);
        Field field;
        try {
            field = type.getField(member);
        } catch (NoSuchFieldException absent) {
            throw new Fault("MEMBER_NOT_CALLABLE", operationId + ": " + member);
        }
        if (!arguments.isEmpty()) throw new Fault("MEMBER_NOT_CALLABLE", operationId + ": " + member);
        return field.get(Modifier.isStatic(field.getModifiers()) ? null : target);
    }

    // A collaborator called on rather than passed takes the form no parameter decides.
    private static Object nativeOf(Object argument) {
        if (argument instanceof ClockSpec clock) return clockFor(clock, Object.class);
        if (argument instanceof CancellationToken token) return cancellationFor(token, Object.class);
        return argument;
    }

    // A type is called statically when the export has a static overload or the type cannot be created.
    private static boolean staticTarget(Class<?> type, String export) {
        return methods(type, export).stream().anyMatch(method -> Modifier.isStatic(method.getModifiers()))
            || type.isInterface() || Modifier.isAbstract(type.getModifiers());
    }

    // A declared result decoding turns a byte result into text.
    private static Object decoded(Map<String, Object> operation, Object result) throws Fault {
        Object decoding = operation == null ? null : operation.get("result");
        if (decoding == null) return result;
        String operationId = (String) operation.get("providerProfileId");
        if (!(result instanceof byte[] bytes)) throw new Fault("RESULT_NOT_BYTES", operationId + " declares a " + decoding + " result");
        if ("hex".equals(decoding)) return HexFormat.of().formatHex(bytes);
        try {
            return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException malformed) {
            throw new Fault("RESULT_NOT_UTF8", operationId + ": " + malformed);
        }
    }

    // A provider declared pure may not change what it was given.
    private static Object unchanged(boolean pure, List<Object> arguments, String operationId, Call call) throws Throwable {
        String before = pure ? snapshot(arguments) : null;
        Object result = call.call();
        if (before != null && !before.equals(snapshot(arguments)))
            throw new Fault("ARGUMENT_MUTATED", operationId + " is declared pure but changed its arguments");
        return result;
    }

    private static String snapshot(List<Object> arguments) {
        List<Object> comparable = new ArrayList<>();
        for (Object argument : arguments) comparable.add(argument instanceof byte[] bytes ? new String(bytes, StandardCharsets.UTF_8) : argument);
        try {
            return JsonDocuments.canonicalize(comparable);
        } catch (RuntimeException notJson) {
            return String.valueOf(comparable);
        }
    }

    private static List<Method> methods(Class<?> type, String name) {
        List<Method> found = new ArrayList<>();
        for (Method method : type.getMethods()) if (method.getName().equals(name)) found.add(accessible(method));
        return found;
    }

    // A public method of a class that is not public (a lambda, a private implementation) is
    // called through the public interface that declares it.
    private static Method accessible(Method method) {
        if (Modifier.isPublic(method.getDeclaringClass().getModifiers())) return method;
        List<Class<?>> pending = new ArrayList<>(List.of(method.getDeclaringClass().getInterfaces()));
        for (Class<?> superclass = method.getDeclaringClass().getSuperclass(); superclass != null; superclass = superclass.getSuperclass()) {
            pending.addAll(List.of(superclass.getInterfaces()));
        }
        while (!pending.isEmpty()) {
            Class<?> face = pending.remove(0);
            if (Modifier.isPublic(face.getModifiers())) {
                try {
                    return face.getMethod(method.getName(), method.getParameterTypes());
                } catch (NoSuchMethodException undeclared) {
                    // not declared by this interface
                }
            }
            pending.addAll(List.of(face.getInterfaces()));
        }
        return method;
    }

    // A variable-arity executable takes its trailing arguments as one declared list, or none,
    // or as the trailing positional arguments themselves.
    private static List<Object> arityOf(Executable executable, List<Object> arguments) {
        int count = executable.getParameterCount();
        if (!executable.isVarArgs()) return arguments;
        if (arguments.size() == count - 1) {
            List<Object> padded = new ArrayList<>(arguments);
            padded.add(List.of());
            return padded;
        }
        if (arguments.size() < count || arguments.size() == count && arguments.get(count - 1) instanceof List<?>) return arguments;
        List<Object> packed = new ArrayList<>(arguments.subList(0, count - 1));
        packed.add(new ArrayList<>(arguments.subList(count - 1, arguments.size())));
        return packed;
    }

    // Calls the named method of the type (or of the target), or its constructor when no name is given.
    private static Object call(Class<?> type, Object target, String export, List<Object> declared, String operationId, boolean pure) throws Throwable {
        // A typed value as the only argument of a construction is the construction itself.
        if (export == null && declared.size() == 1 && declared.get(0) instanceof TypedSpec sole) {
            Object built = typedFor(sole, type);
            if (built == null) throw new Fault("ARGUMENT_NOT_CONVERTIBLE", operationId + ": typed argument 0 to " + type.getSimpleName());
            return built;
        }
        List<Executable> candidates = new ArrayList<>();
        if (export == null) for (Constructor<?> constructor : type.getConstructors()) candidates.add(constructor);
        else candidates.addAll(methods(type, export));
        Fault last = new Fault("PROVIDER_NOT_RESOLVED", operationId + ": no " + (export == null ? "constructor of " + type.getName() : "method " + type.getName() + "." + export) + " takes " + declared.size() + " arguments");
        for (Executable executable : candidates) {
            List<Object> arguments = arityOf(executable, declared);
            if (executable.getParameterCount() != arguments.size()) continue;
            boolean isStatic = Modifier.isStatic(executable.getModifiers());
            if (executable instanceof Method && !isStatic && target == null) continue;
            Object[] converted = new Object[arguments.size()];
            boolean fits = true;
            for (int index = 0; index < converted.length; index++) {
                Class<?> parameter = executable.getParameterTypes()[index];
                Object given = arguments.get(index);
                Object argument = given instanceof StreamSpec stream ? streamFor(stream, parameter)
                    : given instanceof ClockSpec clock ? clockFor(clock, parameter)
                    : given instanceof CancellationToken token ? cancellationFor(token, parameter)
                    : given instanceof StubMap map ? stubMapFor(map, executable.getGenericParameterTypes()[index])
                    : given instanceof ObjectSpec spec ? recordFor(spec, parameter)
                    : given instanceof TypedSpec typed ? typedFor(typed, parameter)
                    : given instanceof Collaborator collaborator ? proxyFor(collaborator, parameter)
                    : convert(given, parameter);
                if ((given instanceof Collaborator || given instanceof CancellationToken || given instanceof StubMap || given instanceof ObjectSpec || given instanceof TypedSpec) && argument == null) {
                    fits = false;
                    last = new Fault("ARGUMENT_NOT_CONVERTIBLE", operationId + ": " + (given instanceof Collaborator collaborator ? collaborator.kind + " " + collaborator.id : given instanceof StubMap ? "stubs" : given instanceof ObjectSpec ? "object" : "cancellation") + " as argument " + index + " to " + parameter.getSimpleName());
                    break;
                }
                if (argument == null && !parameter.isPrimitive()) { converted[index] = null; continue; }
                if (argument != null && box(parameter).isInstance(argument)) { converted[index] = argument; continue; }
                fits = false;
                last = new Fault("ARGUMENT_NOT_CONVERTIBLE", operationId + ": argument " + index + " to " + parameter.getSimpleName());
                break;
            }
            if (!fits) continue;
            return unchanged(pure, arguments, operationId, () -> {
                try {
                    return settle(executable instanceof Constructor<?> constructor
                        ? constructor.newInstance(converted)
                        : ((Method) executable).invoke(isStatic ? null : target, converted));
                } catch (InvocationTargetException invocation) {
                    throw invocation.getCause() == null ? invocation : invocation.getCause();
                }
            });
        }
        throw last;
    }

    // A JSON number crosses into an integral or floating parameter when it fits exactly, a
    // string into an enum parameter by name, a path into a string parameter as its text,
    // and a declared list into an array parameter item by item.
    @SuppressWarnings({ "unchecked", "rawtypes" })
    private static Object convert(Object argument, Class<?> parameter) {
        if (argument instanceof Path path && parameter == String.class) return path.toString();
        if (argument instanceof String name && parameter.isEnum()) {
            try {
                return Enum.valueOf((Class) parameter, name);
            } catch (IllegalArgumentException unknown) {
                return argument;
            }
        }
        // A JSON object crosses into a record parameter component by component.
        if (argument instanceof Map<?, ?> members && parameter.isRecord()) {
            RecordComponent[] components = parameter.getRecordComponents();
            Class<?>[] types = new Class<?>[components.length];
            Object[] values = new Object[components.length];
            for (int index = 0; index < components.length; index++) {
                types[index] = components[index].getType();
                Object value = convert(members.get(components[index].getName()), types[index]);
                if (value != null && !box(types[index]).isInstance(value)) return argument;
                values[index] = value == null && types[index].isPrimitive() ? convert(0L, types[index]) : value;
            }
            try {
                return parameter.getDeclaredConstructor(types).newInstance(values);
            } catch (ReflectiveOperationException unbuilt) {
                return argument;
            }
        }
        if (argument instanceof List<?> items && parameter.isArray()) {
            Object array = Array.newInstance(parameter.getComponentType(), items.size());
            for (int index = 0; index < items.size(); index++) {
                Object item = convert(items.get(index), parameter.getComponentType());
                if (item != null && !box(parameter.getComponentType()).isInstance(item)) return argument;
                Array.set(array, index, item);
            }
            return array;
        }
        if (!(argument instanceof Number number)) return argument;
        Class<?> boxed = box(parameter);
        if (boxed == Integer.class && number.doubleValue() == number.intValue()) return number.intValue();
        if (boxed == Long.class && number.doubleValue() == number.longValue()) return number.longValue();
        if (boxed == Double.class) return number.doubleValue();
        return argument;
    }

    private static Class<?> box(Class<?> type) {
        if (!type.isPrimitive()) return type;
        if (type == int.class) return Integer.class;
        if (type == long.class) return Long.class;
        if (type == double.class) return Double.class;
        if (type == boolean.class) return Boolean.class;
        return type;
    }

    private static Object settle(Object value) throws Exception {
        return value instanceof Future<?> future ? future.get() : value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> argumentsOf(List<Object> declared, Map<String, Object> request, String fallback, Map<String, Object> operation, List<Collaborator> collaborators) throws Throwable {
        List<Object> specs = declared != null ? declared : fallback == null ? List.of() : List.of(Map.of("from", fallback));
        List<Object> values = new ArrayList<>();
        for (Object item : specs) {
            Map<String, Object> spec = (Map<String, Object>) item;
            if (spec.get("stub") instanceof Map<?, ?> stub) {
                values.add(stubOf((Map<String, Object>) stub, request, collaborators));
                continue;
            }
            if (spec.get("declared") instanceof Map<?, ?> declaredSelection) {
                // A collaborator the suite declares as data: the selected member is itself an argument.
                Object chosen = select(request.get((String) declaredSelection.get("from")), (String) declaredSelection.get("path"));
                values.addAll(argumentsOf(List.of(chosen), request, null, operation, collaborators));
                continue;
            }
            if (spec.get("typed") instanceof Map<?, ?> typedSelection) {
                values.add(new TypedSpec(copy(select(request.get((String) typedSelection.get("from")), (String) typedSelection.get("path")))));
                continue;
            }
            if (spec.get("object") instanceof Map<?, ?> object) {
                Map<String, Object> members = new LinkedHashMap<>();
                for (Map.Entry<?, ?> entry : object.entrySet()) members.put((String) entry.getKey(), argumentsOf(List.of(entry.getValue()), request, null, operation, collaborators).get(0));
                values.add(new ObjectSpec(members));
                continue;
            }
            if (spec.get("stubs") instanceof Map<?, ?> stubs) {
                Map<String, Collaborator> byKey = new LinkedHashMap<>();
                for (Map.Entry<?, ?> entry : stubs.entrySet()) byKey.put((String) entry.getKey(), stubOf((Map<String, Object>) entry.getValue(), request, collaborators));
                values.add(new StubMap(byKey));
                continue;
            }
            if (spec.get("observer") instanceof Map<?, ?> observer) {
                values.add(observerOf((Map<String, Object>) observer, collaborators));
                continue;
            }
            if (spec.get("stream") instanceof Map<?, ?> stream) {
                values.add(streamOf((Map<String, Object>) stream, request, collaborators));
                continue;
            }
            if (spec.get("clock") instanceof Map<?, ?> clock) {
                values.add(clockOf((Map<String, Object>) clock, request, collaborators));
                continue;
            }
            if (spec.containsKey("cancellation")) {
                values.add(cancellationOf(spec.get("cancellation")));
                continue;
            }
            if (spec.get("call") instanceof Map<?, ?> targeted && targeted.get("target") != null) {
                // A call that names a target and member calls that member of the target's value.
                String targetOperation = (String) operation.get("providerProfileId");
                Object targetValue = argumentsOf(List.of(targeted.get("target")), request, null, operation, collaborators).get(0);
                List<Object> targetArguments = argumentsOf(targeted.get("arguments") == null ? List.of() : (List<Object>) targeted.get("arguments"), request, null, operation, collaborators);
                values.add(call(targetValue.getClass(), targetValue, (String) targeted.get("member"), targetArguments, targetOperation, false));
                continue;
            }
            if (spec.get("call") instanceof Map<?, ?> nested) {
                // The native result of another export of the same language; a throw inside it is the step's refusal.
                String operationId = (String) operation.get("providerProfileId");
                Object module = nested.get("providerModule") != null ? nested.get("providerModule") : operation.get("providerModule");
                Class<?> type;
                try {
                    type = Class.forName((String) module);
                } catch (ClassNotFoundException missing) {
                    throw new Fault("PROVIDER_NOT_RESOLVED", operationId + ": class " + module);
                }
                List<Object> nestedArguments = argumentsOf(nested.get("arguments") == null ? List.of() : (List<Object>) nested.get("arguments"), request, null, operation, collaborators);
                // An export that is not callable (a static field) is read, as the operation's own export is, when it takes no arguments.
                String nestedExport = (String) nested.get("providerExport");
                if (nestedArguments.isEmpty() && methods(type, nestedExport).isEmpty() && staticField(type, nestedExport) != null) {
                    values.add(staticField(type, nestedExport).get(null));
                    continue;
                }
                values.add(call(type, null, nestedExport, nestedArguments, operationId, false));
                continue;
            }
            if ("directory".equals(spec.get("from"))) {
                values.add(directoryPath(request, (String) spec.get("path")));
                continue;
            }
            if ("kept".equals(spec.get("from"))) {
                String[] path = ((String) spec.get("path")).split("[.]");
                Map<String, Object> kept = KEPT.get((String) request.get("instance"));
                if (kept == null || !kept.containsKey(path[0])) throw new Fault("KEPT_NOT_DECLARED", path[0]);
                Object value = kept.get(path[0]);
                for (int index = 1; index < path.length; index++) {
                    value = value instanceof Map<?, ?> members ? members.get(path[index])
                        : value instanceof List<?> items ? items.get(Integer.parseInt(path[index])) : null;
                }
                values.add(value);
                continue;
            }
            if ("instance".equals(spec.get("from"))) {
                String instance = (String) request.get("instance");
                if (!createdInstances.containsKey(instance)) throw new Fault("INSTANCE_NOT_CREATED", instance);
                values.add(createdInstances.get(instance));
                continue;
            }
            Object value;
            if (spec.containsKey("literal")) value = copy(spec.get("literal"));
            else value = copy(select(request.get((String) spec.get("from")), (String) spec.get("path")));
            values.add(encoded(value, (String) spec.get("encoding")));
        }
        return values;
    }

    private static Object select(Object source, String path) {
        if (path != null) for (String member : path.split("[.]")) source = source instanceof Map<?, ?> node ? node.get(member) : null;
        return source;
    }

    // A fresh directory of the vector, or a file inside it: <name> or <name>/<relative path>.
    private static Path directoryPath(Map<String, Object> request, String declared) throws Fault {
        String[] segments = declared.split("/");
        if (!(request.get("directories") instanceof Map<?, ?> directories) || !(directories.get(segments[0]) instanceof String directory)) {
            throw new Fault("DIRECTORY_NOT_DECLARED", segments[0]);
        }
        Path located = Path.of(directory);
        for (int index = 1; index < segments.length; index++) located = located.resolve(segments[index]);
        return located;
    }

    @SuppressWarnings("unchecked")
    private static StubSpec stubOf(Map<String, Object> declared, Map<String, Object> request, List<Collaborator> collaborators) {
        String id = (String) declared.get("id");
        if (declared.get("members") instanceof Map<?, ?> members) {
            Map<String, Collaborator> answering = new LinkedHashMap<>();
            for (Map.Entry<?, ?> member : members.entrySet()) {
                StubSpec memberStub = new StubSpec(id + "." + member.getKey(), answersOf(((Map<String, Object>) member.getValue()).get("answers"), request));
                collaborators.add(memberStub);
                answering.put((String) member.getKey(), memberStub);
            }
            StubSpec stub = new StubSpec(id, null);
            stub.members = answering;
            return stub;
        }
        StubSpec stub = new StubSpec(id, answersOf(declared.get("answers"), request));
        collaborators.add(stub);
        return stub;
    }

    private static ObserverSpec observerOf(Map<String, Object> declared, List<Collaborator> collaborators) {
        String id = (String) declared.get("id");
        if (declared.get("members") instanceof List<?> members) {
            Map<String, Collaborator> sinks = new LinkedHashMap<>();
            for (Object member : members) {
                ObserverSpec memberObserver = new ObserverSpec(id + "." + member);
                collaborators.add(memberObserver);
                sinks.put((String) member, memberObserver);
            }
            ObserverSpec observer = new ObserverSpec(id);
            observer.members = sinks;
            return observer;
        }
        ObserverSpec observer = new ObserverSpec(id);
        collaborators.add(observer);
        return observer;
    }

    private static StreamSpec streamOf(Map<String, Object> declared, Map<String, Object> request, List<Collaborator> collaborators) {
        if (declared.get("out") instanceof String name) {
            StreamSpec written = new StreamSpec(name, null);
            collaborators.add(written);
            return written;
        }
        Object text = declared.get("in") instanceof Map<?, ?> selected
            ? select(request.get((String) selected.get("from")), (String) selected.get("path"))
            : declared.get("in");
        return new StreamSpec("in", text == null ? "" : String.valueOf(text));
    }

    @SuppressWarnings("unchecked")
    private static List<Object> answersOf(Object answers, Map<String, Object> request) {
        if (answers instanceof List<?> table) return (List<Object>) table;
        if (!(answers instanceof Map<?, ?> selected)) return List.of();
        Object source = select(request.get((String) selected.get("from")), (String) selected.get("path"));
        return source instanceof List<?> table ? (List<Object>) copy(table) : List.of();
    }

    // A declared encoding turns the selected value into bytes, or a repository path into an absolute one.
    private static Object encoded(Object value, String encoding) {
        if ("utf-8".equals(encoding)) return String.valueOf(value).getBytes(StandardCharsets.UTF_8);
        if ("json-text".equals(encoding)) return JsonDocuments.canonicalize(value).getBytes(StandardCharsets.UTF_8);
        if ("base64".equals(encoding)) return java.util.Base64.getDecoder().decode(String.valueOf(value));
        if ("hex".equals(encoding)) return HexFormat.of().parseHex(String.valueOf(value));
        if ("path".equals(encoding)) return ROOT.resolve(String.valueOf(value)).normalize();
        return value;
    }

    // A member-order-preserving deep copy, so a provider never mutates the request.
    private static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copied = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) copied.put((String) entry.getKey(), copy(entry.getValue()));
            return copied;
        }
        if (value instanceof List<?> list) {
            List<Object> copied = new ArrayList<>();
            for (Object item : list) copied.add(copy(item));
            return copied;
        }
        return value;
    }

    private static String codeOf(Throwable error) {
        for (String accessor : new String[] { "getCode", "code" }) {
            try {
                Object code = error.getClass().getMethod(accessor).invoke(error);
                if (code instanceof String text && !text.isEmpty()) return text;
            } catch (ReflectiveOperationException absent) {
                // no declared code member of this name
            }
        }
        Matcher leading = LEADING_CODE.matcher(String.valueOf(error.getMessage()));
        return leading.find() ? leading.group(1) : error.getClass().getSimpleName();
    }
}
