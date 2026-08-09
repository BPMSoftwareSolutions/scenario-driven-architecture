package scenario.kernel.kernel;

import scenario.kernel.generated.Disposition;
import scenario.kernel.generated.Scenario;

/** Canonical disposition resolution driven only by scenario.outcome.terminal. */
public final class DispositionResolver implements scenario.kernel.execution.DispositionResolver {
    @Override
    public Disposition resolve(Scenario scenario, Object admittedOutcome) {
        return Boolean.TRUE.equals(scenario.outcome().terminal())
            ? Disposition.TERMINATED
            : Disposition.COMPLETED;
    }
}
