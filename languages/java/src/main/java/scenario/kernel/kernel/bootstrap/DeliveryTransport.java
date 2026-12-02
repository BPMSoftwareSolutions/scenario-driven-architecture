package scenario.kernel.kernel.bootstrap;

/**
 * The delivery transport's ground.
 *
 * <p>What the transport reads before any declared read, and so before the CLI
 * invocation contract is resolved. Like the boot's one fixed ground read, these
 * values cannot be read from the authority they lead to. Every kernel proves them
 * equal to the declared contract's {@code transport} member; the in-session
 * admission of a delivery is the contract's own.
 */
public final class DeliveryTransport {
    public static final String DELIVERY_TYPE = "sfx-command-delivery.v1";
    public static final String OBSERVATION_MEMBER = "observation";
    public static final String ENVELOPE_ID_MEMBER = "envelopeId";
    public static final String ENVELOPE_ID_PATTERN = "^[A-Za-z0-9._:-]{1,128}$";

    /**
     * The ground as the contract's transport member names it: the entry every
     * kernel offers, so each is held to the declared contract by one suite.
     */
    public static java.util.Map<String, Object> transportGround() {
        java.util.Map<String, Object> ground = new java.util.LinkedHashMap<>();
        ground.put("deliveryType", DELIVERY_TYPE);
        ground.put("observationMember", OBSERVATION_MEMBER);
        ground.put("envelopeIdMember", ENVELOPE_ID_MEMBER);
        ground.put("envelopeIdPattern", ENVELOPE_ID_PATTERN);
        return ground;
    }

    private DeliveryTransport() {}
}
