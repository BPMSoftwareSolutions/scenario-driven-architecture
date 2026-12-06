package scenario.kernel.kernel.bootstrap;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;

/**
 * Resident delivery R7
 * (kernel/semantic-authority/execution/resident-delivery.semantic-authority.json):
 * no line a resident kernel writes is longer than another kernel can carry it
 * in, half the resident line. An answer over it is written without its
 * execution record and an observation record over it as its identifying
 * members, each with truncated: true and the bytes it would have written. An
 * answer without an execution record is written whole.
 */
public final class CarriedLineFit {
    /** Half the resident line, so a host can carry the line inside another kernel's envelope line. */
    public static final int CARRIED_LINE_BYTES = KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES / 2;

    private static final List<String> OUTCOME_RECORD = List.of("executions", "observations", "display", "overlay", "story");
    private static final List<String> RESULT_RECORD = List.of("cellTestimony", "edgeTestimony");
    private static final List<String> OBSERVATION_MEMBERS =
        List.of("observationType", "testimonyType", "graphId", "rootExecutionId", "cellId", "phase", "status");

    private CarriedLineFit() {}

    /** The UTF-8 bytes of the value's compact JSON. */
    public static long size(Object value) {
        return bytes(JsonDocuments.compact(value));
    }

    /** The UTF-8 bytes of a text, as the JVM's UTF-8 encoder writes it, counted without encoding it. */
    public static long bytes(String text) {
        long bytes = 0;
        int length = text.length();
        for (int index = 0; index < length; index++) {
            char character = text.charAt(index);
            if (character < 0x80) {
                bytes += 1;
            } else if (character < 0x800) {
                bytes += 2;
            } else if (Character.isSurrogate(character)) {
                if (Character.isHighSurrogate(character) && index + 1 < length
                    && Character.isLowSurrogate(text.charAt(index + 1))) {
                    bytes += 4;
                    index++;
                } else {
                    bytes += 1;
                }
            } else {
                bytes += 3;
            }
        }
        return bytes;
    }

    /** The answer as R7 writes it under the bound: itself, or without its execution record. */
    public static Map<String, Object> answer(Map<String, Object> answer, long bound) {
        long size = size(answer);
        return size <= bound ? answer : withoutExecutionRecord(answer, size);
    }

    /** The observation record as R7 writes it under the bound: itself, or its identifying members. */
    public static Map<String, Object> observation(Map<String, Object> record, long bound) {
        long size = size(record);
        return size <= bound ? record : identifying(record, size);
    }

    /**
     * The compact text a resident kernel writes for an answer whose compact JSON
     * is {@code json}: the text itself within the carried line, otherwise the
     * answer as R7 shortens it. Only an answer over the bound is serialized again.
     */
    public static String answerText(Map<String, Object> answer, String json) {
        if (!over(json)) return json;
        Map<String, Object> shortened = withoutExecutionRecord(answer, bytes(json));
        return shortened == answer ? json : JsonDocuments.compact(shortened);
    }

    /** The compact text the observation channel writes for a record whose compact JSON is {@code json}. */
    public static String observationText(Map<String, Object> record, String json) {
        if (!over(json)) return json;
        return JsonDocuments.compact(identifying(record, bytes(json)));
    }

    /** Whether compact JSON already written is over the carried line; a short text is not counted. */
    static boolean over(String json) {
        return json.length() > CARRIED_LINE_BYTES / 3 && bytes(json) > CARRIED_LINE_BYTES;
    }

    // The answer without its outcome's and its result's execution record, the
    // rest shared and in its own order; the answer itself when it holds none.
    private static Map<String, Object> withoutExecutionRecord(Map<String, Object> answer, long size) {
        Map<String, Object> shortened = new LinkedHashMap<>(answer);
        boolean removed = false;
        if (shortened.get("outcome") instanceof Map<?, ?> declared) {
            Map<String, Object> outcome = copy(declared);
            for (String member : OUTCOME_RECORD) removed |= remove(outcome, member);
            if (outcome.get("result") instanceof Map<?, ?> produced) {
                Map<String, Object> result = copy(produced);
                for (String member : RESULT_RECORD) removed |= remove(result, member);
                outcome.put("result", result);
            }
            shortened.put("outcome", outcome);
        }
        if (!removed) return answer;
        shortened.put("truncated", true);
        shortened.put("byteLength", size);
        return shortened;
    }

    private static Map<String, Object> identifying(Map<String, Object> record, long size) {
        Map<String, Object> shortened = new LinkedHashMap<>();
        for (String member : OBSERVATION_MEMBERS) {
            Object value = record.get(member);
            if (value != null) shortened.put(member, value);
        }
        shortened.put("truncated", true);
        shortened.put("byteLength", size);
        return shortened;
    }

    private static Map<String, Object> copy(Map<?, ?> members) {
        Map<String, Object> copied = new LinkedHashMap<>();
        for (Map.Entry<?, ?> member : members.entrySet()) copied.put(String.valueOf(member.getKey()), member.getValue());
        return copied;
    }

    private static boolean remove(Map<String, Object> members, String member) {
        if (!members.containsKey(member)) return false;
        members.remove(member);
        return true;
    }
}
