package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.io.InterruptedIOException;
import java.io.Reader;
import java.io.Writer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeliveryScope;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;
import scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority;
import scenario.kernel.platform.RequestNamedCapabilityInvocationProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * Resident delivery R5 and R6, as every kernel replays them
 * (conformance/corpus/resident-delivery/host-invocations.v1.json; python
 * tests/conformance/test_resident_host_invocations.py): a delivery has its host
 * execute an invocation on a kernel of another language and waits for the
 * answer, which the kernel reads while the delivery waits, tagged or untagged;
 * a delivery's declared crossings route its request-named invocations there. The
 * test executor acts through the kernel's own host-invocation, request-named
 * invocation, part and detached-delivery providers, and a stand-in host answers
 * each invocation line as the kernel writes it.
 */
public final class ResidentHostInvocationsConformanceSuite {
    private static final String CORPUS = "conformance/corpus/resident-delivery/host-invocations.v1.json";
    /** $other is a language other than the producer's own: python for java. */
    private static final String OTHER = "python";

    private ResidentHostInvocationsConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("RESIDENT HOST INVOCATIONS");
        register(suite);
        suite.finish();
    }

    private static Map<String, Object> crossingConfiguration() {
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("capabilityIdPath", "capabilityId");
        configuration.put("requestPath", "request");
        configuration.put("resultPath", "result");
        configuration.put("authoritySource", "DATABASE");
        configuration.put("lineageMode", "retain-nested-execution");
        return configuration;
    }

    private static Map<String, Object> crossingInput(String capability, Object request) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("capabilityId", capability);
        input.put("request", copy(request));
        return input;
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS, "kernel-resident-delivery-conformance.v1");
        for (Object item : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(resolved(item));
            suite.run("resident host invocations: " + vector.get("vectorId"), () -> replay(vector));
        }

        suite.run("resident host invocations: outside a resident delivery the port refuses", () -> {
            Map<String, Object> declared = new LinkedHashMap<>();
            declared.put("language", "node");
            declared.put("envelope", ResidentHarness.named("x"));
            assertEquals("HOST_INVOCATION_NOT_BOUND", refusal(declared), "refusal");
        });

        suite.run("resident host invocations: the port refuses in its declared order", () -> {
            // R5: HOST_INVOCATION_NOT_BOUND, then HOST_INVOCATION_REQUEST_INVALID, then
            // HOST_INVOCATION_NOT_STREAMED. A malformed request outside a delivery is not bound.
            assertEquals("HOST_INVOCATION_NOT_BOUND", refusal(Map.of("language", "ruby")), "refusal");
        });

        suite.run("resident host invocations: the built-in registry binds the port by its overlay rule", () -> {
            String mechanic = "sda-kernel-host-invocation.v1";
            boolean bound = false;
            for (Object rule : array(MechanicRegistry.read(Conformance.root(), null).get("overlayBindings"))) {
                bound |= mechanic.equals(object(rule).get("mechanicId")) && mechanic.equals(object(rule).get("providerProfileId"));
            }
            check(bound, mechanic);
        });

        suite.run("resident host invocations: a one-shot delivery that declares crossings is refused before it runs", () -> {
            // R6: a declared crossing never falls back to executing in-process; with no
            // resident host there is none to execute it.
            EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
            delivery.execution = (envelope, request) -> EntryHarness.terminated(Map.of("envelope", "x"));
            Map<String, Object> envelope = ResidentDelivery.detachedEnvelope(ResidentHarness.named("x"), null);
            object(envelope.get("request")).put("crossings", List.of(Map.of("capabilityId", "x", "language", OTHER)));
            EntryHarness.Run run = EntryHarness.run(new KernelEntry(delivery, Map.of()),
                ResidentHarness.line(envelope), "--stdin-envelope");
            assertEquals("HOST_INVOCATION_NOT_BOUND", run.lines().get(0).get("errorCode"), "errorCode " + run.stdout());
            check(delivery.executed.isEmpty(), "nothing executed");
        });

        suite.run("resident host invocations: a crossing under a trusted context carries it narrowed to the crossed framing", () -> {
            // R6: the crossed request carries the context narrowed exactly as an
            // in-process nested request inherits it, over every other member of the
            // crossed request, crossings included.
            Map<String, Object> context = object(JsonDocuments.parse(
                "{\"contextRef\": \"context:parent\", \"scope\": {\"capabilityId\": \"parent\"}}"));
            Map<String, Object> decision = object(JsonDocuments.parse("""
                {"disposition": "allow", "contextRef": "context:parent", "authorityGeneration": "generation:1",
                 "budgets": {"effects": 4, "steps": 40, "timeMs": 60000},
                 "delegated": {"scope": {}, "budgets": {"effects": 2, "steps": 20, "timeMs": 30000}}}
                """));
            List<Map<String, Object>> sent = new ArrayList<>();
            Map<String, Object> host = new LinkedHashMap<>();
            host.put("trustedContext", context);
            host.put("trustedDecision", decision);
            Object value = DeliveryScope.within(crossingScope(sent), () -> RequestNamedCapabilityInvocationProvider
                .invokeRequestNamedCapability(crossingConfiguration(), crossingInput("x", Map.of("q", 1L)), host));
            assertJson(JsonDocuments.parse("{\"capabilityId\": \"x\", \"disposition\": \"terminated\", \"result\": \"crossed\"}"),
                value, "the composed envelope");
            assertEquals(1, sent.size(), "one invocation");
            assertEquals(OTHER, sent.get(0).get("language"), "language");
            Map<String, Object> request = object(object(sent.get(0).get("envelope")).get("request"));
            Map<String, Object> business = new LinkedHashMap<>(request);
            business.remove("trustedContext");
            assertJson(JsonDocuments.parse("""
                {"object": "capability", "verb": "invoke", "subject": "x", "input": {"q": 1},
                 "crossings": [{"capabilityId": "x", "language": "%s"}]}
                """.formatted(OTHER)), business, "the crossed request");
            Map<String, Object> framing = new LinkedHashMap<>();
            framing.put("namespace", null);
            framing.put("capabilityId", "x");
            framing.put("scenarioId", null);
            framing.put("operation", "invoke");
            Map<String, Object> narrowing = new LinkedHashMap<>();
            narrowing.put("scope", framing);
            narrowing.put("requestDigest", TrustedInvocationAuthority.trustedInvocationRequestDigest(business));
            Map<String, Object> verified = new LinkedHashMap<>();
            verified.put("decision", decision);
            verified.put("context", context);
            assertJson(TrustedInvocationAuthority.narrowTrustedInvocationContext(verified, narrowing),
                request.get("trustedContext"), "the narrowed context");
            assertJson(JsonDocuments.parse("{\"effects\": 2, \"steps\": 20, \"timeMs\": 30000}"),
                object(request.get("trustedContext")).get("budgets"), "the delegated budgets");
        });

        suite.run("resident host invocations: a crossing emits no admission fact of its own", () -> {
            // R6: the executing kernel's delivery is its own execution, and the
            // invocation line is the crossing's record.
            List<Object> observed = Collections.synchronizedList(new ArrayList<>());
            List<Map<String, Object>> sent = new ArrayList<>();
            Map<String, Object> host = new LinkedHashMap<>();
            host.put("onObservation", (Consumer<Map<String, Object>>) observed::add);
            SemanticExecutionGraphScheduler.Provider provider =
                RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(host);
            SemanticExecutionGraphScheduler.ExecutionContext context = new SemanticExecutionGraphScheduler.ExecutionContext(
                "graph:crossing", "cell:a", "cell:a#1", "execution:graph", null, crossingConfiguration(), null, null, null,
                null, null, null, null, null);
            Object value = DeliveryScope.within(crossingScope(sent),
                () -> provider.execute(crossingInput("x", Map.of("q", 1L)), context).outcomeValue());
            assertEquals("crossed", object(value).get("result"), "result");
            assertEquals(1, sent.size(), "one invocation");
            check(observed.isEmpty(), "no admission fact: " + observed);
        });

        suite.run("resident host invocations: an invocation after the input ended fails at once and writes no line", () -> {
            // R5: after the input ends, an invocation asked for fails
            // HOST_INVOCATION_ABANDONED at once and writes no line.
            HostInput input = new HostInput();
            EntryHarness.ObservedOutput output = new EntryHarness.ObservedOutput();
            SemanticExecutionGraphScheduler.Provider invoke = ResidentHarness.providers().get("sda-kernel-host-invocation.v1");
            ResidentDelivery.Executor executor = (envelope, reads, observation, setup, started) -> {
                input.end();
                check(input.ended.await(30, TimeUnit.SECONDS), "the kernel read the input's end");
                Thread.sleep(100);
                Map<String, Object> declared = new LinkedHashMap<>();
                declared.put("language", OTHER);
                declared.put("envelope", ResidentHarness.named("x"));
                ResidentHarness.provide(invoke, declared);
                return EntryHarness.terminated(Map.of("envelope", "s"));
            };
            input.feed(ResidentHarness.line(ResidentHarness.inputEnvelope(Map.of("name", "s", "id", "s"))));
            int exit = ResidentHarness.run(input, output, 60000, 1, 0, executor);
            assertEquals(0, exit, "exit");
            List<Map<String, Object>> lines = new ArrayList<>(output.lines);
            assertEquals(1, lines.size(), "no invocation line: " + lines);
            assertEquals("HOST_INVOCATION_ABANDONED", lines.get(0).get("errorCode"), "errorCode");
        });
    }

    private static String refusal(Map<String, Object> declared) throws Exception {
        SemanticExecutionGraphScheduler.Provider invoke = ResidentHarness.providers().get("sda-kernel-host-invocation.v1");
        return Conformance.expectThrows(IllegalStateException.class, () -> ResidentHarness.provide(invoke, declared),
            "refusal").getMessage();
    }

    /** A delivery scope that declares a crossing for x and answers every invocation "crossed". */
    private static DeliveryScope.Scope crossingScope(List<Map<String, Object>> sent) {
        return new DeliveryScope.Scope() {
            @Override
            public long writePart(Object value) {
                throw new AssertionError("no part");
            }

            @Override
            public Map<String, Object> detach(Map<String, Object> declared) {
                throw new AssertionError("no detached delivery");
            }

            @Override
            public Object invoke(Map<String, Object> declared) {
                sent.add(object(copy(declared)));
                return "crossed";
            }

            @Override
            public List<Map<String, Object>> crossings() {
                return List.of(Map.of("capabilityId", "x", "language", OTHER));
            }
        };
    }

    private static Object resolved(Object value) {
        if ("$other".equals(value)) return OTHER;
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), resolved(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>();
            for (Object item : list) result.add(resolved(item));
            return result;
        }
        return value;
    }

    private static void replay(Map<String, Object> vector) throws Exception {
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = ResidentHarness.providers();
        SemanticExecutionGraphScheduler.Provider invoke = providers.get("sda-kernel-host-invocation.v1");
        SemanticExecutionGraphScheduler.Provider part = providers.get("sda-kernel-delivery-part.v1");
        SemanticExecutionGraphScheduler.Provider detach = providers.get("sda-kernel-detached-delivery.v1");
        Map<String, Object> actions = object(vector.get("actions"));
        Map<String, Object> expect = object(vector.get("expect"));
        HostInput input = new HostInput();
        Host output = new Host(vector, input, expect);
        List<String> ran = Collections.synchronizedList(new ArrayList<>());
        Map<String, List<Object>> received = Collections.synchronizedMap(new LinkedHashMap<>());
        Map<String, Object> inputs = Collections.synchronizedMap(new LinkedHashMap<>());
        ResidentDelivery.Executor executor = (envelope, reads, observation, setup, started) -> {
            Map<String, Object> request = object(envelope.get("request"));
            String name = String.valueOf(request.get("subject"));
            List<Object> values = Collections.synchronizedList(new ArrayList<>());
            synchronized (ran) {
                ran.add(name);
                received.put(name, values);
                inputs.put(name, request.get("input"));
            }
            for (Object item : ResidentHarness.list(actions.get(name))) {
                Map<String, Object> action = object(item);
                if (action.get("invoke") instanceof Map<?, ?> declared) {
                    Map<String, Object> invocation = new LinkedHashMap<>();
                    invocation.put("language", object(declared).get("language"));
                    invocation.put("envelope", ResidentHarness.named(String.valueOf(object(declared).get("envelope"))));
                    values.add(ResidentHarness.provide(invoke, invocation));
                }
                if (action.containsKey("invokeRaw")) values.add(ResidentHarness.provide(invoke, copy(action.get("invokeRaw"))));
                if (action.get("cross") instanceof Map<?, ?> declared) {
                    values.add(RequestNamedCapabilityInvocationProvider.invokeRequestNamedCapability(crossingConfiguration(),
                        crossingInput(String.valueOf(object(declared).get("capability")), object(declared).get("input")),
                        Map.of()));
                }
                if (action.get("detach") instanceof Map<?, ?> declared) {
                    ResidentHarness.provide(detach, ResidentHarness.detachRequest(object(declared)));
                }
                if (action.containsKey("part")) ResidentHarness.provide(part, copy(action.get("part")));
            }
            return EntryHarness.terminated(Map.of("envelope", name));
        };
        for (Object item : array(vector.get("input"))) {
            Map<String, Object> declared = object(item);
            Map<String, Object> envelope = ResidentHarness.inputEnvelope(declared);
            if (declared.containsKey("observation")) envelope.put("observation", copy(declared.get("observation")));
            if (declared.containsKey("crossings")) object(envelope.get("request")).put("crossings", copy(declared.get("crossings")));
            input.feed(ResidentHarness.line(envelope));
        }
        int exit = ResidentHarness.run(input, output,
            vector.get("timeoutMs") instanceof Number timeout ? timeout.intValue() : 60000,
            vector.get("concurrentEnvelopes") instanceof Number bound ? bound.intValue() : 1,
            vector.get("detachedDeliveries") instanceof Number detached ? detached.intValue() : 0, executor);

        List<Map<String, Object>> lines = output.lines();
        assertEquals(((Number) expect.get("exit")).intValue(), exit, "exit " + lines);
        List<Object> expectedLines = array(expect.get("lines"));
        assertEquals(expectedLines.size(), lines.size(), "lines " + lines);
        if (Boolean.TRUE.equals(vector.get("unordered"))) {
            List<Map<String, Object>> remaining = new ArrayList<>(lines);
            for (Object expected : expectedLines) {
                Map<String, Object> match = null;
                for (Map<String, Object> actual : remaining) {
                    if (agrees(object(expected), actual)) {
                        match = actual;
                        break;
                    }
                }
                check(match != null, "no line matches " + Conformance.render(expected) + " in " + lines);
                remaining.remove(match);
            }
        } else {
            for (int index = 0; index < expectedLines.size(); index++) {
                check(agrees(object(expectedLines.get(index)), lines.get(index)),
                    "line " + index + ": expected " + Conformance.render(expectedLines.get(index)) + ", got "
                        + Conformance.render(lines.get(index)));
            }
        }
        if (expect.containsKey("ran")) assertJson(expect.get("ran"), new ArrayList<>(ran), "ran");
        for (Map.Entry<String, Object> declared : ResidentHarness.map(expect.get("received")).entrySet()) {
            List<Object> values = received.get(declared.getKey());
            assertJson(declared.getValue(), values == null ? null : new ArrayList<>(values), "received " + declared.getKey());
        }
        for (Map.Entry<String, Object> declared : ResidentHarness.map(expect.get("inputs")).entrySet()) {
            ResidentHarness.matches(object(declared.getValue()), ResidentHarness.map(inputs.get(declared.getKey())), declared.getKey());
        }
    }

    /** Whether a written line agrees with an expected one, member by member, as the corpus compares them. */
    private static boolean agrees(Map<String, Object> expected, Map<String, Object> actual) {
        for (Map.Entry<String, Object> member : expected.entrySet()) {
            if ("invocation".equals(member.getKey())) {
                if (!(actual.get("invocation") instanceof Map<?, ?> invocation)) return false;
                Map<String, Object> envelope = ResidentHarness.map(invocation.get("envelope"));
                Map<String, Object> request = ResidentHarness.map(envelope.get("request"));
                if (!"sfx-command-delivery.v1".equals(envelope.get("deliveryType"))) return false;
                for (Map.Entry<String, Object> key : object(member.getValue()).entrySet()) {
                    Object observed = switch (key.getKey()) {
                        case "sequence" -> invocation.get("sequence");
                        case "language" -> invocation.get("language");
                        case "observation" -> envelope.get("observation");
                        default -> request.get(key.getKey());
                    };
                    if (!Conformance.jsonEquals(key.getValue(), observed)) return false;
                }
            } else if (!Conformance.jsonEquals(member.getValue(), ResidentHarness.observed(actual, member.getKey()))) {
                return false;
            }
        }
        return true;
    }

    /** The kernel's input: lines the test and its stand-in host write, until it ends. */
    static final class HostInput extends Reader {
        private static final String END = new String("end of input");
        private final LinkedBlockingQueue<String> chunks = new LinkedBlockingQueue<>();
        final CountDownLatch ended = new CountDownLatch(1);
        private String current = "";
        private int offset;

        void feed(String text) {
            chunks.add(text);
        }

        void end() {
            chunks.add(END);
        }

        @Override
        public int read(char[] buffer, int start, int length) throws InterruptedIOException {
            if (ended.getCount() == 0) return -1;
            while (offset >= current.length()) {
                String next;
                try {
                    next = chunks.take();
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new InterruptedIOException();
                }
                if (next == END) {
                    ended.countDown();
                    return -1;
                }
                current = next;
                offset = 0;
            }
            int count = Math.min(length, current.length() - offset);
            current.getChars(offset, offset + count, buffer, start);
            offset += count;
            return count;
        }

        @Override
        public void close() {}
    }

    /**
     * The kernel's output and the stand-in host that answers its invocation
     * lines: each as it is written, after afterMs when declared. The input ends
     * once the kernel has written closeInputAfterLines lines, by default every
     * expected line, and every declared answer has been written.
     */
    static final class Host extends Writer {
        private final List<Map<String, Object>> lines = new ArrayList<>();
        private final StringBuilder pending = new StringBuilder();
        private final Map<String, Object> answers;
        private final HostInput input;
        private final int closeAfter;
        private int unanswered;
        private boolean closed;

        Host(Map<String, Object> vector, HostInput input, Map<String, Object> expect) {
            this.answers = ResidentHarness.map(vector.get("host"));
            this.input = input;
            this.closeAfter = vector.get("closeInputAfterLines") instanceof Number after
                ? after.intValue() : array(expect.get("lines")).size();
        }

        synchronized List<Map<String, Object>> lines() {
            return new ArrayList<>(lines);
        }

        @Override
        public void write(char[] buffer, int offset, int length) {
            List<Map<String, Object>> written = new ArrayList<>();
            synchronized (this) {
                pending.append(buffer, offset, length);
                int newline;
                while ((newline = pending.indexOf("\n")) >= 0) {
                    Map<String, Object> line = object(JsonDocuments.parse(pending.substring(0, newline)));
                    pending.delete(0, newline + 1);
                    lines.add(line);
                    written.add(line);
                }
            }
            for (Map<String, Object> line : written) {
                if (line.containsKey("invocation")) answer(line);
            }
            closeWhenDone();
        }

        private void answer(Map<String, Object> line) {
            Map<String, Object> invocation = object(line.get("invocation"));
            String subject = String.valueOf(object(object(invocation.get("envelope")).get("request")).get("subject"));
            Map<String, Object> declared = answers.containsKey(subject) ? object(answers.get(subject)) : Map.of("silent", true);
            if (Boolean.TRUE.equals(declared.get("silent"))) return;
            Object delivery;
            if (declared.containsKey("result")) {
                Map<String, Object> outcome = new LinkedHashMap<>();
                outcome.put("result", copy(declared.get("result")));
                delivery = EntryHarness.terminated(outcome);
            } else if (declared.get("failure") instanceof Map<?, ?> failure) {
                Map<String, Object> error = new LinkedHashMap<>();
                error.put("code", failure.get("code"));
                error.put("message", failure.get("message"));
                Map<String, Object> failed = new LinkedHashMap<>();
                failed.put("disposition", "failed");
                failed.put("errorCode", failure.get("code"));
                failed.put("error", error);
                delivery = failed;
            } else {
                delivery = copy(declared.get("delivery"));
            }
            Map<String, Object> answered = new LinkedHashMap<>();
            answered.put("sequence", declared.containsKey("sequence") ? declared.get("sequence") : invocation.get("sequence"));
            answered.put("delivery", delivery);
            Map<String, Object> answer = new LinkedHashMap<>();
            if (line.containsKey("envelopeId")) answer.put("envelopeId", line.get("envelopeId"));
            answer.put("invocationAnswer", answered);
            synchronized (this) {
                unanswered += 1;
            }
            Runnable send = () -> {
                input.feed(ResidentHarness.line(answer));
                synchronized (this) {
                    unanswered -= 1;
                }
                closeWhenDone();
            };
            long after = declared.get("afterMs") instanceof Number delay ? delay.longValue() : 0L;
            if (after <= 0) {
                send.run();
                return;
            }
            Thread later = new Thread(() -> {
                try {
                    Thread.sleep(after);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
                send.run();
            }, "stand-in-host-answer");
            later.setDaemon(true);
            later.start();
        }

        private void closeWhenDone() {
            synchronized (this) {
                if (closed || lines.size() < closeAfter || unanswered > 0) return;
                closed = true;
            }
            input.end();
        }

        @Override
        public void flush() {}

        @Override
        public void close() {}
    }
}
