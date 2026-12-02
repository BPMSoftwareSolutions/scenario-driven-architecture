import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { SemanticExecutionGraphCompiler } from '../../runtimes/node/semantic-execution-graph/compiler.js';
import { compilationSources } from '../../runtimes/node/semantic-execution-graph-compilation-provider.mjs';
import { executeSemanticExecutionGraph } from '../../runtimes/node/semantic-execution-graph-execution-provider.mjs';
import {
    admitDispatch,
    admitJoin,
    planDispatch,
    reduceCompletion
} from '../../runtimes/node/semantic-execution-graph/graph-dispatch-policy.mjs';
import { canonicalGraphDigest } from '../../runtimes/node/semantic-execution-graph/normalizer.js';
import { createPlanV3 } from '../../runtimes/node/semantic-execution-graph/plan-v3.js';
import { createPlanV4 } from '../../runtimes/node/semantic-execution-graph/plan-v4.js';
import { GraphTokenScheduler } from '../../runtimes/node/semantic-execution-graph/scheduler.js';

const Digest = `sha256:${'f'.repeat(64)}`;
const ZeroDigest = `sha256:${'0'.repeat(64)}`;
const root = new URL('../../../../', import.meta.url);
const read = (name) => JSON.parse(fs.readFileSync(new URL(name, root), 'utf8'));
const corpus = read('conformance/corpus/sej/graph-dispatch.v1.json');
// The graph-dispatch suite's vector, as the scheduler fixtures read it.
const vector = (id) => {
  const step = corpus.vectors.find((item) => item.vectorId === id).steps[0];
  return { id, entry: step.input.entry, input: step.input.input, expected: step.expected.value, refused: step.expected.refusal };
};

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

