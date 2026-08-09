package scenario.kernel.execution;

import java.util.concurrent.CompletionStage;
import scenario.kernel.generated.ContractReference;

/** Embodies both canonical contract-admission steps. */
@FunctionalInterface
public interface ContractValidator {
    CompletionStage<Object> admit(ContractReference contract, Object value);
}
