package scenario.kernel.execution;

import java.util.concurrent.CompletionStage;

/** Executes a resolved authority against admitted input. */
@FunctionalInterface
public interface SemanticExecutor {
    CompletionStage<Object> execute(ExecutionAuthority authority, Object admittedInput);
}
