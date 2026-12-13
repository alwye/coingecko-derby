import { toNum } from './util.js';

// The trade endpoint returns at most 300 recent trades. A full page that does not
// reach back to a moment means that moment is outside the window.
const PAGE = 300;
const NEAR_FULL = 290;

// Price of `mint` in USD in one trade, whichever side of the swap it is on.
export function tradePrice(attr, mint) {
  if (attr.to_token_address === mint) return toNum(attr.price_to_in_usd);
  if (attr.from_token_address === mint) return toNum(attr.price_from_in_usd);
  return null;
}

// API trades -> plain objects, newest first. Anomalous trades are dropped.
export function parseTrades(data, mint) {
  const rows = [];
  for (const t of data || []) {
    const a = t?.attributes;
    if (!a || a.is_anomalous === true) continue;
    const ts = Date.parse(a.block_timestamp);
    const price = tradePrice(a, mint);
    if (!Number.isFinite(ts) || !(price > 0) || !a.tx_hash) continue;
    rows.push({
      ts,
      block: toNum(a.block_number) ?? 0,
      tx: a.tx_hash,
      kind: a.kind === 'sell' ? 'sell' : 'buy',
      price,
      usd: toNum(a.volume_in_usd) ?? 0,
      wallet: a.tx_from_address || null,
    });
  }
  // Stable sort keeps the API order for trades in the same block.
  return rows.sort((x, y) => y.ts - x.ts || y.block - x.block);
}

export function windowCovers(trades, rawCount, atMs) {
  if (rawCount < NEAR_FULL) return true;
  const oldest = trades.length ? trades[trades.length - 1].ts : Infinity;
  return oldest <= atMs;
}

// The last trade at or before a moment. Block times have one-second resolution.
export function lastTradeAtOrBefore(trades, atMs) {
  const cutoff = Math.floor(atMs / 1000) * 1000;
  return trades.find((t) => t.ts <= cutoff) || null;
}

// A reference price at a moment that one odd trade cannot move: take up to 9 trades
// from the 30 s before it and pin the trade whose price is closest to their median.
// Single trades can be sandwich legs priced far from the market.
export function referenceTrade(trades, atMs, maxTrades = 9, windowMs = 30_000) {
  const cutoff = Math.floor(atMs / 1000) * 1000;
  const before = trades.filter((t) => t.ts <= cutoff);
  if (!before.length) return null;
  const recent = before.slice(0, maxTrades).filter((t) => cutoff - t.ts <= windowMs);
  const sample = recent.length ? recent : [before[0]];
  const prices = sample.map((t) => t.price).sort((a, b) => a - b);
  const mid = prices.length >> 1;
  const median = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  let best = sample[0];
  for (const t of sample) if (Math.abs(t.price - median) < Math.abs(best.price - median)) best = t;
  return { ...best, sample: sample.length };
}

// Is a pool still trading? Needs trades in at least 5 of the last 10 minutes
// (or a full page of trades inside 10 minutes) and a trade in the last 2 minutes.
export function liveness(trades, rawCount, nowMs) {
  if (!trades.length) return { live: false, activeMinutes: 0, lastTradeSecs: null, busy: false };
  const since = nowMs - 10 * 60_000;
  const recent = trades.filter((t) => t.ts >= since);
  const activeMinutes = new Set(recent.map((t) => Math.floor(t.ts / 60_000))).size;
  const busy = rawCount >= NEAR_FULL && trades[trades.length - 1].ts >= since;
  const lastTradeSecs = Math.max(0, Math.round((nowMs - trades[0].ts) / 1000));
  return { live: lastTradeSecs <= 120 && (activeMinutes >= 5 || busy), activeMinutes, lastTradeSecs, busy };
}

// What happened in the pool between the bell and the finish, from the finish page.
// The counts are complete only when that page reaches back to the bell and its trades
// caught up with the finish (the finish settled on a trade).
export function raceActivity(trades, rawCount, bellAt, finishAt, finishSettled = true) {
  const from = Math.floor(bellAt / 1000) * 1000;
  const during = trades.filter((t) => t.ts > from && t.ts <= finishAt);
  let buyUsd = 0, sellUsd = 0, biggestSellUsd = 0, biggestBuyUsd = 0;
  for (const t of during) {
    if (t.kind === 'buy') { buyUsd += t.usd; biggestBuyUsd = Math.max(biggestBuyUsd, t.usd); }
    else { sellUsd += t.usd; biggestSellUsd = Math.max(biggestSellUsd, t.usd); }
  }
  return {
    trades: during.length,
    wallets: new Set(during.map((t) => t.wallet).filter(Boolean)).size,
    buyUsd: Math.round(buyUsd),
    sellUsd: Math.round(sellUsd),
    biggestBuyUsd: Math.round(biggestBuyUsd),
    biggestSellUsd: Math.round(biggestSellUsd),
    complete: finishSettled && windowCovers(trades, rawCount, from),
  };
}

