using System.Text.Json;
using ScenarioKernel.Execution;

namespace ScenarioKernel.Adapters.Telemetry;

/// <summary>Writes one physical JSON line for each kernel-created observation.</summary>
public sealed class JsonLinesExecutionObserver : IExecutionObserver, IDisposable
{
    private readonly TextWriter _writer;
    private readonly JsonSerializerOptions _options;
    private readonly object _gate = new();
    private readonly bool _ownsWriter;

    public JsonLinesExecutionObserver(
        TextWriter writer,
        JsonSerializerOptions? options = null,
        bool ownsWriter = false)
    {
        _writer = writer ?? throw new ArgumentNullException(nameof(writer));
        _options = options ?? new JsonSerializerOptions(JsonSerializerDefaults.Web);
        _ownsWriter = ownsWriter;
    }

    public void Observe(ExecutionStepObservation observation)
    {
        ArgumentNullException.ThrowIfNull(observation);
        var line = JsonSerializer.Serialize(observation, _options);
        lock (_gate)
        {
            _writer.WriteLine(line);
            _writer.Flush();
        }
    }

    public void Dispose()
    {
        if (_ownsWriter) _writer.Dispose();
    }
}
