package scenario.kernel.execution;

public enum ExecutionObservationStatus {
    OBSERVED("observed"),
    ADMISSION_REJECTED("admission-rejected"),
    EXECUTION_FAILED("execution-failed");

    private final String wireValue;

    ExecutionObservationStatus(String wireValue) {
        this.wireValue = wireValue;
    }

    public String wireValue() {
        return wireValue;
    }
}
