import fs from 'node:fs';
import path from 'node:path';
import { log } from './log.js';
import { utcDay } from './util.js';

const RACE_ID = /^\d{8}-\d{6}-[0-9a-f]{4}$/;
export const isRaceId = (s) => typeof s === 'string' && RACE_ID.test(s);

// How a pick did against the Monkey's pick. null when either horse has no result.
export function versusMonkey(lane, places, monkeyLane) {
  const mine = places[lane] ?? null;
  const monkey = places[monkeyLane] ?? null;
  if (!mine || !monkey) return null;
  if (lane === monkeyLane) return 'sameHorse';
  if (mine === monkey) return 'deadHeat';
  return mine < monkey ? 'beatMonkey' : 'lostToMonkey';
}

const emptyTally = () => ({ beatMonkey: 0, lostToMonkey: 0, sameHorse: 0, deadHeat: 0, noResult: 0 });

// The short form of a finished race used for history and stats. Picks are reduced to counts.
export function summarize(race) {
  const r = race.result;
  const runner = (lane) => race.runners.find((x) => x.lane === lane);
  const place = (lane) => (lane ? r.places[lane] ?? null : null);
  const winners = (r.winners || (r.winnerLane ? [r.winnerLane] : [])).map((lane) => ({
    lane,
    symbol: runner(lane)?.symbol ?? '?',
    pct: r.pct[lane] ?? null,
  }));
  const tally = emptyTally();
  for (const lane of Object.values(race.picks || {})) tally[versusMonkey(lane, r.places, race.monkey.lane) ?? 'noResult']++;
  return {
    id: race.id,
    bellAt: race.bellAt,
    finishAt: race.finishAt,
    field: race.runners.length,
    winner: winners[0] ?? null,
    winners,
    favourite: { lane: r.favouriteLane, place: place(r.favouriteLane) },
    monkey: { lane: race.monkey.lane, place: place(race.monkey.lane), local: !race.monkey.slot },
    crowd: r.crowdLane ? { lane: r.crowdLane, place: place(r.crowdLane), picks: r.pickCount } : null,
    players: Object.keys(race.picks || {}).length,
    tally,
    pct: r.pct,
  };
}

export function computeStats(index) {
  const s = {
    races: index.length,
    randomWinRate: 0,
    favourite: { races: 0, wins: 0, top3: 0, placeSum: 0 },
    monkey: { races: 0, wins: 0, top3: 0, placeSum: 0 },
    crowd: { races: 0, wins: 0, placeSum: 0 },
    players: { picks: 0, beatMonkey: 0, lostToMonkey: 0, sameHorse: 0, deadHeat: 0 },
    moves: { runners: 0, up: 0, fellOver20: 0, roseOver20: 0 },
  };
  for (const x of index) {
    s.randomWinRate += (x.winners?.length || 1) / x.field;
    for (const key of ['favourite', 'monkey']) {
      const p = x[key].place;
      if (!p) continue;
      s[key].races++;
      if (p === 1) s[key].wins++;
      if (p <= 3) s[key].top3++;
      s[key].placeSum += p;
    }
    if (x.crowd?.place) {
      s.crowd.races++;
      if (x.crowd.place === 1) s.crowd.wins++;
      s.crowd.placeSum += x.crowd.place;
    }
    for (const k of ['beatMonkey', 'lostToMonkey', 'sameHorse', 'deadHeat']) {
      const n = x.tally?.[k] || 0;
      s.players[k] += n;
      s.players.picks += n;
    }
    for (const pct of Object.values(x.pct || {})) {
      if (pct === null) continue;
      s.moves.runners++;
      if (pct > 0) s.moves.up++;
      if (pct <= -20) s.moves.fellOver20++;
      if (pct >= 20) s.moves.roseOver20++;
    }
  }
  const avg = (o) => (o.races ? Math.round((o.placeSum / o.races) * 10) / 10 : null);
  for (const k of ['favourite', 'monkey', 'crowd']) {
    s[k].avgPlace = avg(s[k]);
    delete s[k].placeSum;
  }
  s.randomWinRate = s.races ? Math.round((s.randomWinRate / s.races) * 1000) / 10 : null;
  return s;
}

// Adds one race to each player's record against the Monkey.
export function addToRecords(records, race) {
  const r = race.result;
  for (const [guest, lane] of Object.entries(race.picks || {})) {
    let rec = records.get(guest);
    if (!rec) records.set(guest, (rec = { races: 0, wins: 0, ...emptyTally() }));
    rec.races++;
    if (r.places[lane] === 1) rec.wins++;
    rec[versusMonkey(lane, r.places, race.monkey.lane) ?? 'noResult']++;
  }
}

export class Store {
  constructor(dir) {
    this.dir = path.join(dir, 'races');
    this.startedFile = path.join(dir, 'started.json');
    fs.mkdirSync(this.dir, { recursive: true });
    this.index = [];
    this.records = new Map();
    this.started = { day: utcDay(Date.now()), count: 0 };
    this.load();
  }

  load() {
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const race = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
        if (!race.result) continue;
        this.index.push(summarize(race));
        addToRecords(this.records, race);
      } catch (e) {
        log.warn('skipping unreadable race file', f, e);
      }
    }
    this.index.sort((a, b) => b.bellAt - a.bellAt);
    // Races that reached the paddock count toward the daily cap, finished or not.
    const today = utcDay(Date.now());
    const saved = this.index.filter((x) => utcDay(x.bellAt) === today).length;
    let noted = 0;
    try {
      const s = JSON.parse(fs.readFileSync(this.startedFile, 'utf8'));
      if (s.day === today && Number.isInteger(s.count)) noted = s.count;
    } catch {
      // No count saved yet.
    }
    this.started.count = Math.max(saved, noted);
    log.info(`loaded ${this.index.length} races`);
  }

  save(race) {
    const file = path.join(this.dir, `${race.id}.json`);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(race));
    fs.renameSync(tmp, file);
    this.index = [summarize(race), ...this.index.filter((x) => x.id !== race.id)];
    addToRecords(this.records, race);
  }

  get(id) {
    if (!isRaceId(id)) return null;
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, `${id}.json`), 'utf8'));
    } catch {
      return null;
    }
  }

  latest(n = 30) {
    return this.index.slice(0, n).map(({ tally, ...rest }) => rest);
  }

  noteStarted() {
    const day = utcDay(Date.now());
    if (day !== this.started.day) this.started = { day, count: 0 };
    this.started.count++;
    try {
      const tmp = `${this.startedFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.started));
      fs.renameSync(tmp, this.startedFile);
    } catch (e) {
      log.warn('could not save the race count', e);
    }
  }

  startedToday() {
    return utcDay(Date.now()) === this.started.day ? this.started.count : 0;
  }

  stats() {
    return computeStats(this.index);
  }

  record(guest) {
    return this.records.get(guest) || { races: 0, wins: 0, ...emptyTally() };
  }
}
