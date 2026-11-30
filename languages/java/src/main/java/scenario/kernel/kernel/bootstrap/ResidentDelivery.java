package scenario.kernel.kernel.bootstrap;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The resident delivery: many envelopes on one long-lived process, one line in
 * and one line out (python {@code entry.run_resident_envelopes}; rules R1 and R2
 * of kernel/semantic-authority/execution/resident-delivery.semantic-authority.json).
 *
 * <p>EOF exits 0; a protocol rejection or an oversized line writes the failure
 * line and exits 2; an untagged envelope's timeout writes the failure line,
 * abandons the envelope still working and exits 4. An envelope whose execution
 * fails writes the one-shot failure line and the process keeps serving the
 * stream; a slot condition that cannot be continued past is fatal.
 *
 * <p>An envelope that carries the transport's envelope id is tagged: tagged
 * envelopes run at once up to the declared bound, each on its own slot, and
 * each answer carries its id first; a tagged envelope's timeout fails it alone.
 * An untagged envelope is served alone, after every envelope in flight has
 * answered.
 *
 * <p>A slot is what one envelope in flight is served on. The Java kernel holds
 * no database session, transaction or pin (KV-001; declared-read-port D17): its
 * slot begins each envelope's own declared reads through the provider the host
 * binds to the declared-read port, under the process's declaration cache.
 *
 * <p>Each envelope's observation is decided once, at admission, before its slot
 * begins (S1, S2). Its stream closes before every result or failure line the
 * loop continues past; an exit leaves it open (S7).
 */
public final class ResidentDelivery {
    private static final Pattern ENVELOPE_ID = Pattern.compile(DeliveryTransport.ENVELOPE_ID_PATTERN);

    private ResidentDelivery() {}

    /** One envelope in flight's slot: it begins each envelope's declared reads. */
    @FunctionalInterface
    public interface Slot {
        DeclaredReadPort.DeclaredReads begin() throws Exception;

        default void close() {}
    }

    /** A condition the resident process cannot continue past: its failure line ends the process. */
    public static final class ResidentFatal extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;
        private final int exitCode;

        public ResidentFatal(String code, String message, int exitCode) {
            super(message);
            this.code = code;
            this.exitCode = exitCode;
        }

        public String code() {
            return code;
        }

