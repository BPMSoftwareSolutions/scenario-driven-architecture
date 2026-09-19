// IEA timing-coherence acceptance (estate docs/invisible-execution-authority.md,
// unit "Timing-coherence acceptance", verification). Homed on the admitted
// conformance ground (relocated 2026-09-19 out of the Node resolver body at
// languages/typescript/src/kernel/bootstrap): this is the admitted independent
// test floor; the declared `read-invocation-timing` is the acceptance authority.
//
//   node conformance/timing-coherence/timing-coherence.mjs [--receipt-dir DIR]
//
// Run from the estate workspace root: the composed model lane resolves its
// estate-local projected provider relative to the working directory. The
// estate's `npm run verify:timing` does this.
//
// Drives live streamed invocations of the capabilities the agent lane exercises
// -- `request-capability-from-objective`, `resolve-equity-market-price-evidence`,
// `compose-resolve-equity-market-price-evidence` and `obtain-governed-model-response`
// -- through the kernel's declared invocation path with the three credential
// names absent from the process (the vault is the only credential source), then:
//
//   1. computes the first receipt's gap test over the streamed cell events with
//      the independent oracle inlined below: every consecutive window's elapsed
//      time minus the completing cell's reported duration must be zero within
//      measurement noise; positive unattributed deltas and negative gaps are
//      the IEA signal;
//   2. closes the invocation equation: attributed cell time + declared delivery
//      phases + measured overhead = wall span, with every overhead residual
//      named by a measured class;
//   3. invokes the declared timing reading (read-invocation-timing) over the
//      same testimony and asserts the declared reading agrees with the check;
//      the reading's declared display projection is attached and asserted.
//
// The oracle was inlined from the retired estate src/timing-coherence.mjs
// (retirement W2.1, builder decision 5). The oracle reads only declared fields
// (observedAt, durationMilliseconds, startedAt/completedAt); it is a reading
// over testimony, never boot computation.
//
// The receipt carries no secret: the invocation outcomes, cell identities,
// durations, the reading payload and the display document only. The kernel
// bootstrap lifecycle modules remain the resolver floor; this command is an
// admitted conformance harness that reads their declared surface.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKernelBootConfiguration } from '../../languages/typescript/src/kernel/bootstrap/runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from '../../languages/typescript/src/kernel/bootstrap/database-connect-boundary.mjs';
import { withDatabaseReadSession, digest, hash, normalizeSql, pinModel, stable } from '../../languages/typescript/src/kernel/bootstrap/database-read-session.mjs';
import { invokeDeclaredCapabilityInSession } from '../../languages/typescript/src/kernel/bootstrap/invocation-boot.mjs';

// ============================== THE INDEPENDENT ORACLE ==============================
// The IEA timing-coherence oracle (estate docs/invisible-execution-authority.md).
// A pure reading over one invocation's streamed observations and declared
// testimony. It computes the first receipt's gap test -- for consecutive
// streamed cell completions, elapsed time minus the completing cell's reported
// duration -- and the invocation equation
//
//   attributed cell time + declared delivery phases + measured overhead
//     = wall span
//
// Every residual gap is either zero (within measurement noise) or named by a
// measured overhead class. The check adds no instrumentation: it reads only the
// declared fields (observedAt, durationMilliseconds, startedAt/completedAt).
export const TIMING_NOISE_MILLISECONDS = 5;

const round = value => Math.round(value * 1000) / 1000;
const at = value => typeof value === 'string' ? Date.parse(value) : NaN;

// The streamed cell entries: the completing cells the gap test attributes.
// Edges are admission records, not execution windows, so they are read as
// stream events but never attributed as cell time.
export function streamedCellEvents(observations) {
  return (Array.isArray(observations) ? observations : [])
    .filter(observation => typeof observation?.cellId === 'string'
      && typeof observation.observedAt === 'string'
      && Number.isFinite(observation.durationMilliseconds))
    .map(observation => ({
      cellId: observation.cellId,
      cellAltitude: observation.cellAltitude ?? null,
      observedAt: observation.observedAt,
      durationMilliseconds: observation.durationMilliseconds,
      sequence: observation.sequence ?? null
    }))
    .sort((left, right) => at(left.observedAt) - at(right.observedAt)
      || (left.sequence ?? 0) - (right.sequence ?? 0));
}

