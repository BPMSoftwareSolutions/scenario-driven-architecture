package scenario.kernel.kernel;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CompletionStage;
import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import scenario.kernel.execution.ContractAdmissionException;
import scenario.kernel.execution.ContractValidator;
import scenario.kernel.execution.ExecuteOptions;
import scenario.kernel.execution.ExecutionAuthority;
import scenario.kernel.execution.ExecutionAuthorityResolver;
import scenario.kernel.execution.ExecutionObserver;
import scenario.kernel.execution.SemanticExecutor;
import scenario.kernel.generated.ContractReference;
import scenario.kernel.generated.Scenario;
import scenario.kernel.generated.ScenarioEvent;
import scenario.kernel.generated.ScenarioExecution;
import scenario.kernel.generated.ScenarioInput;
import scenario.kernel.generated.ScenarioOutcome;
import scenario.kernel.generatedexecution.ScenarioKernelExecution;

/**
 * The scenario kernel at a JSON boundary.
 *
 * <p>{@link #execute} runs the canonical execution vector over a scenario
 * declared as JSON and answers the ScenarioExecution as JSON;
 * {@link #executeGenerated} does the same through the projected kernel. The
 * three adapter-variable ports are functions over JSON values, so any host (or a
 * declared stub) can serve them:
 * <ul>
 * <li>admit(contract, value) answers the admitted value. A refusal whose leading
 * code is CONTRACT_ADMISSION_REJECTED is the contract's rejection; any other
 * refusal is not an admission outcome and propagates.</li>
 * <li>resolve(event) answers the execution authority: an object whose
 * executionAuthorityId names it. The executor receives exactly that answer.</li>
 * <li>execute(authority, admittedInput) answers the candidate outcome.</li>
 * </ul>
 * A contract reference crosses as {contractId, schemaId?, version?, digest?} and
 * an event as {eventId, executionAuthorityId, executionAuthorityVersion?,
 * executionAuthorityDigest?}: the members the scenario declares, nothing else.
 */
public final class ScenarioExecutionEntry {
    public static final String ADMISSION_REJECTED = "CONTRACT_ADMISSION_REJECTED";
    private static final Pattern LEADING_CODE = Pattern.compile("^[A-Z][A-Z0-9_]*");

    private ScenarioExecutionEntry() {}

    public static Map<String, Object> execute(
        Map<String, Object> scenario,
        Map<String, Object> options,
        BiFunction<Object, Object, Object> admit,
        Function<Object, Object> resolve,
        BiFunction<Object, Object, Object> execute,
        Consumer<Object> observe,
        java.time.Clock clock
    ) {
        Ports ports = new Ports(admit, resolve, execute, observe);
        return settled(new ScenarioKernel(ports, ports, ports, new DispositionResolver(), ports, clock)
            .execute(scenario(scenario), options(options)));
    }

    public static Map<String, Object> executeGenerated(
        Map<String, Object> scenario,
        Map<String, Object> options,
        BiFunction<Object, Object, Object> admit,
        Function<Object, Object> resolve,
        BiFunction<Object, Object, Object> execute,
        Consumer<Object> observe,
        java.time.Clock clock
    ) {
        Ports ports = new Ports(admit, resolve, execute, observe);
        return settled(new ScenarioKernelExecution(ports, ports, ports, new DispositionResolver(), ports, clock)
            .execute(scenario(scenario), options(options)));
    }

    private static Map<String, Object> settled(CompletableFuture<ScenarioExecution> execution) {
        try {
            return executionJson(execution.join());
        } catch (CompletionException error) {
            if (error.getCause() instanceof RuntimeException cause) throw cause;
            if (error.getCause() instanceof Error cause) throw cause;
            throw error;
        }
    }

    private static ExecuteOptions options(Map<String, Object> options) {
        return new ExecuteOptions(text(options.get("executionId")), text(options.get("rootExecutionId")),
            options.get("input"), (String) options.get("parentExecutionId"));
    }

    private static String text(Object value) {
        if (value instanceof String text) return text;
        throw new IllegalStateException("SCENARIO_EXECUTION_OPTION_MISSING");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        if (value instanceof Map<?, ?> map) return (Map<String, Object>) map;
        throw new IllegalStateException("SCENARIO_NOT_DECLARED");
    }

    private static Scenario scenario(Map<String, Object> declared) {
        Map<String, Object> input = object(declared.get("input"));
        Map<String, Object> event = object(declared.get("event"));
        Map<String, Object> outcome = object(declared.get("outcome"));
        return new Scenario(
            text(declared.get("scenarioId")),
            new ScenarioInput(text(input.get("inputId")), contract(object(input.get("contract"))), (String) input.get("semanticType")),
            new ScenarioEvent(text(event.get("eventId")), text(event.get("executionAuthorityId")),
                (String) event.get("executionAuthorityVersion"), (String) event.get("executionAuthorityDigest")),
            new ScenarioOutcome(text(outcome.get("outcomeId")), contract(object(outcome.get("contract"))), null,
                (String) outcome.get("semanticType"), (Boolean) outcome.get("terminal")),
            (String) declared.get("name"),
            (String) declared.get("description"),
            null);
    }