        public int exitCode() {
            return exitCode;
        }
    }

    /** Runs one admitted envelope on its slot's reads, observing through its admitted observation. */
    @FunctionalInterface
    public interface Executor {
        Map<String, Object> execute(
            Map<String, Object> envelope,
            DeclaredReadPort.DeclaredReads reads,
            DeliveryObservation observation,
            double setupMilliseconds,
            long startedNanos) throws Exception;
    }

    /**
     * What the loop serves with.
     *
     * @param slots creates one slot per envelope in flight; the first is created at once
     * @param processSink the process default's record sink, or null
     * @param channel where an explicitly sampled envelope's records and frames go
     */
    public record Request(
        Reader input,
        Writer output,
        int timeoutMs,
        int concurrentEnvelopes,
        int maximumLineBytes,
        Supplier<Slot> slots,
        Executor executor,
        boolean processObservation,
        Predicate<Object> processSink,
        ObservationChannel.ObservationSinks channel) {}

    /** Serves envelopes until the input ends and returns the process's exit code. */
    public static int run(Request request) throws Exception {
        return new Loop(request).run();
    }

    private static final class Loop {
        private final Request request;
        private final int bound;
        private final SlotPool slots;
        private final Output output;
        private final Map<String, Thread> inFlight = new HashMap<>();
        private final List<Integer> exits = new ArrayList<>();
        private final Object settled = new Object();

        private Loop(Request request) {
            this.request = request;
            this.bound = Math.max(1, request.concurrentEnvelopes());
            this.slots = new SlotPool(request.slots());
            this.output = new Output(request.output());
        }

        private int run() throws Exception {
            try {
                LineReader reader = new LineReader(request.input(), request.maximumLineBytes());
                while (true) {
                    String line;
                    try {
                        line = reader.next();
                    } catch (Exception error) {
                        drain();
                        output.failure(null, error);
                        return firstExit(error instanceof KernelEntry.KernelCarrierError carrier ? carrier.exitCode() : 4);
                    }
                    if (line == null) break;
                    Map<String, Object> envelope;
                    String envelopeId;
                    try {
                        envelope = residentEnvelope(line);
                        envelopeId = envelopeId(envelope);
                        synchronized (settled) {
                            if (envelopeId != null && inFlight.containsKey(envelopeId)) {
                                throw new KernelEntry.KernelCarrierError("DELIVERY_PROTOCOL_REJECTED",
                                    "The envelope id names an envelope still in flight.", 2);
                            }
                        }
                    } catch (KernelEntry.KernelCarrierError error) {
                        drain();
                        output.failure(null, error);
                        return firstExit(error.exitCode());
                    }
                    if (envelopeId == null) {
                        Integer drained = drain();
                        if (drained != null) return drained;
                        Integer exit = serve(envelope, null);
                        if (exit != null) return exit;
                        continue;
                    }
                    Thread worker;
                    synchronized (settled) {
                        while (inFlight.size() >= bound && exits.isEmpty()) settled.wait();
                        if (!exits.isEmpty()) break;
                        Map<String, Object> tagged = envelope;
                        String id = envelopeId;
                        worker = new Thread(() -> runTagged(tagged, id), "sfx-resident-envelope");
                        worker.setDaemon(true);
                        inFlight.put(envelopeId, worker);
                    }
                    worker.start();
                }
                Integer drained = drain();
                return drained != null ? drained : 0;
            } finally {
                slots.close();
            }
        }

        private int firstExit(int otherwise) {
            synchronized (settled) {
                return exits.isEmpty() ? otherwise : exits.get(0);
            }
        }

        private Integer drain() throws InterruptedException {
            synchronized (settled) {
                while (!inFlight.isEmpty()) settled.wait();
                return exits.isEmpty() ? null : exits.get(0);
            }
        }

        // A tagged envelope's own failure is its answer; anything the transport did
        // not expect ends the process, as an untagged delivery's does.
        private void runTagged(Map<String, Object> envelope, String envelopeId) {
            Integer exit;
            try {
                exit = serve(envelope, envelopeId);
            } catch (KernelEntry.OutputClosed closed) {
                exit = 0;
            } catch (Throwable error) {
                try {
                    output.failure(envelopeId, error);
                    exit = 4;
                } catch (KernelEntry.OutputClosed closed) {
                    exit = 0;
                }
            }
            synchronized (settled) {
                inFlight.remove(envelopeId);
                if (exit != null) exits.add(exit);
                settled.notifyAll();
            }
        }

        private Integer serve(Map<String, Object> envelope, String envelopeId) {
            long started = System.nanoTime();
            DeliveryObservation delivery = DeliveryObservation.admit(
                envelope, request.processObservation(), request.processSink(), request.channel());
            delivery.open();
            Slot active = slots.rent();
            Map<String, Object> result;
            try {
                result = KernelEntry.withTimeout(request.timeoutMs(), () -> {
                    DeclaredReadPort.DeclaredReads reads = active.begin();
                    double setup = (System.nanoTime() - started) / 1_000_000.0;
                    return request.executor().execute(envelope, reads, delivery, setup, started);
                });
            } catch (KernelEntry.KernelCarrierError error) {
                output.failure(envelopeId, error);
                if ("DELIVERY_TIMEOUT".equals(error.code())) {
                    // The worker still owns its slot; it is never served again. A
                    // tagged envelope's slot serves the next envelope.
                    slots.abandon(active);
                    return envelopeId != null ? null : error.exitCode();
                }
                return error.exitCode();
            } catch (ResidentFatal error) {
                output.failure(envelopeId, error);
                return error.exitCode();
            } catch (Throwable error) {
                delivery.close();
                output.failure(envelopeId, error);
                slots.giveBack(active);
                return null;
            }
            delivery.close();
            slots.giveBack(active);
            output.write(envelopeId, result);
            return null;
        }
    }

    /** The closed sfx-command-delivery.v1 envelope of one line. */
    static Map<String, Object> residentEnvelope(String line) {
        Object envelope;
        try {
            envelope = JsonDocuments.parse(line);
        } catch (IllegalArgumentException error) {
            throw new KernelEntry.KernelCarrierError("DELIVERY_PROTOCOL_REJECTED",
                "Envelope must be valid JSON: " + error.getMessage(), 2);
        }
        if (!(envelope instanceof Map<?, ?> map) || !DeliveryTransport.DELIVERY_TYPE.equals(map.get("deliveryType"))) {
            throw new KernelEntry.KernelCarrierError("DELIVERY_PROTOCOL_REJECTED",
                "Expected a closed " + DeliveryTransport.DELIVERY_TYPE + " envelope.", 2);
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> closed = (Map<String, Object>) map;
        return closed;
    }

    /**
     * The transport's envelope id: absent for an untagged envelope; a value that
     * is not the transport's id shape is a protocol rejection.
     */
    static String envelopeId(Map<String, Object> envelope) {
        if (!envelope.containsKey(DeliveryTransport.ENVELOPE_ID_MEMBER)) return null;
        Object value = envelope.get(DeliveryTransport.ENVELOPE_ID_MEMBER);
        if (value instanceof String id && ENVELOPE_ID.matcher(id).matches()) return id;
        throw new KernelEntry.KernelCarrierError("DELIVERY_PROTOCOL_REJECTED",
            "The envelope id is not the transport's envelope id.", 2);
    }

    /**
     * One compact line per answer, written whole and flushed, whichever envelope
     * in flight finishes first. A tagged answer carries its envelope id first (R2).
     */
    private static final class Output {
        private final Writer stream;

        private Output(Writer stream) {
            this.stream = stream;
        }

        void write(String envelopeId, Map<String, Object> line) {
            Map<String, Object> tagged;
            if (envelopeId == null) {
                tagged = line;
            } else {
                tagged = new LinkedHashMap<>();
                tagged.put(DeliveryTransport.ENVELOPE_ID_MEMBER, envelopeId);
                for (Map.Entry<String, Object> member : line.entrySet()) {
                    if (!DeliveryTransport.ENVELOPE_ID_MEMBER.equals(member.getKey())) {
                        tagged.put(member.getKey(), member.getValue());
                    }
                }
            }
            String text = JsonDocuments.compact(tagged) + "\n";
            synchronized (this) {
                KernelEntry.writeLine(stream, text);
            }
        }

        void failure(String envelopeId, Throwable error) {
            write(envelopeId, KernelEntry.failureLine(error));
        }
    }

    /**
     * One slot per envelope in flight (R2). The first is created at once; the
     * rest come from the factory. A slot an envelope abandoned (its worker still
     * runs) is never served again and never closed here.
     */
    private static final class SlotPool {
        private final Supplier<Slot> create;
        private final ArrayDeque<Slot> idle = new ArrayDeque<>();
        private final List<Slot> open = new ArrayList<>();

        private SlotPool(Supplier<Slot> create) {
            this.create = create;
            Slot first = create.get();
            idle.push(first);
            open.add(first);
        }

        synchronized Slot rent() {
            if (!idle.isEmpty()) return idle.pop();
            Slot slot = create.get();
            open.add(slot);
            return slot;
        }

        synchronized void giveBack(Slot slot) {
            idle.push(slot);
        }

        synchronized void abandon(Slot slot) {
            open.remove(slot);
        }

        void close() {
            List<Slot> slots;
            synchronized (this) {
                slots = new ArrayList<>(open);
                open.clear();
                idle.clear();
            }
            for (Slot slot : slots) {
                try {
                    slot.close();
                } catch (RuntimeException ignored) {
                    // Teardown cannot change the disposition.
                }
            }
        }
    }

    /**
     * One bounded UTF-8 envelope line at a time. A line whose bytes, its line
     * terminator included, exceed the bound is refused with INPUT_TOO_LARGE
     * before the JSON is touched; blank and whitespace-only lines are skipped;
     * the first line's byte order mark and every trailing carriage return are
     * stripped.
     */
    public static final class LineReader {
        private final Reader reader;
        private final int maximumBytes;
        private final char[] buffer = new char[65536];
        private int start;
        private int count;
        private boolean first = true;
        private boolean ended;

        public LineReader(Reader reader, int maximumBytes) {
            this.reader = reader;
            this.maximumBytes = maximumBytes;
        }

        /** The next non-blank line, or null at the end of the input. */
        public String next() throws IOException {
            while (true) {
                String line = raw();
                if (line == null) return null;
                if (first) {
                    first = false;
                    if (line.startsWith("﻿")) line = line.substring(1);
                }
                int end = line.length();
                while (end > 0 && line.charAt(end - 1) == '\r') end--;
                String stripped = line.substring(0, end);
                if (!stripped.isBlank()) return stripped;
            }
        }

        private String raw() throws IOException {
            if (ended) return null;
            StringBuilder line = new StringBuilder();
            long bytes = 0;
            boolean read = false;
            while (true) {
                if (start >= count) {
                    count = reader.read(buffer, 0, buffer.length);
                    start = 0;
                    if (count <= 0) {
                        count = 0;
                        ended = true;
                        return read ? line.toString() : null;
                    }
                }
                while (start < count) {
                    char character = buffer[start++];
                    read = true;
                    bytes += utf8Bytes(character);
                    if (bytes > maximumBytes) {
                        throw new KernelEntry.KernelCarrierError("INPUT_TOO_LARGE", "Envelope line exceeds 8 MiB.", 2);
                    }
                    if (character == '\n') return line.toString();
                    line.append(character);
                }
            }
        }
    }

    /**
     * UTF-8 byte length of one UTF-16 code unit: a surrogate pair counts its four
     * bytes on the high surrogate; a lone low surrogate counts none, which is safe
     * for a bound.
     */
    static int utf8Bytes(char character) {
        if (character < 0x80) return 1;
        if (character < 0x800) return 2;
        if (Character.isHighSurrogate(character)) return 4;
        if (Character.isLowSurrogate(character)) return 0;
        return 3;
    }
}
