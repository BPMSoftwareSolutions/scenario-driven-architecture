using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// The graph-local symbol table of one pinned canonical graph (P0; foundations
/// plan section 1 law 4, rulings DP0-a and DP0-b). The rule is declared once in
/// kernel/schemas/graph-symbol-table.v1.schema.json#/$defs/derivation and held
/// by conformance/execution-graph/graph-symbol-table.v1.json; this is the C#
/// resolver of that rule. It reads only identity members of the public
/// projection (execution-graph-captured.v1), re-sorts each typed table in
/// UTF-16 code-unit order (StringComparer.Ordinal), and digests the table with
/// the canonicalizer canonicalGraphDigest already uses (GraphCanonical.Sha256).
/// Arrival (collation) order is never index order.
/// </summary>
public static class GraphSymbolTable
{
    private const string CapturedObservationType = "execution-graph-captured.v1";
    private const string ProjectionInvalid = "GRAPH_SYMBOL_TABLE_PROJECTION_INVALID";
    private const string DigestMissing = "GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISSING";
    private const string DigestMismatch = "GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISMATCH";
    private const string OutsideAlphabet = "GRAPH_SYMBOL_TABLE_IDENTITY_OUTSIDE_ALPHABET";
    private const string Duplicate = "GRAPH_SYMBOL_TABLE_IDENTITY_DUPLICATE";
    private const string EndpointUndeclared = "GRAPH_SYMBOL_TABLE_ENDPOINT_UNDECLARED";

    /// <summary>
    /// derive(projection, canonicalGraphDigest): returns
    /// {"table": {canonicalGraphDigest, cells, edges, ports, groups}, "tableDigest": "sha256:..."}
    /// or refuses with InvalidOperationException whose message is exactly
    /// &lt;code&gt; or &lt;code&gt;:&lt;detail&gt; (schema #/$defs/refusalCode).
    /// </summary>
    public static JsonObject Derive(JsonNode? projection, string? canonicalGraphDigest)
    {
        // (1) Shape, in the declared check order.
        var (cells, edges) = RequireShape(projection);

        // (2) Pin. The derivation never recomputes a canonical graph digest.
        if (!IsDigest(canonicalGraphDigest)) throw Refuse(DigestMissing, "pinned");
        var projectionDigest = StringMember(projection!["canonicalGraphDigest"]);
        if (!IsDigest(projectionDigest)) throw Refuse(DigestMissing, "projection");
        if (!string.Equals(projectionDigest, canonicalGraphDigest, StringComparison.Ordinal))
            throw Refuse(DigestMismatch, null);

        // (3) Identities, table by table, each in arrival order.
        var cellIds = new List<string>();
        var cellSeen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var cell in cells) Admit("cells", cell.CellId, cellIds, cellSeen, refuseDuplicate: true);

