package scenario.kernel.execution;

public record ExecuteOptions(
    String executionId,
    String rootExecutionId,
    Object input,
    String parentExecutionId
) {
    public ExecuteOptions(String executionId, String rootExecutionId, Object input) {
        this(executionId, rootExecutionId, input, null);
    }
}
