package scenario.kernel.kernel.bootstrap;

import java.io.IOException;
import java.io.Writer;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.DoubleSupplier;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationProgram;

/**
 * Native monotonic spans; activation and text belong to pinned shared SEJ.
 *
 * <p>The current span is the thread's, and a worker thread started inside a span
 * inherits it, so a delivery's timeout worker reports under the delivery's span.
 */
public final class CommandTimeline {
    private static final InheritableThreadLocal<Span> CURRENT = new InheritableThreadLocal<>();
    private static final long MODULE_STARTED = System.nanoTime();
    private static volatile SemanticTransformationProgram program;

    /** Work a span encloses. */
    @FunctionalInterface
    public interface Work<T> {
        T call() throws Exception;
    }

    /** The pinned shared command-timing program. */
    public static SemanticTransformationProgram program() {
        SemanticTransformationProgram loaded = program;
        if (loaded == null) {
            synchronized (CommandTimeline.class) {
                if (program == null) program = CommandOutput.load("command-timing.sej.bundle.v1.json");
                loaded = program;
            }
        }
        return loaded;
    }

    public static boolean enabled(List<String> positionals, boolean trace, boolean environment, boolean help) {
        Map<String, Object> facts = new LinkedHashMap<>();
        facts.put("positionals", new ArrayList<Object>(positionals));
        facts.put("trace", trace);
        facts.put("environment", environment);
        facts.put("help", help);
        return Boolean.TRUE.equals(program().execute("enabled", facts));
    }

    /** Opens a child of the current span, or null when no timeline is active on this thread. */
    public static Span span(String phase) {
        Span parent = CURRENT.get();
        return parent == null ? null : parent.owner.open(phase);
    }

    /** Runs the work inside a child span of the current one; a thrown error fails the span and is rethrown. */
    public static <T> T timed(String phase, Work<T> work) throws Exception {
        Span child = span(phase);
        return child == null ? work.call() : child.enclose(work);
    }

    /** The span this thread is inside, or null. */
    public static Span current() {
        return CURRENT.get();
    }

    private final Writer writer;
    private final boolean capture;
    private final DoubleSupplier clock;
    private final Object presentation;
    private final double origin;
    private final double startup;
    private final Object lock = new Object();
    private final List<Map<String, Object>> records = new ArrayList<>();
    private int sequence;
    private boolean closed;

    public CommandTimeline(Writer writer, boolean json) {
        this(writer, json, 0, null, false, false, null, false);
    }

    /**
     * @param clock seconds on a monotonic clock; null uses the process's monotonic clock.
     */
    public CommandTimeline(
        Writer writer, boolean json, double startupMilliseconds, DoubleSupplier clock,
        boolean trace, boolean environment, String setting, boolean capture
    ) {
        this.writer = writer;
        this.capture = capture;
        this.clock = clock == null ? () -> System.nanoTime() / 1e9 : clock;
        Map<String, Object> facts = new LinkedHashMap<>();
        facts.put("json", json);
        facts.put("trace", trace);
        facts.put("environment", environment);
        facts.put("setting", setting);
        this.presentation = CommandOutput.program().execute("presentation", facts);
        this.origin = this.clock.getAsDouble();
        this.startup = startupMilliseconds;
    }

    public double elapsed() {
        return startup + (clock.getAsDouble() - origin) * 1000;
    }

    /** Opens a span under the thread's current span and makes it current. */
    public Span open(String phase) {
        Span span = new Span(this, phase, CURRENT.get(), elapsed());
        span.enter();
        return span;
    }

    /** Runs the work inside a span of this timeline; a thrown error fails the span and is rethrown. */
    public <T> T run(String phase, Work<T> work) throws Exception {
        return open(phase).enclose(work);
    }

    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> snapshot() {
        synchronized (lock) {
            return (List<Map<String, Object>>) DeclarationCache.copyJson(records);
        }
    }

    public void recordStartup() {
        recordStartup("runtime-startup");
    }