    private static ContractReference contract(Map<String, Object> declared) {
        return new ContractReference(text(declared.get("contractId")), (String) declared.get("schemaId"),
            (String) declared.get("version"), (String) declared.get("digest"));
    }

    private static Map<String, Object> present(Object... members) {
        Map<String, Object> present = new LinkedHashMap<>();
        for (int index = 0; index < members.length; index += 2) {
            if (members[index + 1] != null) present.put((String) members[index], members[index + 1]);
        }
        return present;
    }

    private static Map<String, Object> contractJson(ContractReference contract) {
        return present("contractId", contract.contractId(), "schemaId", contract.schemaId(),
            "version", contract.version(), "digest", contract.digest());
    }

    private static Map<String, Object> eventJson(ScenarioEvent event) {
        return present("eventId", event.eventId(), "executionAuthorityId", event.executionAuthorityId(),
            "executionAuthorityVersion", event.executionAuthorityVersion(),
            "executionAuthorityDigest", event.executionAuthorityDigest());
    }

    private static Map<String, Object> executionJson(ScenarioExecution execution) {
        Map<String, Object> json = new LinkedHashMap<>();
        json.put("executionId", execution.executionId());
        json.put("scenarioId", execution.scenarioId());
        json.put("rootExecutionId", execution.rootExecutionId());
        json.put("parentExecutionId", execution.parentExecutionId());
        json.put("input", execution.input());
        json.put("event", eventJson(execution.event()));
        json.put("outcome", execution.outcome());
        json.put("disposition", execution.disposition() == null ? null : execution.disposition().wireValue());
        return json;
    }

    private static boolean isRejection(RuntimeException error) {
        String code = null;
        try {
            if (error.getClass().getMethod("code").invoke(error) instanceof String declared) code = declared;
        } catch (ReflectiveOperationException absent) {
            code = null;
        }
        if (code == null || code.isEmpty()) {
            Matcher leading = LEADING_CODE.matcher(String.valueOf(error.getMessage()));
            code = leading.find() ? leading.group() : "";
        }
        return ADMISSION_REJECTED.equals(code);
    }

    /** The kernel's ports over the JSON functions. */
    private record Ports(
        BiFunction<Object, Object, Object> admit,
        Function<Object, Object> resolve,
        BiFunction<Object, Object, Object> execute,
        Consumer<Object> observe
    ) implements ContractValidator, ExecutionAuthorityResolver, SemanticExecutor, ExecutionObserver {
        @Override
        public CompletionStage<Object> admit(ContractReference contract, Object value) {
            try {
                return CompletableFuture.completedFuture(admit.apply(contractJson(contract), value));
            } catch (RuntimeException error) {
                return CompletableFuture.failedFuture(isRejection(error) ? new ContractAdmissionException(error.getMessage(), error) : error);
            }
        }

        @Override
        public CompletionStage<ExecutionAuthority> resolve(ScenarioEvent scenarioEvent) {
            try {
                Object authority = resolve.apply(eventJson(scenarioEvent));
                Object identity = authority instanceof Map<?, ?> map ? map.get("executionAuthorityId") : null;
                return CompletableFuture.completedFuture(new ExecutionAuthority(String.valueOf(identity), authority));
            } catch (RuntimeException error) {
                return CompletableFuture.failedFuture(error);
            }
        }

        @Override
        public CompletionStage<Object> execute(ExecutionAuthority authority, Object admittedInput) {
            try {
                return CompletableFuture.completedFuture(execute.apply(authority.handler(), admittedInput));
            } catch (RuntimeException error) {
                return CompletableFuture.failedFuture(error);
            }
        }

        @Override
        public void observe(scenario.kernel.execution.ExecutionStepObservation observation) {
            if (observe == null) return;
            Map<String, Object> json = new LinkedHashMap<>();
            json.put("observationType", scenario.kernel.execution.ExecutionStepObservation.OBSERVATION_TYPE);
            json.put("executionId", observation.executionId());
            json.put("rootExecutionId", observation.rootExecutionId());
            json.put("parentExecutionId", observation.parentExecutionId());
            json.put("scenarioId", observation.scenarioId());
            json.put("stepId", observation.stepId());
            json.put("sequence", observation.sequence());
            json.put("status", observation.status().wireValue());
            json.put("observedAt", scenario.kernel.kernel.bootstrap.KernelObservation.timestamp(observation.observedAt()));
            observe.accept(json);
        }
    }
}
