package scenario.kernel.platform;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Execute-mode and codegen-mode resolvers for the lowered execution-pattern
 * catalog.
 *
 * <p>Instances carry the frozen ExecutionPattern core plus the structured
 * topology the model declares: {@code selection.defaultDecisionId},
 * {@code join.policy}, {@code join.requiredSlotIds}, {@code join.joinCellId},
 * {@code recurrence.continuationVariants}, {@code recurrence.stopVariant},
 * {@code recurrence.maximumIterations}, {@code recurrence.cancellationPolicy},
 * {@code decomposition.entryCellIds}, {@code decomposition.exitCellIds},
 * {@code decomposition.returnBindingAuthorityId},
 * {@code forEach.collectionValuePath}, {@code forEach.maximumIterations},
 * {@code forEach.bodyCellId}. Selection {@code decisions} pair a route
 * {@code field} with the {@code values} that select it and an optional
 * {@code default: true} route. The fold body is {@code forEach.bodyCellId}; a
 * recurrence body is every participant in order. A join whose legs are buffered
 * by the carrier walker supplies the admitted slot values as
 * {@code join.slotValues}; the resolver then only steps the declared join cell.
 */
public final class ExecutionPatternResolvers {
    private static final String COMPLETED = "completed";
    private static final Set<String> DISPOSITIONS = Set.of("completed", "failed", "rejected", "cancelled");

    private ExecutionPatternResolvers() {}

    /** The walker a resolver steps cells through. */
    public interface Context {
        /** Steps one cell with an input; {@code options} is null when the resolver declares none. */
        Map<String, Object> step(String cellId, Object input, Map<String, Object> options);

        /** Steps several cells with one input; a walker may overlap them, the default steps them in order. */
        default List<Map<String, Object>> stepMany(List<String> cellIds, Object input) {
            List<Map<String, Object>> outcomes = new ArrayList<>(cellIds.size());
            for (String cellId : cellIds) outcomes.add(step(cellId, input, null));
            return outcomes;
        }

        /** Whether the walker has been cancelled. */
        default boolean cancelled() {
            return false;
        }
    }

    @FunctionalInterface
    public interface Execute {
        Map<String, Object> execute(Map<String, Object> instance, Object input, Context context);
    }

    /** One execute-mode resolver of a declared pattern type. */
    public record Resolver(String patternType, String mode, Execute execute) {
        public Map<String, Object> apply(Map<String, Object> instance, Object input, Context context) {
            return execute.execute(instance, input, context);
        }
    }

    public static final Resolver SEQUENCE = new Resolver("sequence", "execute", ExecutionPatternResolvers::executeSequence);
    public static final Resolver SELECTION = new Resolver("selection", "execute", ExecutionPatternResolvers::executeSelection);
    public static final Resolver BROADCAST = new Resolver("broadcast", "execute", ExecutionPatternResolvers::executeBroadcast);
    public static final Resolver JOIN = new Resolver("join", "execute", ExecutionPatternResolvers::executeJoin);
    public static final Resolver RECURRENCE = new Resolver("recurrence", "execute", ExecutionPatternResolvers::executeRecurrence);
    public static final Resolver RETURN = new Resolver("return", "execute", ExecutionPatternResolvers::executeReturn);
    public static final Resolver FAILURE = new Resolver("failure", "execute", ExecutionPatternResolvers::executeFailure);
    public static final Resolver CANCELLATION = new Resolver("cancellation", "execute", ExecutionPatternResolvers::executeCancellation);
    public static final Resolver DECOMPOSITION = new Resolver("decomposition", "execute", ExecutionPatternResolvers::executeDecomposition);
    public static final Resolver FOR_EACH = new Resolver("for-each", "execute", ExecutionPatternResolvers::executeForEach);

