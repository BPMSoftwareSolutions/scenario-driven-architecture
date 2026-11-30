package scenario.kernel.kernel.bootstrap;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The execution delivery (python {@code kernel/bootstrap/delivery_read.py},
 * csharp {@code bootstrap/DeliveryRead.cs}).
 *
 * <p>The CLI provider declares the execution capability and its carrier
 * mappings; the authority reader declares the default target. Neither is chosen
 * here. Both recordsets come with the declared {@code execution-delivery} read,
 * served by the provider the host binds to the declared-read port.
 */
public final class DeliveryRead {
    public static final String READ_ID = "execution-delivery";

    private DeliveryRead() {}

    /** Resolves through the envelope's declaration cache, like the authority read. */
    public static Map<String, Object> readExecutionDelivery(DeclaredReadPort.DeclaredReads reads) throws Exception {
        return AuthorityRead.declared(reads, Map.of("read", READ_ID), () -> readDeclaredDelivery(reads),
            value -> AuthorityRead.cast(DeclarationCache.copyJson(value)));
    }

    private static Map<String, Object> readDeclaredDelivery(DeclaredReadPort.DeclaredReads reads) throws Exception {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("retainObjects", false);
        options.put("rowLimit", 100L);
        Map<String, Object> result = reads.read(READ_ID, null, options);
        if (Boolean.TRUE.equals(result.get("truncated"))) throw notResolved();
        if (!(result.get("recordsets") instanceof List<?> recordsets) || recordsets.size() < 2
            || !(recordsets.get(0) instanceof List<?> declarations) || declarations.size() != 1
            || !(recordsets.get(1) instanceof List<?> targets) || targets.size() != 1
            || !(declarations.get(0) instanceof Map<?, ?> declarationRow)
            || !(targets.get(0) instanceof Map<?, ?> targetRow)) {
            throw notResolved();
        }
        Object declaration = JsonDocuments.parse(String.valueOf(declarationRow.get("configuration")));
        Object defaultTarget = targetRow.get("default_target");
        if (!(declaration instanceof Map<?, ?> declared)
            || !(declared.get("capabilityId") instanceof String)
            || !truthy(declared.get("requestExpression"))
            || !truthy(declared.get("resultExpression"))
            || !(defaultTarget instanceof String target)
            || target.isEmpty()) {
            throw notResolved();
        }
        Map<String, Object> delivery = new LinkedHashMap<>(AuthorityRead.cast(declared));
        delivery.put("defaultTarget", target);
        delivery.put("providerId", declarationRow.get("provider_id"));
        delivery.put("snapshotId", result.get("snapshotId"));
        delivery.put("projectionDigest", result.get("projectionDigest"));
        delivery.put("viewDefinitionDigest", result.get("viewDefinitionDigest"));
        return delivery;
    }

    private static boolean truthy(Object value) {
        if (value == null || Boolean.FALSE.equals(value)) return false;
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof List<?> list) return !list.isEmpty();
        if (value instanceof Number number) return number.doubleValue() != 0;
        return true;
    }

    private static IllegalStateException notResolved() {
        return new IllegalStateException("EXECUTION_DELIVERY_NOT_RESOLVED");
    }
}
