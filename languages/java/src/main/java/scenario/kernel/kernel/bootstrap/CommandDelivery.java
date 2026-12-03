package scenario.kernel.kernel.bootstrap;

import java.nio.file.Path;
import java.util.Map;
import java.util.function.Consumer;

/**
 * The seam between the kernel entry (the one-shot carrier and the resident
 * loop) and the command carrier that executes one envelope. Python draws the
 * same line between {@code entry.py} and {@code command_carrier.py}
 * ({@code read_command_operations}, {@code read_cli_invocation_contract},
 * {@code execute_database_command}).
 *
 * <p>One delivery owns one {@link DeclaredReadPort.DeclaredReads}: every
 * declared read of that envelope, its vocabulary and contract reads included,
 * goes through the provider the host binds to the declared-read port (ADR-0020,
 * rule D17: the Java kernel has no built-in reads and no session).
 */
public interface CommandDelivery {
    /** The declared operation vocabulary, read under the delivery's reads. */
    Map<String, Object> readCommandOperations(DeclaredReadPort.DeclaredReads reads) throws Exception;

    /** The declared CLI invocation contract, read under the delivery's reads. */
    Map<String, Object> readCliInvocationContract(DeclaredReadPort.DeclaredReads reads) throws Exception;

    /** Executes one admitted envelope and returns its result document. */
    Map<String, Object> execute(Map<String, Object> envelope, Request request) throws Exception;

    /**
     * What one envelope runs with.
     *
     * @param sdaRoot the kernel root the registry and SDA modules resolve against
     * @param reads the delivery's declared reads
     * @param commandOperations the vocabulary already read for this delivery, or null to read it
     * @param cliInvocationContract the contract already read for this delivery, or null to read it
     * @param onObservation the delivery's observation sink (already redacted and filtered), or null
     * @param outputContext the declared output context, or null
     * @param rootExecutionId the root a nested child's delivery runs under, or null to mint its own
     * @param clock the host's clock every observed instant is read from, or null to read the process's own wall clock (KV-006 debt)
     */
    record Request(
        Path sdaRoot,
        DeclaredReadPort.DeclaredReads reads,
        Map<String, Object> commandOperations,
        Map<String, Object> cliInvocationContract,
        Consumer<Map<String, Object>> onObservation,
        Map<String, Object> outputContext,
        String rootExecutionId,
        java.time.Clock clock) {

        /** A delivery that runs under the process's own clock. */
        public Request(
            Path sdaRoot,
            DeclaredReadPort.DeclaredReads reads,
            Map<String, Object> commandOperations,
            Map<String, Object> cliInvocationContract,
            Consumer<Map<String, Object>> onObservation,
            Map<String, Object> outputContext,
            String rootExecutionId) {
            this(sdaRoot, reads, commandOperations, cliInvocationContract, onObservation, outputContext, rootExecutionId, null);
        }

        /** A delivery that runs under its own root. */
        public Request(
            Path sdaRoot,
            DeclaredReadPort.DeclaredReads reads,
            Map<String, Object> commandOperations,
            Map<String, Object> cliInvocationContract,
            Consumer<Map<String, Object>> onObservation,
            Map<String, Object> outputContext) {
            this(sdaRoot, reads, commandOperations, cliInvocationContract, onObservation, outputContext, null);
        }
    }
}
