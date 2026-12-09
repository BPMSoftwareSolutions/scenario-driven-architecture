package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.object;

import java.io.StringReader;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration;

/**
 * The Java resident delivery (python tests/conformance/test_kernel_resident_delivery.py
 * loop cases and test_resident_concurrent_envelopes.py; rules R1 and R2 of
 * kernel/semantic-authority/execution/resident-delivery.semantic-authority.json).
 *
 * <p>The loop's framing runs through the real entry with a stub carrier and a
 * recording slot; conformance/corpus/resident-delivery/concurrent-envelopes.v1.json
 * runs through the real loop and the entry's real envelope path with a carrier
 * that holds each envelope as its vector says. The python cases of
 * {@code ResidentReadSession} (connect once, generation reuse, revert before
 * rollback, the reuse read, the impersonation cookie) are a database session's
 * (KV-001): the Java kernel holds none.
 */
public final class ResidentDeliveryConformanceSuite {
    private static final String CORPUS = "conformance/corpus/resident-delivery/concurrent-envelopes.v1.json";

    private ResidentDeliveryConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("RESIDENT DELIVERY");
        register(suite);
        suite.finish();
    }

    private static String envelope(String subject) {
        return "{\"deliveryType\":\"sfx-command-delivery.v1\",\"operation\":\"invoke\",\"request\":"
            + "{\"object\":\"capability\",\"verb\":\"invoke\",\"subject\":\"" + subject + "\",\"input\":{}}}";
    }

    /** The python loop cases' carrier: each envelope answers its subject, after an optional delay. */
    private static EntryHarness.StubDelivery answering(long delayMs) throws Exception {
        EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
        delivery.execution = (envelope, request) -> {
            if (delayMs > 0) Thread.sleep(delayMs);
            Map<String, Object> outcome = new LinkedHashMap<>();
            outcome.put("capabilityId", EntryHarness.subject(envelope));
            outcome.put("result", new LinkedHashMap<>());
            return EntryHarness.terminated(outcome);
        };
        return delivery;
    }

    public static void register(Conformance suite) throws Exception {
        suite.run("the resident loop writes two ordered compact lines and skips blank lines", () -> {
            EntryHarness.StubDelivery delivery = answering(0);
            EntryHarness.RecordingSlot slot = new EntryHarness.RecordingSlot();
            KernelEntry entry = new KernelEntry(delivery, Map.of()).withResidentSlots(boot -> slot);
            EntryHarness.Run run = EntryHarness.run(entry,
                "﻿" + envelope("one") + "\r\n\n   \n" + envelope("two") + "\n", "--resident-envelopes");
            assertEquals(0, run.exit(), run.stdout());
            List<Object> answered = new ArrayList<>();
            for (Map<String, Object> line : run.lines()) answered.add(object(line.get("outcome")).get("capabilityId"));
            assertJson(List.of("one", "two"), answered, "ordered answers");
            check(!run.stdout().contains(", ") && !run.stdout().contains("\": "), "compact lines");
            List<Object> executed = new ArrayList<>();
            for (Map<String, Object> envelope : delivery.executed) executed.add(EntryHarness.subject(envelope));
            assertJson(List.of("one", "two"), executed, "executed in order");
            check(slot.closed, "the slot is closed at the end of input");
            assertEquals("", run.stderr(), "nothing on standard error");
        });

        suite.run("the resident loop exits zero at the end of input without a line", () -> {
            EntryHarness.RecordingSlot slot = new EntryHarness.RecordingSlot();
            EntryHarness.Run run = EntryHarness.run(
                new KernelEntry(answering(0), Map.of()).withResidentSlots(boot -> slot), "", "--resident-envelopes");
            assertEquals(0, run.exit(), "exit");
            assertEquals("", run.stdout(), "no line");
            check(slot.closed, "the slot is closed");
        });

        suite.run("a protocol rejection writes a failure line and exits two", () -> {
            EntryHarness.StubDelivery delivery = answering(0);
            EntryHarness.RecordingSlot slot = new EntryHarness.RecordingSlot();
            EntryHarness.Run run = EntryHarness.run(new KernelEntry(delivery, Map.of()).withResidentSlots(boot -> slot),
                "{\"deliveryType\":\"not-the-protocol.v1\"}\n", "--resident-envelopes");
            assertEquals(2, run.exit(), "exit");
            Map<String, Object> failure = run.lines().get(0);
            assertEquals("failed", failure.get("disposition"), "disposition");
            assertEquals("DELIVERY_PROTOCOL_REJECTED", failure.get("errorCode"), "errorCode");
            check(delivery.executed.isEmpty(), "nothing executed");
            check(slot.closed, "the slot is closed");
        });

        suite.run("an untagged timeout writes a failure line and exits four", () -> {
            EntryHarness.Run run = EntryHarness.run(
                new KernelEntry(answering(500), Map.of()).withResidentSlots(boot -> EntryHarness.emptySlot()),
                envelope("slow") + "\n", "--resident-envelopes", "--timeout", "10");
            assertEquals(4, run.exit(), "exit");
            assertEquals("DELIVERY_TIMEOUT", run.lines().get(0).get("errorCode"), "errorCode");
        });

        suite.run("resident envelopes and a stdin envelope are mutually exclusive", () -> {
            EntryHarness.StubDelivery delivery = answering(0);
            EntryHarness.Run run = EntryHarness.run(
                new KernelEntry(delivery, Map.of()).withResidentSlots(boot -> EntryHarness.emptySlot()),
                envelope("one") + "\n", "--resident-envelopes", "--stdin-envelope");
            assertEquals(2, run.exit(), "exit");
            assertEquals("USAGE_ERROR", run.lines().get(0).get("errorCode"), "errorCode");
            check(delivery.executed.isEmpty(), "nothing executed");
        });

        suite.run("an oversized line writes a failure line and exits two", () -> {
            EntryHarness.RecordingSlot slot = new EntryHarness.RecordingSlot();
            EntryHarness.Run run = EntryHarness.run(new KernelEntry(answering(0), Map.of())
                .withResidentSlots(boot -> slot).withMaximumInputBytes(32), "x".repeat(64) + "\n", "--resident-envelopes");
            assertEquals(2, run.exit(), "exit");
            assertEquals("INPUT_TOO_LARGE", run.lines().get(0).get("errorCode"), "errorCode");
            check(slot.closed, "the slot is closed");
        });

        suite.run("the line reader refuses an oversized line without touching it", () -> {
            ResidentDelivery.LineReader reader = new ResidentDelivery.LineReader(new StringReader("x".repeat(32) + "\n"), 16);
            KernelEntry.KernelCarrierError refused = Conformance.expectThrows(KernelEntry.KernelCarrierError.class,
                reader::next, "an oversized line");
            assertEquals("INPUT_TOO_LARGE", refused.code(), "code");
            assertEquals(2, refused.exitCode(), "exit");
        });

        suite.run("a host's declared line bound replaces 8 MiB, and a null bound reads any line", () -> {
            assertEquals((long) KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES,
                RuntimeConfiguration.residentBounds(Map.of("concurrentEnvelopes", 2L)).maximumEnvelopeLineBytes(),
                "an absent member keeps 8 MiB");
            assertEquals(16_777_216L,
                RuntimeConfiguration.residentBounds(Map.of("maximumEnvelopeLineBytes", 16_777_216L)).maximumEnvelopeLineBytes(),
                "a declared bound");
            Map<String, Object> none = new LinkedHashMap<>();
            none.put("maximumEnvelopeLineBytes", null);
            RuntimeConfiguration.ResidentBounds unbounded = RuntimeConfiguration.residentBounds(none);
            check(unbounded.maximumEnvelopeLineBytes() == null, "null declares no bound");
            for (Object refused : List.of(0L, "8", 1.5)) {
                Conformance.expectThrows(IllegalArgumentException.class,
                    () -> RuntimeConfiguration.residentBounds(Map.of("maximumEnvelopeLineBytes", refused)), "refused " + refused);
            }
            String line = "x".repeat(KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES + 4096);
            ResidentDelivery.LineReader reader = new ResidentDelivery.LineReader(
                new StringReader(line + "\n"), unbounded.lineBound());
            assertEquals(line.length(), reader.next().length(), "the whole line is read");
        });

        suite.run("the line reader strips the first line's mark and trailing returns and skips blank lines", () -> {
            ResidentDelivery.LineReader reader = new ResidentDelivery.LineReader(
                new StringReader("﻿a\r\r\n \t\n\n﻿b\nc"), 1024);
            List<String> lines = new ArrayList<>();
            for (String line = reader.next(); line != null; line = reader.next()) lines.add(line);
            assertJson(List.of("a", "﻿b", "c"), lines, "lines");
        });

        Map<String, Object> corpus = Conformance.corpus(CORPUS, "kernel-resident-delivery-conformance.v1");
        for (Object item : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(item);
            suite.run("concurrent envelopes: " + vector.get("vectorId"), () -> replay(vector));
        }

        suite.run("the bound is host configuration with its declared range", () -> {
            assertEquals(1, RuntimeConfiguration.residentBounds(Map.of()).concurrentEnvelopes(), "absent, one");
            assertEquals(8, RuntimeConfiguration.residentBounds(Map.of("concurrentEnvelopes", 8L)).concurrentEnvelopes(), "8");
            List<Object> refused = new ArrayList<>();
            refused.add(Map.of("concurrentEnvelopes", 0L));
            refused.add(Map.of("concurrentEnvelopes", 65L));
            refused.add(Map.of("other", 1L));
            refused.add(Map.of("concurrentEnvelopes", "2"));
            refused.add(Map.of("concurrentEnvelopes", JsonDocuments.parse("2.0")));
            refused.add(Map.of("concurrentEnvelopes", true));
            refused.add(List.of());
            refused.add(null);
            for (Object declared : refused) {
                IllegalArgumentException rejected = Conformance.expectThrows(IllegalArgumentException.class,
                    () -> RuntimeConfiguration.residentBounds(declared), Conformance.render(declared));
                assertEquals("RUNTIME_CONFIGURATION_REJECTED", rejected.getMessage(), Conformance.render(declared));
            }
        });

        registerRealCarrier(suite);

        suite.run("a provider module's state is seen by envelopes in flight at once", () -> {
            // R1 under R2: two envelopes in flight at once resolve one host provider
            // module through the generic resolver, and each sees the other's count.
            SharedStateProvider.CALLS.set(0);
            java.nio.file.Path authority = CarrierHarness.hostAuthority("shared-state", Map.of("eventPorts", List.of(
                CarrierHarness.eventPort(DeclaredReadPort.DECLARED_READ_PORT_ID, SharedStateProvider.class, "read"))));
            EntryHarness.ObservedOutput output = new EntryHarness.ObservedOutput();
            Map<String, Object> seen = Collections.synchronizedMap(new LinkedHashMap<>());
            EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
            delivery.execution = (envelope, request) -> {
                String name = EntryHarness.subject(envelope);
                MechanicRegistry.Binding binding = MechanicRegistry.resolvePlatformBinding(
                    Map.of("platformCapabilityId", DeclaredReadPort.DECLARED_READ_PORT_ID),
                    MechanicRegistry.read(Conformance.root(), authority), "configuration", Conformance.root());
                check(binding != null, "resolution " + name);
                seen.put(name, object(binding.invoke(Map.of(), Map.of("readId", "execution-delivery"), new LinkedHashMap<>()))
                    .get("calls"));
                if ("a".equals(name)) output.written("b").await(30, TimeUnit.SECONDS);
                return EntryHarness.terminated(Map.of("envelope", name));
            };
            ObservedRun run = residentRun(delivery, 2, 60000, EntryHarness::emptySlot, tagged("a", "a") + tagged("b", "b"), output);
            assertEquals(0, run.exit(), "exit");
            List<Object> counts = new ArrayList<>(seen.values());
            counts.sort(java.util.Comparator.comparingLong(value -> ((Number) value).longValue()));
            assertJson(List.of(1L, 2L), counts, "each envelope saw the other's count");
        });

        suite.run("a fatal slot condition stops intake, lets the envelopes in flight answer and ends the process", () -> {
            EntryHarness.StubDelivery delivery = answering(150);
            AtomicInteger opened = new AtomicInteger();
            ObservedRun run = residentRun(delivery, 2, 60000, () -> {
                int index = opened.getAndIncrement();
                if (index == 0) return EntryHarness.emptySlot();
                return () -> {
                    throw new ResidentDelivery.ResidentFatal("SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE",
                        "The resident session could not revert the declared impersonation.", 4);
                };
            }, tagged("a", "a") + tagged("b", "b") + tagged("c", "c"));
            assertEquals(4, run.exit(), "the fatal exit");
            List<Object> ids = new ArrayList<>();
            for (Map<String, Object> line : run.lines()) ids.add(line.get("envelopeId"));
            assertJson(List.of("b", "a"), ids, "the fatal envelope fails at once, the one in flight still answers");
            assertEquals("SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE", run.lines().get(0).get("errorCode"), "fatal code");
            assertEquals("terminated", run.lines().get(1).get("disposition"), "the envelope in flight answered");
            List<Object> executed = new ArrayList<>();
            for (Map<String, Object> envelope : delivery.executed) executed.add(EntryHarness.subject(envelope));
            assertJson(List.of("a"), executed, "no envelope after the fatal one was taken in");
        });
    }

    // R2 through the real carrier: the compile delivery of the shared graph
    // compilation sources, every declared read served by a provider bound to the
    // declared-read port (D17), each envelope on its own slot's reads.
    private static void registerRealCarrier(Conformance suite) throws Exception {
        Map<String, Object> sources = object(object(Conformance.json(
            "conformance/execution-graph/fixtures/graph-compilation.sources.json")).get("sources"));
        String capability = CarrierHarness.capabilityId(sources);
        Map<String, Object> runner = CarrierHarness.runDeclaredGraph(CarrierHarness.COMPILATION_PORT);
        runner.remove("capabilityId");
        runner.put("rootScenarioId", CarrierHarness.rootScenarioId(sources));
        object(array(runner.get("executionAuthorities")).get(0)).put("owningScenarioId", CarrierHarness.rootScenarioId(sources));
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
            .source(capability, sources)
            .source(CarrierHarness.RUN_DECLARED_GRAPH, runner);
        estate.vocabulary = CarrierHarness.compileOperations(true);
        estate.contract = CarrierHarness.contract();

        suite.run("four tagged envelopes through the real carrier answer as each does served alone", () -> {
            KernelEntry entry = new KernelEntry(scenario.kernel.kernel.bootstrap.CommandCarrier.DELIVERY, Map.of());
            java.util.function.Supplier<ResidentDelivery.Slot> slots = () -> () -> new scenario.kernel.kernel.bootstrap
                .DeclaredReadPort.DeclaredReads(estate, scenario.kernel.kernel.bootstrap.DeclarationCache.uncachedDeclarations());
            List<Object> alone = answers(residentRun(entry, 4, 60000, slots, compiles(capability, false),
                new EntryHarness.ObservedOutput()), false);
            List<Object> concurrent = answers(residentRun(entry, 4, 60000, slots, compiles(capability, true),
                new EntryHarness.ObservedOutput()), true);
            assertEquals(4, concurrent.size(), "four answers");
            for (Object answer : alone) assertJson(alone.get(0), answer, "served alone");
            for (Object answer : concurrent) assertJson(alone.get(0), answer, "in flight at once");
        });
    }

    private static String compiles(String capability, boolean tagged) {
        StringBuilder lines = new StringBuilder();
        for (int index = 0; index < 4; index++) lines.append(tagged(capability, tagged ? "envelope-" + index : null));
        return lines.toString();
    }

    private static List<Object> answers(ObservedRun run, boolean tagged) {
        assertEquals(0, run.exit(), "exit " + run.lines());
        List<Object> answers = new ArrayList<>();
        List<String> ids = new ArrayList<>();
        for (Map<String, Object> line : run.lines()) {
            assertEquals("terminated", line.get("disposition"), "disposition " + line);
            Map<String, Object> answer = object(Conformance.copy(line));
            Object id = answer.remove("envelopeId");
            if (tagged) ids.add(String.valueOf(id));
            if (answer.get("outcome") instanceof Map<?, ?> outcome) object(outcome).remove("evidence");
            answers.add(answer);
        }
        if (tagged) {
            Collections.sort(ids);
            assertJson(List.of("envelope-0", "envelope-1", "envelope-2", "envelope-3"), ids, "each answer carries its id");
        }
        return answers;
    }

    private static String tagged(String subject, String id) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("object", "capability");
        request.put("verb", "compile");
        request.put("subject", subject);
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("deliveryType", "sfx-command-delivery.v1");
        envelope.put("operation", "capability compile");
        envelope.put("request", request);
        if (id != null) envelope.put("envelopeId", id);
        return JsonDocuments.compact(envelope) + "\n";
    }

    private record ObservedRun(int exit, List<Map<String, Object>> lines) {}

    /** A host provider module whose state is the process's: each read answers the calls so far. */
    public static final class SharedStateProvider {
        static final java.util.concurrent.atomic.AtomicLong CALLS = new java.util.concurrent.atomic.AtomicLong();

        private SharedStateProvider() {}

        public static Object read(Map<String, Object> configuration, Map<String, Object> request, Map<String, Object> context) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("recordsets", List.of());
            result.put("calls", CALLS.incrementAndGet());
            return result;
        }
    }

    // python run_resident_envelopes(boot_configuration, timeout_ms, stdin, stdout,
    // concurrent_envelopes, session_factory): the real loop and the entry's real
    // envelope path, with the case's carrier and slots.
    private static ObservedRun residentRun(
        EntryHarness.StubDelivery delivery, int bound, int timeoutMs, java.util.function.Supplier<ResidentDelivery.Slot> slots,
        String input
    ) throws Exception {
        return residentRun(delivery, bound, timeoutMs, slots, input, new EntryHarness.ObservedOutput());
    }

    private static ObservedRun residentRun(
        EntryHarness.StubDelivery delivery, int bound, int timeoutMs, java.util.function.Supplier<ResidentDelivery.Slot> slots,
        String input, EntryHarness.ObservedOutput output
    ) throws Exception {
        return residentRun(new KernelEntry(delivery, Map.of()), bound, timeoutMs, slots, input, output);
    }

    private static ObservedRun residentRun(
        KernelEntry entry, int bound, int timeoutMs, java.util.function.Supplier<ResidentDelivery.Slot> slots,
        String input, EntryHarness.ObservedOutput output
    ) throws Exception {
        RuntimeConfiguration.KernelBootConfiguration boot = RuntimeConfiguration.readKernelBootConfiguration();
        int exit = ResidentDelivery.run(new ResidentDelivery.Request(
            new StringReader(input), output, timeoutMs, bound, 0, KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES, Conformance.root(),
            slots,
            entry.residentExecutor(boot, Map.of("json", false, "envelope", true)), false, null, null));
        return new ObservedRun(exit, new ArrayList<>(output.lines));
    }

    private static void replay(Map<String, Object> vector) throws Exception {
        EntryHarness.ObservedOutput output = new EntryHarness.ObservedOutput();
        List<Object> declared = array(vector.get("envelopes"));
        EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
        Map<String, CountDownLatch> began = new ConcurrentHashMap<>();
        // The executor holds each envelope as its vector says: until another
        // envelope's answer line is written, until another envelope has begun, or
        // for a number of milliseconds.
        delivery.execution = (envelope, request) -> {
            String name = EntryHarness.subject(envelope);
            began.computeIfAbsent(name, ignored -> new CountDownLatch(1)).countDown();
            Map<String, Object> hold = Map.of();
            for (Object item : declared) {
                if (name.equals(object(item).get("name")) && object(item).get("hold") instanceof Map<?, ?> held) {
                    hold = object(held);
                }
            }
            if (hold.get("until") instanceof String until) output.written(until).await(30, TimeUnit.SECONDS);
            if (hold.get("untilStarted") instanceof String other) {
                check(began.computeIfAbsent(other, ignored -> new CountDownLatch(1)).await(30, TimeUnit.SECONDS),
                    name + " is in flight while " + other + " begins");
            }
            if (hold.get("ms") instanceof Number ms) Thread.sleep(ms.longValue());
            return EntryHarness.terminated(Map.of("envelope", name));
        };
        List<ResidentDelivery.Slot> slots = Collections.synchronizedList(new ArrayList<>());
        StringBuilder input = new StringBuilder();
        for (Object item : declared) {
            Map<String, Object> envelope = object(item);
            input.append(tagged(String.valueOf(envelope.get("name")), envelope.get("id") instanceof String id ? id : null));
        }
        ObservedRun run = residentRun(delivery, ((Number) vector.get("bound")).intValue(),
            ((Number) vector.get("timeoutMs")).intValue(), () -> {
                ResidentDelivery.Slot slot = EntryHarness.emptySlot();
                slots.add(slot);
                return slot;
            }, input.toString(), output);
        Map<String, Object> expect = object(vector.get("expect"));
        assertEquals(((Number) expect.get("exit")).intValue(), run.exit(), "exit");
        List<Object> lines = array(expect.get("lines"));
        assertEquals(lines.size(), run.lines().size(), "lines " + run.lines());
        for (int index = 0; index < lines.size(); index++) {
            Map<String, Object> expected = object(lines.get(index));
            Map<String, Object> actual = run.lines().get(index);
            assertEquals(expected.get("envelopeId"), actual.get("envelopeId"), "line " + index + " envelopeId");
            if (expected.containsKey("disposition")) {
                assertEquals(expected.get("disposition"), actual.get("disposition"), "line " + index + " disposition");
            }
            if (expected.containsKey("errorCode")) {
                assertEquals(expected.get("errorCode"), actual.get("errorCode"), "line " + index + " errorCode");
            }
        }
        if (expect.containsKey("sessionsInFlight")) {
            assertEquals(((Number) expect.get("sessionsInFlight")).intValue(), slots.size(), "slots in flight");
        }
    }
}
