// The declared public circuit record of a composed execution graph
// (execution-graph-captured.v1), built once at plan capture: after compile and
// before execution. It carries identity scalars, cells (id, altitude, kind,
// authority, parent, address, ports) and edges (id, kind, endpoints, declared
// selection) only. Execution configuration, provider bindings, source pointers,
// credential locators and the invocation input never enter it.
//
// Every member the record reads is required by the canonical cell and edge
// schemas. A canonical graph that does not carry one is malformed: the record
// refuses it by name and never substitutes, omits or skips the member.
export const EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE = "execution-graph-captured.v1";
function present(value) {
    return value !== undefined && value !== null;
}
function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function missing(owner, member) {
    return new Error(`EXECUTION_GRAPH_CAPTURED_MEMBER_MISSING:${owner}:${member}`);
}
function required(owner, member, value) {
    if (!present(value))
        throw missing(owner, member);
    return value;
}
function requiredObject(owner, member, value) {
    if (!object(value))
        throw missing(owner, member);
    return value;
}
function port(owner, member, value) {
    const source = requiredObject(owner, member, value);
    return {
        portId: required(owner, `${member}.portId`, source.portId),
        contractId: required(owner, `${member}.contractId`, source.contractId)
    };
}
// The cell's declared execution authority identity, copied verbatim. Every
// compiled cell declares one; a cell without it is a compile defect that is
// refused by name, never filled with a default.
function authorityId(owner, value) {
    if (typeof value !== "string" || value.length === 0)
        throw new Error(`EXECUTION_GRAPH_CAPTURED_AUTHORITY_ID_MISSING: '${owner}'.`);
    return value;
}
// The compiled outcome port's declared variants and classifications, each
// copied verbatim when the compiled port declares it. Only string identities
// travel: a declared member of any other shape is a compile defect that is
// refused by name.
function outcomePort(owner, value) {
    const record = port(owner, "outcome", value);
    if (present(value.variants)) {
        if (!Array.isArray(value.variants)
            || value.variants.some(variant => typeof variant !== "string" || variant.length === 0))
            throw new Error(`EXECUTION_GRAPH_CAPTURED_OUTCOME_VARIANTS_INVALID: '${owner}'.`);
        record.variants = structuredClone(value.variants);
    }
    if (present(value.variantClassifications)) {
        if (!object(value.variantClassifications)
            || Object.values(value.variantClassifications).some(classification =>
                typeof classification !== "string" || classification.length === 0))
            throw new Error(`EXECUTION_GRAPH_CAPTURED_OUTCOME_CLASSIFICATIONS_INVALID: '${owner}'.`);
        record.variantClassifications = structuredClone(value.variantClassifications);
    }
    return record;
}
function endpoint(owner, member, value) {
    const source = requiredObject(owner, member, value);
    return {
        cellId: required(owner, `${member}.cellId`, source.cellId),
        portId: required(owner, `${member}.portId`, source.portId)
    };
}
// A root cell declares a null parent; an absent parent is not a root.
function parent(owner, cell) {
    if (cell.parentCellId === undefined)
        throw missing(owner, "parentCellId");
    return cell.parentCellId;
}
function cellRecord(cell, index) {
    const owner = object(cell) && present(cell.cellId) ? cell.cellId : `cells/${index}`;
    requiredObject(owner, "cell", cell);
    const cellId = required(owner, "cellId", cell.cellId);
    const altitude = required(owner, "altitude", cell.altitude);
    const execution = requiredObject(owner, "execution", cell.execution);
    return {
        cellId,
        altitude,
        kind: required(owner, "execution.kind", execution.kind),
        authorityId: authorityId(owner, execution.authorityId),
        parentCellId: parent(owner, cell),
        semanticAddress: required(owner, "semanticAddress", cell.semanticAddress),
        ports: {
            input: port(owner, "input", cell.input),
            outcome: outcomePort(owner, cell.outcome)
        }
    };
}
function edgeRecord(edge, index) {
    const owner = object(edge) && present(edge.edgeId) ? edge.edgeId : `edges/${index}`;
    requiredObject(owner, "edge", edge);
    const record = {
        edgeId: required(owner, "edgeId", edge.edgeId),
        kind: required(owner, "kind", edge.kind),
        from: endpoint(owner, "from", edge.from),
        to: endpoint(owner, "to", edge.to)
    };
    if (present(edge.selectsVariant))
        record.selectsVariant = edge.selectsVariant;
    if (present(edge.groupId))
        record.groupId = edge.groupId;
    return record;
}
export function executionGraphCapturedRecord(canonicalGraph, canonicalGraphDigest, rootExecutionId) {
    const graph = requiredObject("graph", "canonicalGraph", canonicalGraph);
    if (typeof canonicalGraphDigest !== "string" || canonicalGraphDigest.length === 0)
        throw missing("graph", "canonicalGraphDigest");
    if (!Array.isArray(graph.cells))
        throw missing("graph", "cells");
    if (!Array.isArray(graph.edges))
        throw missing("graph", "edges");
    return {
        observationType: EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE,
        graphId: required("graph", "graphId", graph.graphId),
        canonicalGraphDigest,
        // The root the graph executes under: the run's default or the nested
        // child invocation identity the caller minted. The ownership member
        // lets the host retain one graph per root and join child testimony
        // back to its invoking parent cell.
        ...(typeof rootExecutionId === "string" && rootExecutionId.length > 0 ? { rootExecutionId } : {}),
        cells: graph.cells.map(cellRecord),
        edges: graph.edges.map(edgeRecord)
    };
}