async function waitFor(condition, what, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

function cell(cellId, options = {}) {
    const {
        altitude = 'mechanic', parentCellId = null, kind = 'mechanic', authorityId = `operation:${cellId}`,
        withProvider = true, primitiveProfileId, observational, variants = ['SUCCESS', 'FAILURE'], configuration
    } = options;
    return {
        cellId,
        semanticAddress: `fixture/${cellId}`,
        altitude,
        parentCellId,
        input: { portId: `${cellId}:input`, contractId: 'semantic-value.v1' },
        execution: {
            kind,
            authorityId,
            authorityDigest: Digest,
            protocolRef: 'cell-execution-protocol.v1',
            ...(withProvider ? { providerSlotId: `slot:${cellId}` } : {}),
            ...(primitiveProfileId ? { primitiveProfileId } : {}),
            ...(observational ? { observational: true } : {}),
            ...(configuration ? { configuration } : {})
        },
        outcome: { portId: `${cellId}:outcome`, contractId: 'semantic-value.v1', variants: [...variants] },
        sourcePointers: [`fixture.json#/${cellId}`],
        sourceAuthorityDigests: [Digest]
    };
}

function edge(edgeId, kind, from, to, options = {}) {
    const { groupId, joinSlotId } = options;
    return {
        edgeId,
        kind,
        from: { cellId: from, portId: `${from}:outcome` },
        to: { cellId: to, portId: kind === 'return' ? `${to}:outcome` : `${to}:input` },
        edgeContractId: 'semantic-value.v1',
        authorityDigest: Digest,
        sourcePointers: [`fixture.json#/${edgeId}`],
        ...(groupId ? { groupId } : {}),
        ...(joinSlotId ? { joinSlotId } : {})
    };
}

function overlayFor(graph, targetId = 'node') {
    const digest = canonicalGraphDigest(graph);
    return {
        overlayType: 'execution-graph-realization-overlay.v1',
        overlayId: `overlay:${graph.graphId}:${targetId}`,
        graphId: graph.graphId,
        canonicalGraphDigest: digest,
        targetId,
        providerBindings: graph.requiredProviderSlots.map((slot) => ({
            slotId: slot.slotId,
            cellId: slot.cellId,
            mechanicId: slot.mechanicId,
            providerProfileId: `provider:${slot.cellId}`,
            providerProfileDigest: ZeroDigest,
            implementationRef: 'fixture-provider'
        })),
        physicalCells: [],
        physicalEdges: []
    };
}

function requiredProviderSlots(cells) {
    return cells
        .filter((entry) => entry.execution.providerSlotId)
        .map((entry) => ({ slotId: entry.execution.providerSlotId, cellId: entry.cellId, mechanicId: 'fixture-provider', profileConstraints: ['profile-bound'] }));
}

// ---- fixture builders ----

function buildPlan(legs, options = {}) {
    const { mode = 'concurrent', capacity = 2, effectPermits = 2, deadlineMs, planType = 'v4' } = options;
    const cells = [cell('cell:root')];
    const edges = [];
    const broadcastEdges = [];
    const joinEdges = [];
    for (const leg of legs) {
        cells.push(cell(`cell:${leg}`));
        broadcastEdges.push(`enter-${leg}`);
        joinEdges.push(`settle-${leg}`);
        joinEdges.push(`fail-${leg}`);
        edges.push(edge(`enter-${leg}`, 'broadcast', 'cell:root', `cell:${leg}`, { groupId: 'dispatch-pair' }));
        edges.push(edge(`settle-${leg}`, 'join', `cell:${leg}`, 'cell:join', { groupId: 'collect-pair', joinSlotId: leg }));
        edges.push(edge(`fail-${leg}`, 'failure', `cell:${leg}`, 'cell:join', { groupId: 'collect-pair', joinSlotId: leg }));
    }
    cells.push(cell('cell:join'));
    const graph = {
        graphType: 'sda-semantic-execution-graph.v2',
        graphId: 'graph:concurrent-dispatch',
        graphVersion: '2.0.0',
        rootCellId: 'cell:root',
        authority: { capabilityId: 'concurrent-dispatch', authorityDigest: Digest, sourceRefs: ['fixture.json'] },
        requiredExecutionFeatures: ['declared-concurrent-dispatch.v1'],
        readyArbitration: 'causal-activation-order.v1',
        executionBudget: { maximumInFlightEffects: effectPermits, ...(deadlineMs ? { deadlineMs } : {}) },
        dispatchAuthorities: [{
            dispatchAuthorityId: 'dispatch-pair.v1',
            mode,
            legCount: legs.length,
            maximumActiveBranches: capacity,
            maximumInFlightEffects: effectPermits,
            readyOrder: 'declared-edge-order',
            branchFailure: 'collect',
            ownership: 'join-before-return'
        }],
        edgeGroups: [
            { groupId: 'dispatch-pair', kind: 'broadcast', policy: 'all', edgeIds: broadcastEdges, dispatchAuthorityId: 'dispatch-pair.v1', completionJoinGroupId: 'collect-pair' },
            { groupId: 'collect-pair', kind: 'join', policy: 'all-required', edgeIds: joinEdges, joinCellId: 'cell:join', requiredSlotIds: [...legs] }
        ],
        cells,
        edges,
        decompositions: [],
        recurrenceAuthorities: [],
        requiredProviderSlots: requiredProviderSlots(cells)
    };
    const overlay = overlayFor(graph);
    return planType === 'v3' ? { graph, overlay } : { graph, overlay, plan: createPlanV4(graph, overlay, {}) };
}

// A graph-v2 broadcast whose legs are scenario cells: each leg decomposes into
// a provider entry plus a descendant junction, and the leg scenario routes its
// declared join settlement after the descendant return. The provider therefore
// starts inside a decomposition, not on the direct broadcast leg token.
function buildDecomposedPlan(legs, options = {}) {
    const { mode = 'concurrent', capacity = 2, effectPermits = 2 } = options;
    const cells = [cell('cell:root')];
    const edges = [];
    const decompositions = [];
    const broadcastEdges = [];
    const joinEdges = [];
    for (const leg of legs) {
        cells.push(cell(`cell:scenario:${leg}`, { altitude: 'scenario', kind: 'scenario', authorityId: `operation:cell:scenario:${leg}`, withProvider: false }));
        cells.push(cell(`cell:${leg}`, { parentCellId: `cell:scenario:${leg}` }));
        cells.push(cell(`cell:tail:${leg}`, { parentCellId: `cell:scenario:${leg}`, kind: 'junction', authorityId: 'junction:single-route.v1', withProvider: false, variants: ['SUCCESS'] }));
        broadcastEdges.push(`enter-${leg}`);
        joinEdges.push(`settle-${leg}`);
        joinEdges.push(`fail-${leg}`);
        decompositions.push({
            parentCellId: `cell:scenario:${leg}`,
            entryCellIds: [`cell:${leg}`],
            exitCellIds: [`cell:tail:${leg}`],
            returnBindingAuthorityId: `binding:return:cell:scenario:${leg}`
        });
        edges.push(edge(`enter-${leg}`, 'broadcast', 'cell:root', `cell:scenario:${leg}`, { groupId: 'dispatch-pair' }));
        edges.push(edge(`work-${leg}`, 'sequence', `cell:${leg}`, `cell:tail:${leg}`));
        edges.push(edge(`return-${leg}`, 'return', `cell:tail:${leg}`, `cell:scenario:${leg}`));
        edges.push(edge(`settle-${leg}`, 'join', `cell:scenario:${leg}`, 'cell:join', { groupId: 'collect-pair', joinSlotId: leg }));
        edges.push(edge(`fail-${leg}`, 'failure', `cell:${leg}`, 'cell:join', { groupId: 'collect-pair', joinSlotId: leg }));
    }
    cells.push(cell('cell:join'));
    const graph = {
        graphType: 'sda-semantic-execution-graph.v2',
        graphId: 'graph:decomposed-dispatch',
        graphVersion: '2.0.0',
        rootCellId: 'cell:root',
        authority: { capabilityId: 'decomposed-dispatch', authorityDigest: Digest, sourceRefs: ['fixture.json'] },
        requiredExecutionFeatures: ['declared-concurrent-dispatch.v1'],
        readyArbitration: 'causal-activation-order.v1',
        executionBudget: { maximumInFlightEffects: effectPermits },
        dispatchAuthorities: [{
            dispatchAuthorityId: 'dispatch-pair.v1',
            mode,
            legCount: legs.length,
            maximumActiveBranches: capacity,
            maximumInFlightEffects: effectPermits,
            readyOrder: 'declared-edge-order',
            branchFailure: 'collect',
            ownership: 'join-before-return'
        }],
        edgeGroups: [
            { groupId: 'dispatch-pair', kind: 'broadcast', policy: 'all', edgeIds: broadcastEdges, dispatchAuthorityId: 'dispatch-pair.v1', completionJoinGroupId: 'collect-pair' },
            { groupId: 'collect-pair', kind: 'join', policy: 'all-required', edgeIds: joinEdges, joinCellId: 'cell:join', requiredSlotIds: [...legs] }
        ],
        cells,
        edges,
        decompositions,
        recurrenceAuthorities: [],
        requiredProviderSlots: requiredProviderSlots(cells)
    };
    const overlay = overlayFor(graph);
    return { graph, overlay, plan: createPlanV4(graph, overlay, {}) };
}

function v2CompilationSources(extra = {}) {
    return {
        graphType: 'sda-semantic-execution-graph.v2',
        capability: { capabilityId: 'dispatch-v2', rootScenarioId: 'root' },
        requiredExecutionFeatures: ['declared-concurrent-dispatch.v1'],
        readyArbitration: 'causal-activation-order.v1',
        executionBudget: { maximumInFlightEffects: 2 },
        scenarios: [{
            scenarioId: 'root',
            input: { inputId: 'in', contract: { contractId: 'in.v1' } },
            event: { eventId: 'event', executionAuthorityId: 'root.v1' },
            outcome: { outcomeId: 'out', contract: { contractId: 'out.v1' }, terminal: true }
        }],
        transitions: [],
        executionAuthorities: [{
            id: 'root.v1',
            owningScenarioId: 'root',
            operations: [{
                kind: 'invoke-port',
                operationId: 'root.op',
                cellId: 'cell:root.op',
                portId: 'transform-port',
                providerSlotId: 'slot:root.op',
                inputContractId: 'in.v1',
                outcomeContractId: 'out.v1'
            }]
        }],
        interfaceAuthority: {
            interfaceAuthorityType: 'consumer-interface-authority.v1',
            portBindings: [{
                portId: 'transform-port',
                platformCapabilityId: 'sda-declarative-value-port.v1',
                configuration: { outcome: { carrierType: 'out.v1' } }
            }]
        },
        ...extra
    };
}

function dispatchHarness(legs, options = {}) {
    const starts = [];
    const completed = new Set();
    let live = 0;
    let maxObserved = 0;
    const started = {};
    const released = {};
    const settled = {};
    for (const leg of legs) {
        started[leg] = deferred();
        released[leg] = deferred();
        settled[leg] = deferred();
    }
    const providers = {
        'provider:cell:root': async () => ({ outcomeValue: { branch: 'root' }, outcomeVariant: 'SUCCESS' }),
        'provider:cell:join': async (input) => ({ outcomeValue: input, outcomeVariant: 'SUCCESS' })
    };
    for (const leg of legs) {
        providers[`provider:cell:${leg}`] = leg === options.failing
            ? async () => {
                starts.push(leg);
                started[leg].resolve();
                completed.add(leg);
                settled[leg].resolve();
                throw new Error(`declared failure from ${leg}`);
            }
            : async () => {
                starts.push(leg);
                live += 1;
                maxObserved = Math.max(maxObserved, live);
                started[leg].resolve();
                try {
                    await released[leg].promise;
                }
                finally {
                    live -= 1;
                    completed.add(leg);
                    settled[leg].resolve();
                }
                return { outcomeValue: { branch: leg }, outcomeVariant: 'SUCCESS' };
            };
    }
    return { starts, completed, started, released, settled, providers, get maxObserved() { return maxObserved; } };
}

function settlementSlots(result) {
    return result.outcome.map((item) => item.slotId);
}

// ---- shared SEJ admission and refusals ----

test('graph v2 plan admission stores the shared SEJ ruling before any provider runs', () => {
    const { plan } = buildPlan(['a', 'p']);
    let calls = 0;
    const scheduler = new GraphTokenScheduler(plan, {
        providers: { 'provider:cell:root': async () => { calls += 1; return null; } }
    });
    assert.equal(scheduler.planType, 'consumer-execution-embodiment-plan.v4');
    assert.deepEqual(scheduler.dispatchAdmission, vector('admits-concurrent-pair').expected);
    assert.equal(calls, 0);
});

test('shared dispatch refusals propagate their exact codes', () => {
    const refusalCodes = [
        ['refuses-unknown-mode', 'DISPATCH_MODE_UNSUPPORTED'],
        ['refuses-concurrent-capacity-below-two', 'DISPATCH_CAPACITY_INSUFFICIENT'],
        ['refuses-serial-capacity-not-one', 'DISPATCH_BOUNDS_INVALID'],
        ['refuses-ready-order-not-declared', 'DISPATCH_READY_ORDER_UNSUPPORTED'],
        ['refuses-branch-failure-not-collect', 'DISPATCH_BRANCH_FAILURE_UNSUPPORTED'],
        ['refuses-ownership-not-join-before-return', 'DISPATCH_OWNERSHIP_UNSUPPORTED']
    ];
    for (const [id, code] of refusalCodes) {
        const input = vector(id).input;
        assert.throws(() => admitDispatch(input.dispatchAuthorities, input.requiredExecutionFeatures), (error) => error.code === code, id);
    }
    assert.throws(
        () => admitDispatch(vector('admits-concurrent-pair').input.dispatchAuthorities, ['undeclared-feature.v1']),
        (error) => error.code === 'DISPATCH_FEATURE_UNSUPPORTED');
    const aboveCeiling = structuredClone(vector('admits-concurrent-pair').input.dispatchAuthorities);
    aboveCeiling[0].maximumActiveBranches = 9;
    aboveCeiling[0].maximumInFlightEffects = 9;
    assert.throws(
        () => admitDispatch(aboveCeiling, ['declared-concurrent-dispatch.v1']),
        (error) => error.code === 'DISPATCH_CAPACITY_INSUFFICIENT');
    // The shared entries this host exposes are the pinned authority's entries.
    const planned = vector('plans-concurrent-up-to-capacity');
    assert.deepEqual(planDispatch(
        planned.input.dispatchAuthority, planned.input.ready, planned.input.activeCount,
        planned.input.availableBranchPermits, planned.input.availableEffectPermits,
        planned.input.cancelled, planned.input.deadlineExpired), planned.expected);
    const reduced = vector('settles-last-required-admits');
    assert.deepEqual(reduceCompletion(
        reduced.input.dispatchAuthority, reduced.input.joinAuthority,
        reduced.input.completion, reduced.input.state), reduced.expected);
    const joined = vector('join-admits-when-all-present');
    assert.deepEqual(admitJoin(joined.input.joinAuthority, joined.input.slots), joined.expected);
});

test('the accepted graph and plan pairs are exact', () => {
    const { graph, overlay, plan } = buildPlan(['a', 'p']);
    assert.throws(() => createPlanV4({ ...graph, graphType: 'sda-semantic-execution-graph.v1' }, overlay, {}), /PLAN_V4_REQUIRES_GRAPH_V2/);
    assert.throws(() => createPlanV3(graph, overlay, {}), /PLAN_V3_REQUIRES_GRAPH_V1/);
    const v2UnderV3 = structuredClone(plan);
    v2UnderV3.executionEmbodimentPlanType = 'consumer-execution-embodiment-plan.v3';
    assert.throws(() => new GraphTokenScheduler(v2UnderV3, { providers: {} }), (error) => error.message === 'GRAPH_SCHEDULER_REQUIRES_PLAN_V4');
    const v1Fixture = read('conformance/execution-graph/fixtures/graph-host-effect.plan.v3.json');
    assert.throws(() => new GraphTokenScheduler(v1Fixture.plan.canonicalGraph, v1Fixture.plan.realizationOverlay, {
        providers: {}, planType: 'consumer-execution-embodiment-plan.v4'
    }), (error) => error.message === 'GRAPH_SCHEDULER_REQUIRES_PLAN_V3');
    const v3 = createPlanV3(v1Fixture.plan.canonicalGraph, v1Fixture.plan.realizationOverlay, {});
    assert.equal(v3.executionEmbodimentPlanType, 'consumer-execution-embodiment-plan.v3');
});

// ---- concurrent coordinator ----

test('concurrent broadcast starts both branches before either is released', async () => {
    const { plan } = buildPlan(['a', 'p']);
    const harness = dispatchHarness(['a', 'p']);
    const scheduler = new GraphTokenScheduler(plan, { providers: harness.providers });
    let settled = false;
    const execution = scheduler.execute({ request: 1 }).then((result) => { settled = true; return result; }, (error) => { settled = true; throw error; });

    await waitFor(() => harness.starts.length === 2, 'both branches to start');
    assert.deepEqual(harness.starts, ['a', 'p']);
    assert.equal(settled, false);

    harness.released.a.resolve(true);
    await harness.settled.a.promise;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(settled, false);
    assert.ok(harness.completed.has('a'));
    assert.ok(!harness.completed.has('p'));
    assert.deepEqual(harness.starts, ['a', 'p']);

    harness.released.p.resolve(true);
    const result = await execution;
    assert.equal(result.disposition, 'completed');
    assert.deepEqual(settlementSlots(result), ['a', 'p']);
    assert.ok(result.outcome.every((item) => item.settlement.disposition === 'completed' && item.settlement.terminal === true));
});

test('serial authority gates decomposed scenario legs until settlement commits', async () => {
    const { plan } = buildDecomposedPlan(['a', 'p'], { mode: 'serial', capacity: 1, effectPermits: 2 });
    const harness = dispatchHarness(['a', 'p']);
    const settlements = [];
    const scheduler = new GraphTokenScheduler(plan, {
        providers: harness.providers,
        onTestimony: (entry) => {
            if (entry.testimonyType === 'edge-execution-testimony.v1' && (entry.edgeId === 'settle-a' || entry.edgeId === 'settle-p'))
                settlements.push(entry.edgeId);
        }
    });
    const execution = scheduler.execute({ request: 1 });

    await waitFor(() => harness.starts.length === 1, 'the first decomposed serial leg to start');
    assert.deepEqual(harness.starts, ['a']);
    // Guard: a pre-fix scheduler released the leg scope when the descendant
    // provider returned, so leg P's provider would start here without leg A's
    // settlement contribution. The serial scope must still be held by A alone.
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.deepEqual(harness.starts, ['a']);
    assert.ok(!harness.completed.has('p'));

    harness.released.a.resolve(true);
    await waitFor(() => harness.starts.length === 2, 'the next decomposed leg after settlement');
    assert.deepEqual(harness.starts, ['a', 'p']);
    assert.ok(settlements.includes('settle-a'));
    assert.ok(!settlements.includes('settle-p'));

    harness.released.p.resolve(true);
    const result = await execution;
    assert.equal(result.disposition, 'completed');
    assert.deepEqual(settlementSlots(result), ['a', 'p']);
    assert.deepEqual(settlements, ['settle-a', 'settle-p']);
});

test('concurrent authority overlaps decomposed scenario legs with per-activation input', async () => {
    const { plan } = buildDecomposedPlan(['a', 'p'], { mode: 'concurrent', capacity: 2, effectPermits: 2 });
    const harness = dispatchHarness(['a', 'p']);
    const settlements = [];
    let settleP;
    const settlePCommitted = new Promise((resolve) => { settleP = resolve; });
    const scheduler = new GraphTokenScheduler(plan, {
        providers: harness.providers,
        onTestimony: (entry) => {
            if (entry.testimonyType !== 'edge-execution-testimony.v1') return;
            if (entry.edgeId === 'settle-a' || entry.edgeId === 'settle-p') settlements.push(entry.edgeId);
            if (entry.edgeId === 'settle-p') settleP();
        }
    });
    const execution = scheduler.execute({ request: 1 });

    await waitFor(() => harness.starts.length === 2, 'both decomposed branches to start');
    assert.deepEqual(harness.starts, ['a', 'p']);

    harness.released.p.resolve(true);
    await settlePCommitted;
    assert.ok(!harness.completed.has('a'));
    assert.ok(!settlements.includes('settle-a'));
    harness.released.a.resolve(true);
    const result = await execution;
    assert.equal(result.disposition, 'completed');
    assert.deepEqual(settlementSlots(result), ['a', 'p']);
    assert.deepEqual(settlements, ['settle-p', 'settle-a']);
});

test('concurrent dispatch never exceeds the declared bounds or declared order', async () => {
    const { plan } = buildPlan(['a', 'b', 'c'], { mode: 'concurrent', capacity: 2, effectPermits: 2 });
    const harness = dispatchHarness(['a', 'b', 'c']);
    const scheduler = new GraphTokenScheduler(plan, { providers: harness.providers });
    const execution = scheduler.execute({ request: 1 });

    await waitFor(() => harness.starts.length === 2, 'the declared branch capacity to fill');
    assert.deepEqual(harness.starts, ['a', 'b']);
    assert.equal(harness.maxObserved, 2);

    harness.released.a.resolve(true);
    await waitFor(() => harness.starts.length === 3, 'the third leg after a release');
    assert.deepEqual(harness.starts, ['a', 'b', 'c']);
    assert.ok(harness.maxObserved <= 2);

    harness.released.b.resolve(true);
    harness.released.c.resolve(true);
    const result = await execution;
    assert.equal(harness.maxObserved, 2);
    assert.deepEqual(settlementSlots(result), ['a', 'b', 'c']);
});

test('a failed branch settles collect without cancelling its sibling', async () => {
    const { plan } = buildPlan(['a', 'p']);
    const harness = dispatchHarness(['a', 'p'], { failing: 'a' });
    const scheduler = new GraphTokenScheduler(plan, { providers: harness.providers });
    const execution = scheduler.execute({ request: 1 });

    await waitFor(() => harness.starts.length === 2, 'both branches to start');
    harness.released.p.resolve(true);
    const result = await execution;

    assert.equal(result.disposition, 'completed');
    const outcomes = result.outcome;
    assert.deepEqual(settlementSlots(result), ['a', 'p']);
    assert.equal(outcomes[0].settlement.disposition, 'failed');
    assert.equal(outcomes[0].settlement.terminal, true);
    assert.equal(outcomes[1].settlement.disposition, 'completed');
    assert.ok(harness.completed.has('p'));
});

test('the deadline stops new starts and drains started work', async () => {
    const { plan } = buildPlan(['a', 'b', 'c'], { mode: 'concurrent', capacity: 2, effectPermits: 2, deadlineMs: 1 });
    const harness = dispatchHarness(['a', 'b', 'c']);
    let clock = 0;
    const scheduler = new GraphTokenScheduler(plan, { providers: harness.providers, monotonic: () => clock });
    const execution = scheduler.execute({ request: 1 });

    await waitFor(() => harness.starts.length === 2, 'the first two legs to start');
    clock = 1000;
    harness.released.a.resolve(true);
    harness.released.b.resolve(true);

    await assert.rejects(execution, (error) => error.message === 'GRAPH_DISPATCH_DEADLINE_EXPIRED');
    assert.deepEqual(harness.starts, ['a', 'b']);
    assert.ok(!harness.starts.includes('c'));
    assert.ok(harness.completed.has('a'));
    assert.ok(harness.completed.has('b'));
});

// ---- compiler and graph-v1 regression ----

test('compiler v2 preserves the dispatch declaration and compiler v1 stays unchanged', () => {
    const sources = v2CompilationSources({
        dispatchAuthorities: structuredClone(vector('admits-concurrent-pair').input.dispatchAuthorities)
    });
    const compiler = new SemanticExecutionGraphCompiler();
    const compiled = compiler.compile(sources).graph;
    assert.equal(compiled.graphType, 'sda-semantic-execution-graph.v2');
    assert.deepEqual(compiled.requiredExecutionFeatures, sources.requiredExecutionFeatures);
    assert.equal(compiled.readyArbitration, 'causal-activation-order.v1');
    assert.deepEqual(compiled.executionBudget, sources.executionBudget);
    assert.deepEqual(compiled.dispatchAuthorities, sources.dispatchAuthorities);

    const forwarded = compilationSources({
        capabilityId: 'dispatch-v2',
        authorityGraph: { ...structuredClone(sources), rootScenarioId: 'root' }
    });
    for (const key of ['graphType', 'dispatchAuthorities', 'executionBudget', 'requiredExecutionFeatures', 'readyArbitration'])
        assert.deepEqual(forwarded[key], sources[key], key);

    const v1 = structuredClone(sources);
    for (const key of ['graphType', 'requiredExecutionFeatures', 'readyArbitration', 'executionBudget'])
        delete v1[key];
    const v1Graph = compiler.compile(v1).graph;
    assert.equal(v1Graph.graphType, 'sda-semantic-execution-graph.v1');
    assert.equal(v1Graph.dispatchAuthorities, undefined);
    assert.equal(v1Graph.requiredExecutionFeatures, undefined);
    assert.equal(v1Graph.readyArbitration, undefined);
    assert.equal(v1Graph.executionBudget, undefined);

    const fixture = read('conformance/execution-graph/fixtures/graph-compilation.sources.json');
    const fixtureGraph = compiler.compile(fixture.sources).graph;
    assert.equal(fixtureGraph.graphType, 'sda-semantic-execution-graph.v1');
    assert.equal(canonicalGraphDigest(fixtureGraph), fixture.expectedGraphDigest);
});

test('a compiled graph v2 executes after admission', async () => {
    const sources = v2CompilationSources();
    const graph = new SemanticExecutionGraphCompiler().compile(sources).graph;
    const overlay = overlayFor(graph);
    const plan = createPlanV4(graph, overlay, {});
    let calls = 0;
    const scheduler = new GraphTokenScheduler(plan, {
        providers: {
            'provider:cell:root.op': async (input) => {
                calls += 1;
                return { outcomeValue: { echo: input }, outcomeVariant: 'SUCCESS' };
            }
        }
    });
    assert.equal(scheduler.dispatchAdmission.status, 'ADMITTED');
    const result = await scheduler.execute({ request: 1 });
    assert.equal(calls, 1);
    assert.equal(result.disposition, 'completed');
    assert.deepEqual(result.outcome, { echo: { request: 1 } });
});

test('the carrier entry stamps plan v4 and preserves the dispatch declaration', async () => {
    const sources = v2CompilationSources({
        dispatchAuthorities: structuredClone(vector('admits-concurrent-pair').input.dispatchAuthorities)
    });
    const graph = new SemanticExecutionGraphCompiler().compile(sources).graph;
    let calls = 0;
    const result = await executeSemanticExecutionGraph(
        {
            targetId: 'node',
            overlayBindings: [{
                mechanicId: 'sda-declarative-value-port.v1',
                providerProfileId: 'provider:cell:root.op',
                providerProfileDigest: ZeroDigest,
                implementationRef: 'fixture-provider'
            }]
        },
        { plan: { canonicalGraph: structuredClone(graph) }, input: { request: 1 } },
        {
            providers: {
                'provider:cell:root.op': async (input) => {
                    calls += 1;
                    return { outcomeValue: { echo: input }, outcomeVariant: 'SUCCESS' };
                }
            }
        });
    assert.equal(calls, 1);
    assert.equal(result.disposition, 'completed');
    assert.deepEqual(result.outcome, { echo: { request: 1 } });
});

test('graph v1 plans still execute byte-identically on the serial token loop', async () => {
    const fixture = read('conformance/execution-graph/fixtures/graph-host-effect.plan.v3.json');
    const scheduler = new GraphTokenScheduler(fixture.plan, {
        rootExecutionId: fixture.rootExecutionId,
        providers: {
            'host:effect-provider': async (input) => ({ outcomeValue: input, outcomeVariant: 'SUCCESS' })
        }
    });
    assert.equal(scheduler.planType, 'consumer-execution-embodiment-plan.v3');
    assert.equal(scheduler.dispatchAdmission, undefined);
    const result = await scheduler.execute(fixture.input);
    assert.equal(result.disposition, 'completed');
    // The Node host provider observes the declared read, so the realized
    // outcome is the provider payload; the cross-target fixture wraps it in its
    // own observed-exchange envelope.
    assert.deepEqual(result.outcome, fixture.input);
    assert.equal(result.observedPathDigest, fixture.expected.observedPathDigest);
    assert.equal(result.cellTestimony.length, 2);
});
