// Runs in its own process (node --test runs each file apart), so the key set here stays here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-replay-'));
process.env.ENV_FILE = path.join(dir, 'none.env');
process.env.COINGECKO_API_KEY = 'replay-only';
const { RaceEngine, UserError } = await import('../src/race.js');
const { Store } = await import('../src/store.js');

test('the placeholder key turns new races off and says why', () => {
  try {
    const engine = new RaceEngine(new Store(dir));
    const s = engine.publicState();
    assert.equal(s.canCall, false);
    assert.equal(s.noCallReason, 'replay-only');
    assert.throws(() => engine.call('visitor'), UserError);
    assert.equal(engine.phase, 'idle');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
