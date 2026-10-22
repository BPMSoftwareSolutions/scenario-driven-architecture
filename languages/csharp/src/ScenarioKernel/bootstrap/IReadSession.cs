using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The provider-neutral read session the boot, carrier and invocation resolve.
/// The SQL Server session is one implementation; a JSON or MySQL session can
/// satisfy the same contract without changing any caller.
/// </summary>
public interface IReadSession
{
    JsonObject? Authority { get; }

    Task<JsonObject> QueryAsync(
        string statement,
        JsonObject? options,
        CancellationToken cancellationToken = default);
}
