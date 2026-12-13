import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tradePrice, parseTrades, referenceTrade, tapeSettles, settleRunner, placings, liveness, QUIET_MS,
  looksQuiet, apiCaughtUp, hasResult,
} from '../src/settle.js';

const MINT = 'Mint1111111111111111111111111111111111111111';
const QUOTE = 'So11111111111111111111111111111111111111112';
const T0 = Date.parse('2026-12-06T04:00:00Z');

// A raw API trade. kind buy: quote -> token; sell: token -> quote.
function raw(secondsFromT0, price, { kind = 'buy', tx, anomalous = false, block } = {}) {
  const ts = new Date(T0 + secondsFromT0 * 1000).toISOString().replace('.000Z', 'Z');
  const tokenSide = kind === 'buy' ? 'to' : 'from';
  return {
    attributes: {
      block_number: block ?? 1000 + secondsFromT0,
      block_timestamp: ts,
      tx_hash: tx ?? `tx${secondsFromT0}_${price}`,
      tx_from_address: `w${secondsFromT0}`,
      kind,
      from_token_address: tokenSide === 'from' ? MINT : QUOTE,
      to_token_address: tokenSide === 'to' ? MINT : QUOTE,
      price_from_in_usd: tokenSide === 'from' ? String(price) : '57',
      price_to_in_usd: tokenSide === 'to' ? String(price) : '57',
      volume_in_usd: '10',
      is_anomalous: anomalous,
    },
  };
}

const tape = (rows, fetchedAtSec) => {
  const trades = parseTrades(rows, MINT);
  return { trades, rawCount: rows.length, fetchedAt: T0 + fetchedAtSec * 1000 };
};

test('tradePrice reads the token side of either direction', () => {
  assert.equal(tradePrice(raw(0, 2, { kind: 'buy' }).attributes, MINT), 2);
  assert.equal(tradePrice(raw(0, 3, { kind: 'sell' }).attributes, MINT), 3);
  assert.equal(tradePrice(raw(0, 3).attributes, 'other'), null);
});

test('parseTrades drops anomalous trades and sorts newest first', () => {
  const t = parseTrades([raw(1, 1), raw(5, 5), raw(3, 3, { anomalous: true })], MINT);
  assert.deepEqual(t.map((x) => x.price), [5, 1]);
});

test('referenceTrade ignores a single outlier near the moment', () => {
  const rows = [raw(-5, 1.0), raw(-4, 1.01), raw(-3, 0.99), raw(-2, 1.0), raw(-1, 1.4)];
  const ref = referenceTrade(parseTrades(rows, MINT), T0);
  assert.equal(ref.price, 1.0);
  assert.equal(ref.sample, 5);
});

test('referenceTrade falls back to the last trade when the 30 s window is empty', () => {
  const ref = referenceTrade(parseTrades([raw(-120, 2), raw(-200, 3)], MINT), T0);
  assert.equal(ref.price, 2);
  assert.equal(ref.sample, 1);
});

test('referenceTrade ignores trades after the moment', () => {
  const ref = referenceTrade(parseTrades([raw(-2, 1), raw(1, 9), raw(5, 9)], MINT), T0);
  assert.equal(ref.price, 1);
});

test('tapeSettles waits until the tape shows a trade at or after the moment', () => {
  const lagging = tape([raw(-40, 1), raw(-50, 1)], 20);
  assert.equal(tapeSettles(lagging, T0), false);
  const caughtUp = tape([raw(2, 1), raw(-1, 1)], 25);
  assert.equal(tapeSettles(caughtUp, T0), true);
});

test('tapeSettles accepts a quiet pool after the quiet period', () => {
  const quiet = tape([raw(-40, 1)], QUIET_MS / 1000 + 1);
  assert.equal(tapeSettles(quiet, T0), true);
});

test('tapeSettles keeps waiting on a busy pool whose tape stops well before the moment', () => {
  // A trade every second until 40 s before the bell, read a minute after it: the API is behind.
  const rows = Array.from({ length: 60 }, (_, i) => raw(-40 - i, 1, { tx: `b${i}` }));
  const behind = tape(rows, QUIET_MS / 1000 + 1);
  assert.equal(looksQuiet(behind.trades, behind.fetchedAt), false);
  assert.equal(tapeSettles(behind, T0), false);
  // Once other pools show trades past the moment, the silence is real.
  assert.equal(tapeSettles(behind, T0, true), true);
});

test('a quiet pool settles 20 s after the moment once the API is current', () => {
  const quiet = (sec) => tape([raw(-200, 1), raw(-260, 1), raw(-300, 1)], sec);
  assert.equal(tapeSettles(quiet(10), T0, true), false);
  assert.equal(tapeSettles(quiet(25), T0, true), true);
  assert.equal(tapeSettles(quiet(25), T0, false), false);
});

test('apiCaughtUp needs two pools with trades past the moment', () => {
  const ahead = tape([raw(2, 1), raw(-1, 1)], 25);
  const behind = tape([raw(-30, 1)], 25);
  assert.equal(apiCaughtUp([ahead, behind, null], T0), false);
  assert.equal(apiCaughtUp([ahead, ahead, behind], T0), true);
});

test('tapeSettles rejects a full page that does not reach back to the moment', () => {
  const rows = Array.from({ length: 300 }, (_, i) => raw(10 + i * 0.1, 1, { tx: `t${i}` }));
  assert.equal(tapeSettles(tape(rows, 60), T0), false);
});

