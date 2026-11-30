package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.object;

import java.io.Reader;
import java.io.Writer;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The resident delivery corpora's harness (python
 * tests/conformance/test_resident_parts_and_detached.py and
 * test_resident_host_invocations.py): the real resident loop with a test
 * executor in place of the carrier, acting through the kernel's own providers,
 * resolved from the built-in registry by the generic resolver.
 */
final class ResidentHarness {
    static final List<String> KERNEL_PORTS = List.of(
        "sda-kernel-delivery-part.v1", "sda-kernel-detached-delivery.v1", "sda-kernel-host-invocation.v1",
        "sda-kernel-provider-requirements.v1");

    private ResidentHarness() {}

    /** The {operation, request} of a named envelope, as the corpora build them. */
    static Map<String, Object> named(String name) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("object", "capability");
        request.put("verb", "invoke");
        request.put("subject", name);
        Map<String, Object> declared = new LinkedHashMap<>();
        declared.put("operation", "capability invoke");
        declared.put("request", request);
        return declared;
    }

    /** A detach action's declared request, with each named envelope built. */
    static Map<String, Object> detachRequest(Map<String, Object> action) {
        Map<String, Object> declared = new LinkedHashMap<>();
        declared.put("envelope", named(String.valueOf(action.get("envelope"))));
        if (action.containsKey("continues")) declared.put("continues", action.get("continues"));
        if (action.containsKey("afterMs")) declared.put("afterMs", action.get("afterMs"));
        if (action.containsKey("then")) declared.put("then", named(String.valueOf(action.get("then"))));
        return declared;
    }

    /** One input line: the named envelope, tagged when the item carries an id. */
    static Map<String, Object> inputEnvelope(Map<String, Object> item) {
        return ResidentDelivery.detachedEnvelope(named(String.valueOf(item.get("name"))),
            item.get("id") instanceof String id ? id : null);
    }

    static String line(Map<String, Object> envelope) {
        return JsonDocuments.compact(envelope) + "\n";
    }

    /** The kernel's scheduler providers, resolved from the built-in registry with no carrier host. */
    static Map<String, SemanticExecutionGraphScheduler.Provider> providers() throws Exception {
        return MechanicRegistry.resolveSchedulerProviders(
            MechanicRegistry.read(Conformance.root(), null), Map.of(), Conformance.root());
    }

    static Object provide(SemanticExecutionGraphScheduler.Provider provider, Object input) throws Exception {
        return provider.execute(input, null).outcomeValue();
    }

    /** A line's member as the corpora compare it: envelopeId absent is null; envelope is outcome.envelope. */
    static Object observed(Map<String, Object> line, String member) {
        if ("envelope".equals(member)) {
            return line.get("outcome") instanceof Map<?, ?> outcome ? outcome.get("envelope") : null;
        }
        return line.get(member);
    }

    static void matches(Map<String, Object> expected, Map<String, Object> actual, String label) {
        for (Map.Entry<String, Object> member : expected.entrySet()) {
            assertJson(member.getValue(), observed(actual, member.getKey()), label + ": " + member.getKey());
        }
    }

    /** The real resident loop with the case's executor; every envelope on a slot that reads nothing. */
    static int run(Reader input, Writer output, int timeoutMs, int concurrentEnvelopes, int detachedDeliveries,
        ResidentDelivery.Executor executor) throws Exception {
        return ResidentDelivery.run(new ResidentDelivery.Request(input, output, timeoutMs, concurrentEnvelopes,
            detachedDeliveries, KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES, Conformance.root(), EntryHarness::emptySlot,
            executor, false, null, null));
    }

    static List<Object> list(Object value) {
        return value instanceof List<?> items ? new java.util.ArrayList<>(items) : List.of();
    }

    static Map<String, Object> map(Object value) {
        return value instanceof Map<?, ?> ? object(value) : Map.of();
    }
}
