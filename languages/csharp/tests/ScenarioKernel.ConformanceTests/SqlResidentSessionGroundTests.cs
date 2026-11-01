using System.Data;
using Microsoft.Data.SqlClient;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The resident ground's impersonation round trip. SQL Server refuses a
/// <c>varbinary(max)</c> revert cookie, so a session that binds it leaks one
/// impersonation level per envelope and its 33rd envelope fails with "Maximum
/// impersonation nesting level exceeded (limit 32)". The binding is checked in
/// CI; the gated live vector runs more than 32 envelopes on one connection.
/// </summary>
public sealed class SqlResidentSessionGroundTests
{
    [Fact]
    public void The_revert_cookie_is_bound_as_varbinary_8000()
    {
        using var command = SqlResidentSessionGround.RevertCommand(null, null, [1, 2, 3], 600000);

        var cookie = command.Parameters["@cookie"];
        Assert.Equal("REVERT WITH COOKIE = @cookie;", command.CommandText);
        Assert.Equal(SqlDbType.VarBinary, cookie.SqlDbType);
        Assert.Equal(8000, cookie.Size);
    }

    [SqlServerFact]
    public async Task Forty_envelopes_on_one_connection_each_return_to_the_boot_user()
    {
        await using var connection = new SqlConnection(new SqlConnectionStringBuilder(
            Environment.GetEnvironmentVariable("SDA_SQLSERVER_TEST_CONNECTION")) { Pooling = false }.ConnectionString);
        await connection.OpenAsync();
        var bootUser = await UserNameAsync(connection, null);
        var impersonation = "DECLARE @cookie varbinary(8000); EXECUTE AS USER = N'"
            + bootUser.Replace("'", "''") + "' WITH COOKIE INTO @cookie; SELECT @cookie AS cookie;";

        for (var envelope = 1; envelope <= 40; envelope++)
        {
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync();
            var cookie = await SqlResidentSessionGround.ImpersonateAsync(
                connection, transaction, impersonation, 600000, CancellationToken.None);
            Assert.NotNull(cookie);
            await SqlResidentSessionGround.RevertAsync(connection, transaction, cookie, 600000, CancellationToken.None);
            await transaction.RollbackAsync();
            Assert.Equal(bootUser, await UserNameAsync(connection, null));
        }
    }

    private static async Task<string> UserNameAsync(SqlConnection connection, SqlTransaction? transaction)
    {
        await using var command = new SqlCommand("SELECT USER_NAME();", connection, transaction);
        return (string)(await command.ExecuteScalarAsync())!;
    }
}
