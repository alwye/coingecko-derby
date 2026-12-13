import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { API_METHODS, RACE_PATH, allowFor, EVENT_HEADERS } from '../src/routes.js';
import { SECURITY } from '../src/static.js';

const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');

test('a 405 names the methods its path takes', () => {
  assert.equal(allowFor('/api/races'), 'GET');
  assert.equal(allowFor('/api/races/20261213-071900-5819'), 'GET');
  assert.equal(allowFor('/api/races/latest'), 'GET');
  assert.equal(allowFor('/api/state'), 'GET');
  assert.equal(allowFor('/api/events'), 'GET');
  assert.equal(allowFor('/api/stats'), 'GET');
  assert.equal(allowFor('/healthz'), 'GET');
  assert.equal(allowFor('/api/race'), 'POST');
  assert.equal(allowFor('/api/pick'), 'POST');
  // The page's files, and any other path, answer GET and HEAD.
  for (const p of ['/', '/race/20261213-071900-5819', '/app.js', '/assets/sprites/gallop-1.webp', '/nothing']) assert.equal(allowFor(p), 'GET, HEAD', p);
});

test('the methods table matches the routes in server.js', () => {
  const routes = [...server.matchAll(/req\.method === '(\w+)' && p === '([^']+)'/g)].map(([, m, p]) => `${m} ${p}`).sort();
  const table = Object.entries(API_METHODS).flatMap(([p, ms]) => ms.map((m) => `${m} ${p}`)).sort();
  assert.deepEqual(routes, table);
  assert.match(server, /req\.method === 'GET' && p\.startsWith\(RACE_PATH\)/);
  assert.equal(RACE_PATH, '/api/races/');
  // Only GET and HEAD reach the page's files; everything else ends in the 405 with its Allow header.
  assert.match(server, /if \(req\.method === 'GET' \|\| req\.method === 'HEAD'\) return site\.serve\(req, res, p\);\n {2}return json\(res, 405, \{ error: 'Method not allowed\.' \}, \{ allow: allowFor\(p\) \}\);/);
});

test('the event stream carries the security headers and stays unbuffered', () => {
  for (const [k, v] of Object.entries(SECURITY)) assert.equal(EVENT_HEADERS[k], v, k);
  assert.equal(EVENT_HEADERS['content-type'], 'text/event-stream');
  assert.equal(EVENT_HEADERS['cache-control'], 'no-store');
  assert.equal(EVENT_HEADERS['x-accel-buffering'], 'no');
  assert.equal(EVENT_HEADERS.connection, 'keep-alive');
  assert.match(server, /res\.writeHead\(200, EVENT_HEADERS\);/);
  // json() sends the security headers too, with any extra ones after them.
  assert.match(server, /'cache-control': 'no-store', \.\.\.SECURITY, \.\.\.headers \}/);
});
