package scenario.kernel.kernel;

import java.time.Instant;
import java.util.Objects;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiConsumer;
import java.util.function.Supplier;
import scenario.kernel.execution.ContractAdmissionException;
import scenario.kernel.execution.ContractValidator;
import scenario.kernel.execution.DispositionResolver;
import scenario.kernel.execution.ExecuteOptions;
import scenario.kernel.execution.ExecutionAuthority;
import scenario.kernel.execution.ExecutionAuthorityResolver;
import scenario.kernel.execution.ExecutionObservationStatus;
import scenario.kernel.execution.ExecutionObserver;
import scenario.kernel.execution.ExecutionStepObservation;
import scenario.kernel.execution.SemanticExecutor;
import scenario.kernel.generated.Disposition;
import scenario.kernel.generated.Scenario;
import scenario.kernel.generated.ScenarioExecution;

/**
 * The canonical execution vector, mechanically:
 * admit-input -> resolve-event-authority -> execute-event-authority ->
 * admit-outcome -> resolve-disposition.
 *
 * Java cancellation remains physical runtime control: cancelling the returned
 * CompletableFuture cancels the active port stage, and CancellationException
 * or InterruptedException is propagated rather than converted into a semantic
 * failed/rejected disposition.
 */
public final class ScenarioKernel {
    private final ContractValidator contracts;
    private final ExecutionAuthorityResolver authorityResolver;
    private final SemanticExecutor executor;
    private final DispositionResolver dispositions;
    private final ExecutionObserver observer;
    private final java.time.Clock clock;

    public ScenarioKernel(
        ContractValidator contracts,
        ExecutionAuthorityResolver authorityResolver,
        SemanticExecutor executor,
        DispositionResolver dispositions,
        ExecutionObserver observer
    ) {
        this(contracts, authorityResolver, executor, dispositions, observer, null);
    }

    /** The kernel reading the host's clock for every observedAt; null reads the process's own wall clock (KV-006 debt). */
    public ScenarioKernel(
        ContractValidator contracts,
        ExecutionAuthorityResolver authorityResolver,
        SemanticExecutor executor,
        DispositionResolver dispositions,
        ExecutionObserver observer,
        java.time.Clock clock
    ) {
        this.contracts = Objects.requireNonNull(contracts);
        this.authorityResolver = Objects.requireNonNull(authorityResolver);
        this.executor = Objects.requireNonNull(executor);
        this.dispositions = Objects.requireNonNull(dispositions);
        this.observer = Objects.requireNonNull(observer);
        this.clock = clock == null ? java.time.Clock.systemUTC() : clock;
    }

    public CompletableFuture<ScenarioExecution> execute(Scenario scenario, ExecuteOptions options) {
        Objects.requireNonNull(scenario);
        Objects.requireNonNull(options);
        ExecutionFuture result = new ExecutionFuture();
        admitInput(scenario, options, result);
        return result;
    }

    private void admitInput(Scenario scenario, ExecuteOptions options, ExecutionFuture result) {
        attach(result, () -> contracts.admit(scenario.input().contract(), options.input()), (admittedInput, error) -> {
            Throwable cause = unwrap(error);
            if (cause instanceof ContractAdmissionException) {
                observe(scenario, options, "admit-input", 0, ExecutionObservationStatus.ADMISSION_REJECTED);
                result.complete(execution(scenario, options, options.input(), null, Disposition.REJECTED));
                return;
            }
            if (cause != null) {
                completeExceptionally(result, cause);
                return;
            }
            observe(scenario, options, "admit-input", 0, ExecutionObservationStatus.OBSERVED);
            resolveAuthority(scenario, options, result, admittedInput);
        });
    }

    private void resolveAuthority(
        Scenario scenario,
        ExecuteOptions options,
        ExecutionFuture result,
        Object admittedInput
    ) {
        attach(result, () -> authorityResolver.resolve(scenario.event()), (authority, error) -> {
            Throwable cause = unwrap(error);
            if (cause != null) {
                completeExceptionally(result, cause);
                return;
            }
            observe(scenario, options, "resolve-event-authority", 1, ExecutionObservationStatus.OBSERVED);
            executeAuthority(scenario, options, result, admittedInput, authority);
        });
    }

