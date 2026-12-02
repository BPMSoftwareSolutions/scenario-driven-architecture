using System.Data;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The resident ground's impersonation round trip. SQL Server refuses a
/// <c>varbinary(max)</c> revert cookie, so a session that binds it leaks one
/// impersonation level per envelope and its 33rd envelope fails with "Maximum
/// impersonation nesting level exceeded (limit 32)". The binding is checked here;
/// no SDA test reaches a database (docs/testing.md, rule 8).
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
}
