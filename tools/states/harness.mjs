// The state harness: the page's files served exactly as the app serves them (src/static.js, same
// headers and CSP), with a fake API and event stream played from the recorded races in docs/races.
// It makes no Coingecko or Solana calls and needs no key. Every live state of the page can be
// shown on demand: POST /__state {"name": "paddock"} (names in STATES below).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// src/config.js reads .env from the working folder. The harness needs no key, so point it at
// a file that does not exist.
process.env.ENV_FILE = path.join(os.tmpdir(), 'derby-states-no-env-file');

const { createStatic, SECURITY } = await import(path.join(REPO, 'src/static.js'));
const { summarize, computeStats, addToRecords } = await import(path.join(REPO, 'src/store.js'));
const { placings } = await import(path.join(REPO, 'src/settle.js'));

// The engine's own words (src/race.js), for the same messages on the page.
const VOID_NOTICE = 'No official result for that race: too few prices came back. Call another.';
const NOTICE_MS = 3 * 60_000;

const clone = (x) => JSON.parse(JSON.stringify(x));
const FIXTURES = path.join(REPO, 'docs/races');
const recorded = new Map(
  fs.readdirSync(FIXTURES)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(FIXTURES, f), 'utf8')))
    .map((race) => [race.id, race]),
);
const fixture = (id) => {
  const hit = [...recorded.keys()].find((k) => k === id || k.endsWith(id));
  if (!hit) throw new Error(`no recorded race ${id}`);
  return recorded.get(hit);
};

// ---- variants of a recorded race, for the states no recorded race shows
// runners: keep the first n lanes. noPrice: this lane never gets a price and has no result.
// deadHeat: the runner-up's official % becomes the winner's. monkeyLocal: no Solana block.
// Places are worked out again with the engine's own placings().
export function variant(src, { runners = null, noPrice = null, deadHeat = false, monkeyLocal = false } = {}) {
  const race = clone(src);
  const res = race.result;
  if (runners) {
    const keep = race.runners.slice(0, runners).map((r) => r.lane);
    race.runners = race.runners.slice(0, runners);
    race.frames = race.frames.map((fr) => fr.slice(0, runners + 1));
    if (!keep.includes(race.monkey.lane) || !keep.includes(race.favouriteLane)) {
      throw new Error('keep the Monkey and the favourite in the field');
    }
    res.runners = res.runners.filter((x) => keep.includes(x.lane));
    for (const k of Object.keys(res.pct)) if (!keep.includes(Number(k))) { delete res.pct[k]; delete res.places[k]; }
    if (res.crowd) for (const k of Object.keys(res.crowd)) if (!keep.includes(Number(k))) delete res.crowd[k];
  }
  if (noPrice) {
    const i = race.runners.findIndex((r) => r.lane === noPrice);
    race.frames = race.frames.map((fr) => fr.map((v, k) => (k === i + 1 ? null : v)));
    Object.assign(res.runners.find((x) => x.lane === noPrice), { pct: null, start: null, finish: null, activity: null });
    res.pct[noPrice] = null;
  }
  if (deadHeat) {
    const [a, b] = [...res.runners].filter((x) => x.pct !== null).sort((x, y) => y.pct - x.pct);
    b.pct = a.pct;
    res.pct[b.lane] = a.pct;
  }
  if (runners || noPrice || deadHeat) {
    const place = placings(res.runners.map((x) => x.pct));
    res.runners.forEach((x, k) => { x.place = place[k]; res.places[x.lane] = place[k]; });
    res.winners = res.runners.filter((x) => x.place === 1).map((x) => x.lane);
    res.winnerLane = res.winners[0] ?? null;
    race.monkey.place = res.places[race.monkey.lane] ?? null;
  }
  if (monkeyLocal) race.monkey = { lane: race.monkey.lane, slot: null, blockhash: null, local: true, place: race.monkey.place };
  return race;
}

