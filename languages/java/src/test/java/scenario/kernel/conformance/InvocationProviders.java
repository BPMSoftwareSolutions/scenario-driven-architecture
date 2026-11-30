package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;

/**
 * The registry entries the generic capability-invocation and projected
 * capability-invocation providers are declared under in the java registry,
 * mirroring python's and csharp's (identities.v1.json: the neutral identities
 * and the retiring sda-node-consumer-runtime.v1 ones).
 *
 * <p>A suite binds them the way a host binds any entry: a host provider
 * authority supplies each entry the built-in registry does not declare yet, so a
 * case resolves the same entry before and after the built-in registry carries it
 * (an entry both declare would be a {@code PROVIDER_AUTHORITY_DUPLICATE}).
 */
final class InvocationProviders {
    static final String REQUEST_NAMED_MODULE = "platform/RequestNamedCapabilityInvocationProvider.java";
    static final String PROJECTED_MODULE = "platform/ProjectedCapabilityInvocationProvider.java";

    private InvocationProviders() {}

    /** The built-in registry entries this wave declares, by section. */
    static Map<String, List<Object>> registryEntries() {
        Map<String, Object> declared = object(JsonDocuments.parse("""
            {"schedulerProviders": [
              {"providerProfileId": "node:provider:sda-node-consumer-runtime.v1", "effectClassification": "effect",
               "providerModule": "%1$s", "providerExport": "createRequestNamedCapabilityInvocationProvider", "factory": true},
              {"providerProfileId": "csharp:provider:sda-node-consumer-runtime.v1", "effectClassification": "effect",
               "providerModule": "%1$s", "providerExport": "createRequestNamedCapabilityInvocationProvider", "factory": true},
              {"providerProfileId": "generic-capability-invocation-provider.v1", "effectClassification": "effect",
               "providerModule": "%1$s", "providerExport": "createRequestNamedCapabilityInvocationProvider", "factory": true}],
             "eventPorts": [
              {"platformCapabilityId": "sda-projected-capability-invocation-port.v2", "kind": "direct",
               "providerModule": "%2$s", "providerExport": "invokeProjectedCapability", "invocation": "configuration"},
              {"platformCapabilityId": "sda-node-consumer-runtime.v1", "kind": "direct",
               "providerModule": "%1$s", "providerExport": "invokeRequestNamedCapability", "invocation": "configuration"},
              {"platformCapabilityId": "generic-capability-invocation.v1", "kind": "direct",
               "providerModule": "%1$s", "providerExport": "invokeRequestNamedCapability", "invocation": "configuration"}]}
            """.formatted(REQUEST_NAMED_MODULE, PROJECTED_MODULE)));
        Map<String, List<Object>> sections = new LinkedHashMap<>();
        for (Map.Entry<String, Object> section : declared.entrySet()) sections.put(section.getKey(), array(section.getValue()));
        return sections;
    }

    /**
     * A host provider authority: the given sections, plus every entry of
     * {@link #registryEntries()} the built-in registry does not declare.
     */
    static Path hostAuthority(String name, Map<String, Object> sections) throws Exception {
        Map<String, Object> builtIn = object(Conformance.json(MechanicRegistry.MECHANIC_REGISTRY_REF));
        Map<String, Object> authority = new LinkedHashMap<>();
        for (Map.Entry<String, Object> section : sections.entrySet()) authority.put(section.getKey(), copy(section.getValue()));
        for (Map.Entry<String, List<Object>> section : registryEntries().entrySet()) {
            String identity = "schedulerProviders".equals(section.getKey()) ? "providerProfileId" : "platformCapabilityId";
            for (Object entry : section.getValue()) {
                Object id = object(entry).get(identity);
                if (declares(builtIn, section.getKey(), identity, id)) continue;
                List<Object> target = authority.get(section.getKey()) instanceof List<?> existing
                    ? new ArrayList<>(existing) : new ArrayList<>();
                target.add(copy(entry));
                authority.put(section.getKey(), target);
            }
        }
        return CarrierHarness.hostAuthority(name, authority);
    }

    /** The registry the kernel reads under a host authority built by {@link #hostAuthority}. */
    static Map<String, Object> registry(Path hostAuthority) {
        return MechanicRegistry.read(Conformance.root(), hostAuthority);
    }

    /** The request-named corpus's declared configuration. */
    static Map<String, Object> configuration() throws Exception {
        return object(copy(object(Conformance.json(
            "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json")).get("configuration")));
    }

    private static boolean declares(Map<String, Object> registry, String section, String identity, Object id) {
        if (!(registry.get(section) instanceof List<?> entries)) return false;
        for (Object entry : entries) if (entry instanceof Map<?, ?> map && id.equals(map.get(identity))) return true;
        return false;
    }
}
