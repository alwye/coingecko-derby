import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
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
    assert.match(lines[0], /watch the recorded races with no key: npm run replay/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('npm run replay copies the recorded races, keeps a newer copy, and starts with no key', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-replay-run-'));
  const races = path.join(dir, 'races');
  const seed = path.join(root, 'docs', 'races');
  const names = fs.readdirSync(seed).filter((n) => n.endsWith('.json')).sort();
  // A copy already in the data folder, changed since: it stays as it is.
  fs.mkdirSync(races);
  const kept = JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(seed, names[0]), 'utf8')), note: 'newer' });
  fs.writeFileSync(path.join(races, names[0]), kept);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.replay, 'node src/replay.js');
  // A key in the shell is not used.
  const env = { ...process.env, ENV_FILE: path.join(dir, 'none.env'), DATA_DIR: dir, HOST: '127.0.0.1', PORT: '0', COINGECKO_API_KEY: 'not-a-real-key' };
  const child = spawn(process.execPath, ['src/replay.js'], { cwd: root, env });
  let out = '';
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no start in 10 s: ${out}`)), 10_000);
      child.stdout.on('data', (b) => {
        out += b;
        if (out.includes('Replays only')) { clearTimeout(timer); resolve(); }
      });
      child.stderr.on('data', (b) => { out += b; });
      child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`exited ${code}: ${out}`)); });
    });
    assert.match(out, new RegExp(`Copied ${names.length - 1} recorded races`));
    assert.match(out, new RegExp(`loaded ${names.length} races`));
    assert.deepEqual(fs.readdirSync(races).sort(), names);
    assert.equal(fs.readFileSync(path.join(races, names[0]), 'utf8'), kept);
    assert.equal(fs.readFileSync(path.join(races, names[1]), 'utf8'), fs.readFileSync(path.join(seed, names[1]), 'utf8'));
  } finally {
    child.removeAllListeners('exit');
    child.kill('SIGTERM');
    await new Promise((resolve) => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
