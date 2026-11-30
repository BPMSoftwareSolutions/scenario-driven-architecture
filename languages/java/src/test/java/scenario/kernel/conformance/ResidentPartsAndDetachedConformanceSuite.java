package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.io.StringReader;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * Resident delivery R3 and R4, as every kernel replays them
 * (conformance/corpus/resident-delivery/parts-and-detached.v1.json; python
 * tests/conformance/test_resident_parts_and_detached.py): a delivery's parts are
 * written before its final answer, in order; a stream continues as new
 * envelopes; a detached delivery runs after its starter answered and its answer
 * reaches its then delivery. The test executor acts through the kernel's own
 * part and detached-delivery providers.
 */
public final class ResidentPartsAndDetachedConformanceSuite {
    private static final String CORPUS = "conformance/corpus/resident-delivery/parts-and-detached.v1.json";

    private ResidentPartsAndDetachedConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("RESIDENT PARTS AND DETACHED");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS, "kernel-resident-delivery-conformance.v1");
        for (Object item : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(item);
            suite.run("resident parts and detached deliveries: " + vector.get("vectorId"), () -> replay(vector));
        }

        suite.run("resident parts and detached deliveries: outside a resident delivery both ports refuse", () -> {
            Map<String, SemanticExecutionGraphScheduler.Provider> providers = ResidentHarness.providers();
            IllegalStateException part = Conformance.expectThrows(IllegalStateException.class,
                () -> ResidentHarness.provide(providers.get("sda-kernel-delivery-part.v1"), "head"), "part");
            assertEquals("DELIVERY_PART_NOT_BOUND", part.getMessage(), "part refusal");
            IllegalStateException detach = Conformance.expectThrows(IllegalStateException.class,
                () -> ResidentHarness.provide(providers.get("sda-kernel-detached-delivery.v1"),
                    ResidentHarness.detachRequest(Map.of("envelope", "job"))), "detach");
            assertEquals("DETACHED_DELIVERY_NOT_BOUND", detach.getMessage(), "detach refusal");
        });

        suite.run("resident parts and detached deliveries: the built-in registry binds both ports by their overlay rules", () -> {
            List<Object> rules = array(MechanicRegistry.read(Conformance.root(), null).get("overlayBindings"));
            for (String mechanic : List.of("sda-kernel-delivery-part.v1", "sda-kernel-detached-delivery.v1")) {
                boolean bound = false;
                for (Object rule : rules) {
                    bound |= mechanic.equals(object(rule).get("mechanicId")) && mechanic.equals(object(rule).get("providerProfileId"));
                }
                check(bound, mechanic);
            }
        });

        suite.run("resident parts and detached deliveries: the detached bound is host configuration with its declared range", () -> {
            // R4: resident.detachedDeliveries, an integer from 0 to 256; absent, none offered.
            assertEquals(0, RuntimeConfiguration.residentBounds(Map.of()).detachedDeliveries(), "absent, none");
            assertEquals(16, RuntimeConfiguration.residentBounds(Map.of("detachedDeliveries", 16L)).detachedDeliveries(), "16");
            assertEquals(256, RuntimeConfiguration.residentBounds(Map.of("detachedDeliveries", 256L)).detachedDeliveries(), "256");
            for (Object refused : List.of(-1L, 257L, "2", true)) {
                IllegalArgumentException rejected = Conformance.expectThrows(IllegalArgumentException.class,
                    () -> RuntimeConfiguration.residentBounds(Map.of("detachedDeliveries", refused)), String.valueOf(refused));
                assertEquals("RUNTIME_CONFIGURATION_REJECTED", rejected.getMessage(), String.valueOf(refused));
            }
        });
    }

    private static void replay(Map<String, Object> vector) throws Exception {
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = ResidentHarness.providers();
        SemanticExecutionGraphScheduler.Provider part = providers.get("sda-kernel-delivery-part.v1");
        SemanticExecutionGraphScheduler.Provider detach = providers.get("sda-kernel-detached-delivery.v1");
        Map<String, Object> actions = object(vector.get("actions"));
        EntryHarness.ObservedOutput output = new EntryHarness.ObservedOutput();
        List<String> ran = Collections.synchronizedList(new ArrayList<>());
        Map<String, Integer> started = Collections.synchronizedMap(new LinkedHashMap<>());
        Map<String, Object> inputs = Collections.synchronizedMap(new LinkedHashMap<>());
        ResidentDelivery.Executor executor = (envelope, reads, observation, setup, startedNanos) -> {
            Map<String, Object> request = object(envelope.get("request"));
            String name = String.valueOf(request.get("subject"));
            synchronized (ran) {
                ran.add(name);
                started.put(name, output.lines.size());
                inputs.put(name, request.get("input"));
            }
            for (Object item : ResidentHarness.list(actions.get(name))) {
                Map<String, Object> action = object(item);
                if (action.containsKey("part")) ResidentHarness.provide(part, copy(action.get("part")));
                if (action.get("detach") instanceof Map<?, ?> declared) {
                    ResidentHarness.provide(detach, ResidentHarness.detachRequest(object(declared)));
                }
                if (action.get("hold") instanceof Number hold) Thread.sleep(hold.longValue());
            }
            return EntryHarness.terminated(Map.of("envelope", name));
        };
        StringBuilder input = new StringBuilder();
        for (Object item : array(vector.get("input"))) input.append(ResidentHarness.line(ResidentHarness.inputEnvelope(object(item))));
        int exit = ResidentHarness.run(new StringReader(input.toString()), output, 60000, 1,
            ((Number) vector.get("detachedDeliveries")).intValue(), executor);

        Map<String, Object> expect = object(vector.get("expect"));
        List<Map<String, Object>> lines = new ArrayList<>(output.lines);
        assertEquals(((Number) expect.get("exit")).intValue(), exit, "exit");
        List<Object> expectedLines = array(expect.get("lines"));
        assertEquals(expectedLines.size(), lines.size(), "lines " + lines);
        for (int index = 0; index < expectedLines.size(); index++) {
            ResidentHarness.matches(object(expectedLines.get(index)), lines.get(index), "line " + index);
        }
        assertJson(expect.get("ran"), new ArrayList<>(ran), "ran");
        for (Map.Entry<String, Object> after : ResidentHarness.map(expect.get("startedAfterLine")).entrySet()) {
            Integer began = started.get(after.getKey());
            check(began != null && began > ((Number) after.getValue()).intValue(),
                after.getKey() + " began before line " + after.getValue() + " was written");
        }
        for (Map.Entry<String, Object> declared : ResidentHarness.map(expect.get("inputs")).entrySet()) {
            ResidentHarness.matches(object(declared.getValue()), ResidentHarness.map(inputs.get(declared.getKey())), declared.getKey());
        }
    }
}
