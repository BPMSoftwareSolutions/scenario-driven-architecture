package scenario.kernel.execution;

import java.time.Instant;

/** Runtime testimony for one canonical execution-vector step. */
public record ExecutionStepObservation(
    String executionId,
    String rootExecutionId,
    String parentExecutionId,
    String scenarioId,
    String stepId,
    int sequence,
    ExecutionObservationStatus status,
    Instant observedAt
) {
    public static final String OBSERVATION_TYPE = "scenario-execution-observation.v1";
}
