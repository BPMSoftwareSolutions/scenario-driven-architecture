// The graph-local symbol table of one pinned canonical graph (graph-symbol-table.v1;
// foundations plan section 1 law 4, rulings DP0-a and DP0-b). Each graph-minted
// identity gets a 0-based index inside a typed table (cells, edges, ports,
// groups), valid only as the address (canonicalGraphDigest, ref).
//
// The rule is declared once, in kernel/schemas/graph-symbol-table.v1.schema.json
// #/$defs/derivation, and held by conformance/execution-graph/graph-symbol-table.v1.json.
// This resolver reads only identity members of the public projection
// (execution-graph-captured.v1), checks in the declared order and refuses on the
// first failure with the declared message. Each table is re-sorted explicitly in
// UTF-16 code-unit order: the projection's arrival (collation) order is never the
// index order. tableDigest is the kernel's existing canonical-graph canonicalizer.
import { sha256 } from "./canonical-json.js";
import { EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE } from "./execution-graph-captured.js";

const DIGEST = /^sha256:[a-f0-9]{64}$/;
const IDENTITY = /^[a-z0-9][A-Za-z0-9._:-]*$/;
const DIRECTIONS = ["input", "outcome"];

function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function present(value) {
    return value !== undefined && value !== null;
}
function refuse(code, detail) {
    return new Error(detail === undefined ? code : `${code}:${detail}`);
}
function invalid(member) {
    return refuse("GRAPH_SYMBOL_TABLE_PROJECTION_INVALID", member);
}

// (1) Shape: only the identity members are required, in the declared check order.
function checkShape(projection) {
    if (!object(projection))
        throw invalid("projection");
    if (projection.observationType !== EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE)
        throw invalid("observationType");
    if (!Array.isArray(projection.cells))
        throw invalid("cells");
    if (!Array.isArray(projection.edges))
        throw invalid("edges");
    projection.cells.forEach((cell, index) => {
        const owner = `cells/${index}`;
        if (!object(cell))
            throw invalid(owner);
        if (typeof cell.cellId !== "string")
            throw invalid(`${owner}/cellId`);
        if (!object(cell.ports))
            throw invalid(`${owner}/ports`);
        for (const direction of DIRECTIONS) {
            if (!object(cell.ports[direction]))
                throw invalid(`${owner}/ports/${direction}`);
            if (typeof cell.ports[direction].portId !== "string")
                throw invalid(`${owner}/ports/${direction}/portId`);
        }
    });
    projection.edges.forEach((edge, index) => {
        const owner = `edges/${index}`;
        if (!object(edge))
            throw invalid(owner);
        if (typeof edge.edgeId !== "string")
            throw invalid(`${owner}/edgeId`);
        for (const end of ["from", "to"]) {
            if (!object(edge[end]))
                throw invalid(`${owner}/${end}`);
            if (typeof edge[end].cellId !== "string")
                throw invalid(`${owner}/${end}/cellId`);
            if (typeof edge[end].portId !== "string")
                throw invalid(`${owner}/${end}/portId`);
        }
        if (present(edge.groupId) && typeof edge.groupId !== "string")
            throw invalid(`${owner}/groupId`);
    });
}

// (2) Pin: the table is local to the pinned canonical graph (law 1). The
// derivation never recomputes a canonical graph digest.
function checkPin(projection, canonicalGraphDigest) {
    if (typeof canonicalGraphDigest !== "string" || !DIGEST.test(canonicalGraphDigest))
        throw refuse("GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISSING", "pinned");
    if (typeof projection.canonicalGraphDigest !== "string" || !DIGEST.test(projection.canonicalGraphDigest))
        throw refuse("GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISSING", "projection");
    if (projection.canonicalGraphDigest !== canonicalGraphDigest)
        throw refuse("GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISMATCH");
}

// (3) One typed table, taken in arrival order. Every identity is inside the
// projectionId alphabet; a second occurrence refuses, except for group links,
// which dedupe.
function identities(table, arrival, dedupe) {
    const seen = new Set();
    for (const identity of arrival) {
        if (!IDENTITY.test(identity))
            throw refuse("GRAPH_SYMBOL_TABLE_IDENTITY_OUTSIDE_ALPHABET", `${table}:${identity}`);
        if (seen.has(identity)) {
            if (dedupe)
                continue;
            throw refuse("GRAPH_SYMBOL_TABLE_IDENTITY_DUPLICATE", `${table}:${identity}`);
        }
        seen.add(identity);
    }
    return [...seen];
}

// (4) Endpoints are references to declared ports of declared cells; they never
// add an entry, and no index is invented for an undeclared one (law 3).
function checkEndpoints(projection) {
    const declared = new Map(projection.cells.map(cell =>
        [cell.cellId, DIRECTIONS.map(direction => cell.ports[direction].portId)]));
    for (const edge of projection.edges) {
        for (const end of ["from", "to"]) {
            const ports = declared.get(edge[end].cellId);
            if (ports === undefined || !ports.includes(edge[end].portId))
                throw refuse("GRAPH_SYMBOL_TABLE_ENDPOINT_UNDECLARED", `${edge.edgeId}:${end}`);
        }
    }
}

// UTF-16 code-unit order: the default Array.prototype.sort on strings. Never
// localeCompare or a collator, and never the arrival order.
function identityOrder(values) {
    return [...values].sort();
}

export function graphSymbolTable(projection, canonicalGraphDigest) {
    checkShape(projection);
    checkPin(projection, canonicalGraphDigest);
    const cells = identities("cells", projection.cells.map(cell => cell.cellId), false);
    const edges = identities("edges", projection.edges.map(edge => edge.edgeId), false);
    const ports = identities("ports", projection.cells.flatMap(cell =>
        DIRECTIONS.map(direction => cell.ports[direction].portId)), false);
    const groups = identities("groups", projection.edges
        .filter(edge => present(edge.groupId)).map(edge => edge.groupId), true);
    checkEndpoints(projection);
    const table = {
        canonicalGraphDigest,
        cells: identityOrder(cells),
        edges: identityOrder(edges),
        ports: identityOrder(ports),
        groups: identityOrder(groups)
    };
    return { table, tableDigest: sha256(table) };
}