    /** The execute-mode resolvers, one per declared pattern type, in catalog order. */
    public static final List<Resolver> EXECUTION_PATTERN_RESOLVERS = List.of(
        SEQUENCE, SELECTION, BROADCAST, JOIN, RECURRENCE, RETURN, FAILURE, CANCELLATION, DECOMPOSITION, FOR_EACH);

    private static final Map<String, Resolver> BY_TYPE;

    static {
        Map<String, Resolver> byType = new LinkedHashMap<>();
        for (Resolver resolver : EXECUTION_PATTERN_RESOLVERS) byType.put(resolver.patternType(), resolver);
        BY_TYPE = Collections.unmodifiableMap(byType);
    }

    public static Map<String, Resolver> resolversByType() {
        return BY_TYPE;
    }

    /** Dispatches an instance to its declared pattern type's resolver. */
    public static Map<String, Object> executePattern(Map<String, Object> instance, Object input, Context context) {
        Object patternType = instance.get("patternType");
        Resolver resolver = BY_TYPE.get(patternType instanceof String text ? text : "");
        if (resolver == null) {
            throw new IllegalStateException("UNDECLARED_EXECUTION_PATTERN: '" + patternType + "'.");
        }
        return resolver.apply(instance, input, context);
    }

    // ------------------------------------------------------------------ outcomes

    public static Map<String, Object> outcome(Object value, Object variant, String disposition, List<String> routes) {
        Map<String, Object> outcome = new LinkedHashMap<>();
        outcome.put("value", value);
        outcome.put("disposition", disposition);
        outcome.put("routes", new ArrayList<>(routes));
        if (variant != null) outcome.put("variant", variant);
        return outcome;
    }

    private static Map<String, Object> outcome(Object value) {
        return outcome(value, null, COMPLETED, List.of());
    }

    private static boolean isOutcome(Object value) {
        return value instanceof Map<?, ?> map
            && map.get("disposition") instanceof String disposition
            && DISPOSITIONS.contains(disposition)
            && map.containsKey("value");
    }

    private static Map<String, Object> withRoutes(Map<String, Object> source, List<String> routes) {
        return outcome(source.get("value"), variant(source), disposition(source), routes);
    }

    private static Object variant(Map<?, ?> outcome) {
        return outcome.get("variant");
    }

    private static String disposition(Map<?, ?> outcome) {
        Object disposition = outcome.get("disposition");
        return disposition == null || "".equals(disposition) ? COMPLETED : String.valueOf(disposition);
    }

    private static boolean completed(Map<?, ?> outcome) {
        return COMPLETED.equals(outcome.get("disposition"));
    }

    private static List<String> routes(Map<?, ?> outcome) {
        List<String> routes = new ArrayList<>();
        if (outcome.get("routes") instanceof List<?> values) for (Object route : values) routes.add(String.valueOf(route));
        return routes;
    }

    // ------------------------------------------------------------------ declarations

    private static List<String> participants(Map<String, Object> instance) {
        return strings(instance.get("participantCellIds"));
    }