    private void executeAuthority(
        Scenario scenario,
        ExecuteOptions options,
        ExecutionFuture result,
        Object admittedInput,
        ExecutionAuthority authority
    ) {
        attach(result, () -> executor.execute(authority, admittedInput), (candidateOutcome, error) -> {
            Throwable cause = unwrap(error);
            if (cause != null) {
                if (isCancellation(cause)) {
                    completeExceptionally(result, cause);
                    return;
                }
                if (cause instanceof Error || !(cause instanceof Exception)) {
                    completeExceptionally(result, cause);
                    return;
                }
                observe(scenario, options, "execute-event-authority", 2, ExecutionObservationStatus.EXECUTION_FAILED);
                result.complete(execution(scenario, options, admittedInput, null, Disposition.FAILED));
                return;
            }
            observe(scenario, options, "execute-event-authority", 2, ExecutionObservationStatus.OBSERVED);
            admitOutcome(scenario, options, result, admittedInput, candidateOutcome);
        });
    }

    private void admitOutcome(
        Scenario scenario,
        ExecuteOptions options,
        ExecutionFuture result,
        Object admittedInput,
        Object candidateOutcome
    ) {
        attach(result, () -> contracts.admit(scenario.outcome().contract(), candidateOutcome), (admittedOutcome, error) -> {
            Throwable cause = unwrap(error);
            if (cause instanceof ContractAdmissionException) {
                observe(scenario, options, "admit-outcome", 3, ExecutionObservationStatus.ADMISSION_REJECTED);
                result.complete(execution(scenario, options, admittedInput, candidateOutcome, Disposition.REJECTED));
                return;
            }
            if (cause != null) {
                completeExceptionally(result, cause);
                return;
            }
            observe(scenario, options, "admit-outcome", 3, ExecutionObservationStatus.OBSERVED);
            Disposition disposition = dispositions.resolve(scenario, admittedOutcome);
            observe(scenario, options, "resolve-disposition", 4, ExecutionObservationStatus.OBSERVED);
            result.complete(execution(scenario, options, admittedInput, admittedOutcome, disposition));
        });
    }

    private ScenarioExecution execution(
        Scenario scenario,
        ExecuteOptions options,
        Object input,
        Object outcome,
        Disposition disposition
    ) {
        return new ScenarioExecution(
            options.executionId(),
            scenario.scenarioId(),
            options.rootExecutionId(),
            input,
            scenario.event(),
            options.parentExecutionId(),
            outcome,
            disposition
        );
    }

    private void observe(
        Scenario scenario,
        ExecuteOptions options,
        String stepId,
        int sequence,
        ExecutionObservationStatus status
    ) {
        observer.observe(new ExecutionStepObservation(
            options.executionId(),
            options.rootExecutionId(),
            options.parentExecutionId(),
            scenario.scenarioId(),
            stepId,
            sequence,
            status,
            clock.instant()
        ));
    }

    private <T> void attach(
        ExecutionFuture result,
        Supplier<CompletionStage<T>> supplier,
        BiConsumer<T, Throwable> completion
    ) {
        if (result.isDone()) return;
        try {
            CompletionStage<T> stage = Objects.requireNonNull(supplier.get(), "execution port returned null stage");
            CompletableFuture<T> future = stage.toCompletableFuture();
            result.track(future);
            future.whenComplete((value, error) -> {
                if (result.isDone()) return;
                try {
                    completion.accept(value, error);
                } catch (Throwable callbackFailure) {
                    completeExceptionally(result, callbackFailure);
                }
            });
        } catch (Throwable invocationFailure) {
            try {
                completion.accept(null, invocationFailure);
            } catch (Throwable callbackFailure) {
                completeExceptionally(result, callbackFailure);
            }
        }
    }

    private static Throwable unwrap(Throwable error) {
        Throwable current = error;
        while ((current instanceof CompletionException || current instanceof ExecutionException)
            && current.getCause() != null) {
            current = current.getCause();
        }
        return current;
    }

    private static boolean isCancellation(Throwable error) {
        return error instanceof CancellationException || error instanceof InterruptedException;
    }

    private static void completeExceptionally(ExecutionFuture result, Throwable error) {
        Throwable cause = unwrap(error);
        if (cause instanceof InterruptedException) Thread.currentThread().interrupt();
        result.completeExceptionally(cause);
    }

    private static final class ExecutionFuture extends CompletableFuture<ScenarioExecution> {
        private final AtomicReference<CompletableFuture<?>> active = new AtomicReference<>();

        void track(CompletableFuture<?> stage) {
            active.set(stage);
            if (isCancelled()) stage.cancel(true);
        }

        @Override
        public boolean cancel(boolean mayInterruptIfRunning) {
            boolean cancelled = super.cancel(mayInterruptIfRunning);
            CompletableFuture<?> stage = active.get();
            if (stage != null) stage.cancel(mayInterruptIfRunning);
            return cancelled;
        }
    }
}
