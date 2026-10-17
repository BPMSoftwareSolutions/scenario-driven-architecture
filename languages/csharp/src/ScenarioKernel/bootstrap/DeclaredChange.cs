using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;
using ScenarioKernel.Adapters.Schema;

namespace ScenarioKernel.Bootstrap;

public sealed record DeclaredChangeExecutionResult(JsonArray Recordsets, int GuardsRestored, JsonArray? Grants);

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
    public required IReadOnlyList<string> GrantTargets { get; init; }
    public string? Grantee { get; init; }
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

    private static readonly System.Text.RegularExpressions.Regex GrantTargetName =
        new("^[A-Za-z_][A-Za-z0-9_]*\\.[A-Za-z_][A-Za-z0-9_]*$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    private static readonly System.Text.RegularExpressions.Regex GrantName =
        new("^[A-Za-z_][A-Za-z0-9_]*$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);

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
            || change.Any(member => member.Key is not ("contractId" or "changeKind" or "payload" or "grantExecuteOn")))
            Fail("DECLARED_CHANGE_ENVELOPE_INVALID");
        GrantTargets(change);
    }

    /// <summary>
    /// The optional declared grant targets: schema-qualified object names the
    /// change created or altered and to which the runner provisions EXECUTE for
    /// the admission's declared grantee. Validated as identifiers only; the
    /// caller's text never reaches a statement.
    /// </summary>
    private static IReadOnlyList<string> GrantTargets(JsonObject change)
    {
        var changeKind = Text(change["changeKind"]);
        if (!change.ContainsKey("grantExecuteOn")) return [];
        var targets = change["grantExecuteOn"] as JsonArray;
        if (targets is null || targets.Count == 0)
            Fail("DECLARED_CHANGE_GRANT_TARGET_INVALID:" + changeKind);
        var validated = new List<string>(targets.Count);
        foreach (var entry in targets)
        {
            var target = entry is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
            if (target is null || !GrantTargetName.IsMatch(target))
                Fail("DECLARED_CHANGE_GRANT_TARGET_INVALID:" + changeKind);
            validated.Add(target);
        }
        return validated;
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
        var declaredGrantee = privileges is not null && privileges.ContainsKey("grantExecuteTo")
            ? Text(privileges["grantExecuteTo"]) : null;
        if (privileges is null
            || privileges.Any(member => member.Key is not ("executeProcedure" or "suspendGuardSets" or "grantExecuteTo"))
            || executeProcedure is null
            || executeProcedure.Any(member => member.Key is not ("sourceKind" or "name"))
            || suspendGuards is null
            || suspendGuards.Any(entry => Text(entry) is null)
            || (privileges.ContainsKey("grantExecuteTo")
                && (declaredGrantee is null || !GrantName.IsMatch(declaredGrantee))))
            Fail("DECLARED_CHANGE_PRIVILEGES_REQUIRED:" + changeKind);
        var grantee = declaredGrantee;
        var grantTargets = GrantTargets(change);
        if (grantTargets.Count > 0 && grantee is null)
            Fail("DECLARED_CHANGE_GRANT_NOT_GRANTED:" + changeKind);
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
            GrantTargets = grantTargets,
            Grantee = grantee,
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

    public static Task<DeclaredChangeExecutionResult> ExecuteAsync(
        DeclaredChangePlan plan, SqlConnection connection, SqlTransaction transaction,
        int requestTimeoutMs, CancellationToken cancellationToken = default) =>
        ExecuteAsync(plan, new SqlDeclaredChangeSession(connection, transaction, requestTimeoutMs), cancellationToken);

    internal static async Task<DeclaredChangeExecutionResult> ExecuteAsync(
        DeclaredChangePlan plan, IDeclaredChangeSession session, CancellationToken cancellationToken)
    {
        await AssertScopeAsync(session, cancellationToken).ConfigureAwait(false);
        DateTime? observedAt = null;
        if (plan.GrantTargets.Count > 0)
            observedAt = await CaptureGrantObservedAtAsync(session, cancellationToken).ConfigureAwait(false);
        var observed = new List<(JsonObject Guard, JsonObject State)>();
        foreach (var guard in plan.Guards)
            observed.Add((guard, await ObserveGuardAsync(session, guard, cancellationToken).ConfigureAwait(false)));
        Exception? failure = null;
        JsonArray? recordsets = null;
        JsonArray? grants = null;
        try
        {
            foreach (var (guard, state) in observed)
            {
                if (state["is_disabled"]?.GetValue<bool>() != true)
                    await ToggleGuardAsync(session, guard, "DISABLE", cancellationToken).ConfigureAwait(false);
            }
            var installer = await session.ExecuteInstallerAsync(
                plan.Entry["operation"]!["name"]!.GetValue<string>(),
                plan.Entry["parameters"]!.AsArray().OfType<JsonObject>()
                    .Select(parameter => new DeclaredChangeBinding(
                        "@" + parameter["name"]!.GetValue<string>(),
                        plan.Parameters[parameter["name"]!.GetValue<string>()]!.ToJsonString(Compact)))
                    .ToList(),
                cancellationToken).ConfigureAwait(false);
            recordsets = installer.Recordsets;
            if (installer.ReturnCode != 0
                || !await plan.Contracts.AdmitsAsync(plan.ResultContract, recordsets, cancellationToken).ConfigureAwait(false))
                Fail("DECLARED_CHANGE_RESULT_REJECTED:" + plan.ChangeId);
            if (plan.GrantTargets.Count > 0)
            {
                grants = new JsonArray();
                foreach (var target in plan.GrantTargets)
                {
                    var segments = target.Split('.');
                    var grant = await ObserveGrantTargetAsync(
                        session, target, segments[0], segments[1], observedAt, cancellationToken).ConfigureAwait(false);
                    await GrantExecuteAsync(session, segments[0], segments[1], plan.Grantee!, cancellationToken).ConfigureAwait(false);
                    grants.Add(new JsonObject
                    {
                        ["object"] = target,
                        ["objectId"] = grant.ObjectId,
                        ["type"] = grant.Type,
                        ["grantee"] = plan.Grantee
                    });
                }
            }
            await AssertScopeAsync(session, cancellationToken).ConfigureAwait(false);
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
                    var current = await ObserveGuardAsync(session, guard, cancellationToken).ConfigureAwait(false);
                    if (current["object_id"]?.GetValue<long>() != state["object_id"]?.GetValue<long>()
                        || current["parent_id"]?.GetValue<long>() != state["parent_id"]?.GetValue<long>()
                        || Text(current["definition_digest"]) != Text(state["definition_digest"]))
                        Fail("DECLARED_CHANGE_GUARD_CHANGED:" + Text(guard["trigger"]));
                    if (current["is_disabled"]?.GetValue<bool>() != state["is_disabled"]?.GetValue<bool>())
                        await ToggleGuardAsync(session, guard,
                            state["is_disabled"]?.GetValue<bool>() == true ? "DISABLE" : "ENABLE",
                            cancellationToken).ConfigureAwait(false);
                    var restored = await ObserveGuardAsync(session, guard, cancellationToken).ConfigureAwait(false);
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
        return new DeclaredChangeExecutionResult(recordsets!, observed.Count, grants);
    }

    private static async Task AssertScopeAsync(IDeclaredChangeSession session, CancellationToken cancellationToken)
    {
        var rows = await session.QueryAsync(
            "SELECT @@TRANCOUNT AS transaction_count, XACT_STATE() AS transaction_state, " +
            "transaction_isolation_level AS isolation_level FROM sys.dm_exec_sessions WHERE session_id=@@SPID;",
            [], cancellationToken).ConfigureAwait(false);
        var valid = rows.Count >= 1 && rows[0].Length >= 3
            && Convert.ToInt64(rows[0][0]) == 1
            && Convert.ToInt32(rows[0][1]) == 1
            && Convert.ToInt32(rows[0][2]) == 4;
        if (!valid) Fail("DECLARED_CHANGE_TRANSACTION_REQUIRED");
    }

    private static async Task<JsonObject> ObserveGuardAsync(
        IDeclaredChangeSession session, JsonObject guard, CancellationToken cancellationToken)
    {
        var rows = await session.QueryAsync(
            "SELECT t.object_id, t.parent_id, t.is_disabled, " +
            "CONVERT(varchar(64), HASHBYTES('SHA2_256', m.definition), 2) AS definition_digest " +
            "FROM sys.triggers t JOIN sys.tables p ON p.object_id=t.parent_id " +
            "JOIN sys.schemas s ON s.schema_id=p.schema_id " +
            "JOIN sys.sql_modules m ON m.object_id=t.object_id " +
            "WHERE s.name=@schema AND p.name=@table AND t.name=@trigger;",
            [
                new DeclaredChangeBinding("@schema", guard["schema"]!.GetValue<string>()),
                new DeclaredChangeBinding("@table", guard["table"]!.GetValue<string>()),
                new DeclaredChangeBinding("@trigger", guard["trigger"]!.GetValue<string>())
            ],
            cancellationToken).ConfigureAwait(false);
        if (rows.Count == 0)
            Fail("DECLARED_CHANGE_GUARD_NOT_FOUND:" + Text(guard["trigger"]));
        var values = rows[0];
        return new JsonObject
        {
            ["object_id"] = Convert.ToInt64(values[0]),
            ["parent_id"] = Convert.ToInt64(values[1]),
            ["is_disabled"] = Convert.ToBoolean(values[2]),
            ["definition_digest"] = values[3] is null or DBNull ? null : Convert.ToString(values[3], CultureInfo.InvariantCulture)
        };
    }

    private static async Task ToggleGuardAsync(
        IDeclaredChangeSession session, JsonObject guard, string action, CancellationToken cancellationToken)
    {
        var statement = action + " TRIGGER " + Quote(guard["schema"]!.GetValue<string>()) + "." + Quote(guard["trigger"]!.GetValue<string>())
            + " ON " + Quote(guard["schema"]!.GetValue<string>()) + "." + Quote(guard["table"]!.GetValue<string>()) + ";";
        await session.ExecuteAsync(statement, [], cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// The server's own instant, captured before the installer runs: an object
    /// this change creates or alters carries a catalog modify_date at or after
    /// it. The fixed statement carries no values; an absent instant admits no
    /// target.
    /// </summary>
    private static async Task<DateTime?> CaptureGrantObservedAtAsync(
        IDeclaredChangeSession session, CancellationToken cancellationToken)
    {
        var rows = await session.QueryAsync("SELECT SYSDATETIME() AS observed_at;", [], cancellationToken).ConfigureAwait(false);
        return rows.Count == 1 && rows[0].Length == 1 && rows[0][0] is DateTime observedAt ? observedAt : null;
    }

    /// <summary>
    /// The catalog fact proving one declared target exists and was created or
    /// altered inside this change's transaction. Schema and name arrive as
    /// driver-bound parameters; the -5 ms tolerance covers datetime rounding.
    /// </summary>
    private static async Task<(long ObjectId, string Type)> ObserveGrantTargetAsync(
        IDeclaredChangeSession session, string target, string schema, string name, DateTime? observedAt,
        CancellationToken cancellationToken)
    {
        var rows = await session.QueryAsync(
            "SELECT o.object_id, o.type, o.modify_date FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id " +
            "WHERE s.name=@grantSchema AND o.name=@grantName;",
            [
                new DeclaredChangeBinding("@grantSchema", schema),
                new DeclaredChangeBinding("@grantName", name)
            ],
            cancellationToken).ConfigureAwait(false);
        if (rows.Count != 1)
            Fail("DECLARED_CHANGE_GRANT_TARGET_MISSING:" + target + (rows.Count == 0 ? ":missing" : ":ambiguous"));
        var values = rows[0];
        if (observedAt is not DateTime captured
            || values[2] is not DateTime modifyDate || modifyDate < captured.AddMilliseconds(-5))
            Fail("DECLARED_CHANGE_GRANT_TARGET_MISSING:" + target + ":stale");
        return (Convert.ToInt64(values[0]), Convert.ToString(values[1], CultureInfo.InvariantCulture) ?? string.Empty);
    }

    /// <summary>
    /// The one fixed grant shape: identifiers quote only the admission-validated
    /// target and the admission's declared grantee; the candidate text never
    /// carries a statement.
    /// </summary>
    private static Task GrantExecuteAsync(
        IDeclaredChangeSession session, string schema, string name, string grantee, CancellationToken cancellationToken)
    {
        var statement = "GRANT EXECUTE ON OBJECT::" + Quote(schema) + "." + Quote(name)
            + " TO " + Quote(grantee) + ";";
        return session.ExecuteAsync(statement, [], cancellationToken);
    }

    private static string Quote(string identifier) => "[" + identifier.Replace("]", "]]", StringComparison.Ordinal) + "]";
}

internal sealed record DeclaredChangeBinding(string Name, object? Value);

internal sealed record DeclaredChangeInstallerResult(int? ReturnCode, JsonArray Recordsets);

/// <summary>
/// The declared-change executor's physical floor: the fixed statements and the
/// declared installer procedure run on the caller's transaction. Production
/// realizes this over the caller's <see cref="SqlConnection"/> and
/// <see cref="SqlTransaction"/>; conformance tests realize it over a stub
/// session.
/// </summary>
internal interface IDeclaredChangeSession
{
    Task<IReadOnlyList<object?[]>> QueryAsync(
        string statement, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken);

    Task ExecuteAsync(
        string statement, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken);

    Task<DeclaredChangeInstallerResult> ExecuteInstallerAsync(
        string procedureName, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken);
}

/// <summary>The executor's real floor: the caller's connection and transaction, no pool.</summary>
internal sealed class SqlDeclaredChangeSession(SqlConnection connection, SqlTransaction transaction, int requestTimeoutMs)
    : IDeclaredChangeSession
{
    public async Task<IReadOnlyList<object?[]>> QueryAsync(
        string statement, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken)
    {
        await using var command = new SqlCommand(statement, connection, transaction)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        foreach (var binding in bindings)
            command.Parameters.Add(new SqlParameter(binding.Name, System.Data.SqlDbType.NVarChar, 128)
            {
                Value = binding.Value ?? DBNull.Value
            });
        var rows = new List<object?[]>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            var values = new object?[reader.FieldCount];
            for (var index = 0; index < reader.FieldCount; index++)
                values[index] = reader.GetValue(index);
            rows.Add(values);
        }
        await reader.CloseAsync();
        return rows;
    }

    public async Task ExecuteAsync(
        string statement, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken)
    {
        await using var command = new SqlCommand(statement, connection, transaction)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        foreach (var binding in bindings)
            command.Parameters.Add(new SqlParameter(binding.Name, System.Data.SqlDbType.NVarChar, 128)
            {
                Value = binding.Value ?? DBNull.Value
            });
        await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<DeclaredChangeInstallerResult> ExecuteInstallerAsync(
        string procedureName, IReadOnlyList<DeclaredChangeBinding> bindings, CancellationToken cancellationToken)
    {
        await using var command = new SqlCommand(procedureName, connection, transaction)
        {
            CommandType = System.Data.CommandType.StoredProcedure,
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        foreach (var binding in bindings)
            command.Parameters.Add(new SqlParameter(binding.Name, System.Data.SqlDbType.NVarChar, -1)
            {
                Value = binding.Value ?? DBNull.Value
            });
        var returnValue = new SqlParameter("@return_value", System.Data.SqlDbType.Int)
        {
            Direction = System.Data.ParameterDirection.ReturnValue
        };
        command.Parameters.Add(returnValue);
        var recordsets = new JsonArray();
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
        return new DeclaredChangeInstallerResult(returnValue.Value as int?, recordsets);
    }
}
