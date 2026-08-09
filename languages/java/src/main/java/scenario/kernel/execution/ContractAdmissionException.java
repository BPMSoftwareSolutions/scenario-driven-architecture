package scenario.kernel.execution;

/** A canonical contract-admission rejection, never a domain error. */
public final class ContractAdmissionException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public ContractAdmissionException(String message) {
        super(message);
    }

    public ContractAdmissionException(String message, Throwable cause) {
        super(message, cause);
    }
}
