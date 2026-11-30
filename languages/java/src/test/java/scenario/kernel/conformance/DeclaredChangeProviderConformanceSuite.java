package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredChangeProvider;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredChangeProvider.DeclaredChangeExecutor;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The governed write execution class, Java side: the declared-change graph
 * provider builds the {@code declared-change.v1} envelope from declared
 * configuration and the carrier, executes it through the host's runner and
 * returns the mutation receipt; every refusal is the declared code. Replays the
 * provider cases of python {@code tests/conformance/test_declared_change_execution.py}.
 * The runner itself (python's pyodbc runner) is the host's (KV-001), and the
 * registry resolution of the provider belongs to the generic resolver suites.
 */
public final class DeclaredChangeProviderConformanceSuite {
    private DeclaredChangeProviderConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DECLARED CHANGE PROVIDER");
        register(suite);
        suite.finish();
    }

    private static Map<String, Object> map(Object... members) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < members.length; index += 2) result.put((String) members[index], members[index + 1]);
        return result;
    }

    private static SemanticExecutionGraphScheduler.ExecutionContext context(Map<String, Object> configuration) {
        return new SemanticExecutionGraphScheduler.ExecutionContext("graph:fixture", "cell:fixture", "cell-execution:fixture",
            "execution:fixture", "sda-declared-change-graph-provider.v1", map("binding", map("configuration", configuration)),
            null, null, null);
    }

    private static SemanticExecutionGraphScheduler.Provider provider(DeclaredChangeExecutor execute) {
        Map<String, Object> host = new LinkedHashMap<>();
        if (execute != null) host.put("executeDeclaredChange", execute);
        return SemanticExecutionGraphDeclaredChangeProvider.createDeclaredChangeProvider(host);
    }

    private static DeclaredChangeExecutor recording(List<Map<String, Object>> calls, Object receipt) {
        return change -> {
            calls.add(change);
            return receipt;
        };
    }

    private static void refused(String code, SemanticExecutionGraphScheduler.Provider provider, Object input,
        Map<String, Object> configuration) {
        IllegalStateException refusal = expectThrows(IllegalStateException.class,
            () -> provider.execute(input, context(configuration)), code);
        assertEquals(code, refusal.getMessage(), "refusal code");
    }

    public static void register(Conformance suite) {
        suite.run("provider executes through the host runner and returns the receipt", () -> {
            List<Map<String, Object>> calls = new ArrayList<>();
            Map<String, Object> receipt = map(
                "contractId", "declared-change-receipt.v1",
                "changeId", "install-scenario-registration-change",
                "changeKind", "scenario-registration",
                "disposition", "ROLLED_BACK",
                "before", map("disposition", "ADMITTED"),
                "result", List.of(List.of(map("result_set", "installed"))));
            Map<String, Object> input = map("change", map("contractId", "scenario-registration-change.v1", "capabilityId", "say-hello-world"));
            Object before = copy(input);
            SemanticExecutionGraphScheduler.ProviderOutcome outcome = provider(recording(calls, receipt))
                .execute(input, context(map("changeKind", "scenario-registration", "payloadPath", "change")));
            assertJson(List.of(map(
                "contractId", "declared-change.v1",
                "changeKind", "scenario-registration",
                "payload", map("contractId", "scenario-registration-change.v1", "capabilityId", "say-hello-world"))),
                calls, "runner envelope");
            assertJson(receipt, outcome.outcomeValue(), "receipt is the outcome value");
            assertJson(before, input, "the carrier is not mutated");
        });

        suite.run("provider reads kind and payload from declared paths", () -> {
            List<Map<String, Object>> calls = new ArrayList<>();
            Map<String, Object> input = map(
                "selection", map("kind", "provider-binding"),
                "proposal", map("payload", map("providerId", "example")));
            SemanticExecutionGraphScheduler.ProviderOutcome outcome = provider(recording(calls, map("disposition", "COMMITTED")))
                .execute(input, context(map("changeKindPath", "selection.kind", "payloadPath", "proposal.payload")));
            assertJson(List.of(map("contractId", "declared-change.v1", "changeKind", "provider-binding",
                "payload", map("providerId", "example"))), calls, "runner envelope");
            assertJson(map("disposition", "COMMITTED"), outcome.outcomeValue(), "receipt");
        });

        suite.run("provider refusals are deterministic", () -> {
            SemanticExecutionGraphScheduler.Provider configured = provider(change -> map("disposition", "COMMITTED"));
            refused("DECLARED_CHANGE_KIND_MISSING", configured, map(), map("payloadPath", "change"));
            refused("DECLARED_CHANGE_PAYLOAD_MISSING", configured, map(), map("changeKind", "scenario-registration", "payloadPath", "change"));
            refused("DECLARED_CHANGE_PAYLOAD_MISSING", configured, map(), map("changeKind", "scenario-registration", "payload", "not-an-object"));
            refused("DECLARED_CHANGE_EXECUTOR_MISSING", provider(null), map("change", map()),
                map("changeKind", "scenario-registration", "payloadPath", "change"));
            refused("DECLARED_CHANGE_RECEIPT_MISSING", provider(change -> null), map("change", map()),
                map("changeKind", "scenario-registration", "payloadPath", "change"));
        });

        suite.run("provider forwards a declared grant literal", () -> {
            List<Map<String, Object>> calls = new ArrayList<>();
            SemanticExecutionGraphScheduler.ProviderOutcome outcome = provider(recording(calls, map("disposition", "COMMITTED")))
                .execute(map("change", map("contractId", "provider-binding-change.v1")), context(map(
                    "changeKind", "provider-binding",
                    "payloadPath", "change",
                    "grantExecuteOn", List.of("analysis.dungeon_dispatch_command"))));
            assertJson(List.of(map(
                "contractId", "declared-change.v1",
                "changeKind", "provider-binding",
                "payload", map("contractId", "provider-binding-change.v1"),
                "grantExecuteOn", List.of("analysis.dungeon_dispatch_command"))), calls, "runner envelope");
            assertJson(map("disposition", "COMMITTED"), outcome.outcomeValue(), "receipt");
        });

        suite.run("provider resolves a declared grant path", () -> {
            List<Map<String, Object>> calls = new ArrayList<>();
            Map<String, Object> input = map(
                "change", map("contractId", "provider-binding-change.v1"),
                "provisioning", map("grants", new ArrayList<>(List.of("analysis.dungeon_dispatch_command"))));
            provider(recording(calls, map("disposition", "COMMITTED"))).execute(input, context(map(
                "changeKind", "provider-binding", "payloadPath", "change", "grantExecuteOnPath", "provisioning.grants")));
            assertJson(List.of("analysis.dungeon_dispatch_command"), calls.get(0).get("grantExecuteOn"), "resolved grant");
            assertJson(map("grants", List.of("analysis.dungeon_dispatch_command")), input.get("provisioning"), "carrier untouched");
        });

        suite.run("provider grant literal wins over the path", () -> {
            List<Map<String, Object>> calls = new ArrayList<>();
            Map<String, Object> input = map(
                "change", map("contractId", "provider-binding-change.v1"),
                "provisioning", map("grants", List.of("analysis.other_object")));
            provider(recording(calls, map("disposition", "COMMITTED"))).execute(input, context(map(
                "changeKind", "provider-binding",
                "payloadPath", "change",
                "grantExecuteOn", List.of("analysis.dungeon_dispatch_command"),
                "grantExecuteOnPath", "provisioning.grants")));
            assertJson(List.of("analysis.dungeon_dispatch_command"), calls.get(0).get("grantExecuteOn"), "literal wins");
        });

        suite.run("provider without a declared grant keeps the envelope unchanged", () -> {
            List<Map<String, Object>> calls = new ArrayList<>();
            provider(recording(calls, map("disposition", "COMMITTED"))).execute(
                map("change", map("contractId", "provider-binding-change.v1")),
                context(map("changeKind", "provider-binding", "payloadPath", "change")));
            assertJson(List.of(map("contractId", "declared-change.v1", "changeKind", "provider-binding",
                "payload", map("contractId", "provider-binding-change.v1"))), calls, "runner envelope");
            assertEquals(List.of("contractId", "changeKind", "payload"), new ArrayList<>(calls.get(0).keySet()), "envelope members");
        });

        suite.run("provider refuses a malformed declared grant", () -> {
            SemanticExecutionGraphScheduler.Provider configured = provider(change -> map("disposition", "COMMITTED"));
            Map<String, Object> input = map("change", map("contractId", "provider-binding-change.v1"));
            for (Object malformed : Arrays.asList(List.of(), "analysis.dungeon_dispatch_command", List.of(7L), null)) {
                Map<String, Object> configuration = map("changeKind", "provider-binding", "payloadPath", "change");
                configuration.put("grantExecuteOn", malformed);
                refused("DECLARED_CHANGE_GRANT_TARGET_INVALID", configured, input, configuration);
            }
            refused("DECLARED_CHANGE_GRANT_TARGET_INVALID", configured, input,
                map("changeKind", "provider-binding", "payloadPath", "change", "grantExecuteOnPath", "provisioning.grants"));
        });
    }
}
