import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { summarize, computeStats, addToRecords, versusMonkey, Store } from '../src/store.js';

function race(id, places, { monkey = 1, favourite = 2, picks = {}, crowdLane = null, pct = null } = {}) {
  const lanes = Object.keys(places).map(Number);
  const pcts = pct || Object.fromEntries(lanes.map((l) => [l, places[l] === null ? null : 10 - places[l] * 5]));
  const winners = lanes.filter((l) => places[l] === 1);
  return {
    id,
    bellAt: Date.parse('2026-12-06T04:00:00Z'),
    finishAt: Date.parse('2026-12-06T04:03:00Z'),
    runners: lanes.map((l) => ({ lane: l, symbol: `T${l}` })),
    monkey: { lane: monkey, slot: 1 },
    picks,
    result: { places, pct: pcts, winnerLane: winners[0] ?? null, winners, favouriteLane: favourite, crowdLane, pickCount: crowdLane ? 2 : 0 },
  };
}

test('summarize records the places of the favourite, the Monkey and the crowd', () => {
  const s = summarize(race('20261206-040000-aaaa', { 1: 3, 2: 1, 3: 2 }, { monkey: 1, favourite: 2, crowdLane: 3 }));
  assert.equal(s.winner.lane, 2);
  assert.equal(s.favourite.place, 1);
  assert.equal(s.monkey.place, 3);
  assert.equal(s.crowd.place, 2);
  assert.equal(s.picks, undefined);
});

test('versusMonkey tells a dead heat from the same horse and skips runners with no result', () => {
  const places = { 1: 1, 2: 1, 3: 3, 4: null };
  assert.equal(versusMonkey(1, places, 1), 'sameHorse');
  assert.equal(versusMonkey(2, places, 1), 'deadHeat');
  assert.equal(versusMonkey(3, places, 1), 'lostToMonkey');
  assert.equal(versusMonkey(1, places, 3), 'beatMonkey');
  assert.equal(versusMonkey(4, places, 1), null);
});

test('stats count wins and players against the Monkey', () => {
  const races = [
    race('20261206-040000-aaaa', { 1: 1, 2: 2, 3: 3, 4: 4 }, { monkey: 1, favourite: 2, picks: { g1: 2, g2: 1 } }),
    race('20261206-041000-bbbb', { 1: 4, 2: 1, 3: 2, 4: 3 }, { monkey: 3, favourite: 2, picks: { g1: 2 } }),
  ];
  const s = computeStats(races.map(summarize));
  assert.equal(s.races, 2);
  assert.equal(s.favourite.wins, 1);
  assert.equal(s.monkey.wins, 1);
  assert.equal(s.randomWinRate, 25);
  assert.deepEqual(s.players, { picks: 3, beatMonkey: 1, lostToMonkey: 1, sameHorse: 1, deadHeat: 0 });

  const records = new Map();
  for (const r of races) addToRecords(records, r);
  assert.deepEqual(records.get('g1'), { races: 2, wins: 1, beatMonkey: 1, lostToMonkey: 1, sameHorse: 0, deadHeat: 0, noResult: 0 });
});

test('dead heats keep every winner and runners with no result have no place', () => {
  const r = race('20261206-042000-cccc', { 1: 1, 2: 1, 3: 3, 4: null }, { monkey: 4, favourite: 3, picks: { g1: 2, g2: 4 } });
  const s = summarize(r);
  assert.deepEqual(s.winners.map((w) => w.lane), [1, 2]);
  assert.equal(s.monkey.place, null);
  assert.deepEqual(s.tally, { beatMonkey: 0, lostToMonkey: 0, sameHorse: 0, deadHeat: 0, noResult: 2 });
  const stats = computeStats([s]);
  assert.equal(stats.monkey.races, 0);
  assert.equal(stats.monkey.avgPlace, null);
  assert.equal(stats.randomWinRate, 50);
  assert.equal(stats.moves.runners, 3);
});

test('the daily race count survives a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-store-'));
  try {
    const a = new Store(dir);
    a.noteStarted();
    a.noteStarted();
    const b = new Store(dir);
    assert.equal(b.startedToday(), 2);
    assert.equal(b.record('nobody').races, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
