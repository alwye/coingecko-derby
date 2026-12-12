import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const seed = path.join(root, 'docs', 'races');
const jsonIn = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
// As root the script would hand the folder to the node user and switch to it.
const skip = !fs.existsSync('/bin/sh') || process.getuid?.() === 0;

function run(dataDir) {
  const env = { ...process.env, DATA_DIR: dataDir, SEED_DIR: seed };
  return spawnSync('/bin/sh', ['docker-entrypoint.sh', process.execPath, '-e', 'process.stdout.write("ran")'], { cwd: root, env, encoding: 'utf8', timeout: 10_000 });
}

test('the Docker entrypoint copies the recorded races into an empty data folder, then runs the command', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-entry-'));
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'ran');
    assert.deepEqual(jsonIn(path.join(dir, 'races')), jsonIn(seed));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the Docker entrypoint leaves a races folder that already has races alone', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-entry-'));
  try {
    fs.mkdirSync(path.join(dir, 'races'));
    fs.writeFileSync(path.join(dir, 'races', '20261212-000000-abcd.json'), '{}');
    const r = run(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(jsonIn(path.join(dir, 'races')), ['20261212-000000-abcd.json']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
