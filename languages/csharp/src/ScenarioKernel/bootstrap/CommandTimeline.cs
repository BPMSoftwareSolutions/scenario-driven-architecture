using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Bootstrap;

/// <summary>Native monotonic spans. Activation and presentation are shared SEJ.</summary>
public sealed class CommandTimeline
{
    private static readonly AsyncLocal<Span?> Current = new();
    private static readonly Lazy<SemanticTransformationProgram> Program = new(() =>
    {
        byte[] Read(string name)
        {
            using var stream = typeof(CommandTimeline).Assembly.GetManifestResourceStream(name)!;
            using var bytes = new MemoryStream(); stream.CopyTo(bytes); return bytes.ToArray();
        }
        return SemanticTransformationProgram.Load(Read("Sej.Timing.Authority"), Read("Sej.Acceptance.Profile"),
            JsonNode.Parse(Read("Sej.Timing.Bundle"))!.AsObject());
    });

    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly Func<double>? elapsedClock;
    private readonly double startup;
    private readonly TextWriter writer;
    private readonly string presentation;
    private readonly bool capture;
    private readonly object gate = new();
    private int sequence;
    private readonly JsonArray spans = new();
    private bool sealedTimeline;

    public CommandTimeline(TextWriter writer, bool json, double startupMilliseconds = 0, Func<double>? elapsedClock = null,
        bool trace = false, bool environment = false, string? setting = null, bool capture = false)
    {
        this.writer = writer; this.capture = capture; startup = startupMilliseconds; this.elapsedClock = elapsedClock;
        presentation = CommandOutputExperience.Presentation(new JsonObject
        { ["json"] = json, ["trace"] = trace, ["environment"] = environment, ["setting"] = setting });
    }

    public static bool Enabled(IEnumerable<string> positionals, bool trace, bool environment, bool help) =>
        Program.Value.Execute("enabled", new JsonObject
        {
            ["positionals"] = new JsonArray(positionals.Select(x => (JsonNode?)JsonValue.Create(x)).ToArray()),
            ["trace"] = trace, ["environment"] = environment, ["help"] = help
        })!.GetValue<bool>();

    public static Span? Begin(string phase) => Current.Value?.Owner.Open(phase);
    public Span Open(string phase, bool includeStartup = false)
    {
        var span = new Span(this, phase, Current.Value, includeStartup ? 0 : Elapsed);
        Current.Value = span;
        Emit(span, "started", 0, 0);
        return span;
    }
    public void RecordStartup()
    {
        var span = new Span(this, "runtime-startup", Current.Value, 0);
        Emit(span, "completed", startup, startup);
        lock (gate) Current.Value?.Children.Add((0, startup));
    }
    private double Elapsed => startup + (elapsedClock?.Invoke() ?? clock.Elapsed.TotalMilliseconds);
    public JsonArray Snapshot() { lock (gate) return (JsonArray)spans.DeepClone(); }

    private void Emit(Span span, string status, double duration, double self)
    {
        var record = new JsonObject
        {
            ["observationType"] = "command-timing.v1", ["clockDomain"] = "kernel", ["processId"] = Environment.ProcessId, ["spanId"] = span.Id,
            ["parentSpanId"] = span.Parent?.Id, ["phase"] = span.Phase, ["status"] = status,
            ["presentation"] = presentation,
            ["startedMilliseconds"] = Math.Round(span.Start, 3),
            ["elapsedMilliseconds"] = Math.Round(Elapsed, 3),
            ["durationMilliseconds"] = Math.Round(duration, 3), ["selfMilliseconds"] = Math.Round(self, 3)
        };
        lock (gate)
        {
            if (sealedTimeline) return;
            if (status != "started") spans.Add(record.DeepClone());
            try
            {
                // Timing belongs to the observation channel: the machine
                // SFX_TIMING record is the event. No pretty timing line reaches
                // the operator surface, and a quiet run emits nothing.
                if (capture || presentation == "machine") writer.WriteLine("SFX_TIMING " + record.ToJsonString());
                writer.Flush();
            }
            catch (IOException) { /* An observation sink cannot change execution. */ }
        }
    }

    public sealed class Span : IDisposable
    {
        internal readonly CommandTimeline Owner;
        internal readonly Span? Parent;
        internal readonly string Phase;
        internal readonly int Id;
        internal double Start;
        internal readonly List<(double Start, double End)> Children = [];
        private bool disposed;
        // A scope ending does not establish that the enclosed work succeeded.
        public string Status { get; set; } = "ended";
        internal Span(CommandTimeline owner, string phase, Span? parent, double start)
        { Owner = owner; Phase = phase; Parent = parent; Start = start; Id = Interlocked.Increment(ref owner.sequence); }
        public void IncludeStartup() => Start = 0;
        public void Dispose()
        {
            lock (Owner.gate)
            {
                if (disposed) return;
                disposed = true;
                var end = Owner.Elapsed;
                // Child spans can overlap. Charge their interval union once.
                double covered = 0, cursor = Start;
                foreach (var child in Children.OrderBy(x => x.Start))
                { var left = Math.Max(cursor, child.Start); var right = Math.Min(end, child.End); if (right > left) covered += right - left; cursor = Math.Max(cursor, right); }
                Parent?.Children.Add((Start, end));
                Current.Value = Parent;
                Owner.Emit(this, Status, end - Start, Math.Max(0, end - Start - covered));
                if (Parent is null) Owner.sealedTimeline = true;
            }
        }
    }
}