    public void recordStartup(String phase) {
        Span parent = CURRENT.get();
        Span item = new Span(this, phase, parent, 0);
        emit(item, "completed", startup, startup);
        if (parent != null) {
            synchronized (lock) {
                parent.children.add(new double[] {0, startup});
            }
        }
    }

    private void emit(Span item, String status, double duration, double exclusive) {
        synchronized (lock) {
            if (closed) return;
            Map<String, Object> record = new LinkedHashMap<>();
            record.put("observationType", "command-timing.v1");
            record.put("clockDomain", "kernel");
            record.put("processId", ProcessHandle.current().pid());
            record.put("spanId", (long) item.id);
            record.put("parentSpanId", item.parent == null ? null : (long) item.parent.id);
            record.put("phase", item.phase);
            record.put("status", status);
            record.put("presentation", presentation);
            record.put("startedMilliseconds", round(item.start));
            record.put("elapsedMilliseconds", round(elapsed()));
            record.put("durationMilliseconds", round(duration));
            record.put("selfMilliseconds", round(exclusive));
            if (!"started".equals(status)) records.add(record);
            try {
                if (capture) writer.write("SFX_TIMING " + JsonDocuments.canonicalize(record) + "\n");
                Object text = program().execute("render-console", DeclarationCache.copyJson(record));
                if (text != null) writer.write(text + "\n");
                writer.flush();
            } catch (IOException ignored) {
                // An observation sink cannot change execution.
            }
        }
    }

    private static double round(double value) {
        return new BigDecimal(value).setScale(3, RoundingMode.HALF_EVEN).doubleValue();
    }

    /** The milliseconds this kernel has witnessed since its timing module loaded. */
    public static double moduleStartupMilliseconds() {
        return (System.nanoTime() - MODULE_STARTED) / 1_000_000.0;
    }

    /** One timed scope. Closing it reports its duration and its time outside its children. */
    public static final class Span implements AutoCloseable {
        private final CommandTimeline owner;
        private final Span parent;
        private final String phase;
        private final int id;
        private final List<double[]> children = new ArrayList<>();
        private double start;
        private Span previous;
        private boolean entered;
        private boolean closed;
        // A scope ending does not establish that the enclosed work succeeded.
        private String status = "ended";

        private Span(CommandTimeline owner, String phase, Span parent, double start) {
            this.owner = owner;
            this.phase = phase;
            this.parent = parent;
            this.start = start;
            synchronized (owner.lock) {
                this.id = ++owner.sequence;
            }
        }

        private void enter() {
            previous = CURRENT.get();
            CURRENT.set(this);
            entered = true;
            owner.emit(this, "started", 0, 0);
        }

        /** Runs the work as this span's scope: a thrown error fails the span, which closes either way. */
        public <T> T enclose(Work<T> work) throws Exception {
            try {
                return work.call();
            } catch (Exception | Error error) {
                status = "failed";
                throw error;
            } finally {
                close();
            }
        }

        public void setStatus(String status) {
            this.status = status;
        }

        public String status() {
            return status;
        }

        /** Charges the runtime's startup to this span: it starts at the timeline's origin. */
        public void includeStartup() {
            start = 0;
        }

        public int id() {
            return id;
        }

        @Override
        public void close() {
            synchronized (owner.lock) {
                if (closed) return;
                closed = true;
                double end = owner.elapsed();
                double cursor = start;
                double covered = 0;
                List<double[]> ordered = new ArrayList<>(children);
                ordered.sort(Comparator.<double[]>comparingDouble(interval -> interval[0])
                    .thenComparingDouble(interval -> interval[1]));
                // Child spans can overlap. Charge their interval union once.
                for (double[] child : ordered) {
                    double left = Math.max(cursor, child[0]);
                    double right = Math.min(end, child[1]);
                    covered += Math.max(0, right - left);
                    cursor = Math.max(cursor, right);
                }
                if (parent != null) parent.children.add(new double[] {start, end});
                if (entered) CURRENT.set(previous);
                owner.emit(this, status, end - start, Math.max(0, end - start - covered));
                if (parent == null) owner.closed = true;
            }
        }
    }
}
