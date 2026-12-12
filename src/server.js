import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, assertConfig } from './config.js';
import { log } from './log.js';
import { usageToday, keepUsage } from './cg.js';
import { Store, isRaceId } from './store.js';
import { RaceEngine, UserError } from './race.js';
import { sha256Hex } from './util.js';

try {
  assertConfig();
} catch (e) {
  process.stderr.write(`${e.message}\n`);
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const store = new Store(path.resolve(root, config.dataDir));
keepUsage(path.resolve(root, config.dataDir));
const engine = new RaceEngine(store);

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https://assets.geckoterminal.com https://coin-images.coingecko.com https://assets.coingecko.com",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const SECURITY = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

// ---- helpers

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY });
  res.end(JSON.stringify(body));
}

// IPv6 visitors usually hold a whole /64, so limits count the /64.
function v6Prefix(ip) {
  const [head, tail = ''] = ip.split('%')[0].split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map((g) => g.toLowerCase()).join(':')}::/64`;
}

// Behind a proxy (TRUST_PROXY=1) the visitor is the rightmost X-Forwarded-For entry:
// the one the proxy added. Entries to its left come from the client and can be anything.
function clientIp(req) {
  let ip = req.socket.remoteAddress || 'unknown';
  if (process.env.TRUST_PROXY === '1') {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',');
    const last = fwd[fwd.length - 1].trim();
    if (net.isIP(last)) ip = last;
  }
  ip = ip.replace(/^::ffff:/, '');
  return net.isIPv6(ip) ? v6Prefix(ip) : ip;
}

const hits = new Map();
const MAX_HIT_KEYS = 10_000;
const recentHits = (key, windowMs, now) => (hits.get(key) || []).filter((t) => now - t < windowMs);
function overLimit(key, max, windowMs) {
  return recentHits(key, windowMs, Date.now()).length >= max;
}
function noteHit(key, windowMs) {
  const now = Date.now();
  const list = recentHits(key, windowMs, now);
  list.push(now);
  hits.delete(key);
  hits.set(key, list);
  if (hits.size > MAX_HIT_KEYS) hits.delete(hits.keys().next().value);
}
function limited(key, max, windowMs) {
  if (overLimit(key, max, windowMs)) return true;
  noteHit(key, windowMs);
  return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (!v.some((t) => now - t < 3_600_000)) hits.delete(k);
}, 600_000).unref();

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2048) throw new UserError('Request too large.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new UserError('Bad request.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new UserError('Bad request.');
  return body;
}

// POSTs must come from this site's own page. A JSON content type forces a CORS preflight
// (which gets a 405), and the Origin and Sec-Fetch-Site headers name the calling site.
function sameSite(req) {
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

// Each address can play under a few guest ids per race, so one machine cannot fill the crowd.
const MAX_GUESTS_PER_IP = 5;
const pickers = { race: null, byIp: new Map() };
function guestsFrom(ip) {
  const id = engine.race?.id ?? null;
  if (pickers.race !== id) {
    pickers.race = id;
    pickers.byIp = new Map();
  }
  let set = pickers.byIp.get(ip);
  if (!set) pickers.byIp.set(ip, (set = new Set()));
  return set;
}

// Guests are random ids kept in the browser. Only a hash is stored.
const GUEST = /^[0-9a-f]{32}$/;
const guestKey = (id) => (GUEST.test(id || '') ? sha256Hex(`derby:${id}`).slice(0, 24) : null);

function publicRace(race) {
  const { picks, ...rest } = race;
  return { ...rest, players: Object.keys(picks || {}).length };
}

// ---- server-sent events

const clients = new Set();
const MAX_CLIENTS = 1000;
const MAX_STREAMS_PER_IP = Number(process.env.MAX_STREAMS_PER_IP) || 10;
const streamsByIp = new Map();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
engine.on('state', () => broadcast('state', engine.publicState()));
engine.on('frame', (f) => broadcast('frame', f));
setInterval(() => {
  for (const res of clients) res.write(': ping\n\n');
}, 20_000).unref();

function events(req, res, ip) {
  if (clients.size >= MAX_CLIENTS) return json(res, 503, { error: 'Too many viewers right now.' });
  const open = streamsByIp.get(ip) || 0;
  if (open >= MAX_STREAMS_PER_IP) return json(res, 429, { error: 'Too many open pages from this address.' });
  streamsByIp.set(ip, open + 1);
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  res.write(`event: state\ndata: ${JSON.stringify(engine.publicState())}\n\n`);
  clients.add(res);
  req.on('close', () => {
    clients.delete(res);
    const n = (streamsByIp.get(ip) || 1) - 1;
    if (n > 0) streamsByIp.set(ip, n);
    else streamsByIp.delete(ip);
  });
}

// ---- static files

function serveStatic(res, pathname) {
  const rel = pathname === '/' || pathname.startsWith('/race/') ? '/index.html' : pathname;
  let file;
  try {
    const decoded = decodeURIComponent(rel);
    if (decoded.includes('\0')) return json(res, 404, { error: 'Not found.' });
    file = path.join(publicDir, path.normalize(decoded));
  } catch {
    return json(res, 400, { error: 'Bad path.' });
  }
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(publicDir + path.sep) || !type) return json(res, 404, { error: 'Not found.' });
  fs.readFile(file, (err, buf) => {
    if (err) return json(res, 404, { error: 'Not found.' });
    res.writeHead(200, {
      'content-type': type,
      'cache-control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=300',
      ...SECURITY,
    });
    res.end(buf);
  });
}

// ---- routes

async function route(req, res) {
  const url = new URL(req.url, 'http://local');
  const p = url.pathname;
  const ip = clientIp(req);

  if (req.method === 'GET' && p === '/api/events') return events(req, res, ip);
  if (req.method === 'POST' && !sameSite(req)) return json(res, 403, { error: 'Requests must come from this page.' });

  if (req.method === 'GET' && p === '/api/state') {
    const guest = guestKey(url.searchParams.get('guest'));
    const state = engine.publicState(guest);
    if (guest) state.you = store.record(guest);
    return json(res, 200, state);
  }

  if (req.method === 'POST' && p === '/api/race') {
    if (overLimit(`race:${ip}`, config.maxCallsPerIpPerHour, 3_600_000)) {
      return json(res, 429, { error: 'You have called a few races already. Watch the replays for a bit.' });
    }
    engine.call('visitor');
    // Only a call that starts a race counts toward the limit.
    noteHit(`race:${ip}`, 3_600_000);
    return json(res, 202, { ok: true });
  }

  if (req.method === 'POST' && p === '/api/pick') {
    if (limited(`pick:${ip}`, 20, 60_000)) return json(res, 429, { error: 'Slow down.' });
    const body = await readJson(req);
    const guest = guestKey(body.guest);
    const lane = Number(body.lane);
    if (!guest || !Number.isInteger(lane)) throw new UserError('Bad pick.');
    const guests = guestsFrom(ip);
    if (!guests.has(guest) && guests.size >= MAX_GUESTS_PER_IP) {
      return json(res, 429, { error: 'Enough players from this address for one race.' });
    }
    engine.pick(guest, lane);
    guests.add(guest);
    return json(res, 200, { ok: true, lane });
  }

  if (req.method === 'GET' && p === '/api/races') return json(res, 200, { races: store.latest(30) });

  if (req.method === 'GET' && p.startsWith('/api/races/')) {
    const id = p.slice('/api/races/'.length);
    const race = id === 'latest' ? (store.index[0] && store.get(store.index[0].id)) : isRaceId(id) && store.get(id);
    return race ? json(res, 200, publicRace(race)) : json(res, 404, { error: 'Race not found.' });
  }

  if (req.method === 'GET' && p === '/api/stats') return json(res, 200, store.stats());

  if (req.method === 'GET' && p === '/healthz') {
    return json(res, 200, { ok: true, phase: engine.phase, usage: usageToday(), races: store.index.length });
  }

  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(res, p);
  return json(res, 405, { error: 'Method not allowed.' });
}

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    if (e instanceof UserError) return json(res, 400, { error: e.message });
    log.error('request failed', req.method, String(req.url).slice(0, 200), e);
    if (!res.headersSent) json(res, 500, { error: 'Server error.' });
    else res.end();
  });
});

server.listen(config.port, config.host, () => {
  log.info(`Long Tail Derby on http://${config.host}:${config.port}`);
  if (config.replayOnly) log.info('Replays only: no API key, so no new races and no API calls.');
  engine.startAuto();
});

function shutdown() {
  engine.stop();
  for (const res of clients) res.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
