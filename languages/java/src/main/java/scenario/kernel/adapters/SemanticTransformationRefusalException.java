package scenario.kernel.adapters;

/**
 * A refusal is a result: a declared ruling does not admit an operand. The code
 * is the neutral cross-target vocabulary; how the language surfaces the error is
 * its own business. Extending IllegalStateException keeps existing fail-closed
 * callers working while the code distinguishes the ruling.
 */
public final class SemanticTransformationRefusalException extends IllegalStateException {
    private final String code;
    private final boolean declared;

    public SemanticTransformationRefusalException(String code) {
        this(code, false);
    }

    public SemanticTransformationRefusalException(String code, boolean declared) {
        super(code);
        this.code = code;
        this.declared = declared;
    }

    public String getCode() {
        return code;
    }

    /** The expression's own refuse, as against a ruling on an operand. */
    public boolean isDeclared() {
        return declared;
    }
}