// The gap test over a streamed event sequence. gap(e_n, e_n+1) is the elapsed
// wall time between the two streamed completions; attributed is the duration
// the completing cell reports; the residual is the IEA signal.
export function streamedGapClosure(events, noiseMilliseconds = TIMING_NOISE_MILLISECONDS) {
  const gaps = [];
  for (let index = 1; index < events.length; index++) {
    const gapMilliseconds = at(events[index].observedAt) - at(events[index - 1].observedAt);
    const attributedMilliseconds = events[index].durationMilliseconds;
    const residualMilliseconds = gapMilliseconds - attributedMilliseconds;
    gaps.push({
      from: events[index - 1].cellId,
      to: events[index].cellId,
      gapMilliseconds: round(gapMilliseconds),
      attributedMilliseconds,
      residualMilliseconds: round(residualMilliseconds),
      disposition: residualMilliseconds > noiseMilliseconds ? 'unattributed'
        : residualMilliseconds < -noiseMilliseconds ? 'negative' : 'closed'
    });
  }
  const of = disposition => gaps.filter(gap => gap.disposition === disposition);
  return {
    windows: gaps.length,
    closed: of('closed').length,
    unattributed: of('unattributed').length,
    negative: of('negative').length,
    unattributedMilliseconds: round(of('unattributed').reduce((total, gap) => total + gap.residualMilliseconds, 0)),
    maxUnattributedMilliseconds: round(of('unattributed').reduce((max, gap) => Math.max(max, gap.residualMilliseconds), 0)),
    negativeMilliseconds: round(of('negative').reduce((total, gap) => total + gap.residualMilliseconds, 0)),
    noiseMilliseconds,
    timingCoherent: !gaps.some(gap => gap.disposition !== 'closed'),
    gaps
  };
}

// The declared delivery phases the stream reports, as measured windows.
export function deliveryPhaseWindows(observations) {
  const started = new Map();
  const windows = [];
  for (const observation of Array.isArray(observations) ? observations : []) {
    if (observation?.observationType !== 'delivery-phase' || typeof observation.phase !== 'string') continue;
    if (observation.status === 'started') started.set(observation.phase, at(observation.observedAt));
    else if (started.has(observation.phase)) {
      windows.push({ phase: observation.phase, startedAt: started.get(observation.phase),
        completedAt: at(observation.observedAt),
        milliseconds: round(at(observation.observedAt) - started.get(observation.phase)) });
      started.delete(observation.phase);
    }
  }
  return windows;
}

// Every declared phase start, whether or not the stream closed the window. The
// execution phase start is what bounds the pre-stream overhead when a stream
// fails before `executeDeclaredGraph` completes.
export function deliveryPhaseStarts(observations) {
  return (Array.isArray(observations) ? observations : [])
    .filter(observation => observation?.observationType === 'delivery-phase'
      && typeof observation.phase === 'string' && observation.status === 'started')
    .map(observation => ({ phase: observation.phase, startedAt: at(observation.observedAt) }));
}

