import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveEstateCli } from '../src/estate.js';

test('selects the delivery for the declared runtime target', () => {
  const estateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sda-api-target-'));
  try {
    fs.writeFileSync(path.join(estateDir, 'sfx.config.json'), JSON.stringify({
      deliveries: {
        'database-memory': {
          type: 'process',
          target: 'csharp',
          command: '/opt/sfx/csharp',
          cwd: '/opt/sfx/csharp',
          args: ['--config', 'kernel-host.json']
        },
        'node-memory': {
          type: 'process',
          target: 'node',
          command: '/opt/sfx/node',
          cwd: '/opt/sfx/node',
          args: ['--config', 'kernel-host.json']
        }
      }
    }));

    const cli = resolveEstateCli({
      SDA_ESTATE_DIR: estateDir,
      SDA_DELIVERY_TARGET: 'node'
    });

    assert.equal(cli.command, '/opt/sfx/node');
    assert.equal(cli.cwd, '/opt/sfx/node');
  } finally {
    fs.rmSync(estateDir, { recursive: true, force: true });
  }
});