    private static List<String> strings(Object value) {
        List<String> strings = new ArrayList<>();
        if (value instanceof List<?> values) for (Object item : values) strings.add(String.valueOf(item));
        return strings;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> declared(Map<String, Object> instance, String key) {
        return instance.get(key) instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> declaredOrNull(Map<String, Object> instance, String key) {
        return instance.get(key) instanceof Map<?, ?> map ? (Map<String, Object>) map : null;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> decisions(Map<String, Object> instance) {
        List<Map<String, Object>> decisions = new ArrayList<>();
        if (instance.get("decisions") instanceof List<?> values) {
            for (Object value : values) if (value instanceof Map<?, ?> map) decisions.add((Map<String, Object>) map);
        }
        return decisions;
    }

    /** The declared integer bound, or null when the declaration is not an integer. */
    private static Long declaredInteger(Object value) {
        if (value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte) {
            return ((Number) value).longValue();
        }
        if (value instanceof BigDecimal decimal) {
            try {
                return decimal.scale() == 0 ? decimal.longValueExact() : null;
            } catch (ArithmeticException overflow) {
                return null;
            }
        }
        return null;
    }

    private static String patternId(Map<String, Object> instance) {
        return String.valueOf(instance.get("patternId"));
    }

    private static boolean sameValue(Object left, Object right) {
        if (left instanceof Number a && right instanceof Number b) {
            return new BigDecimal(a.toString()).compareTo(new BigDecimal(b.toString())) == 0;
        }
        return left == null ? right == null : left.equals(right);
    }

    private static boolean contains(List<?> values, Object candidate) {
        for (Object value : values) if (sameValue(value, candidate)) return true;
        return false;
    }

    /** Reads a JSON pointer ({@code /a/b}) or a dotted path ({@code a.b}), as the scheduler does. */
    static Object valueAt(Object value, String declaredPath) {
        String[] segments = declaredPath.startsWith("/") ? declaredPath.substring(1).split("/", -1) : declaredPath.split("\\.", -1);
        Object current = value;
        for (String raw : segments) {
            if (raw.isEmpty()) continue;
            String segment = raw.replace("~1", "/").replace("~0", "~");
            if (current instanceof List<?> list && isDigits(segment)) {
                int index;
                try {
                    index = Integer.parseInt(segment);
                } catch (NumberFormatException overflow) {
                    current = null;
                    continue;
                }
                current = index < list.size() ? list.get(index) : null;
            } else if (current instanceof Map<?, ?> map) {
                current = map.get(segment);
            } else {
                return null;
            }
        }
        return current;
    }

    private static boolean isDigits(String segment) {
        if (segment.isEmpty()) return false;
        for (int index = 0; index < segment.length(); index++) {
            if (!Character.isDigit(segment.charAt(index))) return false;
        }
        return true;
    }

    // ------------------------------------------------------------------ stepping

    private static Map<String, Object> step(Context context, String cellId, Object value) {
        return context.step(cellId, value, null);
    }

    private static Map<String, Object> stepThrough(List<String> cellIds, Object input, Context context) {
        Object current = input;
        Map<String, Object> outcome = outcome(input);
        for (String cellId : cellIds) {
            outcome = step(context, cellId, current);
            if (!completed(outcome)) return outcome;
            current = outcome.get("value");
        }
        return outcome;
    }

    private static Map<String, Object> selectDecision(Map<String, Object> instance, Object variant) {
        List<Map<String, Object>> decisions = decisions(instance);
        for (Map<String, Object> decision : decisions) {
            if (decision.get("values") instanceof List<?> values && contains(values, variant)) return decision;
        }
        for (Map<String, Object> decision : decisions) {
            if (Boolean.TRUE.equals(decision.get("default"))) return decision;
        }
        if (declared(instance, "selection").get("defaultDecisionId") instanceof String defaultDecisionId) {
            for (Map<String, Object> decision : decisions) {
                if (defaultDecisionId.equals(decision.get("field"))) return decision;
            }
        }
        return null;
    }

    // ------------------------------------------------------------------ execute mode

    public static Map<String, Object> executeSequence(Map<String, Object> instance, Object input, Context context) {
        return stepThrough(participants(instance), input, context);
    }

    public static Map<String, Object> executeSelection(Map<String, Object> instance, Object input, Context context) {
        List<String> participants = participants(instance);
        Map<String, Object> routed = step(context, participants.get(0), input);
        if (!completed(routed)) return routed;
        Map<String, Object> decision = selectDecision(instance, routed.get("variant"));
        if (decision == null) {
            throw new IllegalStateException("SELECTION_BRANCH_UNMATCHED: '" + patternId(instance) + "'.");
        }
        Object field = decision.get("field");
        boolean participant = field != null && participants.contains(String.valueOf(field));
        Map<String, Object> branch = participant ? step(context, String.valueOf(field), routed.get("value")) : routed;
        List<String> routes = new ArrayList<>();
        routes.add(String.valueOf(field));
        routes.addAll(routes(branch));
        return withRoutes(branch, routes);
    }

    public static Map<String, Object> executeBroadcast(Map<String, Object> instance, Object input, Context context) {
        List<Map<String, Object>> outcomes = context.stepMany(participants(instance), input);
        List<Object> values = new ArrayList<>(outcomes.size());
        List<String> routes = new ArrayList<>();
        for (Map<String, Object> outcome : outcomes) {
            values.add(outcome.get("value"));
            routes.addAll(routes(outcome));
        }
        return outcome(values, null, COMPLETED, routes);
    }

    public static Map<String, Object> executeJoin(Map<String, Object> instance, Object input, Context context) {
        Map<String, Object> declared = declaredOrNull(instance, "join");
        if (declared == null || declared.get("joinCellId") == null) {
            throw new IllegalStateException("JOIN_INPUT_UNSATISFIED: '" + patternId(instance) + "'.");
        }
        String joinCellId = String.valueOf(declared.get("joinCellId"));
        if (declared.get("slotValues") instanceof Map<?, ?> supplied) {
            Map<String, Object> buffered = new TreeMap<>();
            for (Map.Entry<?, ?> entry : supplied.entrySet()) buffered.put(String.valueOf(entry.getKey()), entry.getValue());
            return step(context, joinCellId, new LinkedHashMap<>(buffered));
        }
        List<String> legs = new ArrayList<>();
        for (String cellId : participants(instance)) if (!cellId.equals(joinCellId)) legs.add(cellId);
        List<String> slotIds = strings(declared.get("requiredSlotIds"));
        if (slotIds.isEmpty()) {
            for (int index = 0; index < legs.size(); index++) slotIds.add(String.valueOf(index));
        }
        if ("first-admitted".equals(declared.get("policy"))) {
            if (legs.isEmpty()) return step(context, joinCellId, new LinkedHashMap<String, Object>());
            Map<String, Object> winner = step(context, legs.get(0), input);
            if (!completed(winner)) return winner;
            Map<String, Object> slot = new LinkedHashMap<>();
            slot.put(slotIds.isEmpty() ? "0" : slotIds.get(0), winner.get("value"));
            return step(context, joinCellId, slot);
        }
        List<Map<String, Object>> outcomes = context.stepMany(legs, input);
        Map<String, Object> buffer = new TreeMap<>();
        for (int index = 0; index < outcomes.size(); index++) {
            Map<String, Object> outcome = outcomes.get(index);
            if (!completed(outcome)) return outcome;
            if (index < slotIds.size()) buffer.put(slotIds.get(index), outcome.get("value"));
        }
        for (String slotId : slotIds) {
            if (!buffer.containsKey(slotId)) {
                throw new IllegalStateException("JOIN_INPUT_UNSATISFIED: '" + patternId(instance) + "'.");
            }
        }
        return step(context, joinCellId, new LinkedHashMap<>(buffer));
    }

    public static Map<String, Object> executeRecurrence(Map<String, Object> instance, Object input, Context context) {
        Map<String, Object> declared = declaredOrNull(instance, "recurrence");
        if (declared == null) {
            throw new IllegalStateException("RECURRENCE_BOUND_EXCEEDED: '" + patternId(instance) + "'.");
        }
        List<String> participants = participants(instance);
        Object declaredPolicy = declared.get("cancellationPolicy");
        String policy = declaredPolicy == null || "".equals(declaredPolicy) ? "immediate" : String.valueOf(declaredPolicy);
        List<Object> continuations = declared.get("continuationVariants") instanceof List<?> values
            ? new ArrayList<>(values) : List.of();
        Long maximum = declaredInteger(declared.get("maximumIterations"));
        Object current = input;
        long iterations = 0;
        while (true) {
            if (context.cancelled()) {
                if ("complete-current".equals(policy)) {
                    Map<String, Object> completed = stepThrough(participants, current, context);
                    return outcome(completed.get("value"), "CANCELLED", "cancelled", List.of());
                }
                return outcome(current, "CANCELLED", "cancelled", List.of());
            }
            Map<String, Object> outcome = stepThrough(participants, current, context);
            if (!completed(outcome) || sameValue(outcome.get("variant"), declared.get("stopVariant"))) return outcome;
            if (!contains(continuations, outcome.get("variant"))) return outcome;
            if (maximum == null || iterations >= maximum) {
                throw new IllegalStateException("RECURRENCE_BOUND_EXCEEDED: '" + patternId(instance) + "'.");
            }
            iterations++;
            current = outcome.get("value");
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> resolvedOr(Object input, java.util.function.Supplier<Map<String, Object>> stepped) {
        return isOutcome(input) ? (Map<String, Object>) input : stepped.get();
    }

    public static Map<String, Object> executeReturn(Map<String, Object> instance, Object input, Context context) {
        Map<String, Object> source = resolvedOr(input, () -> stepThrough(participants(instance), input, context));
        return outcome(source.get("value"), variant(source), disposition(source), routes(source));
    }

    private static Map<String, Object> firstParticipantOutcome(Map<String, Object> instance, Object input, Context context) {
        return resolvedOr(input, () -> step(context, participants(instance).get(0), input));
    }

    public static Map<String, Object> executeFailure(Map<String, Object> instance, Object input, Context context) {
        Map<String, Object> source = firstParticipantOutcome(instance, input, context);
        return outcome(source.get("value"), variant(source), "failed", routes(source));
    }

    public static Map<String, Object> executeCancellation(Map<String, Object> instance, Object input, Context context) {
        Map<String, Object> source = firstParticipantOutcome(instance, input, context);
        return outcome(source.get("value"), "CANCELLED", "cancelled", routes(source));
    }

    public static Map<String, Object> executeDecomposition(Map<String, Object> instance, Object input, Context context) {
        Map<String, Object> declared = declaredOrNull(instance, "decomposition");
        if (declared == null) {
            throw new IllegalStateException("DECOMPOSITION_BINDING_MISSING: '" + patternId(instance) + "'.");
        }
        Map<String, Object> source = resolvedOr(input, () -> stepThrough(strings(declared.get("exitCellIds")), input, context));
        return outcome(source.get("value"), variant(source), disposition(source), routes(source));
    }

    public static Map<String, Object> executeForEach(Map<String, Object> instance, Object input, Context context) {
        Map<String, Object> declared = declaredOrNull(instance, "forEach");
        if (declared == null) {
            throw new IllegalStateException("FOR_EACH_BOUND_EXCEEDED: '" + patternId(instance) + "'.");
        }
        Object declaredPath = declared.get("collectionValuePath");
        String path = declaredPath == null ? "" : String.valueOf(declaredPath);
        if (!(valueAt(input, path) instanceof List<?> collection)) {
            Map<String, Object> rejection = new LinkedHashMap<>();
            rejection.put("code", "FOR_EACH_COLLECTION_REJECTED");
            rejection.put("path", path);
            return outcome(rejection, "FAILURE", "failed", List.of());
        }
        Long maximum = declaredInteger(declared.get("maximumIterations"));
        if (maximum == null || maximum < 1 || collection.size() > maximum) {
            throw new IllegalStateException("FOR_EACH_BOUND_EXCEEDED: '" + patternId(instance) + "'.");
        }
        Object declaredBody = declared.get("bodyCellId");
        String bodyCellId = declaredBody == null ? "" : String.valueOf(declaredBody);
        List<Object> results = new ArrayList<>(collection.size());
        for (int index = 0; index < collection.size(); index++) {
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("iterationId", "fold:" + index);
            results.add(context.step(bodyCellId, collection.get(index), options).get("value"));
        }
        return outcome(results, "SUCCESS", COMPLETED, List.of());
    }

    // ------------------------------------------------------------------ codegen mode

    /** Resolves a participant cell to the emitted expression of its operation. */
    @FunctionalInterface
    public interface OperationReference {
        String reference(String cellId);
    }

    /** The emit context: the target language and the operation reference resolver. */
    public record CodegenContext(String language, OperationReference operationRef) {}

    @FunctionalInterface
    public interface Emit {
        String emit(Map<String, Object> instance, CodegenContext context);
    }

    /** One codegen-mode resolver of a declared pattern type. */
    public record CodegenResolver(String patternType, String mode, Emit emit) {
        public String apply(Map<String, Object> instance, CodegenContext context) {
            return emit.emit(instance, context);
        }
    }

    public static final CodegenResolver CODEGEN_SEQUENCE = new CodegenResolver("sequence", "codegen", ExecutionPatternResolvers::emitSequence);
    public static final CodegenResolver CODEGEN_SELECTION = new CodegenResolver("selection", "codegen", ExecutionPatternResolvers::emitSelection);
    public static final CodegenResolver CODEGEN_RECURRENCE = new CodegenResolver("recurrence", "codegen", ExecutionPatternResolvers::emitRecurrence);

    /** The codegen-mode resolvers, in catalog order. */
    public static final List<CodegenResolver> CODEGEN_EXECUTION_PATTERN_RESOLVERS =
        List.of(CODEGEN_SEQUENCE, CODEGEN_SELECTION, CODEGEN_RECURRENCE);

    /**
     * The emitted members are two static methods: {@code patternOutcome} and
     * {@code runPattern(Object input, Map<String, Function<Object, Map<String, Object>>> operations,
     * BooleanSupplier cancelled)}. They reference {@code java.util.*} and
     * {@code java.util.function.*} by their simple names.
     */
    private static List<String> header() {
        List<String> lines = new ArrayList<>(outcomeLines());
        lines.add("public static Map<String, Object> runPattern(");
        lines.add("    Object input,");
        lines.add("    Map<String, Function<Object, Map<String, Object>>> operations,");
        lines.add("    BooleanSupplier cancelled) {");
        return lines;
    }

    private static List<String> outcomeLines() {
        return List.of(
            "static Map<String, Object> patternOutcome(Object value, String variant, String disposition, List<String> routes) {",
            "    Map<String, Object> outcome = new LinkedHashMap<>();",
            "    outcome.put(\"value\", value);",
            "    outcome.put(\"disposition\", disposition);",
            "    outcome.put(\"routes\", new ArrayList<>(routes));",
            "    if (variant != null) outcome.put(\"variant\", variant);",
            "    return outcome;",
            "}",
            "static String patternText(Object value) {",
            "    return value == null ? null : String.valueOf(value);",
            "}");
    }

    private static String emitSequence(Map<String, Object> instance, CodegenContext context) {
        List<String> lines = header();
        lines.add("    Object current = input;");
        lines.add("    Map<String, Object> outcome = patternOutcome(input, null, \"completed\", List.of());");
        for (String cellId : participants(instance)) {
            lines.add("    outcome = " + reference(context, cellId) + ".apply(current);");
            lines.add("    if (!\"completed\".equals(outcome.get(\"disposition\"))) return outcome;");
            lines.add("    current = outcome.get(\"value\");");
        }
        lines.add("    return outcome;");
        lines.add("}");
        return String.join("\n", lines);
    }

    private static String emitSelection(Map<String, Object> instance, CodegenContext context) {
        List<String> participants = participants(instance);
        if (participants.isEmpty()) {
            throw new IllegalStateException("SELECTION_BRANCH_UNMATCHED: '" + patternId(instance) + "'.");
        }
        List<Map<String, Object>> decisions = decisions(instance);
        List<String> lines = header();
        lines.add("    Map<String, Object> routed = " + reference(context, participants.get(0)) + ".apply(input);");
        lines.add("    if (!\"completed\".equals(routed.get(\"disposition\"))) return routed;");
        lines.add("    Map<String, Object> branch;");
        lines.add("    String branchField;");
        lines.add("    Object routedVariant = routed.get(\"variant\");");
        Set<String> claimed = new HashSet<>();
        boolean first = true;
        for (Map<String, Object> decision : decisions) {
            if (!(decision.get("values") instanceof List<?> values)) continue;
            for (Object value : values) {
                if (!(value instanceof String text) || !claimed.add(text)) continue;
                lines.add("    " + (first ? "if" : "} else if") + " (" + literal(text) + ".equals(routedVariant)) {");
                lines.addAll(branchLines(participants, decision, context, "        "));
                first = false;
            }
        }
        Map<String, Object> defaultDecision = defaultDecision(instance, decisions);
        String indent = first ? "    " : "        ";
        if (!first) lines.add("    } else {");
        if (defaultDecision == null) {
            lines.add(indent + "throw new IllegalStateException("
                + literal("SELECTION_BRANCH_UNMATCHED: '" + patternId(instance) + "'.") + ");");
        } else {
            lines.addAll(branchLines(participants, defaultDecision, context, indent));
        }
        if (!first) lines.add("    }");
        lines.add("    List<String> routes = new ArrayList<>();");
        lines.add("    routes.add(branchField);");
        lines.add("    if (branch.get(\"routes\") instanceof List<?> branchRoutes) for (Object route : branchRoutes) routes.add(String.valueOf(route));");
        lines.add("    Object branchDisposition = branch.get(\"disposition\");");
        lines.add("    return patternOutcome(branch.get(\"value\"), patternText(branch.get(\"variant\")),");
        lines.add("        branchDisposition == null || \"\".equals(branchDisposition) ? \"completed\" : String.valueOf(branchDisposition), routes);");
        lines.add("}");
        return String.join("\n", lines);
    }

    private static String emitRecurrence(Map<String, Object> instance, CodegenContext context) {
        Map<String, Object> recurrence = declaredOrNull(instance, "recurrence");
        String patternId = patternId(instance);
        Long maximum = recurrence == null ? null : declaredInteger(recurrence.get("maximumIterations"));
        Object policy = recurrence == null ? null : recurrence.get("cancellationPolicy");
        if (recurrence == null
            || !(recurrence.get("continuationVariants") instanceof List<?> continuations)
            || continuations.isEmpty()
            || !(recurrence.get("stopVariant") instanceof String stopVariant)
            || maximum == null
            || maximum < 1
            || !List.of("immediate", "route-cancelled", "complete-current").contains(policy)) {
            throw new IllegalStateException("RECURRENCE_BOUND_EXCEEDED: '" + patternId + "'.");
        }
        List<String> operations = new ArrayList<>();
        for (String cellId : participants(instance)) operations.add(reference(context, cellId));
        List<String> continuationLiterals = new ArrayList<>();
        for (Object continuation : new LinkedHashSet<>(continuations)) continuationLiterals.add(literal(String.valueOf(continuation)));
        List<String> lines = header();
        lines.add("    List<Function<Object, Map<String, Object>>> participantOperations = List.of(" + String.join(", ", operations) + ");");
        lines.add("    Function<Object, Map<String, Object>> stepThrough = start -> {");
        lines.add("        Object value = start;");
        lines.add("        Map<String, Object> result = patternOutcome(start, null, \"completed\", List.of());");
        lines.add("        for (Function<Object, Map<String, Object>> operation : participantOperations) {");
        lines.add("            result = operation.apply(value);");
        lines.add("            if (!\"completed\".equals(result.get(\"disposition\"))) return result;");
        lines.add("            value = result.get(\"value\");");
        lines.add("        }");
        lines.add("        return result;");
        lines.add("    };");
        lines.add("    Set<String> continuations = Set.of(" + String.join(", ", continuationLiterals) + ");");
        lines.add("    String stopVariant = " + literal(stopVariant) + ";");
        lines.add("    long maximumIterations = " + maximum + "L;");
        lines.add("    String cancellationPolicy = " + literal(String.valueOf(policy)) + ";");
        lines.add("    Object current = input;");
        lines.add("    long iterations = 0;");
        lines.add("    while (true) {");
        lines.add("        if (cancelled != null && cancelled.getAsBoolean()) {");
        lines.add("            if (\"complete-current\".equals(cancellationPolicy)) {");
        lines.add("                Map<String, Object> completed = stepThrough.apply(current);");
        lines.add("                return patternOutcome(completed.get(\"value\"), \"CANCELLED\", \"cancelled\", List.of());");
        lines.add("            }");
        lines.add("            return patternOutcome(current, \"CANCELLED\", \"cancelled\", List.of());");
        lines.add("        }");
        lines.add("        Map<String, Object> outcome = stepThrough.apply(current);");
        lines.add("        if (!\"completed\".equals(outcome.get(\"disposition\")) || stopVariant.equals(outcome.get(\"variant\"))) return outcome;");
        lines.add("        if (!(outcome.get(\"variant\") instanceof String variant) || !continuations.contains(variant)) return outcome;");
        lines.add("        if (iterations >= maximumIterations)");
        lines.add("            throw new IllegalStateException(" + literal("RECURRENCE_BOUND_EXCEEDED: '" + patternId + "'.") + ");");
        lines.add("        iterations++;");
        lines.add("        current = outcome.get(\"value\");");
        lines.add("    }");
        lines.add("}");
        return String.join("\n", lines);
    }

    private static List<String> branchLines(
        List<String> participants, Map<String, Object> decision, CodegenContext context, String indent) {
        Object field = decision.get("field");
        String text = String.valueOf(field);
        List<String> lines = new ArrayList<>();
        lines.add(indent + "branchField = " + literal(text) + ";");
        if (field != null && participants.contains(text)) {
            lines.add(indent + "branch = " + reference(context, text) + ".apply(routed.get(\"value\"));");
        } else {
            lines.add(indent + "branch = routed;");
        }
        return lines;
    }

    private static Map<String, Object> defaultDecision(Map<String, Object> instance, List<Map<String, Object>> decisions) {
        for (Map<String, Object> decision : decisions) {
            if (Boolean.TRUE.equals(decision.get("default"))) return decision;
        }
        if (declared(instance, "selection").get("defaultDecisionId") instanceof String decisionId) {
            for (Map<String, Object> decision : decisions) {
                if (decisionId.equals(decision.get("field"))) return decision;
            }
        }
        return null;
    }

    private static String reference(CodegenContext context, String cellId) {
        OperationReference resolver = context == null ? null : context.operationRef();
        if (resolver == null) throw new IllegalStateException("CODEGEN_OPERATION_REFERENCE_MISSING");
        String reference = resolver.reference(cellId);
        if (reference == null || reference.isEmpty()) {
            throw new IllegalStateException("CODEGEN_OPERATION_REFERENCE_MISSING: '" + cellId + "'.");
        }
        return reference;
    }

    /** A Java string literal of the value. */
    public static String literal(String value) {
        StringBuilder builder = new StringBuilder(value.length() + 2);
        builder.append('"');
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"' -> builder.append("\\\"");
                case '\\' -> builder.append("\\\\");
                case '\n' -> builder.append("\\n");
                case '\r' -> builder.append("\\r");
                case '\t' -> builder.append("\\t");
                default -> {
                    if (character < ' ') builder.append(String.format("\\u%04x", (int) character));
                    else builder.append(character);
                }
            }
        }
        builder.append('"');
        return builder.toString();
    }
}
