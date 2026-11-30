package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.object;

import java.io.StringWriter;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import scenario.kernel.adapters.SemanticTransformationProgram;
import scenario.kernel.kernel.bootstrap.CommandOutput;
import scenario.kernel.kernel.bootstrap.CommandTimeline;

/**
 * Native monotonic spans; activation and text belong to pinned shared SEJ.
 *
 * <p>conformance/corpus/sej/command-timing.v1.json and command-output.v1.json are
 * replayed through the programs the timeline itself loads; the span accounting,
 * the console configuration, the worker-thread context and failure status are
 * asserted as every language asserts them.
 */
public final class CommandTimelineConformanceSuite {
    private CommandTimelineConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("COMMAND TIMELINE");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        for (String family : List.of("command-timing", "command-output")) {
            for (Object item : array(object(Conformance.json("conformance/corpus/sej/" + family + ".v1.json")).get("vectors"))) {
                Map<String, Object> vector = object(item);
                suite.run(family + ": " + vector.get("id"), () -> {
                    SemanticTransformationProgram selected =
                        "command-timing".equals(family) ? CommandTimeline.program() : CommandOutput.program();
                    String entry = (String) vector.get("entry");
                    if (vector.containsKey("refused")) {
                        RuntimeException refused = Conformance.expectThrows(RuntimeException.class,
                            () -> selected.execute(entry, vector.get("input")), "refusal");
                        check(Pattern.compile((String) vector.get("refused")).matcher(String.valueOf(refused.getMessage())).find(),
                            "expected refusal " + vector.get("refused") + ", got " + refused.getMessage());
                        return;
                    }
                    Conformance.assertJson(vector.get("expected"), selected.execute(entry, vector.get("input")), entry);
                });
            }
        }

        for (Object[] declared : new Object[][] {{"summary", 1L}, {"detail", 4L}, {"quiet", 0L}}) {
            String setting = (String) declared[0];
            long humanLines = (Long) declared[1];
            suite.run("console configuration preserves every captured span: " + setting, () -> {
                StringWriter output = new StringWriter();
                CommandTimeline timeline = new CommandTimeline(output, false, 0, null, false, false, setting, true);
                try (CommandTimeline.Span root = timeline.open("kernel-command")) {
                    try (CommandTimeline.Span read = CommandTimeline.span("read")) {
                        check(read != null, "a span opens inside an active timeline");
                    }
                    root.setStatus("completed");
                }
                List<String> lines = output.toString().lines().toList();
                assertEquals(4L, lines.stream().filter(line -> line.startsWith("SFX_TIMING ")).count(), "captured records");
                assertEquals(humanLines, lines.stream().filter(line -> line.startsWith("TIMING ")).count(), "human lines");
                assertEquals(2, timeline.snapshot().size(), "snapshot");
            });
        }

        suite.run("clock accounting and the timeout worker's context", () -> {
            double[] now = {0.0};
            CommandTimeline timeline = new CommandTimeline(new StringWriter(), true, 20, () -> now[0], false, false, null, false);
            try (CommandTimeline.Span root = timeline.open("kernel-command")) {
                root.includeStartup();
                timeline.recordStartup();
                now[0] = .01;
                Throwable[] failure = {null};
                // A delivery's timeout worker is a new thread: it reports under the delivery's span.
                Thread worker = new Thread(() -> {
                    try {
                        CommandTimeline.timed("database-session", () -> {
                            now[0] = .015;
                            CommandTimeline.timed("database-connect", () -> {
                                now[0] = .02;
                                return null;
                            });
                            now[0] = .04;
                            return null;
                        });
                    } catch (Throwable error) {
                        failure[0] = error;
                    }
                });
                worker.start();
                worker.join(1000);
                check(!worker.isAlive() && failure[0] == null, "the worker finished: " + failure[0]);
                now[0] = .1;
                root.setStatus("completed");
            }
            List<Map<String, Object>> records = timeline.snapshot();
            Map<String, Object> last = records.get(records.size() - 1);
            Conformance.assertJson(120L, last.get("durationMilliseconds"), "root duration");
            Conformance.assertJson(70L, last.get("selfMilliseconds"), "root self");
            double self = 0;
            for (Map<String, Object> record : records) self += ((Number) record.get("selfMilliseconds")).doubleValue();
            Conformance.assertJson(120L, self, "self time sums to the root duration");
            assertEquals(4, records.size(), "four spans");
            try (CommandTimeline.Span inactive = CommandTimeline.span("after-command")) {
                check(inactive == null, "no span after the command");
            }
        });

        suite.run("a failed scope closes and preserves the error", () -> {
            CommandTimeline timeline = new CommandTimeline(new StringWriter(), true);
            IllegalArgumentException error = Conformance.expectThrows(IllegalArgumentException.class,
                () -> timeline.run("kernel-command", () -> CommandTimeline.timed("read", () -> {
                    throw new IllegalArgumentException("original");
                })), "the original error");
            assertEquals("original", error.getMessage(), "the original error");
            List<Object> statuses = timeline.snapshot().stream().map(record -> record.get("status")).map(Object.class::cast).toList();
            Conformance.assertJson(List.of("failed", "failed"), statuses, "statuses");
            check(CommandTimeline.current() == null, "the failed scope restored the thread's span");
        });

        suite.run("a sealed timeline records nothing after its root closes", () -> {
            CommandTimeline timeline = new CommandTimeline(new StringWriter(), true);
            timeline.open("kernel-command").close();
            timeline.recordStartup();
            assertEquals(1, timeline.snapshot().size(), "only the root");
        });
    }
}
