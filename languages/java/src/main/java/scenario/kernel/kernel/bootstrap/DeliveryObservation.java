package scenario.kernel.kernel.bootstrap;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/**
 * One delivery's declared observation (delivery-observation.v1).
 *
 * <p>Rules S1-S12 of
 * kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json.
 * It is decided once, at admission: a well-formed envelope member decides, and
 * an absent or malformed member leaves the process default (envelope validation
 * refuses a malformed one). An unsampled delivery has no sink. An explicit
 * {@code sample: true} frames the delivery's stream on the channel: one opening
 * frame, its records, and one closing frame that counts the records queued and
 * the records the full queue refused.
 */
public final class DeliveryObservation {
    public static final String DELIVERY_OBSERVATION_MEMBER = DeliveryTransport.OBSERVATION_MEMBER;
    public static final String OPENED_FRAME = "observation-stream-opened.v1";
    public static final String CLOSED_FRAME = "observation-stream-closed.v1";

    private static final Pattern STREAM_REFERENCE = Pattern.compile("[A-Za-z0-9._:/-]{1,256}");

    public static boolean wellFormedDeliveryObservation(Object member) {
        if (!(member instanceof Map<?, ?> observation)) return false;
        for (Object key : observation.keySet()) {
            if (!"sample".equals(key) && !"ref".equals(key)) return false;
        }
        if (!(observation.get("sample") instanceof Boolean)) return false;
        return !observation.containsKey("ref")
            || observation.get("ref") instanceof String ref && STREAM_REFERENCE.matcher(ref).matches();
    }

    private final boolean sampled;
    private final boolean framed;
    private final String ref;
    private final ObservationChannel.ObservationSinks channel;
    private final Object lock = new Object();
    private long records;
    private long dropped;
    private boolean opened;
    private boolean closed;
    private final Consumer<Object> observe;

    private DeliveryObservation(
        boolean sampled, boolean framed, String ref, Predicate<Object> sink, ObservationChannel.ObservationSinks channel
    ) {
        this.sampled = sampled;
        this.framed = framed;
        this.ref = ref;
        this.channel = channel;
        // The delivery's one observation sink, shared by every execution root it
        // produces, nested children included; null when it is not sampled. It
        // queues the record and returns: it never waits on the channel.
        this.observe = sink == null ? null : value -> {
            boolean accepted = sink.test(value);
            synchronized (lock) {
                if (accepted) records++;
                else dropped++;
            }
        };
    }

    /**
     * {@code processSink} records the process default's records; {@code channel}
     * takes an explicitly sampled delivery's records and frames. A record sink
     * returns false when the full queue refused it.
     */
    public static DeliveryObservation admit(
        Object envelope,
        boolean processObservation,
        Predicate<Object> processSink,
        ObservationChannel.ObservationSinks channel
    ) {
        Map<String, Object> decision = decision(envelope, processObservation);
        boolean sampled = Boolean.TRUE.equals(decision.get("sampled"));
        boolean framed = Boolean.TRUE.equals(decision.get("framed"));
        String ref = (String) decision.get("ref");
        Predicate<Object> sink;
        if (!sampled) sink = null;
        else if (framed) sink = channel == null ? null : channel.record();
        else sink = processSink;
        return new DeliveryObservation(sampled, framed, ref, sink, channel);
    }

    /**
     * The admission decision as its declared members: whether the delivery is
     * sampled, whether its own member frames it, and the stream reference its
     * frames carry (null when it is not framed). A member that is not well formed
     * is no declaration: the process default decides.
     */
    public static Map<String, Object> decision(Object envelope, boolean processObservation) {
        boolean declared = envelope instanceof Map<?, ?> delivery
            && delivery.containsKey(DELIVERY_OBSERVATION_MEMBER)
            && wellFormedDeliveryObservation(delivery.get(DELIVERY_OBSERVATION_MEMBER));
        Map<?, ?> member = declared ? (Map<?, ?>) ((Map<?, ?>) envelope).get(DELIVERY_OBSERVATION_MEMBER) : Map.of();
        boolean framed = declared && Boolean.TRUE.equals(member.get("sample"));
        Map<String, Object> decision = new java.util.LinkedHashMap<>();
        decision.put("sampled", declared ? Boolean.TRUE.equals(member.get("sample")) : processObservation);
        decision.put("framed", framed);
        decision.put("ref", framed && member.get("ref") instanceof String text ? text : null);
        return decision;
    }

    public boolean sampled() {
        return sampled;
    }

    public boolean framed() {
        return framed;
    }

    public String ref() {
        return ref;
    }

    /** The delivery's observation sink, or null when the delivery is not sampled. */
    public Consumer<Object> observe() {
        return observe;
    }

    /** Queues the opening frame of an explicitly sampled delivery. */
    public void open() {
        synchronized (lock) {
            if (!framed || opened) return;
            opened = true;
        }
        write(frame(OPENED_FRAME));
    }

    /**
     * Queues the closing frame with the records queued since the opening one and
     * the records the full queue refused. A delivery abandoned by a fatal exit is
     * never closed.
     */
    public void close() {
        long queued;
        long refused;
        synchronized (lock) {
            if (!opened || closed) return;
            closed = true;
            queued = records;
            refused = dropped;
        }
        Map<String, Object> frame = frame(CLOSED_FRAME);
        frame.put("records", queued);
        frame.put("dropped", refused);
        write(frame);
    }

    private Map<String, Object> frame(String observationType) {
        Map<String, Object> frame = new LinkedHashMap<>();
        frame.put("observationType", observationType);
        if (ref != null) frame.put("ref", ref);
        frame.put("observedAt", KernelObservation.timestamp());
        return frame;
    }

    private void write(Map<String, Object> frame) {
        if (channel == null) return;
        try {
            channel.frame().accept(frame);
        } catch (RuntimeException ignored) {
            // Observation is not execution authority.
        }
    }
}
