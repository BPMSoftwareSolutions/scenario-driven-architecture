import { sha256 } from "./canonical-json.js";
import {
    HOST_MAXIMUM_IN_FLIGHT_EFFECTS,
    admitsExecutionFeature,
    admitDispatch,
    planDispatch,
    reduceCompletion
} from "./graph-dispatch-policy.mjs";
import { canonicalGraphDigest, realizedGraphDigest } from "./normalizer.js";
import { observedPathDigest } from "./topology-verifier.js";
import { SemanticExecutionGraphValidator } from "./validator.js";

// The canonical entity order is the root collation, pinned by name: with no
// locale, or with "und", localeCompare resolves to the host default locale,
// which follows LANG/LC_ALL on POSIX hosts and would move every digest.
const COLLATION = "en";

// A settled leg's admitted outcome travels in its join settlement under the
// settling cell's declared outcome contract, so the declared join can project
// the legs' outcomes; over this bound (compact UTF-8 JSON) only the payload's
// canonical digest and byte length travel
// (conformance/suites/graph-settlement-outcome-envelope.v1.json).
export const SETTLEMENT_OUTCOME_PAYLOAD_BYTE_BOUND = 16 * 1024;
export function settlementOutcomeEnvelope(cell, outcome) {
    const contractId = cell?.outcome?.contractId ?? null;
    const payload = outcome?.outcomeValue ?? null;
    const byteLength = payload === null ? 0 : Buffer.byteLength(JSON.stringify(payload), "utf8");
    if (byteLength > SETTLEMENT_OUTCOME_PAYLOAD_BYTE_BOUND)
        return { contractId, payloadRef: { digest: sha256(payload), byteLength } };
    return { contractId, payload: payload === null ? null : structuredClone(payload) };
}

