import { EventEmitter } from 'node:events';
import { config } from './config.js';
import { log } from './log.js';
import { api, usageToday, ApiError } from './cg.js';
import { PriceStream } from './stream.js';
import { selectField, favouriteLane } from './field.js';
import { finalizedBlock, monkeyLane } from './solana.js';
import { parseTrades, settleRunner, placings, tapeSettles, apiCaughtUp, caughtUp, hasResult } from './settle.js';
import { mapLimit, newRaceId, sleep } from './util.js';

export class UserError extends Error {}

export const KEY_REFUSED = 'The Coingecko key was refused. New races need a paid key (Analyst plan or above). Replays still work.';
const CALLED_OFF = 'The race was called off because a data request failed. Try again in a minute.';

// What the page says when a race fails before it starts. A refused key will not work on a retry.
export function failureNotice(e) {
  return e instanceof ApiError && [400, 401, 403].includes(e.status) ? KEY_REFUSED : CALLED_OFF;
}

const MAX_PICKS_PER_RACE = 2000;
const NOTICE_MS = 3 * 60_000;
const TAPE_RETRY_MS = 8000;

// Fields a browser needs for a runner card.
function publicRunner(r) {
  return {
    lane: r.lane,
    pool: r.pool,
    mint: r.mint,
    symbol: r.symbol,
    name: r.name,
    image: r.image,
    quoteSymbol: r.quoteSymbol,
    dex: r.dex,
    launchpad: r.launchpad ?? null,
    createdAt: r.createdAt,
    ageMinAtCall: r.ageMinAtCall,
    reserveUsd: r.reserveUsd,
    fdvUsd: r.fdvUsd,
    h1: r.h1,
    m5: r.m5,
    volH1: r.volH1,
    changeM5: r.changeM5,
    changeH1: r.changeH1,
    holders: r.holders ?? null,
    top10Pct: r.top10Pct ?? null,
    creator: r.creator
      ? { address: r.creator.address, holdPct: r.creator.holdPct, record: r.creator.record ?? null }
      : null,
    form: r.form,
    live: r.live ? { activeMinutes: r.live.activeMinutes, lastTradeSecs: r.live.lastTradeSecs } : null,
  };
}

export function crowdCounts(race) {
  const counts = {};
  for (const r of race.runners) counts[r.lane] = 0;
  for (const lane of Object.values(race.picks)) counts[lane] = (counts[lane] || 0) + 1;
  return counts;
}

// The most-picked horse, if one horse has strictly more picks than any other.
export function crowdLane(counts) {
  let best = null, bestN = 0, tie = false;
  for (const [lane, n] of Object.entries(counts)) {
    if (n > bestN) { best = Number(lane); bestN = n; tie = false; }
    else if (n === bestN && n > 0) tie = true;
  }
  return tie ? null : best;
}