// The invocation reading. `wallSpanMilliseconds` and `deliveryPhaseMilliseconds`
// may be supplied by the caller (the accepted streamed measurement); otherwise
// they are measured from the stream. Every overhead residual is named by a
// measured class; `unaccountedOverheadMilliseconds` must be zero or within noise.
export function invocationTimingCoherence({ observations, cellTestimony,
  wallSpanMilliseconds, deliveryPhaseMilliseconds, noiseMilliseconds = TIMING_NOISE_MILLISECONDS }) {
  const events = streamedCellEvents(observations);
  const closed = streamedGapClosure(events, noiseMilliseconds);
  const phases = deliveryPhaseWindows(observations);
  const phaseStarts = deliveryPhaseStarts(observations);
  const executionStart = phaseStarts.find(phase => phase.phase === 'executeDeclaredGraph')?.startedAt ?? null;
  const declaredPhases = phases.filter(phase => phase.phase !== 'executeDeclaredGraph');
  const attributedCellMilliseconds = round((Array.isArray(cellTestimony) ? cellTestimony : [])
    .reduce((total, cell) => total + (Number.isFinite(cell?.durationMilliseconds) ? cell.durationMilliseconds : 0), 0));
  const firstEvent = events[0] ?? null;
  const lastEvent = events[events.length - 1] ?? null;
  const firstPhase = phaseStarts.reduce((earliest, phase) => Math.min(earliest, phase.startedAt), Infinity);
  const measuredWallSpan = firstEvent && firstPhase !== Infinity
    ? at(lastEvent.observedAt) - firstPhase : null;
  const wallSpan = Number.isFinite(wallSpanMilliseconds) ? wallSpanMilliseconds : measuredWallSpan;
  const declaredDeliveryPhaseMilliseconds = Number.isFinite(deliveryPhaseMilliseconds)
    ? deliveryPhaseMilliseconds : round(declaredPhases.reduce((total, phase) => total + phase.milliseconds, 0));
  const measuredOverheadMilliseconds = Number.isFinite(wallSpan)
    ? round(wallSpan - declaredDeliveryPhaseMilliseconds - attributedCellMilliseconds) : null;
  const firstDuration = firstEvent?.durationMilliseconds ?? 0;
  const streamedAttributed = events.reduce((total, event) => total + event.durationMilliseconds, 0);
  const named = [];
  if (executionStart !== null && firstEvent) named.push({ name: 'kernel-before-first-streamed-cell',
    milliseconds: round(Math.max(0, at(firstEvent.observedAt) - firstDuration - executionStart)),
    basis: 'executeDeclaredGraph phase start to the first streamed cell start' });
  if (firstEvent && lastEvent) named.push({ name: 'inter-event-slack',
    milliseconds: round(at(lastEvent.observedAt) - at(firstEvent.observedAt) - (streamedAttributed - firstDuration)),
    basis: 'streamed span minus the cell time attributed between the first and last completions' });
  const namedOverheadMilliseconds = round(named.reduce((total, item) => total + item.milliseconds, 0));
  const unaccountedOverheadMilliseconds = measuredOverheadMilliseconds === null ? null
    : round(measuredOverheadMilliseconds - namedOverheadMilliseconds);
  return {
    events: events.length,
    gapClosure: closed,
    attributedCellMilliseconds,
    declaredDeliveryPhaseMilliseconds,
    wallSpanMilliseconds: Number.isFinite(wallSpan) ? round(wallSpan) : null,
    measuredOverheadMilliseconds,
    namedOverhead: named,
    namedOverheadMilliseconds,
    unaccountedOverheadMilliseconds,
    timingCoherent: closed.timingCoherent
      && (unaccountedOverheadMilliseconds === null || Math.abs(unaccountedOverheadMilliseconds) <= noiseMilliseconds)
  };
}

// ============================== THE LIVE ACCEPTANCE ==============================
const REFERENCES = ['RAPID_API_KEY', 'LOC_GEMINI_API_KEY', 'LOC_OPENAI_API_KEY'];
const OBSERVATION_ALTITUDES = ['scenario', 'mechanic', 'provider', 'physical'];

// The streamed cells as audit rows: identity, altitude and declared duration.
const streamEvents = observations => observations
  .filter(observation => typeof observation?.cellId === 'string' && Number.isFinite(observation.durationMilliseconds))
  .map(observation => ({ cellId: observation.cellId, cellAltitude: observation.cellAltitude ?? null,
    observedAt: observation.observedAt, durationMilliseconds: observation.durationMilliseconds,
    sequence: observation.sequence ?? null }));

const contributorsOf = payload => (payload.topContributors ?? []).slice(0, 5);

function assertCase(label, invocation, analysis, reading) {
  // 1. The first receipt's test: every streamed window closes.
  assert.equal(analysis.gapClosure.unattributed, 0, label + ': unattributed streamed windows');
  assert.equal(analysis.gapClosure.negative, 0, label + ': negative streamed windows');
  assert.equal(analysis.gapClosure.timingCoherent, true, label + ': streamed gap closure');
  // 2. The invocation equation, with every residual named by a measured class.
  assert.ok(Number.isFinite(analysis.measuredOverheadMilliseconds), label + ': measured overhead');
  assert.ok(Math.abs(analysis.unaccountedOverheadMilliseconds) <= analysis.gapClosure.noiseMilliseconds,
    label + ': unaccounted overhead ' + analysis.unaccountedOverheadMilliseconds);
  assert.equal(analysis.timingCoherent, true, label + ': invocation timing coherence');
  // 3. The declared reading agrees with the independent check.
  assert.equal(reading.payload?.reading, 'invocation-timing-reading.v1', label + ': declared reading identity');
  assert.equal(reading.payload.cells, invocation.result.cellTestimony.length, label + ': reading cells');
  assert.equal(reading.payload.gapClosure.timingCoherent, true, label + ': declared gap closure');
  assert.equal(reading.payload.gapClosure.windows, analysis.gapClosure.windows, label + ': declared windows');
  assert.equal(reading.payload.gapClosure.unattributed, 0, label + ': declared unattributed');
  assert.equal(reading.payload.gapClosure.negative, 0, label + ': declared negative');
  assert.ok(Math.abs(reading.payload.totalAttributedMilliseconds - analysis.attributedCellMilliseconds) <= 0.01,
    label + ': declared attributed total');
  assert.ok(Math.abs(reading.payload.residualMilliseconds - analysis.measuredOverheadMilliseconds) <= 0.01,
    label + ': declared residual against the wall span');
  const longest = [...invocation.result.cellTestimony].sort((left, right) => right.durationMilliseconds - left.durationMilliseconds)[0];
  assert.equal(reading.payload.topContributors[0].cellId, longest.cellId, label + ': top contributor');
  // 4. The reading's declared display projection is attached and selected.
  assert.equal(reading.document?.documentType, 'sfx-display-document.v1', label + ': display document');
  assert.ok((reading.document.blocks ?? []).length >= 6, label + ': display blocks');
}

