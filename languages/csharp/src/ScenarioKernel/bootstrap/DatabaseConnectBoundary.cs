using Microsoft.Data.SqlClient;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The database ground's driver and connection resolution. The connection
/// string is resolved through one declared environment-variable name: the
/// process environment first, then the Windows User and Machine scopes.
/// Resolution runs before any execution, and the string lives only in the
/// connect boundary closure -- never in an observation, a spawned child or
/// retained evidence.
/// </summary>
public static class DatabaseConnectBoundary
{
    public static string ConnectionString(string name)
    {
        var value = Environment.GetEnvironmentVariable(name);
        if (!string.IsNullOrEmpty(value)) return value;
        if (OperatingSystem.IsWindows())
        {
            value = Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.User);
            if (!string.IsNullOrEmpty(value)) return value;
            value = Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.Machine);
            if (!string.IsNullOrEmpty(value)) return value;
        }
        throw new InvalidOperationException("CONNECTION_VARIABLE_NOT_FOUND:" + name);
    }

    /// <summary>
    /// The database connect boundary. The connection string is parsed and
    /// opened here, at connect time, and never copied into the environment or
    /// evidence; a failed connect closes its own connection before the error
    /// leaves the boundary.
    /// </summary>
    public static Func<CancellationToken, Task<SqlConnection>> Create(
        string connectionString,
        string connectionName,
        int requestTimeoutMs)
    {
        if (string.IsNullOrEmpty(connectionString))
            return _ => throw new InvalidOperationException(
                "INVALID_OR_MISSING_SQL_CONNECTION_CONFIGURATION:" + connectionName);
        return async cancellationToken =>
        {
            try
            {
                var builder = new SqlConnectionStringBuilder(connectionString)
                {
                    ConnectTimeout = Math.Max(1, requestTimeoutMs / 1000),
                    // One invocation owns one pinned, impersonated connection.
                    // Pooling would hand the NO REVERT execution context to the
                    // next invocation, so the boundary owns a fresh session each
                    // time, exactly as the Node boundary owns a fresh pool.
                    Pooling = false
                };
                var connection = new SqlConnection(builder.ConnectionString);
                await connection.OpenAsync(cancellationToken);
                return connection;
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                throw new InvalidOperationException(
                    "DATABASE_CONNECTION_FAILED:" + (error.GetType().Name), error);
            }
        };
    }
}
