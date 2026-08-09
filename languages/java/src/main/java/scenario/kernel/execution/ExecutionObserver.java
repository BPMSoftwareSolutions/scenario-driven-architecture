package scenario.kernel.execution;

/** Receives mandatory kernel execution testimony. */
@FunctionalInterface
public interface ExecutionObserver {
    void observe(ExecutionStepObservation observation);
}