const caseRecord = (invocation, analysis, reading) => ({
  capabilityId: invocation.capabilityId,
  label: invocation.label,
  disposition: invocation.disposition,
  outcomeVariant: invocation.outcomeVariant,
  outcomeContractId: invocation.outcomeContractId,
  observation: {
    streamedCells: analysis.events,
    streamedSpanMilliseconds: analysis.wallSpanMilliseconds,
    gapWindows: analysis.gapClosure.windows,
    unattributedWindows: analysis.gapClosure.unattributed,
    negativeWindows: analysis.gapClosure.negative,
    maxUnattributedMilliseconds: analysis.gapClosure.maxUnattributedMilliseconds
  },
  equation: {
    wallSpanMilliseconds: analysis.wallSpanMilliseconds,
    declaredDeliveryPhaseMilliseconds: analysis.declaredDeliveryPhaseMilliseconds,
    attributedCellMilliseconds: analysis.attributedCellMilliseconds,
    measuredOverheadMilliseconds: analysis.measuredOverheadMilliseconds,
    namedOverhead: analysis.namedOverhead,
    unaccountedOverheadMilliseconds: analysis.unaccountedOverheadMilliseconds
  },
  reading: {
    capabilityId: 'read-invocation-timing',
    displayTransformationId: 'read-invocation-timing-display.v1',
    cells: reading.payload.cells,
    totalAttributedMilliseconds: reading.payload.totalAttributedMilliseconds,
    attributedByAltitude: reading.payload.attributedByAltitude,
    residualMilliseconds: reading.payload.residualMilliseconds,
    gapClosure: { ...reading.payload.gapClosure, gaps: undefined },
    topContributors: contributorsOf(reading.payload),
    displayBlocks: (reading.document.blocks ?? []).map(block => block.type)
  },
  timingCoherent: analysis.timingCoherent && reading.payload.gapClosure.timingCoherent
});

// One live case: observe the capability through the kernel's declared
// invocation path and read the declared timing reading over the same testimony.
// Both run inside the caller's pinned read session; nothing is committed.
async function invokeObserve(session, capabilityId, input, label) {
  const observations = [];
  const execution = await invokeDeclaredCapabilityInSession({ request: { subject: capabilityId, input,
    observationAltitudes: OBSERVATION_ALTITUDES },
  sdaRoot: session.sdaRoot, credentialVault: session.credentialVault, readQuery: session.readQuery, sessionEvidence: session.sessionEvidence,
  onObservation: value => observations.push(value),
  onTestimony: value => observations.push({ ...value, observedAt: new Date().toISOString() }) });
  const result = execution.outcome.result;
  return { capabilityId, label, observations, result,
    disposition: result.disposition, outcomeVariant: result.outcomeVariant ?? null,
    outcomeContractId: result.outcome?.contractId ?? null, evidence: execution.outcome.evidence };
}

async function readTiming(session, label, testimony, analysis) {
  const execution = await invokeDeclaredCapabilityInSession({ request: {
    subject: 'read-invocation-timing', display: true,
    input: { contractId: 'invocation-timing-request.v1', payload: {
      label, cellTestimony: testimony,
      measured: { wallSpanMilliseconds: analysis.wallSpanMilliseconds,
        deliveryPhaseMilliseconds: analysis.declaredDeliveryPhaseMilliseconds },
      noiseMilliseconds: analysis.gapClosure.noiseMilliseconds, topCount: 12 } } },
  sdaRoot: session.sdaRoot, credentialVault: session.credentialVault, readQuery: session.readQuery, sessionEvidence: session.sessionEvidence });
  return { payload: execution.outcome.result.outcome,
    document: execution.outcome.display?.document ?? null };
}

