using System.Data;
using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The governed write execution class host binding. A declared change resolves
/// and admits against the selected boot authority and executes in its own
/// explicit serializable transaction with the exclusive model pin, guard
/// suspension and restore-required, and declared result-contract validation.
/// The receipt carries the admitted before-state and the installer recordsets
/// (actual post-write state). `install` commits; `preflight` proves the same
/// write and rolls it back, so the mode is visible in the receipt. No writer is
/// invented: the estate's admitted change vocabulary names every installer.
/// </summary>
public static class DeclaredChangeRunner
{
    public static DeclaredChangeExecution Create(KernelBootConfiguration bootConfiguration, string? mode = null)
    {
        var resolvedMode = mode ?? bootConfiguration.DeclaredChangeMode;
        if (resolvedMode is not ("preflight" or "install"))
            throw new InvalidOperationException("DECLARED_CHANGE_RUNNER_MODE_INVALID");
        return (change, cancellationToken) => ExecuteAsync(change, bootConfiguration, resolvedMode, cancellationToken);
    }

    public static async ValueTask<JsonObject?> ExecuteAsync(
        JsonObject change, KernelBootConfiguration bootConfiguration, string mode, CancellationToken cancellationToken)
    {
        if (mode is not ("preflight" or "install")) throw new InvalidOperationException("DECLARED_CHANGE_RUNNER_MODE_INVALID");
        DeclaredChange.ValidateEnvelope(change);
        var connectionString = DatabaseConnectBoundary.ConnectionString(bootConfiguration);
        var connect = DatabaseConnectBoundary.Create(
            connectionString, bootConfiguration.ConnectionCredentialReference, bootConfiguration.RequestTimeoutMs);
        await using var connection = await connect(cancellationToken).ConfigureAwait(false);
        await using var transaction = (SqlTransaction)await connection
            .BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken).ConfigureAwait(false);
        DeclaredChangePlan? plan = null;
        var committed = false;
        try
        {
            var pinned = await DatabaseReadSession.PinModelAsync(connection, transaction, cancellationToken,
                bootConfiguration.RequestTimeoutMs, lockMode: "Shared").ConfigureAwait(false);
            var dataAccess = await DataAccess.CreateAsync((statement, input, options) =>
                DatabaseReadSession.QueryPinnedAsync(connection, transaction, pinned, statement, input, options,
                    bootConfiguration.RequestTimeoutMs, cancellationToken)).ConfigureAwait(false);
            plan = await DeclaredChange.PrepareAsync(dataAccess.Authority, change, cancellationToken).ConfigureAwait(false);
            var before = await DeclaredChange.AdmitAsync(plan, dataAccess, cancellationToken).ConfigureAwait(false);
            var result = await DeclaredChange.ExecuteAsync(plan, connection, transaction,
                bootConfiguration.RequestTimeoutMs, cancellationToken).ConfigureAwait(false);
            if (mode == "install")
            {
                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
                committed = true;
            }
            return Receipt(plan, pinned, mode, committed, before, result);
        }
        finally
        {
            if (!committed)
            {
                try { await transaction.RollbackAsync(CancellationToken.None).ConfigureAwait(false); } catch { /* the session is closing */ }
            }
            plan?.Dispose();
        }
    }

    /// <summary>
    /// The mutation receipt: the admitted before-state and the installer
    /// recordsets (actual post-write state), plus the provisioned execute
    /// grants only when the change declared any.
    /// </summary>
    internal static JsonObject Receipt(
        DeclaredChangePlan plan, JsonObject pinned, string mode, bool committed,
        JsonObject before, DeclaredChangeExecutionResult result)
    {
        var receipt = new JsonObject
        {
            ["contractId"] = "declared-change-receipt.v1",
            ["changeId"] = plan.ChangeId,
            ["changeKind"] = plan.ChangeKind,
            ["authorityDigest"] = plan.AuthorityDigest,
            ["parametersDigest"] = plan.ParametersDigest,
            ["modelId"] = pinned["estate_model_pk"]!.GetValue<long>().ToString(CultureInfo.InvariantCulture),
            ["mode"] = mode,
            ["disposition"] = committed ? "COMMITTED" : "ROLLED_BACK",
            ["guardsRestored"] = result.GuardsRestored,
            ["before"] = before.DeepClone(),
            ["result"] = result.Recordsets
        };
        if (result.Grants is { Count: > 0 }) receipt["grants"] = result.Grants;
        return receipt;
    }
}