        var edgeIds = new List<string>();
        var edgeSeen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var edge in edges) Admit("edges", edge.EdgeId, edgeIds, edgeSeen, refuseDuplicate: true);

        var portIds = new List<string>();
        var portSeen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var cell in cells)
        {
            Admit("ports", cell.InputPortId, portIds, portSeen, refuseDuplicate: true);
            Admit("ports", cell.OutcomePortId, portIds, portSeen, refuseDuplicate: true);
        }

        var groupIds = new List<string>();
        var groupSeen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var edge in edges)
            if (edge.GroupId is not null) Admit("groups", edge.GroupId, groupIds, groupSeen, refuseDuplicate: false);

        // (4) Endpoints resolve to a declared port of a declared cell (law 3).
        var declared = cells.ToDictionary(cell => cell.CellId, StringComparer.Ordinal);
        foreach (var edge in edges)
        {
            if (!Resolves(declared, edge.From)) throw Refuse(EndpointUndeclared, edge.EdgeId + ":from");
            if (!Resolves(declared, edge.To)) throw Refuse(EndpointUndeclared, edge.EdgeId + ":to");
        }

        // (5) Emit: explicit UTF-16 code-unit order, the pin, the table digest.
        var table = new JsonObject
        {
            ["canonicalGraphDigest"] = canonicalGraphDigest,
            ["cells"] = Ordered(cellIds),
            ["edges"] = Ordered(edgeIds),
            ["ports"] = Ordered(portIds),
            ["groups"] = Ordered(groupIds)
        };
        return new JsonObject
        {
            ["table"] = table,
            ["tableDigest"] = GraphCanonical.Sha256(table)
        };
    }

    private sealed record Cell(string CellId, string InputPortId, string OutcomePortId);

    private sealed record Endpoint(string CellId, string PortId);

    private sealed record Edge(string EdgeId, Endpoint From, Endpoint To, string? GroupId);

    private static (IReadOnlyList<Cell> Cells, IReadOnlyList<Edge> Edges) RequireShape(JsonNode? projection)
    {
        if (projection is not JsonObject record) throw Refuse(ProjectionInvalid, "projection");
        if (!string.Equals(StringMember(record["observationType"]), CapturedObservationType, StringComparison.Ordinal))
            throw Refuse(ProjectionInvalid, "observationType");
        if (record["cells"] is not JsonArray cellArray) throw Refuse(ProjectionInvalid, "cells");
        if (record["edges"] is not JsonArray edgeArray) throw Refuse(ProjectionInvalid, "edges");

        var cells = new List<Cell>(cellArray.Count);
        for (var index = 0; index < cellArray.Count; index++)
        {
            var at = $"cells/{index}";
            if (cellArray[index] is not JsonObject cell) throw Refuse(ProjectionInvalid, at);
            var cellId = StringMember(cell["cellId"]) ?? throw Refuse(ProjectionInvalid, at + "/cellId");
            if (cell["ports"] is not JsonObject ports) throw Refuse(ProjectionInvalid, at + "/ports");
            var input = DeclaredPortId(ports, "input", at);
            var outcome = DeclaredPortId(ports, "outcome", at);
            cells.Add(new Cell(cellId, input, outcome));
        }

        var edges = new List<Edge>(edgeArray.Count);
        for (var index = 0; index < edgeArray.Count; index++)
        {
            var at = $"edges/{index}";
            if (edgeArray[index] is not JsonObject edge) throw Refuse(ProjectionInvalid, at);
            var edgeId = StringMember(edge["edgeId"]) ?? throw Refuse(ProjectionInvalid, at + "/edgeId");
            var from = RequireEndpoint(edge, "from", at);
            var to = RequireEndpoint(edge, "to", at);
            // An absent or null groupId is no link.
            string? groupId = null;
            if (edge["groupId"] is not null)
                groupId = StringMember(edge["groupId"]) ?? throw Refuse(ProjectionInvalid, at + "/groupId");
            edges.Add(new Edge(edgeId, from, to, groupId));
        }
        return (cells, edges);
    }

    private static string DeclaredPortId(JsonObject ports, string direction, string at)
    {
        var path = $"{at}/ports/{direction}";
        if (ports[direction] is not JsonObject port) throw Refuse(ProjectionInvalid, path);
        return StringMember(port["portId"]) ?? throw Refuse(ProjectionInvalid, path + "/portId");
    }

    private static Endpoint RequireEndpoint(JsonObject edge, string side, string at)
    {
        var path = $"{at}/{side}";
        if (edge[side] is not JsonObject endpoint) throw Refuse(ProjectionInvalid, path);
        var cellId = StringMember(endpoint["cellId"]) ?? throw Refuse(ProjectionInvalid, path + "/cellId");
        var portId = StringMember(endpoint["portId"]) ?? throw Refuse(ProjectionInvalid, path + "/portId");
        return new Endpoint(cellId, portId);
    }

    private static void Admit(string table, string identity, List<string> entries, HashSet<string> seen, bool refuseDuplicate)
    {
        if (!IsIdentity(identity)) throw Refuse(OutsideAlphabet, $"{table}:{identity}");
        if (seen.Add(identity)) entries.Add(identity);
        else if (refuseDuplicate) throw Refuse(Duplicate, $"{table}:{identity}");
    }

    private static bool Resolves(IReadOnlyDictionary<string, Cell> declared, Endpoint endpoint) =>
        declared.TryGetValue(endpoint.CellId, out var cell)
        && (string.Equals(endpoint.PortId, cell.InputPortId, StringComparison.Ordinal)
            || string.Equals(endpoint.PortId, cell.OutcomePortId, StringComparison.Ordinal));

    private static JsonArray Ordered(IEnumerable<string> identities) =>
        new(identities.OrderBy(identity => identity, StringComparer.Ordinal)
            .Select(identity => (JsonNode?)JsonValue.Create(identity)).ToArray());

    private static string? StringMember(JsonNode? node) =>
        node is JsonValue value && value.GetValueKind() == JsonValueKind.String ? value.GetValue<string>() : null;

    // schema #/$defs/identity: ^[a-z0-9][A-Za-z0-9._:-]*$ (ASCII only; the
    // whole string, with no trailing-newline allowance).
    private static bool IsIdentity(string value)
    {
        if (value.Length == 0 || !(IsLowerAscii(value[0]) || IsDigitAscii(value[0]))) return false;
        for (var index = 1; index < value.Length; index++)
        {
            var character = value[index];
            if (!(IsLowerAscii(character) || IsUpperAscii(character) || IsDigitAscii(character)
                  || character is '.' or '_' or ':' or '-'))
                return false;
        }
        return true;
    }

    // semantic-primitives.schema.json#/$defs/digest: ^sha256:[a-f0-9]{64}$.
    private static bool IsDigest(string? value)
    {
        const string prefix = "sha256:";
        if (value is null || value.Length != prefix.Length + 64 || !value.StartsWith(prefix, StringComparison.Ordinal))
            return false;
        for (var index = prefix.Length; index < value.Length; index++)
            if (!(IsDigitAscii(value[index]) || value[index] is >= 'a' and <= 'f')) return false;
        return true;
    }

    private static bool IsLowerAscii(char character) => character is >= 'a' and <= 'z';

    private static bool IsUpperAscii(char character) => character is >= 'A' and <= 'Z';

    private static bool IsDigitAscii(char character) => character is >= '0' and <= '9';

    private static InvalidOperationException Refuse(string code, string? detail) =>
        new(detail is null ? code : $"{code}:{detail}");
}
