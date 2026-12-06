package scenario.kernel.kernel.bootstrap;

import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Predicate;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The kernel's observation channel.
 *
 * <p>Rules S11 and S12 of
 * kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json:
 * one bounded FIFO queue per process and one independent writer that drains it
 * to the channel in order. Recording appends and returns; execution, results
 * and the next envelope never wait for the writer. A record the full queue
 * cannot take is refused and frames are always admitted. A line counts against
 * the bounds from the moment it is queued until it has been written.
 */
public final class ObservationChannel {
    /** The channel's queue bounds (rule S12), with their declared defaults. */
    public record ObservationBounds(long queueEvents, long queueBytes, long drainDeadlineMs) {
        public static final ObservationBounds DEFAULT = new ObservationBounds(512, 1048576, 2000);
    }

    /** Where an explicitly sampled delivery's records and frames go. A record sink returns false when refused. */
    public record ObservationSinks(Predicate<Object> record, Consumer<Object> frame) {}

    private record Bound(String member, long minimum, long maximum) {}

    private static final Bound[] BOUND_RANGES = {
        new Bound("queueEvents", 1, 100000),
        new Bound("queueBytes", 64, 1073741824L),
        new Bound("drainDeadlineMs", 1, 60000),
    };

    /**
     * The {@code observation} object of the runtime configuration is host data:
     * an absent member keeps its default; an unknown member, or one that is not
     * an integer within its range, rejects the configuration.
     */
    public static ObservationBounds observationBounds(Object declared) {
        if (!(declared instanceof Map<?, ?> members)) throw rejected();
        for (Object key : members.keySet()) {
            boolean known = false;
            for (Bound bound : BOUND_RANGES) known |= bound.member().equals(key);
            if (!known) throw rejected();
        }
        long[] values = {
            ObservationBounds.DEFAULT.queueEvents(),
            ObservationBounds.DEFAULT.queueBytes(),
            ObservationBounds.DEFAULT.drainDeadlineMs(),
        };
        for (int index = 0; index < BOUND_RANGES.length; index++) {
            Bound bound = BOUND_RANGES[index];
            if (!members.containsKey(bound.member())) continue;
            Object value = members.get(bound.member());
            if (!(value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte)) {
                throw rejected();
            }
            long number = ((Number) value).longValue();
            if (number < bound.minimum() || number > bound.maximum()) throw rejected();
            values[index] = number;
        }
        return new ObservationBounds(values[0], values[1], values[2]);
    }

    private static IllegalArgumentException rejected() {
        return new IllegalArgumentException("RUNTIME_CONFIGURATION_REJECTED");
    }

    private record Line(String text, long size) {}

    private static final String PREFIX = "SFX_OBSERVATION ";

    private final Consumer<String> write;
    private final ObservationBounds bounds;
    private final ArrayDeque<Line> lines = new ArrayDeque<>();
    private final Object condition = new Object();
    private final Thread thread;
    private long queuedBytes;
    private boolean ended;
    private Boolean drained;

    public ObservationChannel(Consumer<String> write) {
        this(write, null);
    }

    public ObservationChannel(Consumer<String> write, ObservationBounds bounds) {
        this.write = write;
        this.bounds = bounds == null ? ObservationBounds.DEFAULT : bounds;
        this.thread = new Thread(this::run, "sfx-observation-channel");
        this.thread.setDaemon(true);
        this.thread.start();
    }

    /** Queues a record; false when the full queue refused it. */
    public boolean record(String line) {
        return enqueue(line, false);
    }

    /**
     * Queues an observation record, already redacted, as its SFX_OBSERVATION
     * line; false when the full queue refused it. A record another kernel could
     * not carry is written as its identifying members (R7) and counts against
     * the bounds as written.
     */
    public boolean record(Map<String, Object> observed) {
        return record(PREFIX + CarriedLineFit.observationText(observed, JsonDocuments.compact(observed)) + "\n");
    }

    /** Queues a frame; frames are always admitted. */
    public void frame(String line) {
        enqueue(line, true);
    }

    /** A value's SFX_OBSERVATION line as it is, as a frame is written. */
    public static String machineLine(Object value) {
        return PREFIX + JsonDocuments.compact(value) + "\n";
    }

    /**
     * Ends the channel at process end: no further line is admitted and the
     * writer drains for at most the drain deadline, once however often it is
     * asked. False when lines remain.
     */
    public boolean drain() {
        synchronized (condition) {
            if (drained != null) return drained;
            ended = true;
            condition.notifyAll();
        }
        try {
            thread.join(bounds.drainDeadlineMs());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
        synchronized (condition) {
            drained = !thread.isAlive();
            return drained;
        }
    }

    private boolean enqueue(String line, boolean frame) {
        long size = line.getBytes(StandardCharsets.UTF_8).length;
        synchronized (condition) {
            if (ended) return false;
            if (!frame && (lines.size() >= bounds.queueEvents() || queuedBytes + size > bounds.queueBytes())) {
                return false;
            }
            lines.addLast(new Line(line, size));
            queuedBytes += size;
            condition.notifyAll();
        }
        return true;
    }

    private void run() {
        while (true) {
            Line line;
            synchronized (condition) {
                while (lines.isEmpty() && !ended) {
                    try {
                        condition.wait();
                    } catch (InterruptedException interrupted) {
                        return;
                    }
                }
                if (lines.isEmpty()) return;
                line = lines.peekFirst();
            }
            try {
                write.accept(line.text());
            } catch (RuntimeException ignored) {
                // Observation is not execution authority.
            }
            synchronized (condition) {
                lines.pollFirst();
                queuedBytes -= line.size();
            }
        }
    }
}
