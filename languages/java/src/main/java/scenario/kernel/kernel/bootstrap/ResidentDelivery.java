package scenario.kernel.kernel.bootstrap;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The resident delivery: many envelopes on one long-lived process, one line in
 * and one line out (python {@code entry.run_resident_envelopes}; rules R1 to R6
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
 * <p>A delivery may answer in parts before its final answer (R3), and may detach
 * a delivery that runs as its own envelope after the current one ends,
 * continuing its stream or reaching a declared then delivery (R4). It may have
 * its host execute an invocation on a kernel of another language and wait for
 * the answer (R5), which the kernel reads while the delivery waits, since the
 * input is read on its own; and its declared crossings route its request-named
 * invocations there (R6). Each envelope step runs inside its {@link DeliveryScope}.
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
    private static final String INVOCATION_ANSWER = "invocationAnswer";

    private ResidentDelivery() {}

    /** One envelope in flight's slot: it begins each envelope's declared reads. */
    @FunctionalInterface
    public interface Slot {
        DeclaredReadPort.DeclaredReads begin() throws Exception;

        default DeclaredReadPort.DeclaredReads begin(String revision) throws Exception {
            if (revision != null) throw new IllegalStateException("DECLARED_READ_REVISION_UNAVAILABLE");
            return begin();
        }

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
     * @param detachedDeliveries the detached deliveries held at once (R4); 0 offers none
     * @param sdaRoot where the kernel's declared schemas are read
     * @param slots creates one slot per envelope in flight; the first is created at once
     * @param processSink the process default's record sink, or null
     * @param channel where an explicitly sampled envelope's records and frames go
     */
    public record Request(
        Reader input,
        Writer output,
        int timeoutMs,
        int concurrentEnvelopes,
        int detachedDeliveries,
        long maximumLineBytes,
        Path sdaRoot,
        Supplier<Slot> slots,
        Executor executor,
        boolean processObservation,
        Predicate<Object> processSink,
        ObservationChannel.ObservationSinks channel) {}

    /** Serves envelopes until the input ends and returns the process's exit code. */
    public static int run(Request request) throws Exception {
        return new Loop(request).run();
    }

    /**
     * The envelope a detached delivery or a stream continuation runs as: the
     * declared operation and request, with the transport's delivery type, and a
     * stream continuation's envelope id (R4).
     */
    public static Map<String, Object> detachedEnvelope(Map<String, Object> declared, String envelopeId) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("deliveryType", DeliveryTransport.DELIVERY_TYPE);
        envelope.put("operation", declared.get("operation"));
        envelope.put("request", DeclarationCache.copyJson(declared.get("request")));
        if (envelopeId != null) envelope.put(DeliveryTransport.ENVELOPE_ID_MEMBER, envelopeId);
        return envelope;
    }

    private enum Kind { UNTAGGED, TAGGED, DETACHED }

    /**
     * One envelope step's outcome: the exit it ends the process with (null
     * continues), its answer line, the stream continuation it admitted, and the
     * detached deliveries it admitted.
     */
    private record Step(
        Integer exit, Map<String, Object> line, Map<String, Object> continuation, List<Map<String, Object>> admitted) {}

    /** One item the input reader hands the loop: an envelope line, the end, or the failure that ends the input. */
    private record Item(String line, Throwable error) {
        static final Item END = new Item(null, null);
    }

    private static final class Loop {
        private final Request request;
        private final int bound;
        private final SlotPool slots;
        private final Output output;
        private final HostInvocations invocations;
        private final DetachedDeliveries detached;
        private final LinkedBlockingQueue<Item> items = new LinkedBlockingQueue<>();
        private final Map<String, Thread> inFlight = new HashMap<>();
        private final List<Integer> exits = new ArrayList<>();
        private final Object settled = new Object();

        private Loop(Request request) {
            this.request = request;
            this.bound = Math.max(1, request.concurrentEnvelopes());
            this.slots = new SlotPool(request.slots());
            this.output = new Output(request.output());
            this.invocations = new HostInvocations(output);
            this.detached = new DetachedDeliveries(request.detachedDeliveries(), this);
        }

        private int run() throws Exception {
            Thread reader = new Thread(this::read, "sfx-resident-input");
            reader.setDaemon(true);
            try {
                reader.start();
                while (true) {
                    Item item = items.take();
                    if (item == Item.END) break;
                    if (item.error() != null) {
                        drain();
                        output.failure(null, item.error());
                        return firstExit(item.error() instanceof KernelEntry.KernelCarrierError carrier ? carrier.exitCode() : 4);
                    }
                    Map<String, Object> envelope;
                    String envelopeId;
                    try {
                        envelope = residentEnvelope(item.line());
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
                // The loop serves no more input, so no answer can arrive (R5). At
                // the end of the input no new detached delivery is admitted; the
                // ones running answer, and the ones still waiting are dropped (R4).
                invocations.close();
                detached.close();
                detached.drain();
                slots.close();
            }
        }

        // The input is read on its own thread, so a delivery that waits for its
        // host's answer, tagged or untagged, receives it (R5): an answer is routed
        // to the invocation that waits at once, and every other line is served in
        // order, as before. An answer that names no invocation abandons the waiting
        // ones and is a protocol rejection; the input's end abandons them too.
        private void read() {
            try {
                LineReader reader = new LineReader(request.input(), request.maximumLineBytes());
                for (String line = reader.next(); line != null; line = reader.next()) {
                    Answer answer;
                    try {
                        answer = invocationAnswer(line);
                        if (answer != null && !invocations.answer(answer.envelopeId(), answer.sequence(), answer.delivery())) {
                            throw new KernelEntry.KernelCarrierError("DELIVERY_PROTOCOL_REJECTED",
                                "The invocation answer names no invocation that waits.", 2);
                        }
                    } catch (KernelEntry.KernelCarrierError rejected) {
                        invocations.close();
                        items.add(new Item(null, rejected));
                        return;
                    }
                    if (answer == null) items.add(new Item(line, null));
                }
                invocations.close();
                items.add(Item.END);
            } catch (Throwable error) {
                invocations.close();
                items.add(new Item(null, error));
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

        private void reportExit(int exit) {
            synchronized (settled) {
                exits.add(exit);
                settled.notifyAll();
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

        // One delivery: its envelope, and every envelope its stream continues as. A
        // step that continues the stream withholds its own answer; the last step's
        // answer is the delivery's. A step's admitted deliveries start once its line
        // is written, so they run after it answered (R4).
        private Integer serve(Map<String, Object> envelope, String envelopeId) throws InterruptedException {
            Stream stream = new Stream(envelopeId, output);
            Map<String, Object> current = envelope;
            while (true) {
                Step outcome = step(current, stream, envelopeId == null ? Kind.UNTAGGED : Kind.TAGGED);
                Map<String, Object> continuation = failed(outcome.line()) ? null : outcome.continuation();
                if (continuation == null) output.answer(envelopeId, outcome.line());
                detached.start(outcome.admitted());
                if (outcome.exit() != null || continuation == null) return outcome.exit();
                long after = afterMilliseconds(continuation);
                if (after > 0) Thread.sleep(after);
                current = detachedEnvelope(AuthorityRead.cast(continuation.get("envelope")), envelopeId);
            }
        }

        // One envelope on its own slot (R3, R4), inside its delivery scope. Its
        // parts go to the stream; a detached delivery has none. An untagged
        // envelope's timeout or carrier rejection ends the process, a tagged one's
        // timeout fails it alone, and a detached one's failures are its answer.
        private Step step(Map<String, Object> envelope, Stream stream, Kind kind) {
            // The crossings the envelope's request declares are admitted before
            // anything of the envelope runs (R6).
            List<Map<String, Object>> crossings;
            try {
                crossings = DeliveryScope.admitCrossings(request.sdaRoot(), envelope.get("request"));
            } catch (RuntimeException invalid) {
                return new Step(null, KernelEntry.failureLine(invalid), null, List.of());
            }
            long started = System.nanoTime();
            DeliveryObservation delivery = DeliveryObservation.admit(
                envelope, request.processObservation(), request.processSink(), request.channel());
            delivery.open();
            List<Map<String, Object>> admitted = Collections.synchronizedList(new ArrayList<>());
            AtomicReference<Map<String, Object>> continued = new AtomicReference<>();
            Owner invoked = new Owner();
            DeliveryScope.Scope scope = new DeliveryScope.Scope() {
                @Override
                public long writePart(Object value) {
                    if (stream == null) throw new IllegalStateException("DELIVERY_PART_NOT_STREAMED");
                    return stream.write(value);
                }

                @Override
                public Map<String, Object> detach(Map<String, Object> declared) {
                    DeliveryScope.admitDetachedRequest(request.sdaRoot(), declared);
                    Map<String, Object> admission = new LinkedHashMap<>();
                    admission.put("admitted", true);
                    if ("stream".equals(declared.get("continues"))) {
                        if (stream == null) throw new IllegalStateException("DETACHED_STREAM_NOT_OPEN");
                        if (!continued.compareAndSet(null, declared)) {
                            throw new IllegalStateException("DETACHED_STREAM_ALREADY_CONTINUED");
                        }
                        admission.put("continues", "stream");
                        return admission;
                    }
                    detached.admit();
                    admitted.add(declared);
                    admission.put("continues", "none");
                    return admission;
                }

                @Override
                public Object invoke(Map<String, Object> declared) throws Exception {
                    Map<String, Object> requested = DeliveryScope.admitHostInvocationRequest(request.sdaRoot(), declared);
                    if (stream == null) throw new IllegalStateException("HOST_INVOCATION_NOT_STREAMED");
                    Map<String, Object> target = AuthorityRead.cast(requested.get("envelope"));
                    Map<String, Object> outgoing = new LinkedHashMap<>();
                    outgoing.put("deliveryType", DeliveryTransport.DELIVERY_TYPE);
                    outgoing.put("operation", target.get("operation"));
                    outgoing.put("request", DeclarationCache.copyJson(target.get("request")));
                    // The executing kernel's observations belong to the same execution.
                    if (envelope.containsKey(DeliveryTransport.OBSERVATION_MEMBER)) {
                        outgoing.put(DeliveryTransport.OBSERVATION_MEMBER,
                            DeclarationCache.copyJson(envelope.get(DeliveryTransport.OBSERVATION_MEMBER)));
                    }
                    Waiter waiter = stream.invoke(invocations, String.valueOf(requested.get("language")), outgoing, invoked);
                    return DeliveryScope.answeredValue(waiter.await());
                }

                @Override
                public List<Map<String, Object>> crossings() {
                    return crossings;
                }
            };
            Slot active = slots.rent();
            Map<String, Object> result;
            try {
                result = DeliveryScope.within(scope, () -> KernelEntry.withTimeout(request.timeoutMs(), () -> {
                    String revision = envelope.get("request") instanceof Map<?, ?> command
                        ? (String) command.get("authorityRevision") : null;
                    DeclaredReadPort.DeclaredReads reads = active.begin(revision);
                    try {
                        double setup = (System.nanoTime() - started) / 1_000_000.0;
                        return request.executor().execute(envelope, reads, delivery, setup, started);
                    } finally {
                        // The envelope's lifetime ends with its work, on the
                        // worker that ran it, even past a timeout (D18).
                        reads.end();
                    }
                }));
            } catch (KernelEntry.KernelCarrierError error) {
                if ("DELIVERY_TIMEOUT".equals(error.code())) {
                    // The worker still owns its slot; it is never served again. A
                    // tagged or detached envelope's slot serves the next envelope.
                    // Its host invocations end with it, and their late answers are
                    // dropped (R5).
                    invocations.end(invoked);
                    slots.abandon(active);
                    return new Step(kind == Kind.UNTAGGED ? error.exitCode() : null, KernelEntry.failureLine(error), null, admitted);
                }
                return new Step(kind == Kind.DETACHED ? null : error.exitCode(), KernelEntry.failureLine(error), null, admitted);
            } catch (ResidentFatal error) {
                return new Step(error.exitCode(), KernelEntry.failureLine(error), null, admitted);
            } catch (Throwable error) {
                delivery.close();
                slots.giveBack(active);
                return new Step(null, KernelEntry.failureLine(error), null, admitted);
            }
            delivery.close();
            slots.giveBack(active);
            return new Step(null, result, continued.get(), admitted);
        }
    }

    private static boolean failed(Map<String, Object> line) {
        return line != null && "failed".equals(line.get("disposition"));
    }

    private static long afterMilliseconds(Map<String, Object> declared) {
        return declared.get("afterMs") instanceof Number after ? after.longValue() : 0L;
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

    /** A host's answer to one invocation (host-invocation-answer.v1). */
    record Answer(String envelopeId, long sequence, Object delivery) {}

    /**
     * A host's answer to an invocation (host-invocation-answer.v1), or null for
     * any other line; an answer outside its shape is a protocol rejection (R5).
     */
    static Answer invocationAnswer(String line) {
        if (!line.contains(INVOCATION_ANSWER)) return null;
        Object value;
        try {
            value = JsonDocuments.parse(line);
        } catch (IllegalArgumentException notJson) {
            return null;
        }
        if (!(value instanceof Map<?, ?> map) || !map.containsKey(INVOCATION_ANSWER)) return null;
        Object envelopeId = map.get(DeliveryTransport.ENVELOPE_ID_MEMBER);
        boolean members = map.keySet().stream()
            .allMatch(member -> INVOCATION_ANSWER.equals(member) || DeliveryTransport.ENVELOPE_ID_MEMBER.equals(member));
        if (members && map.get(INVOCATION_ANSWER) instanceof Map<?, ?> answer
            && answer.size() == 2 && answer.containsKey("delivery") && integral(answer.get("sequence"))
            && ((Number) answer.get("sequence")).longValue() >= 1
            && (!map.containsKey(DeliveryTransport.ENVELOPE_ID_MEMBER) || envelopeId instanceof String)) {
            return new Answer((String) envelopeId, ((Number) answer.get("sequence")).longValue(), answer.get("delivery"));
        }
        throw new KernelEntry.KernelCarrierError("DELIVERY_PROTOCOL_REJECTED",
            "The invocation answer is not host-invocation-answer.v1.", 2);
    }

    private static boolean integral(Object value) {
        return value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte;
    }

    /**
     * A delivery's stream: its parts, numbered from 1 across every envelope the
     * stream continues as (R3), and its host invocations, numbered the same way
     * (R5).
     */
    private static final class Stream {
        private final String envelopeId;
        private final Output output;
        private final Object invocationLock = new Object();
        private long parts;
        private long invocations;

        private Stream(String envelopeId, Output output) {
            this.envelopeId = envelopeId;
            this.output = output;
        }

        synchronized long write(Object part) {
            long sequence = parts + 1;
            Map<String, Object> line = new LinkedHashMap<>();
            line.put("sequence", sequence);
            line.put("part", part);
            output.write(envelopeId, line);
            parts = sequence;
            return sequence;
        }

        /** Numbers the delivery's next invocation and writes its line, in that order. */
        Waiter invoke(HostInvocations host, String language, Map<String, Object> envelope, Owner owner) {
            synchronized (invocationLock) {
                long sequence = invocations + 1;
                Map<String, Object> invocation = new LinkedHashMap<>();
                invocation.put("sequence", sequence);
                invocation.put("language", language);
                invocation.put("envelope", envelope);
                Waiter waiter = host.begin(envelopeId, invocation, owner);
                invocations = sequence;
                return waiter;
            }
        }
    }

    /** One invocation's identity: its delivery's envelope id (none for an untagged one) and its sequence. */
    private record Key(String envelopeId, long sequence) {}

    /** The invocations one envelope step began; once its delivery ended, it begins none. */
    private static final class Owner {
        private final Set<Key> keys = new HashSet<>();
        private boolean ended;
    }

    /** One invocation a delivery waits on until its host answers it (R5). */
    private static final class Waiter {
        private final Key key;
        private final CountDownLatch done = new CountDownLatch(1);
        private volatile Object delivery;
        private volatile RuntimeException error;

        private Waiter(Key key) {
            this.key = key;
        }

        void settle(Object answered, RuntimeException failure) {
            delivery = answered;
            error = failure;
            done.countDown();
        }

        Object await() throws InterruptedException {
            done.await();
            if (error != null) throw error;
            return delivery;
        }
    }

    private static IllegalStateException abandoned() {
        return new IllegalStateException("HOST_INVOCATION_ABANDONED");
    }

    /**
     * The invocations a resident kernel's deliveries wait on (R5). An
     * invocation's line is written once it waits, so its answer finds it. An
     * invocation that ended with its delivery's bound stays known, so its late
     * answer is dropped. Once closed, at the end of the input or at a protocol
     * rejection, every waiting invocation is abandoned and no new one waits,
     * since no answer can come.
     */
    private static final class HostInvocations {
        private final Output output;
        private final Map<Key, Waiter> waiting = new HashMap<>();
        private final Set<Key> ended = new HashSet<>();
        private boolean closed;

        private HostInvocations(Output output) {
            this.output = output;
        }

        Waiter begin(String envelopeId, Map<String, Object> invocation, Owner owner) {
            Key key = new Key(envelopeId, ((Number) invocation.get("sequence")).longValue());
            Waiter waiter = new Waiter(key);
            synchronized (this) {
                if (closed || owner.ended) throw abandoned();
                ended.remove(key);
                waiting.put(key, waiter);
                owner.keys.add(key);
            }
            Map<String, Object> line = new LinkedHashMap<>();
            line.put("invocation", invocation);
            output.write(envelopeId, line);
            return waiter;
        }

        /** Routes an answer to the invocation that waits; false when it names none that waits or ended. */
        boolean answer(String envelopeId, long sequence, Object delivery) {
            Key key = new Key(envelopeId, sequence);
            Waiter waiter;
            synchronized (this) {
                waiter = waiting.remove(key);
                if (waiter == null) return ended.contains(key);
                ended.add(key);
            }
            waiter.settle(delivery, null);
            return true;
        }

        /** Ends the invocations of a delivery that ended at its bound. */
        void end(Owner owner) {
            List<Waiter> settled = new ArrayList<>();
            synchronized (this) {
                owner.ended = true;
                for (Key key : owner.keys) {
                    Waiter waiter = waiting.remove(key);
                    if (waiter != null) settled.add(waiter);
                    ended.add(key);
                }
            }
            for (Waiter waiter : settled) waiter.settle(null, abandoned());
        }

        void close() {
            List<Waiter> settled;
            synchronized (this) {
                closed = true;
                settled = new ArrayList<>(waiting.values());
                for (Waiter waiter : settled) ended.add(waiter.key);
                waiting.clear();
            }
            for (Waiter waiter : settled) waiter.settle(null, abandoned());
        }
    }

    /**
     * The detached deliveries a resident kernel holds (R4): each runs as its own
     * envelope after the envelope that admitted it ended, optionally after its
     * declared delay with no slot held. Its answer is the request input of its
     * then delivery, which runs in its place; it is never written to the host.
     * The host's bound counts the deliveries held, pending or running; with no
     * bound declared none is offered. Once closed, no new delivery is admitted,
     * waiting ones are dropped, and running ones answer.
     */
    private static final class DetachedDeliveries {
        private final int bound;
        private final Loop loop;
        private final CountDownLatch closing = new CountDownLatch(1);
        private final List<Thread> threads = new ArrayList<>();
        private int held;

        private DetachedDeliveries(int bound, Loop loop) {
            this.bound = bound;
            this.loop = loop;
        }

        synchronized void admit() {
            if (bound <= 0) throw new IllegalStateException("DETACHED_DELIVERY_NOT_OFFERED");
            if (closing.getCount() == 0) throw new IllegalStateException("DETACHED_DELIVERY_CLOSED");
            if (held >= bound) throw new IllegalStateException("DETACHED_DELIVERY_BOUND_EXCEEDED");
            held += 1;
        }

        void start(List<Map<String, Object>> admitted) {
            List<Map<String, Object>> declared;
            synchronized (admitted) {
                declared = new ArrayList<>(admitted);
            }
            for (Map<String, Object> delivery : declared) {
                Thread worker = new Thread(() -> run(delivery), "sfx-detached-delivery");
                worker.setDaemon(true);
                synchronized (this) {
                    threads.add(worker);
                }
                worker.start();
            }
        }

        private void run(Map<String, Object> declared) {
            try {
                long after = afterMilliseconds(declared);
                if (after > 0 && closing.await(after, TimeUnit.MILLISECONDS)) return;
                Map<String, Object> envelope = AuthorityRead.cast(declared.get("envelope"));
                Map<String, Object> then = declared.get("then") instanceof Map<?, ?> next ? AuthorityRead.cast(next) : null;
                while (true) {
                    Step outcome = loop.step(detachedEnvelope(envelope, null), null, Kind.DETACHED);
                    start(outcome.admitted());
                    if (outcome.exit() != null) {
                        loop.reportExit(outcome.exit());
                        return;
                    }
                    if (then == null) return;
                    // The then delivery runs in this one's place, with its answer as input.
                    Map<String, Object> request = AuthorityRead.cast(DeclarationCache.copyJson(then.get("request")));
                    request.put("input", outcome.line());
                    Map<String, Object> following = new LinkedHashMap<>(then);
                    following.put("request", request);
                    envelope = following;
                    then = null;
                }
            } catch (Throwable ignored) {
                // A detached delivery's failure is never the host's.
            } finally {
                synchronized (this) {
                    held -= 1;
                }
            }
        }

        void close() {
            closing.countDown();
        }

        void drain() throws InterruptedException {
            while (true) {
                List<Thread> alive = new ArrayList<>();
                synchronized (this) {
                    for (Thread worker : threads) if (worker.isAlive()) alive.add(worker);
                }
                if (alive.isEmpty()) return;
                for (Thread worker : alive) worker.join();
            }
        }
    }

    /**
     * One compact line per answer, part or invocation, written whole and
     * flushed, whichever envelope in flight writes first. A tagged line carries
     * its envelope id first (R2). A final answer another kernel could not carry
     * is written without its execution record (R7); parts, invocations and
     * failures are written as they are.
     */
    private static final class Output {
        private final Writer stream;

        private Output(Writer stream) {
            this.stream = stream;
        }

        /** A delivery's final answer, fitted to the carried line (R7). */
        void answer(String envelopeId, Map<String, Object> line) {
            Map<String, Object> tagged = tagged(envelopeId, line);
            text(CarriedLineFit.answerText(tagged, JsonDocuments.compact(tagged)));
        }

        void write(String envelopeId, Map<String, Object> line) {
            text(JsonDocuments.compact(tagged(envelopeId, line)));
        }

        private static Map<String, Object> tagged(String envelopeId, Map<String, Object> line) {
            if (envelopeId == null) return line;
            Map<String, Object> tagged = new LinkedHashMap<>();
            tagged.put(DeliveryTransport.ENVELOPE_ID_MEMBER, envelopeId);
            for (Map.Entry<String, Object> member : line.entrySet()) {
                if (!DeliveryTransport.ENVELOPE_ID_MEMBER.equals(member.getKey())) {
                    tagged.put(member.getKey(), member.getValue());
                }
            }
            return tagged;
        }

        private void text(String json) {
            String text = json + "\n";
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
        private final long maximumBytes;
        private final char[] buffer = new char[65536];
        private int start;
        private int count;
        private boolean first = true;
        private boolean ended;

        public LineReader(Reader reader, long maximumBytes) {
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
                        throw new KernelEntry.KernelCarrierError(
                            "INPUT_TOO_LARGE", "Envelope line exceeds " + maximumBytes + " bytes.", 2);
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