const PROVIDER_EVIDENCE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
// Only bounded provider-evidence scalars cross into testimony. Headers,
// bodies, credentials and every other outcome field are never copied.
function providerEvidenceFor(cell, completed) {
    if (cell.altitude !== "provider" && cell.altitude !== "physical")
        return undefined;
    const value = completed.value;
    if (value === null || typeof value !== "object" || Array.isArray(value))
        return undefined;
    const evidence = {};
    if (typeof value.reachedStage === "string" && PROVIDER_EVIDENCE_TOKEN.test(value.reachedStage))
        evidence.reachedStage = value.reachedStage;
    if (Number.isInteger(value.exchangeCount) && value.exchangeCount >= 0)
        evidence.exchangeCount = value.exchangeCount;
    if (typeof value.transportDisposition === "string" && PROVIDER_EVIDENCE_TOKEN.test(value.transportDisposition))
        evidence.transportDisposition = value.transportDisposition;
    if (typeof value.redactionVerified === "boolean")
        evidence.redactionVerified = value.redactionVerified;
    if (Number.isInteger(value.httpStatus) && value.httpStatus >= 0)
        evidence.httpStatus = value.httpStatus;
    return Object.keys(evidence).length > 0 ? Object.freeze(evidence) : undefined;
}
function providerOutcome(value, cell) {
    if (value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, "outcomeValue")) {
        const source = value;
        const outcomeValue = source.outcomeValue;
        return Object.freeze({
            value: outcomeValue,
            variant: source.outcomeVariant ?? inferVariant(outcomeValue, cell),
            disposition: source.disposition ?? "completed"
        });
    }
    return Object.freeze({ value: value, variant: inferVariant(value, cell), disposition: "completed" });
}
function inferVariant(value, cell) {
    if (typeof value === "boolean")
        return value ? "TRUE" : "FALSE";
    if (typeof value === "string" && (cell.outcome.variants ?? []).includes(value))
        return value;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        for (const key of ["outcomeVariant", "variant", "route", "disposition", "status", "kind"]) {
            const candidate = value[key];
            if (typeof candidate === "string")
                return candidate;
        }
    }
    return cell.outcome.variants?.length === 1 ? cell.outcome.variants[0] : "SUCCESS";
}
// The declared display entry status. A declared classification wins; only an
// undeclared variant falls back to the mechanical disposition. The kernel
// states the status token, never a glyph.
function entryStatus(outcomeClassification, disposition) {
    if (outcomeClassification === "success")
        return "completed";
    if (outcomeClassification === "failure")
        return "failed";
    if (typeof disposition !== "string" || disposition.length === 0)
        return "unobserved";
    return disposition === "completed" ? "completed" : "failed";
}
function admissionStatus(admissionDisposition) {
    if (admissionDisposition === "admitted")
        return "completed";
    if (admissionDisposition === "rejected" || admissionDisposition === "cancelled")
        return "failed";
    return "unobserved";
}
// The declared per-event display entry: the declared status token and the
// declared semantic address as its text. No prose is composed here.
function displayEntry(status, text, admission) {
    return Object.freeze({
        entry: Object.freeze({
            status,
            text,
            ...(admission !== undefined ? { admission } : {})
        })
    });
}
function valueAtPath(value, declaredPath) {
    const segments = declaredPath.startsWith("/")
        ? declaredPath.slice(1).split("/").map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"))
        : declaredPath.split(".");
    let current = value;
    for (const segment of segments.filter((item) => item.length > 0)) {
        if (current === null || typeof current !== "object")
            return undefined;
        current = Array.isArray(current) ? current[Number(segment)] : current[segment];
    }
    return current;
}
// Graph-v2 join slot state: every declared required slot begins unresolved;
// the shared reduce-completion owns the update law.
function initialJoinState(joinAuthority) {
    const settlements = {};
    for (const slotId of joinAuthority.requiredSlotIds ?? [])
        settlements[slotId] = null;
    return { settlements };
}
export class GraphTokenScheduler {
    #graph;
    #overlay;
    #options;
    #cellById;
    #outgoing;
    #bindingBySlot;
    #groupById;
    #rootInput = null;
    #scenarioInputByExecutionId = new Map();
    #parentExecutionIdByCellExecutionId = new Map();
    #cellIdByExecutionId = new Map();
    #scenarioAncestorByCellId = new Map();
    #now;
    #monotonic;
    #onTestimony;
    #portInputByProviderCell = new Map();
    #providerOutcomeByParentExecution = new Map();
    #dispatchGraphV2 = false;
    #dispatchAdmission;
    #planType;
    constructor(graph, overlay, options) {
        // A versioned plan carrier may be supplied instead of the raw graph and
        // overlay pair. The plan type is the dispatch contract: graph-v1 plans
        // stay on the serial token loop, graph-v2 plans run the declared
        // concurrent coordinator, and any other pairing is refused.
        const plan = graph !== null && typeof graph === "object" && typeof graph.executionEmbodimentPlanType === "string" ? graph : undefined;
        if (plan) {
            if (overlay !== undefined && options === undefined && !Array.isArray(overlay.providerBindings)) {
                options = overlay;
                overlay = undefined;
            }
            graph = plan.canonicalGraph;
            if (overlay === undefined)
                overlay = plan.realizationOverlay;
            options = { ...options, planType: plan.executionEmbodimentPlanType };
        }
        const admission = new SemanticExecutionGraphValidator().validate(graph, overlay);
        if (admission.disposition !== "ADMITTED")
            throw new Error(`GRAPH_SCHEDULER_ADMISSION_REJECTED: ${JSON.stringify(admission.findings)}`);
        const graphType = graph.graphType;
        if (graphType !== "sda-semantic-execution-graph.v1" && graphType !== "sda-semantic-execution-graph.v2")
            throw new Error("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
        const dispatchGraphV2 = graphType === "sda-semantic-execution-graph.v2";
        const planType = options?.planType;
        if (planType !== undefined) {
            if (dispatchGraphV2 && planType !== "consumer-execution-embodiment-plan.v4")
                throw new Error("GRAPH_SCHEDULER_REQUIRES_PLAN_V4");
            if (!dispatchGraphV2 && planType !== "consumer-execution-embodiment-plan.v3")
                throw new Error("GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
        }
        if (plan && plan.canonicalGraphDigest !== undefined && overlay?.canonicalGraphDigest !== plan.canonicalGraphDigest)
            throw new Error("CANONICAL_TOPOLOGY_DIVERGENCE");
        if (dispatchGraphV2) {
            // Graph-v2 dispatch authority is admitted by the shared SEJ policy
            // before any provider can run. The first profile settles declared
            // joins with the shared all-required reducer; a graph declaring any
            // other join policy is refused here.
            this.#dispatchAdmission = this.#admitDeclaredDispatch(graph, plan);
            for (const group of graph.edgeGroups)
                if (group.kind === "join" && group.policy !== "all-required")
                    throw new Error("GRAPH_DISPATCH_JOIN_POLICY_UNSUPPORTED");
        }
        this.#dispatchGraphV2 = dispatchGraphV2;
        this.#planType = planType;
        this.#graph = graph;
        this.#overlay = overlay;
        this.#options = options;
        this.#now = typeof options.now === "function" ? options.now : () => new Date().toISOString();
        this.#monotonic = typeof options.monotonic === "function" ? options.monotonic : () => performance.now();
        this.#onTestimony = typeof options.onTestimony === "function" ? options.onTestimony : undefined;
        this.#cellById = new Map(graph.cells.map((cell) => [cell.cellId, cell]));
        const outgoing = new Map();
        for (const edge of graph.edges) {
            const values = outgoing.get(edge.from.cellId) ?? [];
            values.push(edge);
            outgoing.set(edge.from.cellId, values);
        }
        for (const values of outgoing.values())
            values.sort((left, right) => left.edgeId.localeCompare(right.edgeId, COLLATION));
        this.#outgoing = outgoing;
        this.#bindingBySlot = new Map(overlay.providerBindings.map((binding) => [binding.slotId, binding]));
        this.#groupById = new Map(graph.edgeGroups.map((group) => [group.groupId, group]));
        for (const cell of graph.cells) {
            let cursor = cell;
            while (cursor && cursor.altitude !== "scenario")
                cursor = cursor.parentCellId ? this.#cellById.get(cursor.parentCellId) : undefined;
            if (cursor)
                this.#scenarioAncestorByCellId.set(cell.cellId, cursor.cellId);
        }
    }

    // The admitted dispatch authorities when this scheduler owns a graph-v2
    // plan; the shared resolver's ruling is stored before any provider can run.
    get dispatchAdmission() {
        return this.#dispatchAdmission;
    }

    get planType() {
        return this.#planType;
    }

    // Graph-v2 admission is the shared resolver's ruling, computed from host
    // facts before any provider can run. Missing or unadmitted execution
    // features and undeclared broadcast dispatch authorities refuse here;
    // dispatch declarations the shared policy rejects propagate its refusal code.
    #admitDeclaredDispatch(graph, plan) {
        const requiredExecutionFeatures = graph.requiredExecutionFeatures ?? plan?.requiredExecutionFeatures;
        if (!Array.isArray(requiredExecutionFeatures) || requiredExecutionFeatures.length === 0
            || requiredExecutionFeatures.some((feature) => typeof feature !== "string" || !admitsExecutionFeature(feature)))
            throw new Error("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED");
        const readyArbitration = graph.readyArbitration ?? plan?.readyArbitration;
        if (readyArbitration !== "causal-activation-order.v1")
            throw new Error("READY_ARBITRATION_UNSUPPORTED");
        const dispatchAuthorities = Array.isArray(graph.dispatchAuthorities) ? graph.dispatchAuthorities
            : Array.isArray(plan?.dispatchAuthorities) ? plan.dispatchAuthorities : [];
        const declaredAuthorityIds = new Set(dispatchAuthorities
            .map((authority) => authority?.dispatchAuthorityId)
            .filter((authorityId) => typeof authorityId === "string" && authorityId.length > 0));
        for (const group of graph.edgeGroups)
            if (group.kind === "broadcast"
                && (typeof group.dispatchAuthorityId !== "string" || !declaredAuthorityIds.has(group.dispatchAuthorityId)))
                throw new Error("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED");
        return admitDispatch(dispatchAuthorities, requiredExecutionFeatures);
    }
    async execute(input) {
        return this.#dispatchGraphV2
            ? this.#executeConcurrentV2(input)
            : this.#executeSerialV1(input);
    }
    // Graph-v1's exact token loop. Graph-v1 digests, testimony order and
    // observed path digests must remain byte-identical, so this body never
    // consults the dispatch admission.
    async #executeSerialV1(input) {
        const canonicalDigest = canonicalGraphDigest(this.#graph);
        const realizedDigest = realizedGraphDigest(this.#graph, this.#overlay);
        const rootExecutionId = this.#options.rootExecutionId ?? `execution:${this.#graph.graphId}`;
        this.#rootInput = input;
        const queue = [{ cellId: this.#graph.rootCellId, input, parentCellExecutionId: null }];
        const cellTestimony = [];
        const edgeTestimony = [];
        const occurrenceByCell = new Map();
        const recurrenceCount = new Map();
        const recurrenceLimit = new Map();
        for (const authority of this.#graph.recurrenceAuthorities) {
            let limit = authority.maximumIterations;
            if (authority.budgetContractId && authority.budgetValuePath) {
                if (!this.admit(authority.budgetContractId, input, "input", this.#graph.rootCellId)) {
                    throw new Error(`RECURRENCE_BUDGET_CONTRACT_REJECTED: '${authority.recurrenceAuthorityId}'.`);
                }
                const declared = valueAtPath(input, authority.budgetValuePath);
                if (!Number.isInteger(declared) || Number(declared) < 1) {
                    throw new Error(`RECURRENCE_BUDGET_VALUE_REJECTED: '${authority.recurrenceAuthorityId}' at '${authority.budgetValuePath}'.`);
                }
                limit = Math.min(limit, Number(declared));
            }
            recurrenceLimit.set(authority.recurrenceAuthorityId, limit);
        }
        const joinBuffers = new Map();
        const completedFirstJoins = new Set();
        let logicalOrder = 0;
        let final = null;
        const pendingTimings = new Map();
        while (queue.length > 0) {
            const token = queue.shift();
            const cell = this.#cellById.get(token.cellId);
            if (!cell)
                throw new Error(`UNEXPECTED_CELL_EXECUTED: '${token.cellId}'.`);
            const recurrenceAuthority = token.incomingEdge?.kind === "recurrence"
                ? this.#graph.recurrenceAuthorities.find((item) => item.recurrenceAuthorityId === token.incomingEdge?.recurrenceAuthorityId)
                : undefined;
            const cancellationRequested = !token.cancellationRouted && this.#options.cancelled?.() === true;
            if (cancellationRequested && (!recurrenceAuthority || recurrenceAuthority.cancellationPolicy === "immediate")) {
                return this.result("cancelled", final?.value ?? token.input, "CANCELLED", cellTestimony, edgeTestimony);
            }
            const routeCancellation = cancellationRequested && recurrenceAuthority?.cancellationPolicy === "route-cancelled";
            const completeThenCancel = cancellationRequested && recurrenceAuthority?.cancellationPolicy === "complete-current";
            const occurrence = (occurrenceByCell.get(cell.cellId) ?? 0) + 1;
            occurrenceByCell.set(cell.cellId, occurrence);
            const cellExecutionId = token.resumeCellExecutionId ?? `${rootExecutionId}:${cell.cellId}:${occurrence}`;
            if (!this.#parentExecutionIdByCellExecutionId.has(cellExecutionId))
                this.#parentExecutionIdByCellExecutionId.set(cellExecutionId, token.parentCellExecutionId ?? null);
            if (!this.#cellIdByExecutionId.has(cellExecutionId))
                this.#cellIdByExecutionId.set(cellExecutionId, cell.cellId);
            if (cell.altitude === "scenario" && !token.resumeCellExecutionId)
                this.#scenarioInputByExecutionId.set(cellExecutionId, token.input);
            const cellTiming = pendingTimings.get(cellExecutionId) ?? { startedAt: this.#now(), startedMono: this.#monotonic() };
            pendingTimings.delete(cellExecutionId);
            const decomposition = this.#graph.decompositions.find((item) => item.parentCellId === cell.cellId);
            if (decomposition && !token.resumeCellExecutionId && !routeCancellation) {
                if (!this.admit(cell.input.contractId, token.input, "input", cell.cellId)) {
                    final = { value: token.input, variant: "INPUT_REJECTED", disposition: "rejected" };
                    await this.complete(cell, cellExecutionId, token, final, [], canonicalDigest, realizedDigest, cellTestimony, logicalOrder++, cellTiming);
                    continue;
                }
                pendingTimings.set(cellExecutionId, cellTiming);
                for (const entryCellId of [...decomposition.entryCellIds].sort())
                    queue.push({
                        cellId: entryCellId,
                        input: token.input,
                        parentCellExecutionId: cellExecutionId,
                        ...(token.iterationId ? { iterationId: token.iterationId } : {}),
                        returnIterationIds: [...(token.returnIterationIds ?? []), token.iterationId],
                        decompositionInputs: [...(token.decompositionInputs ?? []), token.input]
                    });
                continue;
            }
            let completed;
            if (routeCancellation)
                completed = Object.freeze({ value: token.input, variant: "CANCELLED", disposition: "cancelled" });
            else if (token.resumeCellExecutionId && cell.execution.authorityId === "operation:sda-authority-transformation-port.v1") {
                // A composite transformation is re-entered on its own incoming sequence
                // input. The return path dropped that input from `decompositionInputs`,
                // so append it back or the provider resolves `from: "input"` against the
                // ancestor scope instead of the cell's input. A recorded null is that
                // input; a token with no recorded input enters on the input it carries
                // (conformance/suites/consumer-graph-execution.v1.json).
                const enteringInput = token.resumeInput !== undefined ? token.resumeInput : token.input;
                completed = await this.executeCell(cell, cellExecutionId, rootExecutionId, {
                    ...token, input: enteringInput,
                    decompositionInputs: [...(token.decompositionInputs ?? []), enteringInput]
                });
            }
            else if (token.resumeCellExecutionId) {
                const returnSource = token.incomingEdge?.kind === "return" ? this.#cellById.get(token.incomingEdge.from.cellId) : undefined;
                const providerParent = returnSource?.altitude === "physical" && returnSource.parentCellId
                    ? this.#cellById.get(returnSource.parentCellId) : undefined;
                const descentOutcome = providerParent?.altitude === "provider"
                    ? this.#providerOutcomeByParentExecution.get(token.resumeCellExecutionId) : undefined;
                completed = descentOutcome ?? Object.freeze({ value: token.input, variant: inferVariant(token.input, cell), disposition: "completed" });
            }
            else if (!this.admit(cell.input.contractId, token.input, "input", cell.cellId))
                completed = Object.freeze({ value: token.input, variant: "INPUT_REJECTED", disposition: "rejected" });
            else
                completed = await this.executeCell(cell, cellExecutionId, rootExecutionId, token);
            if (!this.admit(cell.outcome.contractId, completed.value, "outcome", cell.cellId) && completed.disposition === "completed")
                completed = Object.freeze({ value: completed.value, variant: "OUTCOME_REJECTED", disposition: "rejected" });
            if (cell.altitude === "provider" && token.parentCellExecutionId)
                this.#providerOutcomeByParentExecution.set(token.parentCellExecutionId, completed);
            const selected = this.selectEdges(cell, completed, recurrenceCount, recurrenceLimit);
            await this.complete(cell, cellExecutionId, token, completed, selected, canonicalDigest, realizedDigest, cellTestimony, logicalOrder++, cellTiming);
            if (routeCancellation && selected.length === 0) {
                throw new Error(`RECURRENCE_CANCELLATION_ROUTE_MISSING: '${recurrenceAuthority.recurrenceAuthorityId}' from '${cell.cellId}'.`);
            }
            if (completeThenCancel)
                return this.result("cancelled", completed.value, "CANCELLED", cellTestimony, edgeTestimony);
            if (selected.length === 0) {
                final = completed;
                continue;
            }
            for (const edge of selected) {
                const edgeTiming = { startedAt: this.#now(), startedMono: this.#monotonic() };
                const target = this.#cellById.get(edge.to.cellId);
                let edgeInput = completed.value;
                if (edge.bindingAuthorityId) {
                    if (!this.#options.projectBinding)
                        throw new Error(`UNDECLARED_EDGE_BINDING_MECHANIC: '${edge.bindingAuthorityId}'.`);
                    edgeInput = await this.#options.projectBinding(edge.bindingAuthorityId, completed.value, {
                        edge,
                        sourceCell: cell,
                        targetCell: target,
                        rootExecutionId,
                        sourceCellExecutionId: cellExecutionId
                    });
                }
                let admissionDisposition = "admitted";
                if (edge.kind === "join") {
                    const group = this.#graph.edgeGroups.find((item) => item.groupId === edge.groupId);
                    const bufferKey = `${edge.groupId}:${edge.to.cellId}:${token.iterationId ?? rootExecutionId}`;
                    if (group.policy === "first-admitted" && completedFirstJoins.has(bufferKey)) {
                        admissionDisposition = "cancelled";
                    }
                    const buffer = joinBuffers.get(bufferKey) ?? new Map();
                    if (admissionDisposition !== "cancelled") {
                        buffer.set(edge.joinSlotId, edgeInput);
                        joinBuffers.set(bufferKey, buffer);
                        const ready = group.policy === "first-admitted" || (group.requiredSlotIds ?? []).every((slotId) => buffer.has(slotId));
                        if (!ready)
                            admissionDisposition = "buffered";
                        else {
                            edgeInput = Object.fromEntries([...buffer.entries()].sort(([left], [right]) => left.localeCompare(right, COLLATION)));
                            joinBuffers.delete(bufferKey);
                            if (group.policy === "first-admitted")
                                completedFirstJoins.add(bufferKey);
                        }
                    }
                }
                const iterationId = edge.kind === "recurrence" ? `iteration:${edge.recurrenceAuthorityId}:${recurrenceCount.get(edge.recurrenceAuthorityId)}` : token.iterationId;
                const returnIterationIds = token.returnIterationIds ?? [];
                const destinationIterationId = edge.kind === "return" ? returnIterationIds.at(-1) : iterationId;
                const destinationReturnIterationIds = edge.kind === "return" ? returnIterationIds.slice(0, -1) : returnIterationIds;
                const decompositionInputs = token.decompositionInputs ?? [];
                const destinationDecompositionInputs = edge.kind === "return" ? decompositionInputs.slice(0, -1) : decompositionInputs;
                const edgeEntry = Object.freeze({
                    testimonyType: "edge-execution-testimony.v1", graphId: this.#graph.graphId, canonicalGraphDigest: canonicalDigest,
                    edgeId: edge.edgeId, edgeAuthorityDigest: edge.authorityDigest, sourceCellExecutionId: cellExecutionId,
                    sourceOutcomeDigest: sha256(completed.value), ...(edge.bindingAuthorityId ? { bindingAuthorityId: edge.bindingAuthorityId, bindingResultDigest: sha256(edgeInput) } : {}),
                    destinationCellId: edge.to.cellId, destinationPortId: edge.to.portId, ...(edge.groupId ? { groupId: edge.groupId } : {}),
                    ...(iterationId ? { iterationId } : {}), admissionDisposition, logicalOrder: logicalOrder++,
                    semanticAddress: target.semanticAddress,
                    display: displayEntry(admissionStatus(admissionDisposition), target.semanticAddress, admissionDisposition),
                    startedAt: edgeTiming.startedAt, completedAt: this.#now(),
                    durationMilliseconds: this.#duration(edgeTiming.startedMono)
                });
                edgeTestimony.push(edgeEntry);
                this.#onTestimony?.(edgeEntry);
                if (admissionDisposition !== "admitted")
                    continue;
                queue.push({
                    cellId: target.cellId, input: edgeInput, parentCellExecutionId: token.parentCellExecutionId,
                    incomingEdge: edge, ...(edge.kind === "return" ? { resumeCellExecutionId: token.parentCellExecutionId ?? `${rootExecutionId}:${target.cellId}:1` } : {}),
                    ...(edge.kind === "return" && decompositionInputs.length > 0 ? { resumeInput: decompositionInputs.at(-1) } : {}),
                    ...(destinationIterationId ? { iterationId: destinationIterationId } : {}),
                    ...(destinationReturnIterationIds.length > 0 ? { returnIterationIds: destinationReturnIterationIds } : {}),
                    ...(destinationDecompositionInputs.length > 0 ? { decompositionInputs: destinationDecompositionInputs } : {}),
                    ...(edge.kind === "cancellation" ? { cancellationRouted: true } : {})
                });
            }
        }
        if (!final) {
            const pendingJoins = [...joinBuffers.entries()].map(([key, buffer]) => ({ key, receivedSlotIds: [...buffer.keys()].sort() }));
            throw new Error(`GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME: ${JSON.stringify({ pendingJoins })}`);
        }
        return this.result(final.disposition, final.value, final.variant, cellTestimony, edgeTestimony);
    }
    admit(contractId, value, direction, cellId) {
        return this.#options.admitContract?.(contractId, value, direction, cellId) ?? true;
    }
    #scenarioRootInput(cellId, parentCellExecutionId) {
        const expectedScenarioCellId = this.#scenarioAncestorByCellId.get(cellId);
        let cursor = parentCellExecutionId;
        while (cursor) {
            if (this.#scenarioInputByExecutionId.has(cursor) && this.#cellIdByExecutionId.get(cursor) === expectedScenarioCellId)
                return this.#scenarioInputByExecutionId.get(cursor);
            cursor = this.#parentExecutionIdByCellExecutionId.get(cursor) ?? null;
        }
        return this.#rootInput;
    }
    #duration(startedMono) {
        return Math.round((this.#monotonic() - startedMono) * 1000) / 1000;
    }
    async executeCell(cell, cellExecutionId, rootExecutionId, token) {
        // A declared `for-each` fold is kernel-native. The scheduler owns the
        // collection read, per-element admission, accumulation, ordering and the
        // declared bound; the one bound provider is the per-element body.
        if (cell.execution.authorityId === "operation:for-each")
            return this.executeFold(cell, cellExecutionId, rootExecutionId, token);
        const binding = cell.execution.providerSlotId ? this.#bindingBySlot.get(cell.execution.providerSlotId) : undefined;
        const provider = binding ? this.#options.providers[binding.providerProfileId] : undefined;
        if (cell.altitude === "physical" && cell.execution.observational === true) {
            if (cell.execution.providerSlotId && !binding)
                throw new Error(`PROVIDER_BINDING_DIVERGENCE: '${cell.execution.providerSlotId}'.`);
            return Object.freeze({ value: token.input, variant: inferVariant(token.input, cell), disposition: "completed" });
        }
        if (cell.execution.providerSlotId && (!binding || !provider))
            throw new Error(`PROVIDER_BINDING_DIVERGENCE: '${cell.execution.providerSlotId}'.`);
        if (!provider && cell.execution.kind !== "junction")
            throw new Error(`UNDECLARED_EXECUTION_MECHANIC: '${cell.cellId}'.`);
        if (cell.altitude === "provider")
            this.#portInputByProviderCell.set(cell.cellId, token.input);
        const context = Object.freeze({
            graphId: this.#graph.graphId, cellId: cell.cellId, cellExecutionId, rootExecutionId,
            rootInput: cell.altitude === "scenario" && !token.resumeCellExecutionId
                ? token.input : this.#scenarioRootInput(cell.cellId, token.parentCellExecutionId),
            authorityId: cell.execution.authorityId,
            ...(token.decompositionInputs?.length > 0 ? { decompositionInput: token.decompositionInputs.at(-1) } : {}),
            ...(binding ? { providerProfileId: binding.providerProfileId } : {}), ...(token.iterationId ? { iterationId: token.iterationId } : {}),
            ...(cell.execution.configuration ? { configuration: cell.execution.configuration } : {}),
            invokePhysicalEffect: async (primitiveProfileId, effectInput, effect) => {
                if (cell.altitude !== "physical" || cell.execution.primitiveProfileId !== primitiveProfileId || !binding)
                    throw new Error(`UNDECLARED_PHYSICAL_EFFECT: '${primitiveProfileId}' from '${cell.cellId}'.`);
                const result = await effect();
                this.#options.effectSink?.({ effectId: `${cellExecutionId}:${primitiveProfileId}`, primitiveProfileId, cellExecutionId, providerProfileId: binding.providerProfileId, inputDigest: sha256(effectInput), outcomeDigest: sha256(result) });
                return result;
            }
        });
        if (!provider && cell.execution.kind === "junction" && cell.execution.authorityId === "junction:boolean-selection.v1")
            return Object.freeze({ value: token.input, variant: Boolean(token.input) ? "TRUE" : "FALSE", disposition: "completed" });
        if (!provider)
            return providerOutcome(token.input, cell);
        const invocationInput = cell.altitude === "physical" && cell.parentCellId
            ? this.#portInputByProviderCell.get(cell.parentCellId) ?? token.input : token.input;
        try {
            return providerOutcome(await provider(invocationInput, context), cell);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return Object.freeze({ value: { code: "CELL_EXECUTION_FAILED", message }, variant: "FAILURE", disposition: "failed" });
        }
    }
    async executeFold(cell, cellExecutionId, rootExecutionId, token) {
        const configuration = cell.execution.configuration ?? {};
        const collection = valueAtPath(token.input, String(configuration.collectionValuePath ?? ""));
        if (!Array.isArray(collection))
            return Object.freeze({ value: { code: "FOR_EACH_COLLECTION_REJECTED", path: configuration.collectionValuePath }, variant: "FAILURE", disposition: "failed" });
        if (!this.admit(configuration.collectionContractId, collection, "input", cell.cellId))
            return Object.freeze({ value: token.input, variant: "INPUT_REJECTED", disposition: "rejected" });
        const maximum = configuration.maximumIterations;
        if (!Number.isInteger(maximum) || maximum < 1 || collection.length > maximum)
            throw new Error(`FOR_EACH_BOUND_EXCEEDED: '${cell.cellId}'.`);
        const binding = cell.execution.providerSlotId ? this.#bindingBySlot.get(cell.execution.providerSlotId) : undefined;
        const provider = binding ? this.#options.providers[binding.providerProfileId] : undefined;
        if (!binding || !provider)
            throw new Error(`PROVIDER_BINDING_DIVERGENCE: '${String(cell.execution.providerSlotId)}'.`);
        const results = [];
        for (let index = 0; index < collection.length; index += 1) {
            if (!this.admit(configuration.elementContractId, collection[index], "input", cell.cellId))
                return Object.freeze({ value: token.input, variant: "INPUT_REJECTED", disposition: "rejected" });
            const context = Object.freeze({
                graphId: this.#graph.graphId, cellId: cell.cellId, cellExecutionId, rootExecutionId,
                authorityId: cell.execution.authorityId, providerProfileId: binding.providerProfileId,
                configuration: cell.execution.configuration, foldIndex: index,
                rootInput: this.#scenarioRootInput(cell.cellId, token.parentCellExecutionId)
            });
            const outcome = providerOutcome(await provider(collection[index], context), cell);
            results.push(outcome.value);
        }
        return Object.freeze({ value: results, variant: "SUCCESS", disposition: "completed" });
    }
    selectEdges(cell, completed, recurrenceCount, recurrenceLimit) {
        const all = this.#outgoing.get(cell.cellId) ?? [];
        let candidates = all.filter((edge) => {
            if (completed.disposition === "failed" || completed.disposition === "rejected")
                return edge.kind === "failure" || (edge.kind === "selection" && edge.selectsVariant === completed.variant);
            if (completed.disposition === "cancelled")
                return edge.kind === "cancellation";
            return edge.kind !== "failure" && edge.kind !== "cancellation";
        });
        const selections = candidates.filter((edge) => edge.kind === "selection");
        if (selections.length > 0) {
            const matched = selections.filter((edge) => edge.selectsVariant === completed.variant);
            const group = this.#graph.edgeGroups.find((item) => selections.some((edge) => edge.groupId === item.groupId));
            const fallback = group?.defaultEdgeId ? selections.find((edge) => edge.edgeId === group.defaultEdgeId) : undefined;
            candidates = matched.length > 0 ? matched : fallback ? [fallback] : candidates.filter((edge) => edge.kind !== "selection");
        }
        const recurrence = candidates.filter((edge) => edge.kind === "recurrence" && edge.selectsVariant === completed.variant);
        for (const edge of recurrence) {
            const authority = this.#graph.recurrenceAuthorities.find((item) => item.recurrenceAuthorityId === edge.recurrenceAuthorityId);
            const count = (recurrenceCount.get(authority.recurrenceAuthorityId) ?? 0) + 1;
            if (count > (recurrenceLimit.get(authority.recurrenceAuthorityId) ?? authority.maximumIterations)) {
                throw new Error(`RECURRENCE_BOUND_EXCEEDED: '${authority.recurrenceAuthorityId}'.`);
            }
            recurrenceCount.set(authority.recurrenceAuthorityId, count);
        }
        if (recurrence.length > 0)
            return Object.freeze([...recurrence].sort((left, right) => left.edgeId.localeCompare(right.edgeId, COLLATION)));
        return Object.freeze(candidates.filter((edge) => edge.kind !== "recurrence" || edge.selectsVariant === completed.variant).sort((left, right) => left.edgeId.localeCompare(right.edgeId, COLLATION)));
    }
    async complete(cell, cellExecutionId, token, completed, selected, canonicalDigest, realizedDigest, sink, logicalOrder, timing) {
        const binding = cell.execution.providerSlotId ? this.#bindingBySlot.get(cell.execution.providerSlotId) : undefined;
        const evidence = providerEvidenceFor(cell, completed);
        const outcomeClassification = cell.outcome.variantClassifications?.[completed.variant];
        const entry = Object.freeze({
            testimonyType: "cell-execution-testimony.v1", graphId: this.#graph.graphId, canonicalGraphDigest: canonicalDigest, realizedGraphDigest: realizedDigest,
            cellId: cell.cellId, cellAltitude: cell.altitude, cellExecutionId, rootExecutionId: this.#options.rootExecutionId ?? `execution:${this.#graph.graphId}`,
            parentCellExecutionId: token.parentCellExecutionId, ...(token.iterationId ? { iterationId: token.iterationId } : {}),
            occurrenceId: cellExecutionId, inputContractId: cell.input.contractId, inputDigest: sha256(token.input), executionAuthorityId: cell.execution.authorityId,
            authorityDigest: cell.execution.authorityDigest, ...(binding ? { providerProfileId: binding.providerProfileId, providerProfileDigest: binding.providerProfileDigest } : {}),
            ...(evidence ? { providerEvidence: evidence } : {}),
            outcomeContractId: cell.outcome.contractId, outcomeDigest: sha256(completed.value), outcomeVariant: completed.variant,
            ...(outcomeClassification === "success" || outcomeClassification === "failure" ? { outcomeClassification } : {}),
            disposition: completed.disposition, selectedEdgeIds: Object.freeze(selected.map((edge) => edge.edgeId)), logicalOrder,
            semanticAddress: cell.semanticAddress,
            display: displayEntry(entryStatus(outcomeClassification, completed.disposition), cell.semanticAddress),
            startedAt: timing.startedAt, completedAt: this.#now(), durationMilliseconds: this.#duration(timing.startedMono)
        });
        sink.push(entry);
        this.#onTestimony?.(entry);
    }
    result(disposition, outcome, outcomeVariant, cellTestimony, edgeTestimony) {
        return Object.freeze({ disposition, outcome, outcomeVariant, cellTestimony: Object.freeze([...cellTestimony]), edgeTestimony: Object.freeze([...edgeTestimony]), observedPathDigest: observedPathDigest(cellTestimony, edgeTestimony) });
    }
    // Graph-v2 bounded concurrent dispatch. One owner loop serializes every
    // graph mutation: it starts exactly the operations the shared plan-dispatch
    // admits, awaits the next owned completion without awaiting any operation
    // inline, commits it here, enqueues its routed contribution and repeats.
    // Worker continuations never touch the ready queue, joins or testimony.
    async #executeConcurrentV2(input) {
        const canonicalDigest = canonicalGraphDigest(this.#graph);
        const realizedDigest = realizedGraphDigest(this.#graph, this.#overlay);
        const rootExecutionId = this.#options.rootExecutionId ?? `execution:${this.#graph.graphId}`;
        this.#rootInput = input;
        const invocation = {
            occurrences: new Map(),
            portInputByProviderActivation: new Map(),
            broadcastActivationOrdinals: new Map(),
            dispatchAuthorityByActivation: new Map(),
            joinSettlementStates: new Map(),
            enqueuedJoinActivations: new Set(),
            pendingTimings: new Map(),
            activeBranchScopes: new Map(),
            heldBranchScopes: new Set(),
            recurrenceCount: new Map(),
            recurrenceLimit: new Map(),
            ready: [],
            pending: [],
            inFlight: [],
            cellTestimony: [],
            edgeTestimony: [],
            logicalOrder: 0,
            nextActivationOrder: 0,
            terminal: null,
            canonicalDigest,
            realizedDigest
        };
        invocation.ready.push({ cellId: this.#graph.rootCellId, input, parentCellExecutionId: null });
        for (const authority of this.#graph.recurrenceAuthorities) {
            let limit = authority.maximumIterations;
            if (authority.budgetContractId && authority.budgetValuePath) {
                if (!this.admit(authority.budgetContractId, input, "input", this.#graph.rootCellId)) {
                    throw new Error(`RECURRENCE_BUDGET_CONTRACT_REJECTED: '${authority.recurrenceAuthorityId}'.`);
                }
                const declared = valueAtPath(input, authority.budgetValuePath);
                if (!Number.isInteger(declared) || Number(declared) < 1) {
                    throw new Error(`RECURRENCE_BUDGET_VALUE_REJECTED: '${authority.recurrenceAuthorityId}' at '${authority.budgetValuePath}'.`);
                }
                limit = Math.min(limit, Number(declared));
            }
            invocation.recurrenceLimit.set(authority.recurrenceAuthorityId, limit);
        }
        const declaredAuthorities = Array.isArray(this.#graph.dispatchAuthorities) ? this.#graph.dispatchAuthorities : [];
        const admissions = new Map((this.#dispatchAdmission?.admissions ?? []).map((admission) => [admission.dispatchAuthorityId, admission]));
        // Invocation-wide effect capacity is the admitted authority bound; a
        // graph with no declared authority falls back to its declared budget or
        // to the verified host ceiling.
        const effectCeiling = admissions.size === 0
            ? this.#graph.executionBudget?.maximumInFlightEffects ?? HOST_MAXIMUM_IN_FLIGHT_EFFECTS
            : Math.min(...[...admissions.values()].map((admission) => admission.effectPermits));
        // The declared deadline starts when the invocation enters admission. It
        // is a scheduling fact for plan-dispatch; it never cancels siblings.
        const deadlineMs = this.#graph.executionBudget?.deadlineMs;
        const deadlineAt = Number.isInteger(deadlineMs) ? this.#monotonic() + deadlineMs : Number.POSITIVE_INFINITY;
        const deadlineExpired = () => this.#monotonic() >= deadlineAt;
        let startSequence = 0;
        while (invocation.ready.length > 0 || invocation.pending.length > 0 || invocation.inFlight.length > 0) {
            const cancelled = this.#options.cancelled?.() === true;
            const expired = deadlineExpired();
            if (cancelled || expired) {
                // Stop starting: queued and unprocessed tokens are dropped, and
                // no sibling cancellation is requested. Started operations are
                // drained before this invocation returns.
                invocation.ready.length = 0;
                if (invocation.pending.length > 0)
                    this.#startPlannedOperations(invocation, declaredAuthorities, admissions, effectCeiling, cancelled, expired);
                invocation.pending.length = 0;
                if (invocation.inFlight.length === 0)
                    break;
                await this.#awaitNextCompletion(invocation, rootExecutionId);
                continue;
            }
            if (invocation.ready.length > 0) {
                const token = invocation.ready.shift();
                await this.#processReadyToken(invocation, token, rootExecutionId, startSequence++);
                continue;
            }
            if (invocation.pending.length > 0) {
                this.#startPlannedOperations(invocation, declaredAuthorities, admissions, effectCeiling, false, false);
                if (invocation.inFlight.length === 0)
                    continue;
                // A queued leg can only progress when a started operation
                // settles, so ownership returns to the completion set.
                await this.#awaitNextCompletion(invocation, rootExecutionId);
                continue;
            }
            await this.#awaitNextCompletion(invocation, rootExecutionId);
        }
        if (this.#options.cancelled?.() === true)
            return this.result("cancelled", invocation.terminal?.value ?? this.#rootInput, "CANCELLED", invocation.cellTestimony, invocation.edgeTestimony);
        if (deadlineExpired())
            throw new Error("GRAPH_DISPATCH_DEADLINE_EXPIRED");
        if (!invocation.terminal)
            throw new Error("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME");
        return this.result(invocation.terminal.disposition, invocation.terminal.value, invocation.terminal.variant, invocation.cellTestimony, invocation.edgeTestimony);
    }
    // Resolves one ready token through the coordinator. Immediate work commits
    // inline; a provider start becomes a pending operation for the next plan.
    async #processReadyToken(invocation, token, rootExecutionId, startSequence) {
        const cell = this.#cellById.get(token.cellId);
        if (!cell)
            throw new Error(`UNEXPECTED_CELL_EXECUTED: '${token.cellId}'.`);
        const occurrence = (invocation.occurrences.get(cell.cellId) ?? 0) + 1;
        invocation.occurrences.set(cell.cellId, occurrence);
        const cellExecutionId = token.resumeCellExecutionId ?? `${rootExecutionId}:${cell.cellId}:${occurrence}`;
        if (!this.#parentExecutionIdByCellExecutionId.has(cellExecutionId))
            this.#parentExecutionIdByCellExecutionId.set(cellExecutionId, token.parentCellExecutionId ?? null);
        if (!this.#cellIdByExecutionId.has(cellExecutionId))
            this.#cellIdByExecutionId.set(cellExecutionId, cell.cellId);
        if (cell.altitude === "scenario" && !token.resumeCellExecutionId)
            this.#scenarioInputByExecutionId.set(cellExecutionId, token.input);
        const cellTiming = invocation.pendingTimings.get(cellExecutionId) ?? { startedAt: this.#now(), startedMono: this.#monotonic() };
        invocation.pendingTimings.delete(cellExecutionId);
        const decomposition = this.#graph.decompositions.find((item) => item.parentCellId === cell.cellId);
        if (decomposition && !token.resumeCellExecutionId) {
            if (!this.admit(cell.input.contractId, token.input, "input", cell.cellId)) {
                const rejected = Object.freeze({ value: token.input, variant: "INPUT_REJECTED", disposition: "rejected" });
                await this.#commitCell(invocation, token, cell, cellExecutionId, rootExecutionId, rejected, cellTiming);
                return;
            }
            invocation.pendingTimings.set(cellExecutionId, cellTiming);
            for (const entryCellId of [...decomposition.entryCellIds].sort())
                invocation.ready.push({
                    cellId: entryCellId,
                    input: token.input,
                    parentCellExecutionId: cellExecutionId,
                    ...(token.iterationId ? { iterationId: token.iterationId } : {}),
                    returnIterationIds: [...(token.returnIterationIds ?? []), token.iterationId],
                    decompositionInputs: [...(token.decompositionInputs ?? []), token.input],
                    // The branch scope identity descends with the entry tokens
                    // so the leg stays one admitted unit: its descendants are
                    // planned under the same authority, activation and branch
                    // ordinal, and only the leg's settlement releases the slot.
                    ...(token.broadcastActivationKey !== undefined ? { broadcastActivationKey: token.broadcastActivationKey } : {}),
                    ...(token.dispatchAuthorityId !== undefined ? { dispatchAuthorityId: token.dispatchAuthorityId } : {}),
                    ...(token.branchOrdinal !== undefined ? { branchOrdinal: token.branchOrdinal } : {}),
                    ...(token.activationOrder !== undefined ? { activationOrder: token.activationOrder } : {})
                });
            return;
        }
        let prepared;
        if (token.resumeCellExecutionId && cell.execution.authorityId === "operation:sda-authority-transformation-port.v1") {
            // A composite transformation is re-entered on its own incoming
            // sequence input, exactly as the graph-v1 token loop does, a recorded
            // null included.
            const enteringInput = token.resumeInput !== undefined ? token.resumeInput : token.input;
            prepared = await this.#prepareCell(invocation, cell, enteringInput, enteringInput, cellExecutionId, rootExecutionId,
                this.#scenarioRootInput(cell.cellId, token.parentCellExecutionId), token.providerActivationKey, token);
        }
        else if (token.resumeCellExecutionId) {
            const returnSource = token.incomingEdge?.kind === "return" ? this.#cellById.get(token.incomingEdge.from.cellId) : undefined;
            const providerParent = returnSource?.altitude === "physical" && returnSource.parentCellId
                ? this.#cellById.get(returnSource.parentCellId) : undefined;
            const descentOutcome = providerParent?.altitude === "provider"
                ? this.#providerOutcomeByParentExecution.get(token.resumeCellExecutionId) : undefined;
            prepared = {
                cell, executionId: cellExecutionId, binding: undefined, provider: undefined, invocationInput: undefined, context: undefined,
                immediate: descentOutcome ?? Object.freeze({ value: token.input, variant: inferVariant(token.input, cell), disposition: "completed" })
            };
        }
        else if (!this.admit(cell.input.contractId, token.input, "input", cell.cellId))
            prepared = {
                cell, executionId: cellExecutionId, binding: undefined, provider: undefined, invocationInput: undefined, context: undefined,
                immediate: Object.freeze({ value: token.input, variant: "INPUT_REJECTED", disposition: "rejected" })
            };
        else
            prepared = await this.#prepareCell(invocation, cell, token.input, token.decompositionInputs?.at(-1), cellExecutionId, rootExecutionId,
                cell.altitude === "scenario" ? token.input : this.#scenarioRootInput(cell.cellId, token.parentCellExecutionId),
                token.providerActivationKey, token);
        if (prepared.immediate) {
            await this.#commitCell(invocation, token, cell, cellExecutionId, rootExecutionId, prepared.immediate, cellTiming);
            return;
        }
        invocation.pending.push({
            prepared,
            token,
            authorityId: token.dispatchAuthorityId ?? null,
            startedAt: cellTiming.startedAt,
            startedMono: cellTiming.startedMono,
            startSequence
        });
    }
    // Everything before the provider call: fold, junction, binding resolution,
    // declared port-input write and provider-input read. Port input is keyed by
    // provider activation, never by a static cell id, so repeated and nested
    // activations cannot overwrite each other.
    async #prepareCell(invocation, cell, input, decompositionInput, cellExecutionId, rootExecutionId, scenarioRoot, providerActivationKey, token) {
        if (cell.execution.authorityId === "operation:for-each") {
            const immediate = await this.executeFold(cell, cellExecutionId, rootExecutionId, { ...token, input });
            return { cell, executionId: cellExecutionId, binding: undefined, provider: undefined, invocationInput: undefined, context: undefined, immediate };
        }
        const binding = cell.execution.providerSlotId ? this.#bindingBySlot.get(cell.execution.providerSlotId) : undefined;
        const provider = binding ? this.#options.providers[binding.providerProfileId] : undefined;
        if (cell.altitude === "physical" && cell.execution.observational === true) {
            if (cell.execution.providerSlotId && !binding)
                throw new Error(`PROVIDER_BINDING_DIVERGENCE: '${cell.execution.providerSlotId}'.`);
            return {
                cell, executionId: cellExecutionId, binding, provider, invocationInput: input, context: undefined,
                immediate: Object.freeze({ value: input, variant: inferVariant(input, cell), disposition: "completed" })
            };
        }
        if (cell.execution.providerSlotId && (!binding || !provider))
            throw new Error(`PROVIDER_BINDING_DIVERGENCE: '${cell.execution.providerSlotId}'.`);
        if (!provider && cell.execution.kind !== "junction")
            throw new Error(`UNDECLARED_EXECUTION_MECHANIC: '${cell.cellId}'.`);
        if (cell.altitude === "provider")
            invocation.portInputByProviderActivation.set(cellExecutionId, input);
        const context = Object.freeze({
            graphId: this.#graph.graphId, cellId: cell.cellId, cellExecutionId, rootExecutionId,
            rootInput: scenarioRoot,
            authorityId: cell.execution.authorityId,
            ...(decompositionInput !== undefined ? { decompositionInput } : {}),
            ...(binding ? { providerProfileId: binding.providerProfileId } : {}),
            ...(token.iterationId ? { iterationId: token.iterationId } : {}),
            ...(cell.execution.configuration ? { configuration: cell.execution.configuration } : {}),
            invokePhysicalEffect: async (primitiveProfileId, effectInput, effect) => {
                if (cell.altitude !== "physical" || cell.execution.primitiveProfileId !== primitiveProfileId || !binding)
                    throw new Error(`UNDECLARED_PHYSICAL_EFFECT: '${primitiveProfileId}' from '${cell.cellId}'.`);
                const result = await effect();
                this.#options.effectSink?.({ effectId: `${cellExecutionId}:${primitiveProfileId}`, primitiveProfileId, cellExecutionId, providerProfileId: binding.providerProfileId, inputDigest: sha256(effectInput), outcomeDigest: sha256(result) });
                return result;
            }
        });
        if (!provider && cell.execution.kind === "junction" && cell.execution.authorityId === "junction:boolean-selection.v1")
            return {
                cell, executionId: cellExecutionId, binding, provider, invocationInput: input, context,
                immediate: Object.freeze({ value: input, variant: Boolean(input) ? "TRUE" : "FALSE", disposition: "completed" })
            };
        if (!provider)
            return { cell, executionId: cellExecutionId, binding, provider, invocationInput: input, context, immediate: providerOutcome(input, cell) };
        let invocationInput = input;
        if (cell.altitude === "physical" && cell.parentCellId
            && providerActivationKey !== undefined && invocation.portInputByProviderActivation.has(providerActivationKey))
            invocationInput = invocation.portInputByProviderActivation.get(providerActivationKey);
        return { cell, executionId: cellExecutionId, binding, provider, invocationInput, context, immediate: null };
    }
    // The shared plan-dispatch entry is authoritative for every declared
    // broadcast leg: this method builds the eligible descriptors in the group's
    // declared edgeIds order and starts exactly what it returns.
    #startPlannedOperations(invocation, declaredAuthorities, admissions, effectCeiling, cancelled, deadlineExpired) {
        if (cancelled || deadlineExpired)
            return;
        // A pending operation whose leg already holds its branch scope is a
        // descendant of a running leg: the slot is already charged, so it starts
        // directly under the invocation-wide effect ceiling and never competes
        // for another branch permit.
        for (let index = 0; index < invocation.pending.length && invocation.inFlight.length < effectCeiling;) {
            const pending = invocation.pending[index];
            const scopeKey = this.#branchScopeKey(pending.token);
            if (scopeKey === null || !invocation.heldBranchScopes.has(scopeKey)) {
                index++;
                continue;
            }
            invocation.pending.splice(index, 1);
            this.#startPending(invocation, pending);
        }
        for (const authority of declaredAuthorities) {
            const authorityId = authority.dispatchAuthorityId;
            // One descriptor per leg that does not yet hold its scope: the
            // leg's first pending operation is its entry into the plan. The
            // declared order stays causal: activation order, then branch
            // ordinal, then the order each operation became ready.
            const byScope = new Map();
            for (const item of invocation.pending) {
                if (item.authorityId !== authorityId)
                    continue;
                const scopeKey = this.#branchScopeKey(item.token);
                if (scopeKey !== null && invocation.heldBranchScopes.has(scopeKey))
                    continue;
                const key = scopeKey ?? `occurrence:${item.prepared.executionId}`;
                const existing = byScope.get(key);
                if (existing === undefined || item.startSequence < existing.startSequence)
                    byScope.set(key, item);
            }
            const ready = [...byScope.values()]
                .sort((left, right) => (left.token.activationOrder ?? 0) - (right.token.activationOrder ?? 0)
                    || (left.token.branchOrdinal ?? 0) - (right.token.branchOrdinal ?? 0));
            if (ready.length === 0)
                continue;
            const descriptors = ready.map((item) => ({
                branchId: item.token.cellId,
                activationId: item.token.broadcastActivationKey,
                occurrenceId: item.prepared.executionId
            }));
            const activeCount = invocation.activeBranchScopes.get(authorityId) ?? 0;
            const admitted = admissions.get(authorityId);
            if (admitted === undefined)
                throw new Error(`GRAPH_DISPATCH_AUTHORITY_NOT_ADMITTED: '${authorityId}'.`);
            const plan = planDispatch(authority, descriptors, activeCount, admitted.capacity - activeCount,
                effectCeiling - invocation.inFlight.length, cancelled, deadlineExpired);
            const byOccurrence = new Map(ready.map((item) => [item.prepared.executionId, item]));
            for (const descriptor of plan.start ?? []) {
                const pending = byOccurrence.get(descriptor.occurrenceId);
                if (pending === undefined)
                    throw new Error(`GRAPH_DISPATCH_PLAN_DESCRIPTOR_DIVERGENCE: '${descriptor.occurrenceId}'.`);
                byOccurrence.delete(descriptor.occurrenceId);
                const at = invocation.pending.indexOf(pending);
                if (at >= 0)
                    invocation.pending.splice(at, 1);
                this.#startPending(invocation, pending);
            }
        }
        // Ordinary (non-broadcast) cells have no dispatch authority to plan
        // against; the invocation-wide admitted effect ceiling still bounds
        // them.
        for (let index = 0; index < invocation.pending.length && invocation.inFlight.length < effectCeiling;) {
            if (invocation.pending[index].authorityId !== null) {
                index++;
                continue;
            }
            const pending = invocation.pending[index];
            invocation.pending.splice(index, 1);
            this.#startPending(invocation, pending);
        }
    }
    // The branch scope identity a token carries: authority, broadcast
    // activation and declared branch ordinal. Descendant tokens inherit it
    // through decomposition and routing, so a leg is linked by its scope key,
    // never by a cell id. A token without an authority is not leg work.
    #branchScopeKey(token) {
        return token.dispatchAuthorityId !== undefined && token.dispatchAuthorityId !== null
            ? `${token.dispatchAuthorityId}|${token.broadcastActivationKey}|${token.branchOrdinal}`
            : null;
    }
    #releaseBranchScope(invocation, token) {
        const scopeKey = this.#branchScopeKey(token);
        if (scopeKey === null || !invocation.heldBranchScopes.delete(scopeKey))
            return;
        invocation.activeBranchScopes.set(token.dispatchAuthorityId, (invocation.activeBranchScopes.get(token.dispatchAuthorityId) ?? 0) - 1);
    }
    #startPending(invocation, pending) {
        // The first start inside a leg admits and charges its branch scope;
        // every later descendant start in the same leg rides the held slot.
        const scopeKey = this.#branchScopeKey(pending.token);
        if (pending.authorityId !== null && scopeKey !== null && !invocation.heldBranchScopes.has(scopeKey)) {
            invocation.heldBranchScopes.add(scopeKey);
            invocation.activeBranchScopes.set(pending.authorityId, (invocation.activeBranchScopes.get(pending.authorityId) ?? 0) + 1);
        }
        const record = { ...pending, operation: this.#startCell(pending.prepared), settled: false };
        record.operation.then(() => { record.settled = true; }, () => { record.settled = true; });
        invocation.inFlight.push(record);
    }
    #startCell(prepared) {
        if (prepared.immediate)
            return Promise.resolve(prepared.immediate);
        return this.#invokeProvider(prepared);
    }
    async #invokeProvider(prepared) {
        try {
            return providerOutcome(await prepared.provider(prepared.invocationInput, prepared.context), prepared.cell);
        }
        catch (error) {
            // A cell's refusal is a cell outcome, not an invocation failure: the
            // declared graph owns the failure edge.
            const message = error instanceof Error ? error.message : String(error);
            return Object.freeze({ value: { code: "CELL_EXECUTION_FAILED", message }, variant: "FAILURE", disposition: "failed" });
        }
    }
    async #awaitNextCompletion(invocation, rootExecutionId) {
        await Promise.race(invocation.inFlight.map((record) => record.operation.then(() => undefined, () => undefined)));
        const completed = invocation.inFlight.filter((record) => record.settled).sort((left, right) => left.startSequence - right.startSequence);
        for (const record of completed) {
            const at = invocation.inFlight.indexOf(record);
            if (at >= 0)
                invocation.inFlight.splice(at, 1);
            let outcome;
            try {
                outcome = await record.operation;
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                outcome = Object.freeze({ value: { code: "CELL_EXECUTION_FAILED", message }, variant: "FAILURE", disposition: "failed" });
            }
            await this.#commitCell(invocation, record.token, record.prepared.cell, record.prepared.executionId, rootExecutionId, outcome,
                { startedAt: record.startedAt, startedMono: record.startedMono });
            // The branch scope is not released here: only the leg's routed
            // settlement contribution releases it, so a decomposed leg keeps
            // its slot across descendant operations.
        }
    }
    // Post-provider work for graph-v2, committed only on the coordinator:
    // outcome admission, testimony, edge selection/routing, join reduction and
    // downstream enqueue.
    async #commitCell(invocation, token, cell, cellExecutionId, rootExecutionId, completed, timing) {
        if (completed.disposition === "completed" && !this.admit(cell.outcome.contractId, completed.value, "outcome", cell.cellId))
            completed = Object.freeze({ value: completed.value, variant: "OUTCOME_REJECTED", disposition: "rejected" });
        if (cell.altitude === "provider" && token.parentCellExecutionId)
            this.#providerOutcomeByParentExecution.set(token.parentCellExecutionId, completed);
        const selected = this.selectEdges(cell, completed, invocation.recurrenceCount, invocation.recurrenceLimit);
        await this.complete(cell, cellExecutionId, token, completed, selected, invocation.canonicalDigest, invocation.realizedDigest,
            invocation.cellTestimony, invocation.logicalOrder++, timing);
        if (selected.length === 0) {
            invocation.terminal = completed;
            return;
        }
        // Every edge of one broadcast group selected by this commit shares one
        // activation identity, so the whole group is one activation and its legs
        // converge on one join scope.
        const broadcastActivations = new Map();
        for (const edge of selected) {
            const edgeTiming = { startedAt: this.#now(), startedMono: this.#monotonic() };
            const edgeIterationId = edge.kind === "recurrence"
                ? `iteration:${edge.recurrenceAuthorityId}:${invocation.recurrenceCount.get(edge.recurrenceAuthorityId)}`
                : token.iterationId;
            if (typeof edge.joinSlotId === "string") {
                this.#commitJoinEdge(invocation, token, edge, edge.joinSlotId, completed, cellExecutionId, edgeIterationId, edgeTiming);
                continue;
            }
            let edgeInput = completed.value;
            let bindingResult;
            if (edge.bindingAuthorityId) {
                if (!this.#options.projectBinding)
                    throw new Error(`UNDECLARED_EDGE_BINDING_MECHANIC: '${edge.bindingAuthorityId}'.`);
                edgeInput = await this.#options.projectBinding(edge.bindingAuthorityId, completed.value, {
                    edge,
                    sourceCell: cell,
                    targetCell: this.#cellById.get(edge.to.cellId),
                    rootExecutionId,
                    sourceCellExecutionId: cellExecutionId
                });
                bindingResult = edgeInput;
            }
            this.#recordEdgeTestimony(invocation, edge, cellExecutionId, completed.value, "admitted", edgeIterationId, edgeTiming, bindingResult);
            const destination = this.#cellById.get(edge.to.cellId);
            const iterationId = edge.kind === "recurrence"
                ? `iteration:${edge.recurrenceAuthorityId}:${invocation.recurrenceCount.get(edge.recurrenceAuthorityId)}`
                : token.iterationId;
            const returnIterationIds = token.returnIterationIds ?? [];
            const decompositionInputs = token.decompositionInputs ?? [];
            const destinationIterationId = edge.kind === "return" && returnIterationIds.length > 0 ? returnIterationIds.at(-1) : iterationId;
            const destinationReturnIterationIds = edge.kind === "return" ? returnIterationIds.slice(0, -1) : returnIterationIds;
            const destinationDecompositionInputs = edge.kind === "return" ? decompositionInputs.slice(0, -1) : decompositionInputs;
            // Descendant tokens (sequence and return paths inside a leg) keep
            // the token's branch scope identity until the leg settles; a
            // declared broadcast edge mints the next activation's identity.
            let broadcastActivationKey = token.broadcastActivationKey;
            let dispatchAuthorityId = token.dispatchAuthorityId;
            let branchOrdinal = token.branchOrdinal;
            let activationOrder = token.activationOrder;
            if (edge.groupId) {
                const group = this.#groupById.get(edge.groupId);
                if (group?.kind === "broadcast") {
                    let activation = broadcastActivations.get(group.groupId);
                    if (activation === undefined) {
                        const ordinal = invocation.broadcastActivationOrdinals.get(group.groupId) ?? 0;
                        invocation.broadcastActivationOrdinals.set(group.groupId, ordinal + 1);
                        activation = {
                            key: `${group.groupId}#${ordinal}`,
                            authorityId: group.dispatchAuthorityId,
                            order: invocation.nextActivationOrder++
                        };
                        invocation.dispatchAuthorityByActivation.set(activation.key, activation.authorityId);
                        broadcastActivations.set(group.groupId, activation);
                    }
                    broadcastActivationKey = activation.key;
                    dispatchAuthorityId = activation.authorityId;
                    branchOrdinal = group.edgeIds.indexOf(edge.edgeId);
                    if (branchOrdinal < 0)
                        throw new Error(`GRAPH_DISPATCH_BROADCAST_EDGE_UNDECLARED: '${edge.edgeId}'.`);
                    activationOrder = activation.order;
                }
            }
            const providerActivationKey = cell.altitude === "provider" && destination.altitude === "physical" ? cellExecutionId : undefined;
            invocation.ready.push({
                cellId: destination.cellId,
                input: edgeInput,
                parentCellExecutionId: token.parentCellExecutionId,
                incomingEdge: edge,
                ...(edge.kind === "return" ? { resumeCellExecutionId: token.parentCellExecutionId ?? `${rootExecutionId}:${destination.cellId}:1` } : {}),
                ...(edge.kind === "return" && decompositionInputs.length > 0 ? { resumeInput: decompositionInputs.at(-1) } : {}),
                ...(destinationIterationId ? { iterationId: destinationIterationId } : {}),
                ...(destinationReturnIterationIds.length > 0 ? { returnIterationIds: destinationReturnIterationIds } : {}),
                ...(destinationDecompositionInputs.length > 0 ? { decompositionInputs: destinationDecompositionInputs } : {}),
                ...(edge.kind === "cancellation" ? { cancellationRouted: true } : {}),
                ...(broadcastActivationKey !== undefined ? { broadcastActivationKey } : {}),
                ...(dispatchAuthorityId !== undefined && dispatchAuthorityId !== null ? { dispatchAuthorityId } : {}),
                ...(branchOrdinal !== undefined ? { branchOrdinal } : {}),
                ...(activationOrder !== undefined ? { activationOrder } : {}),
                ...(providerActivationKey !== undefined ? { providerActivationKey } : {})
            });
        }
    }
    // A completion routed on an edge carrying joinSlotId is one terminal branch
    // settlement. The shared reduce-completion entry owns slot bookkeeping and
    // the join ruling; this adapter only supplies the fact and acts on the
    // returned route. An exact duplicate commits nothing further.
    #commitJoinEdge(invocation, token, edge, slotId, completed, executionId, edgeIterationId, timing) {
        const joinAuthority = this.#groupById.get(edge.groupId);
        if (!joinAuthority)
            throw new Error(`GRAPH_DISPATCH_JOIN_GROUP_MISSING: '${edge.groupId}'.`);
        const authorityId = token.dispatchAuthorityId
            ?? (token.broadcastActivationKey !== undefined ? invocation.dispatchAuthorityByActivation.get(token.broadcastActivationKey) : undefined);
        if (authorityId === undefined || authorityId === null)
            throw new Error("GRAPH_DISPATCH_JOIN_WITHOUT_AUTHORITY");
        const dispatchAuthority = (this.#graph.dispatchAuthorities ?? []).find((item) => item.dispatchAuthorityId === authorityId);
        if (!dispatchAuthority)
            throw new Error(`GRAPH_DISPATCH_AUTHORITY_NOT_ADMITTED: '${authorityId}'.`);
        const activationKey = token.broadcastActivationKey ?? executionId;
        const joinKey = `${joinAuthority.groupId}:${activationKey}`;
        const state = invocation.joinSettlementStates.get(joinKey) ?? initialJoinState(joinAuthority);
        const completion = {
            occurrenceId: executionId,
            branchId: slotId,
            slotId,
            disposition: completed.disposition,
            terminal: true,
            afterCancellation: this.#options.cancelled?.() === true,
            outcomeEnvelope: settlementOutcomeEnvelope(this.#cellById.get(edge.from.cellId), { outcomeValue: completed.value })
        };
        const reduced = reduceCompletion(dispatchAuthority, joinAuthority, completion, state);
        // The leg's settlement contribution has reached the convergence
        // boundary, so the leg releases its branch scope here. Release is by the
        // inherited branch scope key (authority, activation, branch ordinal),
        // never by cell id: a decomposed leg's contributor is a descendant.
        this.#releaseBranchScope(invocation, token);
        if (reduced.status === "IGNORED")
            return;
        invocation.joinSettlementStates.set(joinKey, reduced.state);
        let admissionDisposition = "buffered";
        if (reduced.status === "SETTLED" && reduced.join?.status === "ADMITTED") {
            admissionDisposition = "admitted";
            // One join activation enqueues its declared join cell exactly once,
            // even when two settlements become complete in the same reduction.
            if (!invocation.enqueuedJoinActivations.has(joinKey)) {
                invocation.enqueuedJoinActivations.add(joinKey);
                invocation.ready.push({
                    cellId: reduced.join.joinCellId,
                    input: reduced.join.settlements,
                    parentCellExecutionId: token.parentCellExecutionId,
                    ...(token.iterationId ? { iterationId: token.iterationId } : {}),
                    ...(token.broadcastActivationKey !== undefined ? { broadcastActivationKey: token.broadcastActivationKey } : {})
                });
            }
        }
        this.#recordEdgeTestimony(invocation, edge, executionId, completed.value, admissionDisposition, edgeIterationId, timing);
    }
    #recordEdgeTestimony(invocation, edge, sourceCellExecutionId, sourceOutcome, admissionDisposition, iterationId, timing, bindingResult) {
        const target = this.#cellById.get(edge.to.cellId);
        const entry = Object.freeze({
            testimonyType: "edge-execution-testimony.v1", graphId: this.#graph.graphId, canonicalGraphDigest: invocation.canonicalDigest,
            edgeId: edge.edgeId, edgeAuthorityDigest: edge.authorityDigest, sourceCellExecutionId,
            sourceOutcomeDigest: sha256(sourceOutcome),
            ...(edge.bindingAuthorityId ? { bindingAuthorityId: edge.bindingAuthorityId, bindingResultDigest: sha256(bindingResult) } : {}),
            destinationCellId: edge.to.cellId, destinationPortId: edge.to.portId, ...(edge.groupId ? { groupId: edge.groupId } : {}),
            ...(iterationId ? { iterationId } : {}), admissionDisposition, logicalOrder: invocation.logicalOrder++,
            semanticAddress: target.semanticAddress,
            display: displayEntry(admissionStatus(admissionDisposition), target.semanticAddress, admissionDisposition),
            startedAt: timing.startedAt, completedAt: this.#now(), durationMilliseconds: this.#duration(timing.startedMono)
        });
        invocation.edgeTestimony.push(entry);
        this.#onTestimony?.(entry);
    }
}
