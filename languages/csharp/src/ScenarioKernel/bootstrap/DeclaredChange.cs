using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;
using ScenarioKernel.Adapters.Schema;

namespace ScenarioKernel.Bootstrap;

public sealed record DeclaredChangeExecutionResult(JsonArray Recordsets, int GuardsRestored);

/// <summary>
/// The governed declared-change engine: the C# home of the same vocabulary the
/// Node and Python executors resolve. An envelope names a change kind; the
/// authority's admission row grants exactly one installer procedure and named
/// guard sets; the payload is admitted against the declared payload contracts;
/// the procedure runs in the caller's serializable transaction with guard
/// suspension and restore-required; the result recordsets are admitted against
/// the declared result contract. Every refusal is a declared code; no statement
/// is built from user data.
/// </summary>
public sealed class DeclaredChangePlan : IDisposable
{
    public required JsonObject Change { get; init; }
    public required JsonObject Kind { get; init; }
    public required JsonObject Admission { get; init; }
    public required JsonObject Entry { get; init; }
    public required JsonObject Parameters { get; init; }
    public required IReadOnlyList<JsonObject> Guards { get; init; }
    public required string AuthorityDigest { get; init; }
    public required string ParametersDigest { get; init; }
    public required string AdmissionContract { get; init; }
    public required string ResultContract { get; init; }
    public required SemanticContractCatalogAdmission Contracts { get; init; }
    public JsonObject? AdmissionResult { get; set; }

    public string ChangeId => Entry["changeId"]!.GetValue<string>();
    public string ChangeKind => Kind["changeKind"]!.GetValue<string>();

    public void Dispose() => Contracts.Dispose();
}

