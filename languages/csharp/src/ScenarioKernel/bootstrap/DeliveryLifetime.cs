using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// One delivery's lifetime (declared-read port rule D18). A provider registers
/// a release through <see cref="Register"/>, keyed on its identity if it keeps
/// state of its own, and the kernel runs every release once when the delivery
/// ends, last first and whatever the delivery's disposition. A release that
/// fails does not change the outcome; one registered after the end runs at
/// once. The type a provider sees is <c>Action&lt;Func&lt;ValueTask&gt;&gt;</c>,
/// so a host module needs no kernel type.
/// </summary>
public sealed class DeliveryLifetime
{
    private readonly List<Func<ValueTask>> releases = [];
    private bool ended;

    public DeliveryLifetime() => Register = Accept;

    /// <summary>The registration every provider of the delivery receives: one delegate, so its identity is the delivery's.</summary>
    public Action<Func<ValueTask>> Register { get; }

    private void Accept(Func<ValueTask> release)
    {
        if (release is null) return;
        lock (releases)
        {
            if (!ended)
            {
                releases.Add(release);
                return;
            }
        }
        _ = RunAsync(release);
    }

    /// <summary>Ends the delivery: every registered release, last first. A second end does nothing.</summary>
    public async ValueTask EndAsync()
    {
        Func<ValueTask>[] pending;
        lock (releases)
        {
            if (ended) return;
            ended = true;
            pending = [.. releases];
            releases.Clear();
        }
        for (var index = pending.Length - 1; index >= 0; index--) await RunAsync(pending[index]);
    }

    private static async Task RunAsync(Func<ValueTask> release)
    {
        try { await release(); }
        catch { /* A release cannot change the delivery's disposition. */ }
    }

    /// <summary>
    /// One delivery's lifetime at the JSON boundary (D18): a provider registers
    /// one release per name, calling <paramref name="release"/> with it; the
    /// kernel ends the delivery <paramref name="endings"/> times; a provider
    /// then registers the late names. The releases' calls are what the delivery did.
    /// </summary>
    public static async Task<JsonNode?> ReceiptAsync(
        JsonArray? registered, int endings, JsonArray? registeredAfterEnd, Action<string> release)
    {
        var lifetime = new DeliveryLifetime();
        Func<ValueTask> Releasing(string name) => () =>
        {
            release(name);
            return ValueTask.CompletedTask;
        };
        foreach (var name in registered ?? []) lifetime.Register(Releasing(name!.GetValue<string>()));
        for (var ending = 0; ending < endings; ending++) await lifetime.EndAsync();
        foreach (var name in registeredAfterEnd ?? []) lifetime.Register(Releasing(name!.GetValue<string>()));
        return null;
    }
}
