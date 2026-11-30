package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;

/**
 * The resident envelope's declaration generation (rule D11 of
 * kernel/semantic-authority/execution/declared-read-port.semantic-authority.json;
 * python {@code resident_session.reuse_generation_row} and
 * {@code declaration_generation}). The java kernel has no session (D17): the
 * declared {@code reuse-generation} read goes through the bound provider, and the
 * pin is the one the provider reports in the result's identity fields (D6).
 */
public final class ResidentGenerationConformanceSuite {
    private ResidentGenerationConformanceSuite() {}

    public static void main(String[] args) {
        Conformance suite = new Conformance("RESIDENT GENERATION");
        register(suite);
        suite.finish();
    }

    /** A provider answering the generation read with one row and a pin, and counting every other read. */
    private static DeclaredReadPort.Provider provider(Map<String, Object> row, String snapshot, AtomicInteger reads) {
        return (request, context) -> {
            Map<String, Object> result = new LinkedHashMap<>();
            if (KernelEntry.REUSE_GENERATION_READ_ID.equals(request.get("readId"))) {
                List<Object> rows = new ArrayList<>();
                if (row != null) rows.add(row);
                result.put("recordsets", List.of(rows));
            } else {
                reads.incrementAndGet();
                result.put("recordsets", List.of(List.of(Map.of("value", request.get("readId")))));
            }
            result.put("snapshotId", snapshot);
            result.put("projectionDigest", "sha256:projection");
            result.put("viewDefinitionDigest", "sha256:view");
            return result;
        };
    }

    private static Map<String, Object> row(Object reuseKey, Object generation) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("reuse_key", reuseKey);
        if (generation != null) row.put("declaration_generation", generation);
        return row;
    }

    public static void register(Conformance suite) {
        suite.run("the generation joins the declared generation with the provider's reported pin", () -> {
            Map<String, Object> generation = KernelEntry.declarationGeneration(
                provider(row("k", 7), "snapshot-1", new AtomicInteger()));
            Map<String, Object> expected = new LinkedHashMap<>();
            expected.put("declarationGeneration", 7);
            expected.put("snapshotId", "snapshot-1");
            expected.put("projectionDigest", "sha256:projection");
            expected.put("viewDefinitionDigest", "sha256:view");
            assertJson(expected, generation, "generation");
        });

        suite.run("no bound provider reports no generation", () ->
            check(KernelEntry.declarationGeneration(null) == null, "an unbound port reports none"));

        suite.run("an undeclared generation read reports no generation", () -> {
            DeclaredReadPort.Provider undeclared = (request, context) -> {
                throw new IllegalStateException("DATA_ACCESS_READ_NOT_DECLARED:" + request.get("readId"));
            };
            check(KernelEntry.declarationGeneration(undeclared) == null, "an undeclared read reports none");
        });

        suite.run("a row without the declared generation column reports no generation", () ->
            check(KernelEntry.declarationGeneration(provider(row("k", null), "s", new AtomicInteger())) == null,
                "no declaration_generation, no generation"));

        suite.run("a generation row without its reuse key ends the process", () -> {
            ResidentDelivery.ResidentFatal fatal = expectThrows(ResidentDelivery.ResidentFatal.class,
                () -> KernelEntry.declarationGeneration(provider(Map.of("declaration_generation", 1), "s", new AtomicInteger())),
                "missing reuse_key");
            assertEquals("DATA_ACCESS_REUSE_GENERATION_MALFORMED:reuse-generation", fatal.code(), "fatal code");
            assertEquals(4, fatal.exitCode(), "fatal exit");
        });

        suite.run("a provider failure on the generation read fails as itself", () -> {
            DeclaredReadPort.Provider failing = (request, context) -> {
                throw new IllegalStateException("HOST_PROVIDER_UNAVAILABLE");
            };
            IllegalStateException failure = expectThrows(IllegalStateException.class,
                () -> KernelEntry.declarationGeneration(failing), "provider failure");
            assertEquals("HOST_PROVIDER_UNAVAILABLE", failure.getMessage(), "failure");
        });

        suite.run("a warm envelope under the same generation and pin reuses an earlier answer", () -> {
            AtomicInteger reads = new AtomicInteger();
            DeclarationCache cache = new DeclarationCache();
            DeclaredReadPort.Provider bound = provider(row("k", "g1"), "snapshot-1", reads);
            for (int envelope = 0; envelope < 3; envelope++) {
                DeclaredReadPort.DeclaredReads delivery = new DeclaredReadPort.DeclaredReads(
                    bound, cache.begin(KernelEntry.declarationGeneration(bound)));
                delivery.cachedRead("capability-authority", Map.of("capabilityId", "c"), Map.of());
            }
            assertEquals(1, reads.get(), "three envelopes, one read");
        });

        suite.run("a changed pin refreshes exactly as a changed generation does", () -> {
            AtomicInteger reads = new AtomicInteger();
            DeclarationCache cache = new DeclarationCache();
            for (String snapshot : List.of("snapshot-1", "snapshot-2", "snapshot-2")) {
                DeclaredReadPort.Provider bound = provider(row("k", "g1"), snapshot, reads);
                new DeclaredReadPort.DeclaredReads(bound, cache.begin(KernelEntry.declarationGeneration(bound)))
                    .cachedRead("capability-authority", Map.of("capabilityId", "c"), Map.of());
            }
            assertEquals(2, reads.get(), "a new pin re-reads once, then reuses");
        });
    }
}