export async function runTimingCoherenceAcceptance({ receiptDir, bootConfiguration, note = console.log } = {}) {
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionCredentialReference, queryRowLimit, requestTimeoutMs, sdaRoot } = config;
  const directory = path.resolve(receiptDir ?? path.join(process.cwd(), 'evidence', 'vault-20260916', 'u5c'));
  const startedAt = new Date().toISOString();
  const report = {
    receiptType: 'timing-coherence.v1',
    authority: 'sfx-embody/docs/invisible-execution-authority.md',
    ground: 'SDA:conformance/timing-coherence/timing-coherence.mjs',
    acceptedReading: 'read-invocation-timing (declared capability)',
    generatedAt: startedAt,
    runtime: {
      credentialNamesAbsent: REFERENCES,
      credentialSource: 'vault (%LOCALAPPDATA%\\sfx\\vault)',
      noiseMilliseconds: TIMING_NOISE_MILLISECONDS
    },
    cases: [],
    verdict: null
  };
  const write = async (name, value) => fs.writeFile(
    path.join(directory, name),
    typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');

  await fs.mkdir(directory, { recursive: true });
  for (const reference of REFERENCES) delete process.env[reference];

  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: await connectionString(config),
    connectionName: connectionCredentialReference, requestTimeoutMs });

  await withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
    async (readQuery, sessionEvidence) => {
      report.session = sessionEvidence;
      const session = { sdaRoot, credentialVault: config.credentialVault, readQuery, sessionEvidence };

      note('agent lane: observe request-capability-from-objective with the credential names absent');
      const agent = await invokeObserve(session, 'request-capability-from-objective',
        { contractId: 'agent-objective-request.v1', payload: { objective: "What is Broadcom's current market price?" } },
        'request-capability-from-objective');
      const agentAnalysis = invocationTimingCoherence({ observations: agent.observations,
        cellTestimony: agent.result.cellTestimony });
      const agentReading = await readTiming(session, 'request-capability-from-objective',
        agent.result.cellTestimony, agentAnalysis);
      assertCase('agent lane', agent, agentAnalysis, agentReading);
      note(`agent lane: ${agentAnalysis.gapClosure.windows} windows closed, attributed ` +
        `${agentAnalysis.attributedCellMilliseconds} ms, overhead named ` +
        `${agentAnalysis.namedOverheadMilliseconds} ms, unaccounted ${agentAnalysis.unaccountedOverheadMilliseconds} ms`);
      report.cases.push(caseRecord(agent, agentAnalysis, agentReading));
      await write('agent-lane.timing-reading.json', agentReading.payload);
      await write('agent-lane.display-document.json', agentReading.document);
      await write('agent-lane.stream-events.json', streamEvents(agent.observations));

      note('equity: observe resolve-equity-market-price-evidence with the credential names absent');
      const equity = await invokeObserve(session, 'resolve-equity-market-price-evidence', 'QQQ',
        'resolve-equity-market-price-evidence');
      const equityAnalysis = invocationTimingCoherence({ observations: equity.observations,
        cellTestimony: equity.result.cellTestimony });
      const equityReading = await readTiming(session, 'resolve-equity-market-price-evidence',
        equity.result.cellTestimony, equityAnalysis);
      assertCase('equity', equity, equityAnalysis, equityReading);
      note(`equity: ${equityAnalysis.gapClosure.windows} windows closed, attributed ` +
        `${equityAnalysis.attributedCellMilliseconds} ms, overhead named ` +
        `${equityAnalysis.namedOverheadMilliseconds} ms, unaccounted ${equityAnalysis.unaccountedOverheadMilliseconds} ms`);
      report.cases.push(caseRecord(equity, equityAnalysis, equityReading));
      await write('equity.timing-reading.json', equityReading.payload);
      await write('equity.display-document.json', equityReading.document);
      await write('equity.stream-events.json', streamEvents(equity.observations));

      note('compose: observe compose-resolve-equity-market-price-evidence with the credential names absent');
      const composed = await invokeObserve(session, 'compose-resolve-equity-market-price-evidence',
        { contractId: 'live-equity-price-request.v1', payload: { symbol: 'QQQ', region: 'US' } },
        'compose-resolve-equity-market-price-evidence');
      const composedAnalysis = invocationTimingCoherence({ observations: composed.observations,
        cellTestimony: composed.result.cellTestimony });
      const composedReading = await readTiming(session, 'compose-resolve-equity-market-price-evidence',
        composed.result.cellTestimony, composedAnalysis);
      assertCase('compose', composed, composedAnalysis, composedReading);
      note(`compose: ${composedAnalysis.gapClosure.windows} windows closed, attributed ` +
        `${composedAnalysis.attributedCellMilliseconds} ms, overhead named ` +
        `${composedAnalysis.namedOverheadMilliseconds} ms, unaccounted ${composedAnalysis.unaccountedOverheadMilliseconds} ms`);
      report.cases.push(caseRecord(composed, composedAnalysis, composedReading));
      await write('compose.timing-reading.json', composedReading.payload);
      await write('compose.display-document.json', composedReading.document);
      await write('compose.stream-events.json', streamEvents(composed.observations));

      note('model lane: observe obtain-governed-model-response with the credential names absent');
      const modelLane = await invokeObserve(session, 'obtain-governed-model-response', {
        carrierType: 'governed-model-invocation-request.v1',
        requestId: 'timing-coherence-model',
        requestHash: 'sha256:' + '0'.repeat(64),
        modelRequest: {
          $schema: '../../generic-llm-connector/authority/model-request.schema.v1.json',
          requestId: 'timing-coherence-model',
          providerAuthorityId: 'primary-cognitive-provider',
          modelAlias: 'instruction-capable-model',
          interaction: { mode: 'text-generation', messages: [{ role: 'user', content: 'Reply with the single word: ready' }] },
          responsePolicy: { format: 'text', maximumOutputTokens: 256, temperature: 0 },
          executionPolicy: { timeoutMilliseconds: 120000, attemptAuthority: { maximumAuthorizedAttempts: 1 }, providerSubstitution: { allowed: false } },
          evidencePolicy: { captureRequestHash: true, captureResponseHash: true, captureResolvedProvider: true,
            captureResolvedModel: true, captureTokenUsage: true, captureTiming: true }
        },
        requestLineage: ['timing-coherence', 'obtain-governed-model-response']
      }, 'obtain-governed-model-response');
      const modelLaneAnalysis = invocationTimingCoherence({ observations: modelLane.observations,
        cellTestimony: modelLane.result.cellTestimony });
      const modelLaneReading = await readTiming(session, 'obtain-governed-model-response',
        modelLane.result.cellTestimony, modelLaneAnalysis);
      assertCase('model lane', modelLane, modelLaneAnalysis, modelLaneReading);
      note(`model lane: ${modelLaneAnalysis.gapClosure.windows} windows closed, attributed ` +
        `${modelLaneAnalysis.attributedCellMilliseconds} ms, overhead named ` +
        `${modelLaneAnalysis.namedOverheadMilliseconds} ms, unaccounted ${modelLaneAnalysis.unaccountedOverheadMilliseconds} ms`);
      report.cases.push(caseRecord(modelLane, modelLaneAnalysis, modelLaneReading));
      await write('model-lane.timing-reading.json', modelLaneReading.payload);
      await write('model-lane.display-document.json', modelLaneReading.document);
      await write('model-lane.stream-events.json', streamEvents(modelLane.observations));
    });

  report.verdict = { timingCoherent: report.cases.every(item => item.timingCoherent),
    residualDisposition: 'zero-or-named' };
  assert.equal(report.verdict.timingCoherent, true, 'TIMING_COHERENCE_VERDICT');
  report.completedAt = new Date().toISOString();
  await write('timing-coherence.receipt.json', report);
  note('receipt: ' + path.relative(process.cwd(), path.join(directory, 'timing-coherence.receipt.json')));
  note('verdict: ' + (report.verdict.timingCoherent ? 'TIMING-COHERENT (every residual zero or named)' : 'NOT COHERENT'));
  return report;
}

// The oracle exports are imported by conformance tests; only a direct
// invocation runs the live acceptance.
const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const argument = name => process.argv.includes(name)
    ? process.argv[process.argv.indexOf(name) + 1]
    : undefined;
  runTimingCoherenceAcceptance({ receiptDir: argument('--receipt-dir') }).catch(error => {
    console.error('TIMING-COHERENCE FAILED:', error.message);
    process.exitCode = 1;
  });
}
