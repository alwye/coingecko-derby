import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError } from '../src/cg.js';
import { failureNotice, KEY_REFUSED } from '../src/race.js';

const root = fileURLToPath(new URL('..', import.meta.url));

test('a refused key says so; other failures ask to try again', () => {
  for (const status of [400, 401, 403]) assert.equal(failureNotice(new ApiError(status, '/x')), KEY_REFUSED);
  for (const e of [new ApiError(429, '/x'), new ApiError(500, '/x'), new Error('timeout')]) {
    assert.match(failureNotice(e), /Try again in a minute/);
  }
});

test('with no key the server prints one line that names the replay steps and exits 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-nokey-'));
  try {
    const env = { ...process.env, ENV_FILE: path.join(dir, 'none.env'), DATA_DIR: dir, HOST: '127.0.0.1', PORT: '0' };
    delete env.COINGECKO_API_KEY;
    const r = spawnSync(process.execPath, ['src/server.js'], { cwd: root, env, encoding: 'utf8', timeout: 10_000 });
    assert.equal(r.status, 1);
    const lines = r.stderr.trim().split('\n');
    assert.equal(lines.length, 1, r.stderr);
    assert.match(lines[0], /COINGECKO_API_KEY=replay-only/);
    assert.match(lines[0], /cp docs\/races\/\*\.json data\/races\//);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
