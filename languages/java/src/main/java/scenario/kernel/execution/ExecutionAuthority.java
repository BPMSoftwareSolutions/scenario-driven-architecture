package scenario.kernel.execution;

/** Resolved event authority; the handler remains opaque to the kernel. */
public record ExecutionAuthority(String executionAuthorityId, Object handler) {}