public static class DeclaredChange
{
    private static readonly JsonSerializerOptions Compact = new()
    {
        WriteIndented = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly System.Text.RegularExpressions.Regex ParameterName =
        new("^[A-Za-z_][A-Za-z0-9_]{0,127}$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    private static readonly System.Text.RegularExpressions.Regex VerificationPath =
        new("^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    [System.Diagnostics.CodeAnalysis.DoesNotReturn]
    private static void Fail(string code) => throw new InvalidOperationException(code);

    private static string? Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;

    private static bool Identifier(string? value) =>
        !string.IsNullOrEmpty(value) && value.Length <= 128 && !value.Contains('\0');

    private static JsonObject One(JsonNode? entries, string key, string? value, string code)
    {
        if (string.IsNullOrEmpty(value)) Fail(code);
        var matches = (entries as JsonArray)?.OfType<JsonObject>()
            .Where(entry => entry[key]?.GetValue<string>() == value).ToList() ?? [];
        if (matches.Count != 1) Fail(code + ":" + value);
        return matches[0];
    }

    private static string Canonical(JsonNode? value) => value switch
    {
        JsonArray array => "[" + string.Join(",", array.Select(Canonical)) + "]",
        JsonObject source => "{" + string.Join(",", source
            .OrderBy(member => member.Key, StringComparer.Ordinal)
            .Select(member => JsonSerializer.Serialize(member.Key, Compact) + ":" + Canonical(member.Value))) + "}",
        null => "null",
        _ => value.ToJsonString(Compact)
    };

    public static string Digest(JsonNode? value) =>
        "sha256:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Canonical(value)))).ToLowerInvariant();

    /// <summary>The envelope law, shared with the runner's pre-connection refusal.</summary>
    public static void ValidateEnvelope(JsonObject change)
    {
        var payload = change["payload"] as JsonObject;
        var changeKind = Text(change["changeKind"]);
        if (Text(change["contractId"]) != "declared-change.v1" || changeKind is null || payload is null
            || change.Any(member => member.Key is not ("contractId" or "changeKind" or "payload")))
            Fail("DECLARED_CHANGE_ENVELOPE_INVALID");
    }

    private static SemanticContractCatalogAdmission Contracts(
        JsonObject authority, out HashSet<string> contractIds, out JsonObject contracts)
    {
        contracts = new JsonObject();
        contractIds = new HashSet<string>(StringComparer.Ordinal);
        if (authority["changeContracts"] is JsonObject declared)
        {
            foreach (var entry in declared)
            {
                if (entry.Value is null) continue;
                contractIds.Add(entry.Key);
                contracts[entry.Key] = new JsonObject { ["schema"] = entry.Value.DeepClone() };
            }
        }
        return new SemanticContractCatalogAdmission(new JsonObject { ["contracts"] = contracts });
    }

    public static async Task<DeclaredChangePlan> PrepareAsync(
        JsonObject authority, JsonObject change, CancellationToken cancellationToken = default)
    {
        ValidateEnvelope(change);
        var changeKind = change["changeKind"]!.GetValue<string>();
        var payload = change["payload"]!.AsObject();
        var kind = One(authority["changeKinds"], "changeKind", changeKind, "DECLARED_CHANGE_KIND_NOT_ADMITTED");
        var admission = One(authority["changeAdmissions"], "admissionId",
            Text(kind["admissionId"]), "DECLARED_CHANGE_ADMISSION_REQUIRED");
        if (Text(admission["lifecycle"]) != "ADMITTED"
            || Text(admission["changeKind"]) != Text(kind["changeKind"])
            || Text(admission["payloadContract"]) != Text(kind["payloadContract"])
            || Text(payload["contractId"]) != Text(kind["payloadContract"]))
            Fail("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH:" + changeKind);
        var contracts = Contracts(authority, out var contractIds, out _);
        var payloadContract = Text(kind["payloadContract"])!;
        var admissionContract = Text(admission["payloadAdmissionContract"])
            ?? throw new InvalidOperationException("DECLARED_CHANGE_ADMISSION_CONTRACT_REQUIRED");
        if (!contractIds.Contains(payloadContract)) Fail("DECLARED_CHANGE_CONTRACT_NOT_DECLARED:" + payloadContract);
        if (!contractIds.Contains(admissionContract)) Fail("DECLARED_CHANGE_CONTRACT_NOT_DECLARED:" + admissionContract);
        if (!await contracts.AdmitsAsync(payloadContract, payload, cancellationToken).ConfigureAwait(false)
            || !await contracts.AdmitsAsync(admissionContract, payload, cancellationToken).ConfigureAwait(false))
            Fail("DECLARED_CHANGE_INPUT_REJECTED:" + changeKind);
        var install = kind["install"] as JsonObject;
        if (install is null || Text(install["changeId"]) is null || Text(install["parameterName"]) is null
            || Text(admission["changeId"]) != Text(install["changeId"])
            || Text(admission["parameterName"]) != Text(install["parameterName"]))
            Fail("DECLARED_CHANGE_INSTALL_NOT_GRANTED:" + changeKind);
        var privileges = admission["privileges"] as JsonObject;
        var executeProcedure = privileges?["executeProcedure"] as JsonObject;
        var suspendGuards = privileges?["suspendGuardSets"] as JsonArray;
        if (privileges is null
            || privileges.Any(member => member.Key is not ("executeProcedure" or "suspendGuardSets"))
            || executeProcedure is null
            || executeProcedure.Any(member => member.Key is not ("sourceKind" or "name"))
            || suspendGuards is null
            || suspendGuards.Any(entry => Text(entry) is null))
            Fail("DECLARED_CHANGE_PRIVILEGES_REQUIRED:" + changeKind);
        var suspendGuardSets = suspendGuards!.Select(entry => Text(entry)!).ToHashSet(StringComparer.Ordinal);
        var admitReadId = Text(admission["readId"]) ?? throw new InvalidOperationException("DECLARED_CHANGE_ADMISSION_READ_REQUIRED");
        var read = One(authority["reads"], "readId", admitReadId, "DECLARED_CHANGE_ADMISSION_READ_REQUIRED");
        if (Text(read["classification"]) != "observation") Fail("DECLARED_CHANGE_ADMISSION_READ_REQUIRED:" + changeKind);
        var resultContract = Text(admission["resultContract"])
            ?? throw new InvalidOperationException("DECLARED_CHANGE_RESULT_CONTRACT_REQUIRED");
        if (!contractIds.Contains(resultContract)) Fail("DECLARED_CHANGE_CONTRACT_NOT_DECLARED:" + resultContract);
        ValidateVerification(kind["verification"], payload);
        var changeId = Text(install["changeId"])!;
        var matches = (authority["changeOperations"] as JsonArray)?.OfType<JsonObject>()
            .Where(entry => Text(entry["changeId"]) == changeId).ToList() ?? [];
        if (matches.Count == 0) Fail("DECLARED_CHANGE_NOT_DECLARED:" + changeId);
        if (matches.Count > 1) Fail("DECLARED_CHANGE_ID_DUPLICATED:" + changeId);
        var entry = (JsonObject)matches[0].DeepClone();
        var procedureName = Text(entry["operation"]?["name"]);
        if (Text(entry["sourceKind"]) != Text(executeProcedure!["sourceKind"])
            || Text(entry["operation"]?["kind"]) != "procedure"
            || procedureName != Text(executeProcedure["name"]))
            Fail("DECLARED_CHANGE_INSTALL_NOT_GRANTED:" + changeKind);
        if (Text(entry["classification"]) != "effect") Fail("DECLARED_CHANGE_EFFECT_REQUIRED:" + changeId);
        if (Text(entry["sourceKind"]) != "tsql") Fail("DECLARED_CHANGE_SOURCE_NOT_SUPPORTED:" + Text(entry["sourceKind"]));
        var installerResultContract = Text(entry["resultContract"])
            ?? throw new InvalidOperationException("DECLARED_CHANGE_RESULT_CONTRACT_REQUIRED");
        if (!contractIds.Contains(installerResultContract)) Fail("DECLARED_CHANGE_CONTRACT_NOT_DECLARED:" + installerResultContract);
        if (Text(entry["scope"]?["transaction"]) != "required" || Text(entry["scope"]?["isolation"]) != "serializable")
            Fail("DECLARED_CHANGE_SCOPE_REQUIRED:" + changeId);
        var procedureSegments = procedureName?.Split('.') ?? [];
        if (procedureSegments.Length != 2 || !procedureSegments.All(Identifier))
            Fail("DECLARED_CHANGE_PROCEDURE_REQUIRED:" + changeId);
        var declaredParameters = entry["parameters"] as JsonArray;
        if (declaredParameters is null || declaredParameters.Count == 0)
            Fail("DECLARED_CHANGE_PARAMETERS_REQUIRED:" + changeId);
        var parameterName = Text(install["parameterName"])!;
        if (declaredParameters.Count != 1
            || Text(declaredParameters[0]?["name"]) != parameterName
            || Text(declaredParameters[0]?["contract"]) != payloadContract)
            Fail("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH:" + changeKind);
        var parameters = new JsonObject { [parameterName] = payload.DeepClone() };
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var parameter in declaredParameters.OfType<JsonObject>())
        {
            var name = Text(parameter["name"]);
            if (name is null || !ParameterName.IsMatch(name) || !names.Add(name)
                || Text(parameter["binding"]) != "parameter" || Text(parameter["encoding"]) != "json")
                Fail("DECLARED_CHANGE_PARAMETER_INVALID:" + changeId);
            var contractId = Text(parameter["contract"]);
            if (contractId is null || !contractIds.Contains(contractId)
                || !await contracts.AdmitsAsync(contractId, parameters[name], cancellationToken).ConfigureAwait(false))
                Fail("DECLARED_CHANGE_INPUT_REJECTED:" + name);
        }
        if (parameters.Any(member => !names.Contains(member.Key))) Fail("DECLARED_CHANGE_PARAMETER_UNDECLARED:" + changeId);
        var preconditions = entry["preconditions"] as JsonArray;
        if (preconditions is null) Fail("DECLARED_CHANGE_PRECONDITIONS_REQUIRED:" + changeId);
        var guards = new List<JsonObject>();
        var guardNames = new HashSet<string>(StringComparer.Ordinal);
        foreach (var condition in preconditions.OfType<JsonObject>())
        {
            var guardSet = Text(condition["declaredGuardSuspension"]);
            if (guardSet is null || condition["restoreRequired"]?.GetValue<bool>() != true)
                Fail("DECLARED_CHANGE_GUARD_RESTORE_REQUIRED:" + changeId);
            if (!suspendGuardSets.Contains(guardSet)) Fail("DECLARED_CHANGE_GUARD_NOT_GRANTED:" + guardSet);
            var sets = (authority["guardSuspensions"] as JsonArray)?.OfType<JsonObject>()
                .Where(candidate => Text(candidate["guardSetId"]) == guardSet).ToList() ?? [];
            var setGuards = sets.Count == 1 ? sets[0]["guards"] as JsonArray : null;
            if (setGuards is null)
                Fail("DECLARED_CHANGE_GUARD_SET_NOT_DECLARED:" + guardSet);
            foreach (var guard in setGuards!.OfType<JsonObject>())
            {
                var schema = Text(guard["schema"]);
                var table = Text(guard["table"]);
                var trigger = Text(guard["trigger"]);
                if (!Identifier(schema) || !Identifier(table) || !Identifier(trigger))
                    Fail("DECLARED_CHANGE_GUARD_INVALID:" + guardSet);
                var key = JsonSerializer.Serialize(new[] { schema, table, trigger }, Compact);
                if (!guardNames.Add(key)) Fail("DECLARED_CHANGE_GUARD_DUPLICATED:" + key);
                guards.Add((JsonObject)guard.DeepClone());
            }
        }
        return new DeclaredChangePlan
        {
            Change = (JsonObject)change.DeepClone(),
            Kind = (JsonObject)kind.DeepClone(),
            Admission = (JsonObject)admission.DeepClone(),
            Entry = entry,
            Parameters = parameters,
            Guards = guards,
            AuthorityDigest = Digest(authority),
            ParametersDigest = Digest(change),
            // The admitted row is validated against the admission's declared
            // result contract (change-admitted.v1); the installer recordsets are
            // validated against the operation's declared result contract.
            AdmissionContract = resultContract,
            ResultContract = installerResultContract,
            Contracts = contracts
        };
    }

    /// <summary>The kind's bounded verification recipe; validated fail-closed at prepare time.</summary>
    private static void ValidateVerification(JsonNode? recipe, JsonObject payload)
    {
        var declared = recipe as JsonObject;
        if (declared is null) Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        var kind = Text(declared["kind"]);
        var allowed = kind == "capability-fixtures"
            ? new[] { "kind", "capabilityPath", "scenarioPath", "fixturesPath" }
            : kind == "capability-invocation"
                ? new[] { "kind", "capabilityPath", "inputPath", "expectedPath", "dispositionPath" }
                : [];
        if (allowed.Length == 0 || declared.Any(member => !allowed.Contains(member.Key))
            || declared.Any(member => member.Key != "kind" && (Text(member.Value) is null || !VerificationPath.IsMatch(Text(member.Value)!))))
            Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        var capabilityPath = Text(declared["capabilityPath"]);
        if (capabilityPath is null || Text(At(payload, capabilityPath)) is null) Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        if (kind == "capability-invocation")
        {
            var inputPath = Text(declared["inputPath"]);
            var dispositionPath = Text(declared["dispositionPath"]);
            if (inputPath is null || dispositionPath is null) Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            if (At(payload, inputPath) is not JsonObject || Text(At(payload, dispositionPath)) is null)
                Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            return;
        }
        var scenarioPath = Text(declared["scenarioPath"]);
        var fixturesPath = Text(declared["fixturesPath"]);
        var fixtures = fixturesPath is null ? null : At(payload, fixturesPath) as JsonArray;
        if (scenarioPath is null || fixturesPath is null || Text(At(payload, scenarioPath)) is null
            || fixtures is null || fixtures.Count == 0)
            Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        foreach (var fixture in fixtures!.OfType<JsonObject>())
        {
            var expected = fixture["expected"] as JsonObject;
            var assertions = expected?["outcomeAssertions"] as JsonArray;
            if (Text(fixture["fixtureId"]) is null || fixture["input"] is not JsonObject || expected is null
                || Text(expected["disposition"]) != "terminated" || Text(expected["terminalScenarioId"]) is null
                || assertions is null || assertions.Count == 0)
                Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            foreach (var assertion in assertions!.OfType<JsonObject>())
                if (Text(assertion["operator"]) != "equals" || Text(assertion["path"]) is null
                    || !VerificationPath.IsMatch(Text(assertion["path"])!) || assertion["value"] is null)
                    Fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        }
    }

    private static JsonNode? At(JsonNode? source, string path) =>
        path.Split('.').Aggregate(source, (current, segment) => current?[segment]);

    public static async Task<JsonObject> AdmitAsync(
        DeclaredChangePlan plan, DataAccess access, CancellationToken cancellationToken = default)
    {
        var admission = await access.ReadAsync(
            plan.Admission["readId"]!.GetValue<string>(), plan.Change["payload"],
            new JsonObject { ["retainObjects"] = false });
        var recordsets = admission["recordsets"] as JsonArray;
        var rows = recordsets?.Count == 1 ? recordsets[0] as JsonArray : null;
        if (admission["truncated"]?.GetValue<bool>() == true || rows is null || rows.Count != 1
            || Text(rows[0]?["disposition"]) != "ADMITTED"
            || !await plan.Contracts.AdmitsAsync(plan.AdmissionContract, recordsets, cancellationToken).ConfigureAwait(false))
            Fail("DECLARED_CHANGE_ADMISSION_HELD:" + plan.ChangeKind + ":"
                + (Text(rows?[0]?["reason"]) ?? "ADMITTED_RESULT_REQUIRED"));
        plan.AdmissionResult = (JsonObject)rows![0]!.DeepClone();
        return plan.AdmissionResult;
    }

    public static async Task<DeclaredChangeExecutionResult> ExecuteAsync(
        DeclaredChangePlan plan, SqlConnection connection, SqlTransaction transaction,
        int requestTimeoutMs, CancellationToken cancellationToken = default)
    {
        await AssertScopeAsync(connection, transaction, requestTimeoutMs, cancellationToken).ConfigureAwait(false);
        var observed = new List<(JsonObject Guard, JsonObject State)>();
        foreach (var guard in plan.Guards)
            observed.Add((guard, await ObserveGuardAsync(connection, transaction, guard, requestTimeoutMs, cancellationToken).ConfigureAwait(false)));
        Exception? failure = null;
        JsonArray? recordsets = null;
        try
        {
            foreach (var (guard, state) in observed)
            {
                if (state["is_disabled"]?.GetValue<bool>() != true)
                    await ToggleGuardAsync(connection, transaction, guard, "DISABLE", requestTimeoutMs, cancellationToken).ConfigureAwait(false);
            }
            recordsets = new JsonArray();
            await using (var command = new SqlCommand(plan.Entry["operation"]!["name"]!.GetValue<string>(), connection, transaction)
            {
                CommandType = System.Data.CommandType.StoredProcedure,
                CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
            })
            {
                foreach (var parameter in plan.Entry["parameters"]!.AsArray().OfType<JsonObject>())
                {
                    var name = parameter["name"]!.GetValue<string>();
                    command.Parameters.Add(new SqlParameter("@" + name, System.Data.SqlDbType.NVarChar, -1)
                    {
                        Value = plan.Parameters[name]!.ToJsonString(Compact)
                    });
                }
                var returnValue = new SqlParameter("@return_value", System.Data.SqlDbType.Int)
                {
                    Direction = System.Data.ParameterDirection.ReturnValue
                };
                command.Parameters.Add(returnValue);
                await using (var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false))
                {
                    do
                    {
                        var rows = new JsonArray();
                        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
                        {
                            var row = new JsonObject();
                            for (var index = 0; index < reader.FieldCount; index++)
                                row[reader.GetName(index)] = DatabaseReadSession.NormalizeSql(reader.GetValue(index));
                            rows.Add(row);
                        }
                        recordsets.Add(rows);
                    }
                    while (await reader.NextResultAsync(cancellationToken).ConfigureAwait(false));
                }
                if (returnValue.Value is not int returnCode || returnCode != 0
                    || !await plan.Contracts.AdmitsAsync(plan.ResultContract, recordsets, cancellationToken).ConfigureAwait(false))
                    Fail("DECLARED_CHANGE_RESULT_REJECTED:" + plan.ChangeId);
            }
            await AssertScopeAsync(connection, transaction, requestTimeoutMs, cancellationToken).ConfigureAwait(false);
        }
        catch (Exception error)
        {
            failure = error;
        }
        finally
        {
            try
            {
                foreach (var (guard, state) in observed)
                {
                    var current = await ObserveGuardAsync(connection, transaction, guard, requestTimeoutMs, cancellationToken).ConfigureAwait(false);
                    if (current["object_id"]?.GetValue<long>() != state["object_id"]?.GetValue<long>()
                        || current["parent_id"]?.GetValue<long>() != state["parent_id"]?.GetValue<long>()
                        || Text(current["definition_digest"]) != Text(state["definition_digest"]))
                        Fail("DECLARED_CHANGE_GUARD_CHANGED:" + Text(guard["trigger"]));
                    if (current["is_disabled"]?.GetValue<bool>() != state["is_disabled"]?.GetValue<bool>())
                        await ToggleGuardAsync(connection, transaction, guard,
                            state["is_disabled"]?.GetValue<bool>() == true ? "DISABLE" : "ENABLE",
                            requestTimeoutMs, cancellationToken).ConfigureAwait(false);
                    var restored = await ObserveGuardAsync(connection, transaction, guard, requestTimeoutMs, cancellationToken).ConfigureAwait(false);
                    if (restored["is_disabled"]?.GetValue<bool>() != state["is_disabled"]?.GetValue<bool>()
                        || restored["object_id"]?.GetValue<long>() != state["object_id"]?.GetValue<long>()
                        || Text(restored["definition_digest"]) != Text(state["definition_digest"]))
                        Fail("DECLARED_CHANGE_GUARD_NOT_RESTORED:" + Text(guard["trigger"]));
                }
            }
            catch (Exception restoreError)
            {
                failure = failure is null ? restoreError
                    : new AggregateException("DECLARED_CHANGE_AND_GUARD_RESTORE_FAILED", failure, restoreError);
            }
        }
        if (failure is not null) throw failure;
        return new DeclaredChangeExecutionResult(recordsets!, observed.Count);
    }

    private static async Task AssertScopeAsync(
        SqlConnection connection, SqlTransaction transaction, int requestTimeoutMs, CancellationToken cancellationToken)
    {
        await using var command = new SqlCommand(
            "SELECT @@TRANCOUNT AS transaction_count, XACT_STATE() AS transaction_state, " +
            "transaction_isolation_level AS isolation_level FROM sys.dm_exec_sessions WHERE session_id=@@SPID;",
            connection, transaction)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var valid = await reader.ReadAsync(cancellationToken).ConfigureAwait(false)
            && Convert.ToInt64(reader.GetValue(0)) == 1
            && Convert.ToInt32(reader.GetValue(1)) == 1
            && Convert.ToInt32(reader.GetValue(2)) == 4;
        await reader.CloseAsync();
        if (!valid) Fail("DECLARED_CHANGE_TRANSACTION_REQUIRED");
    }

    private static async Task<JsonObject> ObserveGuardAsync(
        SqlConnection connection, SqlTransaction transaction, JsonObject guard,
        int requestTimeoutMs, CancellationToken cancellationToken)
    {
        await using var command = new SqlCommand(
            "SELECT t.object_id, t.parent_id, t.is_disabled, " +
            "CONVERT(varchar(64), HASHBYTES('SHA2_256', m.definition), 2) AS definition_digest " +
            "FROM sys.triggers t JOIN sys.tables p ON p.object_id=t.parent_id " +
            "JOIN sys.schemas s ON s.schema_id=p.schema_id " +
            "JOIN sys.sql_modules m ON m.object_id=t.object_id " +
            "WHERE s.name=@schema AND p.name=@table AND t.name=@trigger;",
            connection, transaction)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        command.Parameters.Add(new SqlParameter("@schema", System.Data.SqlDbType.NVarChar, 128) { Value = guard["schema"]!.GetValue<string>() });
        command.Parameters.Add(new SqlParameter("@table", System.Data.SqlDbType.NVarChar, 128) { Value = guard["table"]!.GetValue<string>() });
        command.Parameters.Add(new SqlParameter("@trigger", System.Data.SqlDbType.NVarChar, 128) { Value = guard["trigger"]!.GetValue<string>() });
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        if (!await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            Fail("DECLARED_CHANGE_GUARD_NOT_FOUND:" + Text(guard["trigger"]));
        var state = new JsonObject
        {
            ["object_id"] = Convert.ToInt64(reader.GetValue(0)),
            ["parent_id"] = Convert.ToInt64(reader.GetValue(1)),
            ["is_disabled"] = Convert.ToBoolean(reader.GetValue(2)),
            ["definition_digest"] = reader.GetValue(3) is DBNull ? null : Convert.ToString(reader.GetValue(3), CultureInfo.InvariantCulture)
        };
        await reader.CloseAsync();
        return state;
    }

    private static async Task ToggleGuardAsync(
        SqlConnection connection, SqlTransaction transaction, JsonObject guard, string action,
        int requestTimeoutMs, CancellationToken cancellationToken)
    {
        var statement = action + " TRIGGER " + Quote(guard["schema"]!.GetValue<string>()) + "." + Quote(guard["trigger"]!.GetValue<string>())
            + " ON " + Quote(guard["schema"]!.GetValue<string>()) + "." + Quote(guard["table"]!.GetValue<string>()) + ";";
        await using var command = new SqlCommand(statement, connection, transaction)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    private static string Quote(string identifier) => "[" + identifier.Replace("]", "]]", StringComparison.Ordinal) + "]";
}