// ---- the states
// live: a race on a clock from a recorded race. from: race id (or its last 4 characters).
// startAt and at: the page opens this many ms into that phase. Phase lengths in ms: gather,
// paddock, race, photo, result. The count of pools read rises through the photo phase;
// photoChecked holds it at one number. lagSec: the trade API lag the photo line reports.
// void: the race ends with no official result, as when fewer than half the field settle.
// crowd: picks per lane. pick: a lane this browser picked before the page opened (check.mjs keeps
// it in localStorage); it counts once in the crowd, as a real pick would. Runner variants: see variant().
// idle: no live race; the page plays the latest replay.
const LIVE = { gather: 4000, paddock: 60_000, race: 180_000, photo: 20_000, result: 40_000 };
export const STATES = {
  idle: { about: 'Idle, a race can be called. The latest replay plays.', idle: { canCall: true } },
  'idle-replay-only': { about: 'Idle on a server with no key: replays only.', idle: { canCall: false, noCallReason: 'replay-only' } },
  'idle-daily-cap': { about: 'Idle, the day\'s races are used up.', idle: { canCall: false, noCallReason: 'daily-cap', racesToday: 60 } },
  gathering: { about: 'The next field is being picked.', live: { from: 'b376', startAt: 'gathering', gather: 3_600_000 } },
  paddock: { about: 'The paddock, 50 s to the bell, with picks.', live: { from: 'b376', startAt: 'paddock', at: 10_000, crowd: { 1: 3, 4: 1, 8: 2 } } },
  bell: { about: 'The paddock with 6 s left: the 3-2-1 plays and the race starts.', live: { from: 'b376', startAt: 'paddock', at: 54_000 } },
  running: { about: 'The race, 75 s in, a frame a second.', live: { from: 'b376', startAt: 'running', at: 75_000, crowd: { 1: 3, 4: 1, 8: 2 } } },
  photo: { about: 'The last 6 s of the race, then a long photo finish with the API 45 s behind.', live: { from: 'b376', startAt: 'running', at: 174_000, photo: 3_600_000, lagSec: 45 } },
  'photo-reading': { about: 'The photo finish, 5 of 8 pools read, the API 45 s behind.', live: { from: 'b376', startAt: 'photo', at: 30_000, photo: 3_600_000, photoChecked: 5, lagSec: 45 } },
  result: { about: 'The photo finish ends and the official result comes in.', live: { from: '1646', startAt: 'photo', at: 14_000, photo: 18_000, lagSec: 5 } },
  'result-open': { about: 'A page opened on a race that has its result.', live: { from: 'b376', startAt: 'result', at: 2000, crowd: { 8: 2, 4: 1 } } },
  'dead-heat': { about: 'A dead heat for 1st.', live: { from: '1646', deadHeat: true, startAt: 'photo', at: 15_000, photo: 18_000, lagSec: 5 } },
  void: { about: 'A race that does not count: too few prices came back.', live: { from: 'b376', void: true, startAt: 'photo', at: 14_000, photo: 18_000, lagSec: 70 } },
  'five-runners': { about: 'Five runners, the Monkey drawn on the server.', live: { from: 'b376', runners: 5, monkeyLocal: true, startAt: 'running', at: 60_000 } },
  'five-paddock': { about: 'Five runners in the paddock.', live: { from: 'b376', runners: 5, monkeyLocal: true, startAt: 'paddock', at: 10_000 } },
  'no-price': { about: 'A runner with no price all race.', live: { from: 'b376', noPrice: 3, startAt: 'running', at: 75_000 } },
  'no-price-result': { about: 'The result with a runner that has no price.', live: { from: 'b376', noPrice: 3, startAt: 'result', at: 2000 } },
};
const PHASES = ['gathering', 'paddock', 'running', 'photo', 'result'];
const LENGTH = { gathering: 'gather', paddock: 'paddock', running: 'race', photo: 'photo', result: 'result' };

function raceId(ms) {
  const d = new Date(ms).toISOString();
  return `${d.slice(0, 10).replaceAll('-', '')}-${d.slice(11, 19).replaceAll(':', '')}-${Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')}`;
}