const pin = (t) => (t ? { price: t.price, tx: t.tx, at: t.ts, kind: t.kind, sample: t.sample } : null);

// A minute after a moment, a tape with no trade past it may be final: the pool went quiet.
// Or the trade API is running behind. It counts as quiet only when that silence is normal
// for the pool, or when other pools' tapes already show trades past the moment.
export const QUIET_MS = 60_000;
const QUIET_GAPS = 10;
// Once other pools show trades past the moment, a short wait is enough for a quiet one.
const CURRENT_MS = 20_000;

export function looksQuiet(trades, nowMs) {
  const recent = trades.slice(0, 21);
  if (recent.length < 3) return true;
  const gaps = [];
  for (let i = 0; i + 1 < recent.length; i++) gaps.push(recent[i].ts - recent[i + 1].ts);
  gaps.sort((a, b) => a - b);
  const typical = Math.max(gaps[gaps.length >> 1], 1000);
  return nowMs - recent[0].ts <= QUIET_GAPS * typical;
}

// The tape shows a trade at or after the moment and still reaches back to it.
export function caughtUp(tape, atMs) {
  return !!tape?.trades?.length && tape.trades[0].ts >= Math.floor(atMs / 1000) * 1000 && windowCovers(tape.trades, tape.rawCount, atMs);
}

export function tapeSettles(tape, atMs, apiCurrent = false) {
  if (!tape?.trades?.length || !windowCovers(tape.trades, tape.rawCount, atMs)) return false;
  if (caughtUp(tape, atMs)) return true;
  const waited = tape.fetchedAt - atMs;
  if (apiCurrent && waited >= CURRENT_MS) return true;
  return waited >= QUIET_MS && looksQuiet(tape.trades, tape.fetchedAt);
}

// Two or more pools showing trades past the moment: the trade API has caught up with it.
export function apiCaughtUp(tapes, atMs) {
  return tapes.filter((t) => caughtUp(t, atMs)).length >= 2;
}

// Official result for one runner: a reference trade before the bell against one before the
// finish. Both ends come from one source: two trades, or else two feed prices, because the
// two sources sit several percent apart on these tokens. Without either, no result.
export function settleRunner({ start, finish, bellAt, finishAt, bellPrice, finishPrice, currentAtBell = false, currentAtFinish = false }) {
  const tapes = [start, finish];
  const startTape = tapes.find((t) => caughtUp(t, bellAt)) || tapes.find((t) => tapeSettles(t, bellAt, currentAtBell)) || null;
  const finishTape = tapeSettles(finish, finishAt, currentAtFinish) ? finish : null;
  const startPin = startTape ? pin(referenceTrade(startTape.trades, bellAt)) : null;
  const finishPin = finishTape ? pin(referenceTrade(finishTape.trades, finishAt)) : null;

  let a = null;
  let b = null;
  if (startPin && finishPin) {
    a = startPin;
    // No trade between the bell and the finish: the price did not move, so both ends use the
    // start trade (0%), not the last trade before the bell against the bell's reference trade.
    b = finishPin.at <= Math.floor(bellAt / 1000) * 1000 ? startPin : finishPin;
  } else if (bellPrice > 0 && finishPrice > 0) {
    a = { price: bellPrice, tx: null, source: 'feed' };
    b = { price: finishPrice, tx: null, source: 'feed' };
  }
  const pct = a && b ? (b.price / a.price - 1) * 100 : null;
  return {
    pct: pct === null ? null : Math.round(pct * 100) / 100,
    start: a,
    finish: b,
    activity: finish ? raceActivity(finish.trades, finish.rawCount, bellAt, finishAt, !!finishTape) : null,
  };
}

// Places from percentage moves. Equal moves share a place. Runners without a result get none.
export function placings(pcts) {
  const order = pcts
    .map((pct, i) => ({ i, pct }))
    .filter((o) => o.pct !== null && o.pct !== undefined)
    .sort((a, b) => b.pct - a.pct || a.i - b.i);
  const place = pcts.map(() => null);
  order.forEach((o, rank) => {
    const prev = order[rank - 1];
    place[o.i] = prev && prev.pct === o.pct ? place[prev.i] : rank + 1;
  });
  return place;
}

// A race needs results for at least half its field (and two runners) to count.
export const hasResult = (pcts) => {
  const n = pcts.filter((p) => p !== null && p !== undefined).length;
  return n >= Math.max(2, Math.ceil(pcts.length / 2));
};

export { PAGE };