test('settleRunner uses the trade tapes and links both trades', () => {
  const start = tape([raw(3, 1.2), raw(-1, 1.0, { tx: 'startTx' }), raw(-2, 1.0)], 20);
  const finish = tape([raw(63, 2.4), raw(59, 1.5, { tx: 'finishTx' }), raw(58, 1.5)], 80);
  const r = settleRunner({ start, finish, bellAt: T0, finishAt: T0 + 60_000, bellPrice: 9, finishPrice: 9 });
  assert.equal(r.pct, 50);
  assert.equal(r.start.tx, 'startTx');
  assert.equal(r.finish.tx, 'finishTx');
});

test('settleRunner gives 0% when the pool did not trade between the bell and the finish', () => {
  // Bell reference: the trade nearest the median of the last 30 s (mid, 1.0). With no trade in
  // the race, the finish would otherwise pin the last trade before the bell (last, 1.3): +30%.
  const quiet = (at) => tape([raw(-1, 1.3, { tx: 'last' }), raw(-2, 1.0, { tx: 'mid' }), raw(-3, 0.9)], at);
  const r = settleRunner({
    start: quiet(20), finish: quiet(80), bellAt: T0, finishAt: T0 + 60_000,
    bellPrice: 9, finishPrice: 9, currentAtBell: true, currentAtFinish: true,
  });
  assert.equal(r.pct, 0);
  assert.equal(r.start.tx, 'mid');
  assert.equal(r.finish.tx, 'mid');
  assert.equal(r.activity.trades, 0);
});

test('settleRunner falls back to feed prices when the tapes cannot settle', () => {
  const lagging = tape([raw(-90, 1)], 10);
  const r = settleRunner({ start: lagging, finish: lagging, bellAt: T0, finishAt: T0 + 60_000, bellPrice: 2, finishPrice: 3 });
  assert.equal(r.pct, 50);
  assert.equal(r.start.source, 'feed');
  assert.equal(r.finish.source, 'feed');
});

test('settleRunner never mixes a trade with a feed price', () => {
  const start = tape([raw(3, 1.2), raw(-1, 1.0, { tx: 'startTx' })], 20);
  const lagging = tape([raw(-90, 1)], 70);
  const r = settleRunner({ start, finish: lagging, bellAt: T0, finishAt: T0 + 60_000, bellPrice: 2, finishPrice: 3 });
  assert.equal(r.pct, 50);
  assert.equal(r.start.source, 'feed');
  assert.equal(r.start.tx, null);
});

test('race activity counts as complete only when the finish tape caught up', () => {
  const start = tape([raw(3, 1.2), raw(-1, 1.0), raw(-2, 1.0)], 20);
  const settled = tape([raw(63, 2), raw(59, 1.5), raw(30, 1.4), raw(-1, 1.0)], 80);
  const done = settleRunner({ start, finish: settled, bellAt: T0, finishAt: T0 + 60_000, bellPrice: 1, finishPrice: 2 });
  assert.equal(done.activity.trades, 2);
  assert.equal(done.activity.complete, true);
  // Read 10 s after the finish, the newest trade is from 30 s into the race: the API is behind.
  const behind = tape([raw(30, 1.4), raw(10, 1.2), raw(-1, 1.0)], 70);
  const r = settleRunner({ start, finish: behind, bellAt: T0, finishAt: T0 + 60_000, bellPrice: 1, finishPrice: 2 });
  assert.equal(r.start.source, 'feed');
  assert.equal(r.activity.trades, 2);
  assert.equal(r.activity.complete, false);
});

test('settleRunner gives no result without trades or feed prices at both ends', () => {
  const lagging = tape([raw(-90, 1)], 10);
  const r = settleRunner({ start: lagging, finish: lagging, bellAt: T0, finishAt: T0 + 60_000, bellPrice: 2, finishPrice: null });
  assert.equal(r.pct, null);
  assert.equal(r.start, null);
});

test('settleRunner can take the start from the finish tape', () => {
  const finish = tape([raw(61, 2), raw(59, 2), raw(-1, 1)], 80);
  const r = settleRunner({ start: null, finish, bellAt: T0, finishAt: T0 + 60_000, bellPrice: null, finishPrice: null });
  assert.equal(r.pct, 100);
});

test('placings: higher is better, ties share a place, missing results get no place', () => {
  assert.deepEqual(placings([5, null, 10, 5, -3]), [2, null, 1, 2, 4]);
  assert.deepEqual(placings([null, null]), [null, null]);
});

test('hasResult needs results for half the field and at least two runners', () => {
  assert.equal(hasResult([null, null, null, null]), false);
  assert.equal(hasResult([1, null, null, null]), false);
  assert.equal(hasResult([1, -2, null, null]), true);
  assert.equal(hasResult([1, null]), false);
});

test('liveness needs recent trades in at least five minutes', () => {
  const now = T0 + 600_000;
  const busy = parseTrades([0, 1, 2, 3, 4, 5].map((m) => raw(600 - 30 - m * 60, 1, { tx: `m${m}` })), MINT);
  assert.equal(liveness(busy, busy.length, now).live, true);
  const stale = parseTrades([raw(300, 1), raw(240, 1)], MINT);
  assert.equal(liveness(stale, stale.length, now).live, false);
});