export class RaceEngine extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.phase = 'idle';
    this.race = null;
    this.notice = null;
    this.noticeAt = 0;
    this.latest = new Map();
    this.stream = new PriceStream((t) => this.onTick(t));
    this.frameTimer = null;
    this.stateTimer = null;
  }

  onTick({ mint, price, at }) {
    this.latest.set(mint, { price, at });
    const race = this.race;
    // On the track, a runner with no price at the bell starts from its first price after it.
    // The official feed price at the bell stays empty.
    if (race?.displayBase && this.phase === 'running') {
      const i = race.runners.findIndex((r) => r.mint === mint);
      if (i >= 0 && race.displayBase[i] === null) race.displayBase[i] = price;
    }
  }

  setNotice(text) {
    this.notice = text;
    this.noticeAt = Date.now();
  }

  underCaps() {
    return this.store.startedToday() < config.maxRacesPerDay && usageToday().credits < config.maxCreditsPerDay;
  }

  canCall() {
    return !config.replayOnly && this.phase === 'idle' && this.underCaps();
  }

  // Why no race can be called even when the track is free.
  noCallReason() {
    if (config.replayOnly) return 'replay-only';
    return this.underCaps() ? null : 'daily-cap';
  }

  call(source) {
    if (config.replayOnly) throw new UserError('This server has no API key, so it shows replays only.');
    if (this.phase !== 'idle') throw new UserError('A race is already on.');
    if (!this.underCaps()) throw new UserError('That was the last race for today. Replays are below.');
    this.notice = null;
    this.setPhase('gathering');
    this.run(source).catch((e) => {
      log.error('race failed', e);
      this.abort(failureNotice(e));
    });
  }

  abort(message) {
    this.stopFrames();
    this.stream.stop();
    if (this.race && !this.race.result) this.race = null;
    this.setNotice(message);
    this.setPhase('idle');
  }

  setPhase(phase) {
    this.phase = phase;
    this.emit('state');
  }

  // Coalesce frequent changes (picks) into one state message a second.
  touch() {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.emit('state');
    }, 1000);
  }

  async run(source) {
    const calledAt = Date.now();
    const { runners, stats } = await selectField(calledAt);
    log.info(`field: ${runners.length} runners`, stats);
    if (runners.length < config.minField) {
      this.setNotice(`Only ${runners.length} pools under an hour old are trading right now, and a race needs ${config.minField}. Try again in a few minutes.`);
      this.setPhase('idle');
      return;
    }

    let block = null;
    try {
      block = await finalizedBlock();
    } catch (e) {
      log.warn('no Solana block for the Monkey, drawing locally', e);
    }

    const race = {
      id: newRaceId(calledAt),
      calledBy: source,
      calledAt,
      settings: { raceSeconds: config.raceSeconds, paddockSeconds: config.paddockSeconds },
      fieldStats: stats,
      runners: runners.map(publicRunner),
      favouriteLane: favouriteLane(runners),
      monkey: block
        ? { lane: monkeyLane(block.blockhash, runners.length), slot: block.slot, blockhash: block.blockhash }
        : { lane: 1 + Math.floor(Math.random() * runners.length), slot: null, blockhash: null, local: true },
      picks: {},
      paddockEndsAt: Date.now() + config.paddockSeconds * 1000,
      bellAt: null,
      finishAt: null,
      bellPrices: null,
      displayBase: null,
      frames: [],
      result: null,
    };
    this.race = race;
    this.latest.clear();
    this.stream.start(race.runners.map((r) => r.mint));
    // A race counts toward the daily cap once it reaches the paddock (saved races are counted the same way).
    this.store.noteStarted();
    this.setPhase('paddock');
    await sleep(race.paddockEndsAt - Date.now());

    // Picks close here: pick() refuses once bellAt is set.
    race.bellAt = Date.now();
    race.finishAt = race.bellAt + config.raceSeconds * 1000;
    race.bellPrices = await this.currentPrices(race);
    race.displayBase = [...race.bellPrices];
    this.setPhase('running');
    this.startFrames(race);

    // The trade API runs 15-60 s behind the chain. Read the start tapes during the race
    // and keep re-reading each one until it shows trades past the bell.
    const delay = config.settleDelaySeconds * 1000;
    const startTapes = sleep(delay).then(() =>
      this.tapesPast(race, race.bellAt, Math.max(race.bellAt + delay, race.finishAt - 5000)));
    await sleep(race.finishAt - Date.now());
    this.stopFrames();
    this.pushFrame(race);
    const finishPrices = race.runners.map((r) => this.latest.get(r.mint)?.price ?? null);
    this.stream.stop();
    race.photo = { checked: 0, total: race.runners.length };
    this.setPhase('photo');

    const start = await startTapes; // { tapes, current }
    await sleep(race.finishAt + delay - Date.now());
    const finish = await this.tapesPast(race, race.finishAt, race.finishAt + config.settleTimeoutSeconds * 1000, (checked, lagSec) => {
      race.photo = { checked, total: race.runners.length, lagSec };
      this.touch();
    });
    const result = this.settle(race, start, finish, finishPrices);
    if (result.void) {
      log.warn(`race ${race.id}: too few results, no official result`);
      this.abort('No official result for that race: too few prices came back. Call another.');
      return;
    }
    race.result = result;
    race.monkey.place = result.places[race.monkey.lane] ?? null;
    this.store.save(race);
    this.setPhase('result');
    await sleep(config.resultSeconds * 1000);
    this.setPhase('idle');
  }

  async currentPrices(race) {
    const prices = race.runners.map((r) => this.latest.get(r.mint)?.price ?? null);
    const missing = race.runners.filter((_, i) => prices[i] === null).map((r) => r.mint);
    if (missing.length) {
      try {
        const res = await api.tokenPrices(missing);
        const got = res?.data?.attributes?.token_prices || {};
        race.runners.forEach((r, i) => {
          const p = Number(got[r.mint]);
          if (prices[i] === null && p > 0) prices[i] = p;
        });
      } catch (e) {
        log.warn('bell prices failed', e);
      }
    }
    return prices;
  }

  pushFrame(race) {
    const t = Math.min(Date.now(), race.finishAt) - race.bellAt;
    const pct = race.runners.map((r, i) => {
      const bell = race.displayBase[i];
      const now = this.latest.get(r.mint)?.price;
      return bell > 0 && now > 0 ? Math.round((now / bell - 1) * 10000) / 100 : null;
    });
    const frame = [t, ...pct];
    race.frames.push(frame);
    this.emit('frame', { id: race.id, frame });
  }

  startFrames(race) {
    this.pushFrame(race);
    this.frameTimer = setInterval(() => this.pushFrame(race), 1000);
  }

  stopFrames() {
    clearInterval(this.frameTimer);
    this.frameTimer = null;
  }

  async fetchTape(r) {
    try {
      const res = await api.poolTrades(r.pool);
      const raw = res?.data || [];
      return { trades: parseTrades(raw, r.mint), rawCount: raw.length, fetchedAt: Date.now() };
    } catch (e) {
      log.warn('trade tape failed', r.pool, e);
      return null;
    }
  }

  // Re-read each pool's trade tape every few seconds until it can settle `atMs`,
  // or until the deadline. Returns the last tape read for every runner, and whether the
  // trade API had caught up with the moment.
  async tapesPast(race, atMs, deadlineMs, onProgress) {
    const tapes = race.runners.map(() => null);
    const pending = new Set(race.runners.map((_, i) => i));
    let current = false;
    for (;;) {
      const ids = [...pending];
      const got = await mapLimit(ids, 4, (i) => this.fetchTape(race.runners[i]));
      ids.forEach((i, k) => {
        if (got[k]) tapes[i] = got[k];
      });
      current = apiCaughtUp(tapes, atMs);
      for (const i of ids) if (tapeSettles(tapes[i], atMs, current)) pending.delete(i);
      // How far the trade API runs behind: the median age of the newest trade on the busy tapes.
      const ages = tapes
        .filter((t) => t?.trades.length && t.rawCount >= 20)
        .map((t) => Math.round((t.fetchedAt - t.trades[0].ts) / 1000))
        .sort((a, b) => a - b);
      const lagSec = ages.length ? ages[ages.length >> 1] : null;
      onProgress?.(race.runners.length - pending.size, lagSec);
      if (!pending.size || Date.now() >= deadlineMs) break;
      // Tapes cannot reach the moment before the API has made up its lag, so wait for that
      // (up to 30 s at a time) instead of asking every few seconds.
      const due = lagSec === null ? 0 : atMs + lagSec * 1000 - Date.now();
      await sleep(Math.min(Math.max(TAPE_RETRY_MS, Math.min(due, 30_000)), Math.max(0, deadlineMs - Date.now())));
    }
    const lags = tapes.filter((t) => t?.trades.length).map((t) => Math.round((t.fetchedAt - t.trades[0].ts) / 1000));
    log.info(`tapes for ${new Date(atMs).toISOString()}: ${race.runners.length - pending.size}/${race.runners.length} settled, newest trade ages ${lags.join(',')} s`);
    return { tapes, current };
  }

  settle(race, start, finish, finishPrices) {
    // Has the trade API caught up with the bell? Either tape of a pool can show it.
    const currentAtBell = race.runners.filter((_, i) => caughtUp(start.tapes[i], race.bellAt) || caughtUp(finish.tapes[i], race.bellAt)).length >= 2;
    const per = race.runners.map((r, i) =>
      settleRunner({
        start: start.tapes[i],
        finish: finish.tapes[i],
        bellAt: race.bellAt,
        finishAt: race.finishAt,
        bellPrice: race.bellPrices[i],
        finishPrice: finishPrices[i],
        currentAtBell,
        currentAtFinish: finish.current,
      }),
    );
    const pcts = per.map((x) => x.pct);
    if (!hasResult(pcts)) return { void: true };
    const placeList = placings(pcts);
    const places = {}, pct = {};
    race.runners.forEach((r, i) => {
      places[r.lane] = placeList[i];
      pct[r.lane] = per[i].pct;
    });
    const counts = crowdCounts(race);
    const crowd = crowdLane(counts);
    const winners = race.runners.filter((_, i) => placeList[i] === 1).map((r) => r.lane);
    return {
      places,
      pct,
      winnerLane: winners[0] ?? null,
      winners,
      favouriteLane: race.favouriteLane,
      crowdLane: crowd,
      pickCount: crowd ? counts[crowd] : 0,
      crowd: counts,
      runners: per.map((x, i) => ({ lane: race.runners[i].lane, place: placeList[i], ...x })),
    };
  }

  pick(guest, lane) {
    const race = this.race;
    if (!race || this.phase !== 'paddock' || race.bellAt) throw new UserError('Picks are closed for this race.');
    if (!race.runners.some((r) => r.lane === lane)) throw new UserError('There is no horse in that lane.');
    if (!(guest in race.picks) && Object.keys(race.picks).length >= MAX_PICKS_PER_RACE) {
      throw new UserError('This race is full.');
    }
    race.picks[guest] = lane;
    this.touch();
  }

  publicState(guest) {
    const race = this.race;
    return {
      now: Date.now(),
      phase: this.phase,
      notice: this.notice && Date.now() - this.noticeAt < NOTICE_MS ? this.notice : null,
      canCall: this.canCall(),
      noCallReason: this.noCallReason(),
      racesToday: this.store.startedToday(),
      maxRacesPerDay: config.maxRacesPerDay,
      settings: { raceSeconds: config.raceSeconds, paddockSeconds: config.paddockSeconds },
      race: race
        ? {
            id: race.id,
            settings: race.settings,
            runners: race.runners,
            favouriteLane: race.favouriteLane,
            monkey: race.monkey,
            paddockEndsAt: race.paddockEndsAt,
            bellAt: race.bellAt,
            finishAt: race.finishAt,
            frames: race.frames,
            photo: race.photo ?? null,
            crowd: crowdCounts(race),
            result: race.result,
            yourPick: guest ? race.picks[guest] ?? null : null,
          }
        : null,
    };
  }

  startAuto() {
    if (!(config.autoRaceMinutes > 0)) return;
    setInterval(() => {
      if (this.canCall()) {
        try { this.call('auto'); } catch (e) { log.warn('auto race skipped', e); }
      }
    }, config.autoRaceMinutes * 60_000).unref();
  }

  stop() {
    this.stopFrames();
    this.stream.stop();
  }
}
