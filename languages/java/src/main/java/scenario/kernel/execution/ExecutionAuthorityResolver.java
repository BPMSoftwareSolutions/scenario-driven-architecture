package scenario.kernel.execution;

import java.util.concurrent.CompletionStage;
import scenario.kernel.generated.ScenarioEvent;

/** Resolves the authority named by canonical scenario event data. */
@FunctionalInterface
public interface ExecutionAuthorityResolver {
    CompletionStage<ExecutionAuthority> resolve(ScenarioEvent scenarioEvent);
}
