package scenario.kernel.platform;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.function.Function;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.JsonSchemaContractValidator;
import scenario.kernel.execution.ExecuteOptions;
import scenario.kernel.execution.ExecutionAuthority;
import scenario.kernel.execution.ExecutionAuthorityResolver;
import scenario.kernel.execution.ExecutionObserver;
import scenario.kernel.execution.ExecutionStepObservation;
import scenario.kernel.execution.SemanticExecutor;
import scenario.kernel.generated.Scenario;
import scenario.kernel.generated.ScenarioEvent;
import scenario.kernel.generated.ScenarioExecution;
import scenario.kernel.kernel.DispositionResolver;
import scenario.kernel.kernel.ScenarioKernel;

/**
 * The admitted, generic physical-mechanics supplier for zero-code Java
 * consumers. All decisions are parameterized by canonical authority data.
 */
public final class AdmittedConsumerPlatform implements
    ExecutionAuthorityResolver,
    SemanticExecutor,
    ExecutionObserver {
    private final Map<String, Map<String, Object>> schemas;
    private final Map<String, ExecutionAuthority> authorities;
    private final List<ExecutionStepObservation> observations = new ArrayList<>();

    public AdmittedConsumerPlatform(
        Map<String, Map<String, Object>> schemas,
        Map<String, ExecutionAuthority> authorities
    ) {
        this.schemas = Map.copyOf(schemas);
        this.authorities = Map.copyOf(authorities);
    }

    public Object readDocument(Path path) throws IOException {
        return JsonDocuments.read(path);
    }

    public String canonicalize(Object value) {
        return JsonDocuments.canonicalize(value);
    }

    public Object admitSchema(Map<String, Object> schema, Object value) {
        return new JsonSchemaContractValidator(Map.of("inline", schema)).admitSchema(schema, value);
    }

    @Override
    public CompletionStage<ExecutionAuthority> resolve(ScenarioEvent event) {
        ExecutionAuthority authority = authorities.get(event.executionAuthorityId());
        return authority == null
            ? CompletableFuture.failedFuture(new IllegalStateException(
                "MISSING_EXECUTION_AUTHORITY: '" + event.executionAuthorityId() + "'"))
            : CompletableFuture.completedFuture(authority);
    }

    @Override
    @SuppressWarnings("unchecked")
    public CompletionStage<Object> execute(ExecutionAuthority authority, Object admittedInput) {
        Object handler = authority.handler();
        if (!(handler instanceof Function<?, ?> function)) {
            return CompletableFuture.failedFuture(new IllegalStateException(
                "MISSING_SDA_PLATFORM_CAPABILITY: authority handler is not invocable"));
        }
        try {
            Object result = ((Function<Object, Object>) function).apply(admittedInput);
            if (result instanceof CompletionStage<?> stage) return (CompletionStage<Object>) stage;
            return CompletableFuture.completedFuture(result);
        } catch (Throwable error) {
            return CompletableFuture.failedFuture(error);
        }
    }

    @Override
    public synchronized void observe(ExecutionStepObservation observation) {
        observations.add(observation);
    }

    public synchronized List<ExecutionStepObservation> observations() {
        return List.copyOf(observations);
    }

    public CompletableFuture<ScenarioExecution> invokeScenario(
        Scenario scenario,
        Object input,
        String executionId
    ) {
        ScenarioKernel kernel = new ScenarioKernel(
            new JsonSchemaContractValidator(schemas),
            this,
            this,
            new DispositionResolver(),
            this
        );
        return kernel.execute(scenario, new ExecuteOptions(executionId, executionId, input));
    }

    public Object projectTransition(Map<String, Object> bindingAuthority, Object outcome) {
        if (!bindingAuthority.containsKey("output")) {
            throw new IllegalStateException(
                "MISSING_SDA_PLATFORM_CAPABILITY: transition binding has no output authority");
        }
        return bindingAuthority.get("output");
    }

    public String deliverInterface(String encodedInput, Function<Object, Object> invocation) {
        return canonicalize(invocation.apply(JsonDocuments.parse(encodedInput)));
    }

    public CompletionStage<String> deliverScenarioInterface(
        String encodedInput,
        Scenario scenario,
        String executionId
    ) {
        Object input = JsonDocuments.parse(encodedInput);
        return invokeScenario(scenario, input, executionId).thenApply(execution -> canonicalize(Map.of(
            "disposition", execution.disposition().wireValue(),
            "outcome", execution.outcome()
        )));
    }

    public Object projectRuntime(Object runtimeAuthority) {
        return runtimeAuthority;
    }

    public void deliverArtifact(Object result, Appendable destination) {
        try {
            destination.append(canonicalize(result)).append('\n');
        } catch (IOException error) {
            throw new IllegalStateException("Artifact delivery failed.", error);
        }
    }
}
