package scenario.kernel.execution;

import scenario.kernel.generated.Disposition;
import scenario.kernel.generated.Scenario;

/** Resolves the successful canonical disposition from governed scenario data. */
@FunctionalInterface
public interface DispositionResolver {
    Disposition resolve(Scenario scenario, Object admittedOutcome);
}
