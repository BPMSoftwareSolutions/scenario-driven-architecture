package scenario.kernel.conformance.fixtures;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * The Java twin of conformance/execution-graph/providers/declared_provider_fixture.py:
 * a host provider a declared operation program constructs and calls. Its member
 * names are the ones the shared programs declare ({@code read_prefix},
 * {@code invoke}, {@code close}), so the same programs run in every kernel.
 */
public final class DeclaredProviderFixture {
    public final String prefix;
    public boolean closed;

    public DeclaredProviderFixture(String prefix) {
        this.prefix = prefix;
    }

    public static DeclaredProviderFixture connect(String prefix) {
        return new DeclaredProviderFixture(prefix);
    }

    public String read_prefix() {
        return prefix;
    }

    public Object invoke(Object input) {
        if (input instanceof List<?> items) {
            boolean passed = true;
            List<Object> cases = new ArrayList<>();
            for (Object item : items) {
                Map<?, ?> entry = (Map<?, ?>) item;
                passed &= Objects.equals(entry.get("actual"), entry.get("expected"));
                cases.add(entry.get("caseId"));
            }
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("passed", passed);
            result.put("cases", cases);
            return result;
        }
        Map<?, ?> entry = (Map<?, ?>) input;
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("caseId", entry.get("caseId"));
        result.put("actual", entry.get("actual"));
        result.put("expected", entry.get("expected"));
        return result;
    }

    public void close() {
        closed = true;
    }
}