// The engine's crowd rule (src/race.js): the most-picked horse, if one has strictly more picks.
function crowdLane(counts) {
  let best = null, bestN = 0, tie = false;
  for (const [lane, n] of Object.entries(counts)) {
    if (n > bestN) { best = Number(lane); bestN = n; tie = false; } else if (n === bestN && n > 0) tie = true;
  }
  return tie ? null : best;
}

// The recorded result with its pinned trades moved by the same time as the bell, so each trade
// keeps its place against the bell (the page checks whether the finish trade came after it).
function tradesFrom(result, by) {
  const move = (p) => (p && Number.isFinite(p.at) ? { ...p, at: p.at + by } : p);
  return { ...result, runners: result.runners.map((x) => ({ ...x, start: move(x.start), finish: move(x.finish) })) };
}

export function createHarness() {
  const site = createStatic(path.join(REPO, 'public'));
  const replays = new Map(recorded);
  const index = [...recorded.values()].map(summarize).sort((a, b) => b.bellAt - a.bellAt);
  const clients = new Set();
  let idle = { canCall: true, noCallReason: null, notice: null, noticeAt: 0, racesToday: 1 };
  let live = null;
  let sent = { phase: null, frames: 0, key: '' };
  let current = 'idle';

  function setState(name, overrides = {}) {
    const spec = STATES[name];
    if (!spec) throw new Error(`unknown state ${name}`);
    current = name;
    idle = { canCall: true, noCallReason: null, notice: null, noticeAt: 0, racesToday: 1, ...(spec.idle || {}) };
    live = spec.live ? startLive({ ...spec.live, ...overrides }) : null;
    sent = { phase: null, frames: 0, key: '' };
    tick();
    return { name, about: spec.about, raceId: live?.race.id ?? null, runners: live?.race.runners.map((r) => r.lane) ?? null };
  }

  function startLive(o) {
    const src = variant(fixture(o.from || 'b376'), o);
    const ms = { ...LIVE };
    for (const k of Object.keys(LIVE)) if (o[k] !== undefined) ms[k] = o[k];
    let off = o.at || 0;
    for (const ph of PHASES) {
      if (ph === (o.startAt || 'gathering')) break;
      off += ms[LENGTH[ph]];
    }
    const t0 = Date.now() - off;
    const race = {
      ...src,
      id: raceId(t0 + ms.gather),
      paddockEndsAt: t0 + ms.gather + ms.paddock,
      bellAt: null,
      finishAt: null,
    };
    const crowd = Object.fromEntries(race.runners.map((r) => [r.lane, o.crowd?.[r.lane] || 0]));
    if (o.pick && crowd[o.pick] !== undefined) crowd[o.pick] += 1;
    return { race, src, ms, t0, crowd, picks: new Map(), pick: o.pick ?? null, lagSec: o.lagSec ?? null, void: !!o.void, photoChecked: o.photoChecked ?? null };
  }

  function phaseAt(now) {
    if (!live) return 'idle';
    let t = now - live.t0;
    for (const ph of PHASES) {
      const len = live.ms[LENGTH[ph]];
      if (ph === 'result' && live.void) break;
      if (t < len) return ph;
      t -= len;
    }
    return 'idle';
  }

  // Frames as the engine sends them: one a second from the bell, each [ms since the bell, % per
  // runner], played from the recorded race's frames at the same pace.
  function framesUpTo(now) {
    const { race, src, ms } = live;
    const bellAt = race.paddockEndsAt;
    const scale = (src.finishAt - src.bellAt) / ms.race;
    const until = Math.min(now, bellAt + ms.race) - bellAt;
    const out = [];
    const at = (t) => {
      let best = src.frames[0];
      for (const fr of src.frames) if (fr[0] <= t * scale + 50) best = fr;
      return [Math.round(t), ...best.slice(1)];
    };
    for (let t = 0; t <= until; t += 1000) out.push(at(t));
    if (now >= bellAt + ms.race && out[out.length - 1][0] !== ms.race) out.push(at(ms.race));
    return out;
  }

  function liveRace(now, phase) {
    const { race, src, ms } = live;
    const started = ['running', 'photo', 'result', 'idle'].includes(phase);
    const bellAt = started ? race.paddockEndsAt : null;
    const finishAt = bellAt ? bellAt + ms.race : null;
    let photo = null;
    if (['photo', 'result', 'idle'].includes(phase)) {
      const n = race.runners.length;
      const since = now - finishAt;
      let checked = live.photoChecked ?? Math.min(n, Math.floor((since / ms.photo) * n));
      if (phase !== 'photo') checked = n;
      photo = { checked, total: n, ...(live.lagSec !== null ? { lagSec: live.lagSec } : {}) };
    }
    const done = phase === 'result' || (phase === 'idle' && !live.void);
    const crowd = { ...live.crowd };
    const cl = crowdLane(crowd);
    return {
      id: race.id,
      settings: { raceSeconds: ms.race / 1000, paddockSeconds: ms.paddock / 1000 },
      runners: race.runners,
      favouriteLane: race.favouriteLane,
      monkey: done ? race.monkey : { lane: race.monkey.lane, slot: race.monkey.slot, blockhash: race.monkey.blockhash, ...(race.monkey.local ? { local: true } : {}) },
      paddockEndsAt: race.paddockEndsAt,
      bellAt,
      finishAt,
      frames: bellAt ? framesUpTo(now) : [],
      photo,
      crowd,
      result: done ? { ...tradesFrom(src.result, bellAt - src.bellAt), crowd, crowdLane: cl, pickCount: cl ? crowd[cl] : 0 } : null,
      yourPick: null,
    };
  }

  // The live race once its result is in, as the store keeps it, so the stats, the recent races
  // and the player's record include it, as on the real server. A guest that picked through the
  // page is in live.picks; the pick a check sets in local storage counts for any other guest.
  function finished(now, guest = null) {
    if (!live || live.void || !['result', 'idle'].includes(phaseAt(now))) return null;
    const r = liveRace(now, phaseAt(now));
    const picks = Object.fromEntries(live.picks);
    if (live.pick && !(guest && live.picks.has(guest))) picks[guest || 'visitor'] = live.pick;
    return { ...live.src, id: r.id, bellAt: r.bellAt, finishAt: r.finishAt, monkey: r.monkey, result: r.result, picks };
  }
  const racesNow = (now) => {
    const done = finished(now);
    return done ? [summarize(done), ...index] : index;
  };

  function publicState(guest = null, now = Date.now()) {
    const phase = phaseAt(now);
    let race = null;
    let notice = idle.notice && now - idle.noticeAt < NOTICE_MS ? idle.notice : null;
    if (live && phase !== 'gathering') {
      if (phase === 'idle' && live.void) notice = VOID_NOTICE;
      else race = liveRace(now, phase);
    }
    if (race && guest) race.yourPick = live.picks.get(guest) ?? null;
    return {
      now,
      phase,
      notice,
      canCall: phase === 'idle' && idle.canCall,
      noCallReason: idle.noCallReason,
      racesToday: idle.racesToday,
      maxRacesPerDay: 60,
      settings: { raceSeconds: 180, paddockSeconds: 60 },
      race,
    };
  }

  function broadcast(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(msg);
  }

  // State on every phase change and when picks or the photo count change; a frame each second
  // of the race. The engine does the same.
  function tick() {
    const now = Date.now();
    const s = publicState(null, now);
    const key = JSON.stringify([s.race?.crowd, s.race?.photo, s.notice, s.canCall]);
    if (s.phase !== sent.phase) {
      sent = { phase: s.phase, frames: s.race?.frames.length || 0, key };
      broadcast('state', s);
      return;
    }
    if (s.phase === 'running' && s.race.frames.length > sent.frames) {
      for (const frame of s.race.frames.slice(sent.frames)) broadcast('frame', { id: s.race.id, frame });
      sent.frames = s.race.frames.length;
    }
    if (key !== sent.key) {
      sent.key = key;
      broadcast('state', s);
    }
  }
  const timer = setInterval(tick, 100);

  function json(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY });
    res.end(JSON.stringify(body));
  }
  async function body(req) {
    let s = '';
    for await (const c of req) s += c;
    try { return s ? JSON.parse(s) : {}; } catch { return {}; }
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://local');
    const p = url.pathname;

    // Harness controls.
    if (req.method === 'GET' && p === '/__states') {
      return json(res, 200, { current, states: Object.fromEntries(Object.entries(STATES).map(([k, v]) => [k, v.about])) });
    }
    if (req.method === 'POST' && p === '/__state') {
      const b = await body(req);
      try { return json(res, 200, setState(b.name, b.overrides)); } catch (e) { return json(res, 400, { error: e.message }); }
    }

    // The app's API, as src/server.js answers it.
    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write('retry: 3000\n\n');
      res.write(`event: state\ndata: ${JSON.stringify(publicState())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET' && p === '/api/state') {
      const guest = url.searchParams.get('guest');
      const now = Date.now();
      const s = publicState(guest, now);
      const records = new Map();
      const done = finished(now, guest);
      if (done && guest) addToRecords(records, { ...done, picks: done.picks[guest] ? { [guest]: done.picks[guest] } : {} });
      s.you = records.get(guest) || { races: 0, wins: 0, beatMonkey: 0, lostToMonkey: 0, sameHorse: 0, deadHeat: 0, noResult: 0 };
      return json(res, 200, s);
    }
    if (req.method === 'POST' && p === '/api/race') {
      const phase = phaseAt(Date.now());
      if (idle.noCallReason === 'replay-only') return json(res, 400, { error: 'This server has no API key, so it shows replays only.' });
      if (phase !== 'idle') return json(res, 400, { error: 'A race is already on.' });
      if (!idle.canCall) return json(res, 400, { error: 'That was the last race for today. Replays are below.' });
      live = startLive({ from: 'b376', startAt: 'gathering' });
      tick();
      return json(res, 202, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/pick') {
      const b = await body(req);
      const lane = Number(b.lane);
      if (!live || phaseAt(Date.now()) !== 'paddock') return json(res, 400, { error: 'Picks are closed for this race.' });
      if (!live.race.runners.some((r) => r.lane === lane)) return json(res, 400, { error: 'There is no horse in that lane.' });
      const was = live.picks.get(b.guest);
      if (was) live.crowd[was] -= 1;
      live.picks.set(b.guest, lane);
      live.crowd[lane] += 1;
      tick();
      return json(res, 200, { ok: true, lane });
    }
    if (req.method === 'GET' && p === '/api/races') return json(res, 200, { races: racesNow(Date.now()).slice(0, 30).map(({ tally, ...rest }) => rest) });
    if (req.method === 'GET' && p.startsWith('/api/races/')) {
      const id = p.slice('/api/races/'.length);
      const race = id === 'latest' ? replays.get(index[0].id) : replays.get(id);
      if (!race) return json(res, 404, { error: 'Race not found.' });
      const { picks, ...rest } = race;
      return json(res, 200, { ...rest, players: Object.keys(picks || {}).length });
    }
    if (req.method === 'GET' && p === '/api/stats') return json(res, 200, computeStats(racesNow(Date.now())));
    if (req.method === 'GET' || req.method === 'HEAD') return site.serve(req, res, p);
    return json(res, 405, { error: 'Method not allowed.' });
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((e) => {
      if (!res.headersSent) json(res, 500, { error: String(e?.message || e) });
      else res.end();
    });
  });

  function close() {
    clearInterval(timer);
    for (const res of clients) res.end();
    return new Promise((done) => server.close(() => done()));
  }

  return { server, setState, close, states: STATES };
}
