import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { resolveHostConfig } from '../src/config.js';
import { createHost } from '../src/server.js';

const estateDir = process.env.SDA_ESTATE_DIR ?? 'C:\\lab\\repos\\sfx-embody';
const estateReady = existsSync(join(estateDir, 'sfx.config.json'));

interface EventRecord {
  cursor: number;
  kind: string;
  at: string;
  payload: unknown;
}

interface EventPageBody {
  runId: string;
  state: string;
  terminal: boolean;
  events: EventRecord[];
  nextCursor: number;
  latestCursor: number;
  hasMore: boolean;
  gap?: unknown;
}

test(
  'live smoke: admit a declared capability, walk events, read lean output, confirm terminal',
  { skip: estateReady ? false : `estate config not found at ${estateDir}` },
  async () => {
    const token = 'smoke-token';
    const config = resolveHostConfig({
      ...process.env,
      SDA_ESTATE_DIR: estateDir,
      SDA_API_TOKEN: token,
      SDA_API_PORT: '0'
    });
    const host = createHost(config);
    await new Promise<void>((resolve) => host.server.listen(0, '127.0.0.1', resolve));
    const port = (host.server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const auth = { authorization: `Bearer ${token}` };
    const startedAt = Date.now();

    try {
      const unauthorized = await fetch(`${base}/v1/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      });
      assert.equal(unauthorized.status, 401);

      const admitted = await fetch(`${base}/v1/runs`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ object: 'capability', operation: 'observe', subject: 'say-hello-world', input: {} })
      });
      assert.equal(admitted.status, 202);
      const admittedBody = (await admitted.json()) as { runId: string; state: string; replayed?: boolean };
      assert.equal(admittedBody.replayed, undefined);
      const runId = admittedBody.runId;

      let cursor = 0;
      let eventCount = 0;
      let terminal = false;
      let state = admittedBody.state;
      const eventKinds: string[] = [];
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        const pageResponse = await fetch(`${base}/v1/runs/${runId}/events?after=${cursor}&limit=500`, {
          headers: auth
        });
        assert.equal(pageResponse.status, 200);
        const page = (await pageResponse.json()) as EventPageBody;
        for (const event of page.events) {
          assert.ok(event.cursor > cursor, 'cursors must advance monotonically');
          assert.equal(typeof event.kind, 'string');
          cursor = event.cursor;
          eventCount += 1;
          if (!eventKinds.includes(event.kind)) eventKinds.push(event.kind);
        }
        terminal = page.terminal;
        state = page.state;
        if (terminal) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      assert.equal(terminal, true, 'run reached a terminal state before the deadline');
      assert.equal(state, 'completed');
      assert.ok(eventCount >= 4, `expected lifecycle plus observation events, saw ${eventCount}`);
      for (const kind of ['run.admitted', 'run.started', 'run.exited']) {
        assert.ok(eventKinds.includes(kind), `missing lifecycle event ${kind}`);
      }

      const outputResponse = await fetch(`${base}/v1/runs/${runId}/output`, { headers: auth });
      assert.equal(outputResponse.status, 200);
      const output = (await outputResponse.json()) as { contractId: string; payload: { message?: string } };
      assert.equal(output.contractId, 'hello-world-greeting.v1');
      assert.equal(output.payload.message, 'Hello, World!');

      const evidenceResponse = await fetch(`${base}/v1/runs/${runId}/evidence`, { headers: auth });
      assert.equal(evidenceResponse.status, 200);
      const evidence = (await evidenceResponse.json()) as { references: unknown[] };
      assert.ok(Array.isArray(evidence.references));

      const resolverResponse = await fetch(`${base}/v1/evidence/urn:sda-api:run-event:${runId}:1`, {
        headers: auth
      });
      assert.equal(resolverResponse.status, 501);
      const resolverBody = (await resolverResponse.json()) as { error: { code: string } };
      assert.equal(resolverBody.error.code, 'EVIDENCE_PROVIDER_NOT_CONFIGURED');

      const controller = new AbortController();
      const streamResponse = await fetch(`${base}/v1/runs/${runId}/events/stream?after=0`, {
        headers: auth,
        signal: controller.signal
      });
      assert.equal(streamResponse.status, 200);
      assert.ok(streamResponse.body);
      const reader = streamResponse.body!.getReader();
      const decoder = new TextDecoder();
      let streamText = '';
      for (let reads = 0; reads < 40 && !streamText.includes('event: end'); reads += 1) {
        const chunk = await reader.read();
        if (chunk.done) break;
        streamText += decoder.decode(chunk.value, { stream: true });
      }
      controller.abort();
      assert.match(streamText, /id: 1\nevent: run\.admitted\n/);
      assert.match(streamText, /event: end\n/);

      const capturePath = process.env.SDA_SMOKE_CAPTURE;
      if (capturePath) {
        mkdirSync(dirname(capturePath), { recursive: true });
        writeFileSync(
          capturePath,
          `${JSON.stringify(
            {
              capability: 'say-hello-world',
              runId,
              endpoint: base,
              state,
              terminal,
              eventCount,
              eventKinds,
              outputContractId: output.contractId,
              outputExcerpt: JSON.stringify(output).slice(0, 240),
              durationMs: Date.now() - startedAt,
              capturedAt: new Date().toISOString()
            },
            null,
            2
          )}\n`
        );
      }
    } finally {
      host.supervisor.close();
      host.server.closeAllConnections?.();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  }
);
