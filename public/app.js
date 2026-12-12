import { Track, avatar, clothBadge, CLOTH } from './track.js';
import * as f from './format.js';

const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
function link(href, text, cls) {
  const a = el('a', cls, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

const SOLSCAN = 'https://solscan.io';
const GECKOTERMINAL = 'https://www.geckoterminal.com/solana/pools';
const REPLAY_SPEED = 4;

// ---- guest identity and picks (kept in this browser only)

function guestId() {
  let g = localStorage.getItem('derby.guest');
  if (!/^[0-9a-f]{32}$/.test(g || '')) {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    g = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('derby.guest', g);
  }
  return g;
}
const GUEST = guestId();
const myPicks = (() => {
  try { return JSON.parse(localStorage.getItem('derby.picks') || '{}'); } catch { return {}; }
})();
function rememberPick(raceId, lane) {
  myPicks[raceId] = lane;
  const keys = Object.keys(myPicks);
  if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete myPicks[k];
  localStorage.setItem('derby.picks', JSON.stringify(myPicks));
}

// ---- page state

const ui = {
  status: $('#status'), call: $('#call'), title: $('#race-title'), sub: $('#race-sub'),
  clock: $('#clock'), notice: $('#notice'), gathering: $('#gathering'), caller: $('#caller'),
  cards: $('#cards'), monkey: $('#monkey-line'), result: $('#result'), stats: $('#stats'),
  record: $('#record'), history: $('#history'),
};
const track = new Track($('#track'));

let state = null;
let offset = 0;
let view = null;
let localNotice = null;
let replayLoading = false;
let replayRetryAt = 0;
let missingReplay = false;
const pinnedReplay = location.pathname.match(/^\/race\/(\d{8}-\d{6}-[0-9a-f]{4})$/)?.[1] || null;
let followLive = !pinnedReplay;

const serverNow = () => Date.now() + offset;
const raceLength = (race) => (race.bellAt && race.finishAt ? race.finishAt - race.bellAt : race.settings.raceSeconds * 1000);
const runnerAt = (race, lane) => race.runners.find((r) => r.lane === lane);
// Same-name runners are common, so the caller adds the first 4 characters of the token address.
const label = (r) => `${r.symbol} ${f.tag(r.mint)} (#${r.lane})`;

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    const err = new Error(`Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}
async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `Request failed (${res.status})`);
  return j;
}

// ---- race caller

class Caller {
  constructor(race) {
    this.race = race;
    this.total = raceLength(race);
    this.leader = null;
    this.hist = [];
    this.said = new Set();
  }
  sample(t, pcts) {
    const out = [];
    const say = (key, text) => { if (!this.said.has(key)) { this.said.add(key); out.push(text); } };
    const runners = this.race.runners;
    say('off', 'And they are off.');
    let lead = -1;
    pcts.forEach((p, i) => { if (p !== null && (lead < 0 || p > pcts[lead])) lead = i; });
    if (lead >= 0) {
      if (this.leader === null) this.leader = lead;
      else if (lead !== this.leader && t > 4000) {
        this.leader = lead;
        out.push(`${label(runners[lead])} takes the lead at ${f.pct(pcts[lead])}.`);
      }
    }
    this.hist.push({ t, pcts });
    while (this.hist.length > 1 && t - this.hist[0].t > 10000) this.hist.shift();
    const old = this.hist[0];
    if (t - old.t >= 5000) {
      pcts.forEach((p, i) => {
        const o = old.pcts[i];
        if (p === null || o === null || o === undefined) return;
        const d = p - o;
        const slot = Math.floor(t / 20000);
        if (d >= 8) say(`up${i}:${slot}`, `${label(runners[i])} is flying: up ${d.toFixed(0)} points in ten seconds.`);
        if (d <= -8) say(`down${i}:${slot}`, `${label(runners[i])} is going backwards.`);
      });
    }
    pcts.forEach((p, i) => { if (p !== null && p <= -50) say(`cliff${i}`, `${label(runners[i])} has fallen off a cliff, ${f.pct(p, 0)}.`); });
    const left = this.total - t;
    if (lead >= 0 && left <= 60000 && left > 20000 && this.total > 90000) {
      const sorted = pcts.filter((p) => p !== null).sort((a, b) => b - a);
      const margin = sorted.length > 1 ? sorted[0] - sorted[1] : 0;
      say('minute', `One minute to go. ${label(runners[lead])} leads by ${margin.toFixed(1)} points.`);
    }
    if (lead >= 0 && left <= 15000 && left > 0) say('final', `Into the last fifteen seconds. ${label(runners[lead])} in front.`);
    return out;
  }
}

function addCall(text) {
  const li = el('li', null, text);
  ui.caller.prepend(li);
  while (ui.caller.children.length > 4) ui.caller.lastChild.remove();
}

// ---- positions

function officialTargets(race) {
  return race.runners.map((r) => race.result?.pct?.[r.lane] ?? null);
}

function interp(frames, t) {
  if (!frames?.length) return null;
  if (t <= frames[0][0]) return frames[0].slice(1);
  for (let i = 1; i < frames.length; i++) {
    const b = frames[i];
    if (b[0] >= t) {
      const a = frames[i - 1];
      const k = b[0] === a[0] ? 1 : (t - a[0]) / (b[0] - a[0]);
      return b.slice(1).map((v, j) => {
        const u = a[j + 1];
        if (v === null || u === null) return v;
        return u + (v - u) * k;
      });
    }
  }
  return frames[frames.length - 1].slice(1);
}

function liveTargets() {
  const race = view.race;
  if (race.result) return officialTargets(race);
  const last = view.frames[view.frames.length - 1];
  return last ? last.slice(1) : race.runners.map(() => 0);
}

function liveProgress() {
  const race = view.race;
  if (!race.bellAt) return 0;
  if (race.result || (state && ['photo', 'result', 'idle', 'gathering'].includes(state.phase))) return 1;
  return (serverNow() - race.bellAt) / (race.finishAt - race.bellAt);
}

// ---- views

function startLive(race) {
  view = { kind: 'live', race, frames: (race.frames || []).slice(), caller: new Caller(race), announced: new Set() };
  track.setField(race.runners);
  track.progressFn = liveProgress;
  track.setTargets(liveTargets());
  track.snap();
  ui.caller.replaceChildren();
  if (race.result) view.announced.add('result');
  renderRace();
}

function mergeLive(race) {
  const frames = view.frames;
  view.race = race;
  if ((race.frames?.length || 0) > frames.length) view.frames = race.frames.slice();
  track.setTargets(liveTargets());
}

// Loads a recorded race: the one in the address, or the latest. A failed load waits
// half a minute before the next try; a race that does not exist is not asked for again.
async function startReplay(id) {
  if (replayLoading || missingReplay || Date.now() < replayRetryAt) return;
  replayLoading = true;
  let race = null;
  try {
    race = await getJson(id ? `/api/races/${id}` : '/api/races/latest');
  } catch (e) {
    if (e.status === 404 && id) missingReplay = true;
    replayRetryAt = Date.now() + 30_000;
  } finally {
    replayLoading = false;
  }
  if (view?.kind === 'live' && followLive) return; // a live race started meanwhile
  if (!race) {
    view = null;
    track.setField([]);
    renderRace();
    return;
  }
  view = { kind: 'replay', race, frames: race.frames || [], caller: new Caller(race), started: performance.now(), lastSec: -1, done: false };
  track.setField(race.runners);
  track.progressFn = () => (view.done ? 1 : Math.min(1, ((performance.now() - view.started) * REPLAY_SPEED) / raceLength(view.race)));
  track.setTargets(race.runners.map(() => 0));
  track.snap();
  ui.caller.replaceChildren();
  renderRace();
}

function replayAgain() {
  if (view?.kind !== 'replay') return;
  view.started = performance.now();
  view.done = false;
  view.lastSec = -1;
  view.caller = new Caller(view.race);
  track.setTargets(view.race.runners.map(() => 0));
  track.snap();
  ui.caller.replaceChildren();
  renderRace();
}

function announce(key, text) {
  if (!view || view.announced?.has(key)) return;
  view.announced?.add(key);
  addCall(text);
}

function winnersOf(res) {
  return res?.winners || (res?.winnerLane ? [res.winnerLane] : []);
}

function officialLine(race) {
  const res = race.result;
  const lanes = winnersOf(res).map((lane) => runnerAt(race, lane)).filter(Boolean);
  if (!lanes.length) return 'No official result.';
  if (lanes.length > 1) return `Official: dead heat between ${lanes.map(label).join(' and ')} at ${f.pct(res.pct[lanes[0].lane])}.`;
  return `Official: ${label(lanes[0])} wins at ${f.pct(res.pct[lanes[0].lane])}.`;
}

// ---- state from the server

function onState(s) {
  const prevPhase = state?.phase;
  state = s;
  offset = s.now - Date.now();
  if (s.phase !== 'idle') localNotice = null;
  const liveRace = s.race && ['paddock', 'running', 'photo', 'result'].includes(s.phase) ? s.race : null;

  if (liveRace && followLive) {
    if (!view || view.kind !== 'live' || view.race.id !== liveRace.id) startLive(liveRace);
    else mergeLive(liveRace);
    if (s.phase === 'photo') announce('photo', 'Past the post. Reading the trades on Solana for the official result.');
    if (s.phase === 'result' && view.race.result) {
      announce('result', officialLine(view.race));
      if (prevPhase && prevPhase !== 'result') refreshPanels();
    }
  } else if (s.phase === 'idle' && view?.kind === 'live' && view.race.id === s.race?.id) {
    mergeLive(s.race);
  } else if (!view) {
    startReplay(pinnedReplay);
  }
  renderRace();
}

function onFrame({ id, frame }) {
  if (view?.kind !== 'live' || view.race.id !== id) return;
  view.frames.push(frame);
  track.setTargets(liveTargets());
  for (const line of view.caller.sample(frame[0], frame.slice(1))) addCall(line);
}

// ---- rendering

function yourPick(race) {
  if (view?.kind === 'live' && state?.race?.id === race.id && state.race.yourPick) return state.race.yourPick;
  return myPicks[race.id] ?? null;
}

function renderRace() {
  const race = view?.race;
  const phase = state?.phase;
  const live = view?.kind === 'live';

  // status pill
  let status = 'Idle', cls = '';
  if (phase === 'gathering') { status = 'Picking the field'; cls = 'paddock'; }
  else if (live && phase === 'paddock') { status = 'Paddock'; cls = 'paddock'; }
  else if (live && phase === 'running') { status = 'Live'; cls = 'live'; }
  else if (live && phase === 'photo') { status = 'Photo finish'; cls = 'live'; }
  else if (live && (phase === 'result' || phase === 'idle')) { status = 'Result'; }
  else if (view?.kind === 'replay') { status = 'Replay'; cls = 'replay'; }
  ui.status.textContent = status;
  ui.status.className = `pill ${cls}`;

  // call button
  const canWatchLive = !followLive && state?.race && ['paddock', 'running', 'photo'].includes(phase);
  if (canWatchLive) {
    ui.call.hidden = false;
    ui.call.disabled = false;
    ui.call.dataset.action = 'watch';
    ui.call.textContent = 'Watch the live race';
  } else if (phase === 'idle') {
    ui.call.hidden = false;
    ui.call.disabled = !state.canCall;
    ui.call.dataset.action = 'call';
    ui.call.textContent = state.canCall ? 'Call the next race'
      : state.noCallReason === 'replay-only' ? 'Replays only: no API key on this server'
      : 'No more races today';
  } else {
    ui.call.hidden = true;
  }

  ui.gathering.hidden = phase !== 'gathering';
  const notice = localNotice || (phase === 'idle' ? state?.notice : null);
  ui.notice.hidden = !notice;
  ui.notice.textContent = notice || '';

  if (!race) {
    ui.sub.replaceChildren();
    if (missingReplay) {
      ui.title.textContent = 'Race not found';
      const a = el('a', null, 'the latest race');
      a.href = '/';
      ui.sub.append('No race has that id. See ', a, '.');
    } else if (phase === 'gathering') {
      ui.title.textContent = 'Picking the field for the next race';
      ui.sub.textContent = 'The paddock opens in a few seconds.';
    } else if (replayLoading || !state) {
      ui.title.textContent = 'Loading';
    } else if (state.noCallReason === 'replay-only') {
      ui.title.textContent = 'No saved races on this server';
      ui.sub.textContent = 'Copy docs/races/*.json into data/races/ and restart (README, Run it).';
    } else {
      ui.title.textContent = 'No races yet';
      ui.sub.textContent = 'Call the first race. It takes about five minutes from the call to the result.';
    }
    ui.cards.replaceChildren();
    ui.monkey.textContent = '';
    ui.result.hidden = true;
    return;
  }

  if (live) {
    ui.title.textContent = `Race ${f.dayUtc(race.paddockEndsAt)} ${f.timeUtc(race.paddockEndsAt)}`;
    ui.sub.textContent = {
      paddock: 'Picks close at the bell. Read the cards below and pick a horse.',
      running: 'Live. Positions are price changes since the bell, from the Coingecko price stream.',
      photo: race.photo?.lagSec > 20
        ? `Photo finish. Waiting for each pool's trades on Solana to come through the API, which is running about ${race.photo.lagSec} s behind right now. If they don't arrive in time, the result uses feed prices.`
        : 'Photo finish. Waiting for each pool\'s trades on Solana to come through the API.',
      result: 'Official result below.',
      idle: 'Official result below.',
      gathering: 'Official result below.',
    }[phase] || '';
  } else {
    ui.title.textContent = `Replay: race of ${f.dayUtc(race.bellAt)} ${f.timeUtc(race.bellAt)}`;
    // The next step matches the button: Call, Watch, or none while it is hidden.
    let next = '';
    if (state?.noCallReason === 'replay-only') next = 'This server has no API key, so it shows replays only.';
    else if (canWatchLive) next = 'A live race is on: press Watch the live race.';
    else if (state?.noCallReason === 'daily-cap') next = 'No more live races today.';
    else if (phase === 'idle' && state.canCall) {
      next = `Press Call the next race to start a live one; you pick in the ${state.settings?.paddockSeconds ?? 60} seconds before the bell.`;
    }
    ui.sub.textContent = `A recorded race, at ${REPLAY_SPEED}x speed.${next ? ` ${next}` : ''}`;
  }
  track.setGallop((live && phase === 'running') || (view.kind === 'replay' && !view.done));
  track.setMarks({ favourite: race.favouriteLane, monkey: race.monkey.lane, you: yourPick(race) });
  renderCards();
  renderResult();
}

function cardLines(r) {
  const lines = [];
  lines.push([`Pool opened ${f.plural(r.ageMinAtCall, 'minute')} before the call${r.launchpad ? `, token launched on ${r.launchpad}` : ''}`]);
  lines.push([`${f.usd(r.reserveUsd)} in the pool for trading`]);
  lines.push([`Last hour: ${r.h1.buyers.toLocaleString()} wallets bought, ${r.h1.sellers.toLocaleString()} sold`]);
  const wallets = r.h1.buyers + r.h1.sellers;
  const perWallet = wallets ? (r.h1.buys + r.h1.sells) / wallets : 0;
  if (perWallet >= 8) lines.push([`${perWallet.toFixed(0)} trades per wallet in the last hour`, 'warn']);
  if (r.changeM5 !== null) lines.push([`Last 5 minutes: ${f.pct(r.changeM5, 0)}`]);
  if (r.holders) lines.push([`${r.holders.toLocaleString()} holders${r.top10Pct !== null ? `, top 10 own ${r.top10Pct.toFixed(0)}%` : ''}`]);
  const c = r.creator;
  if (!c) lines.push(['Creator unknown']);
  else {
    if (c.holdPct === null) lines.push(['Creator holding unknown']);
    else if (c.holdPct > 0) lines.push([`Creator still holds ${c.holdPct.toFixed(1)}%`]);
    else lines.push(['Creator holds none']);
    const rec = c.record;
    if (rec?.tokensTraded > 1) {
      const sold = f.soldFor(rec.realisedUsd);
      lines.push([`Creator's wallet has traded ${rec.tokensTraded.toLocaleString()} tokens${sold ? ` and ${sold}` : ''}`]);
    }
    else if (rec) lines.push(["Creator's wallet has no other trading history"]);
  }
  return lines;
}

function card(r, race, { pickable, picked, crowd }) {
  const c = el('article', `card${picked ? ' picked' : ''}`);
  c.style.setProperty('--cloth', CLOTH[(r.lane - 1) % 8]);

  const head = el('div', 'card-head');
  const title = el('div', 'card-title');
  const sym = el('div', 'card-sym', r.symbol);
  sym.append(' ', el('small', null, f.tag(r.mint)));
  title.append(sym, el('div', 'card-name', r.name || ' '));
  head.append(clothBadge(r.lane), avatar(r, 'md'), title);
  c.append(head);

  const badges = el('div', 'card-badges');
  if (r.lane === race.favouriteLane) badges.append(el('span', 'mark mark-fav', 'FORM FAVOURITE'));
  if (r.lane === race.monkey.lane) badges.append(el('span', 'mark mark-monkey', "MONKEY'S PICK"));
  if (picked) badges.append(el('span', 'mark mark-you', 'YOUR PICK'));
  if (badges.childElementCount) c.append(badges);

  const form = el('div', 'form');
  form.append('Form ', el('b', null, r.form.score.toFixed(1)), ' / 10');
  const bar = el('div', 'form-bar');
  const fill = el('span');
  fill.style.width = `${Math.max(0, Math.min(100, r.form.score * 10))}%`;
  bar.append(fill);
  form.append(bar);
  c.append(form);

  const ul = el('ul');
  for (const [text, cls] of cardLines(r)) ul.append(el('li', cls, text));
  c.append(ul);

  const links = el('div', 'links');
  links.append(link(`${GECKOTERMINAL}/${r.pool}`, 'Pool'), link(`${SOLSCAN}/token/${r.mint}`, 'Token'));
  if (r.creator) links.append(link(`${SOLSCAN}/account/${r.creator.address}`, 'Creator'));
  c.append(links);

  const foot = el('div', 'card-foot');
  foot.append(el('span', 'crowd', crowd ? f.plural(crowd, 'pick') : pickable ? 'No picks yet' : 'No picks'));
  if (pickable) {
    const b = el('button', `btn btn-small${picked ? '' : ' btn-ghost'}`, picked ? 'Your pick' : `Pick #${r.lane}`);
    b.type = 'button';
    b.addEventListener('click', () => doPick(r.lane));
    foot.append(b);
  }
  c.append(foot);
  return c;
}

function renderCards() {
  const race = view?.race;
  ui.cards.replaceChildren();
  if (!race) return;
  const pickable = view.kind === 'live' && state?.phase === 'paddock';
  const crowd = race.result?.crowd || race.crowd || {};
  const mine = yourPick(race);
  for (const r of race.runners) ui.cards.append(card(r, race, { pickable, picked: mine === r.lane, crowd: crowd[r.lane] || 0 }));
  const m = race.monkey;
  ui.monkey.replaceChildren();
  if (m.slot && m.blockhash) {
    ui.monkey.append(
      `The Monkey picked #${m.lane}, drawn from Solana block `,
      link(`${SOLSCAN}/block/${m.slot}`, m.slot.toLocaleString()),
      ', hash ',
      el('code', 'hash', m.blockhash),
      '.',
    );
  } else {
    ui.monkey.append(`The Monkey picked #${m.lane}. No Solana block could be read in time, so this draw was made on the server and cannot be checked.`);
  }
}

// No trade between the bell and the finish: both ends pinned the same trade.
const sameTrade = (x) => !!x.start?.tx && x.start.tx === x.finish?.tx;

// Trades in the pool during the race. On a feed-price result the trade pages never caught up
// with the finish, so the counts would be short; races saved before 12 Dec 2026 still mark them complete.
function activityLine(x) {
  const a = x.activity;
  if (x.start?.source === 'feed') return 'Trades during the race: not available, the trade API was behind';
  if (sameTrade(x)) return 'No trades during the race';
  if (!a) return '';
  return `${a.complete ? '' : 'at least '}${f.plural(a.trades, 'trade')} by ${f.plural(a.wallets, 'wallet')} during the race; bought ${f.usd(a.buyUsd)}, sold ${f.usd(a.sellUsd)}`;
}

function renderResult() {
  const race = view?.race;
  const res = race?.result;
  const show = !!res && (view.kind === 'live' ? state?.phase !== 'photo' : view.done);
  ui.result.hidden = !show;
  if (!show) return;
  ui.result.replaceChildren();
  const head = el('div', 'panel-head');
  const src = el('span', 'src');
  src.append(link('https://www.coingecko.com/en/api/', 'Powered by Coingecko API', 'attrib'), " · Monkey's block from Solana");
  head.append(el('h2', null, 'Official result'), src);
  ui.result.append(head);
  ui.result.append(el('p', 'fine', 'Each price is a Solana trade, linked, unless marked feed price. For each end the server takes the last few trades before the bell or the finish and uses the one nearest their median price.'));

  const ol = el('ol', 'placings');
  const rows = [...res.runners].sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || a.lane - b.lane);
  for (const x of rows) {
    const r = runnerAt(race, x.lane);
    const li = el('li', 'placing');
    li.append(el('span', 'pos', f.ordinal(x.place)), clothBadge(r.lane), avatar(r));
    const sym = el('span', 'sym', r.symbol);
    sym.append(' ', el('small', null, f.tag(r.mint)));
    li.append(sym);
    const p = el('span', `pct ${x.pct > 0 ? 'up' : x.pct < 0 ? 'down' : ''}`, x.pct === null ? 'no result' : f.pct(x.pct));
    li.append(p);
    const tx = el('span', 'tx');
    if (x.pct === null) tx.append(el('span', null, 'no price'));
    else if (sameTrade(x)) tx.append(link(`${SOLSCAN}/tx/${x.start.tx}`, 'last trade'));
    else if (x.start?.tx && x.finish?.tx) {
      tx.append(link(`${SOLSCAN}/tx/${x.start.tx}`, 'start trade'), link(`${SOLSCAN}/tx/${x.finish.tx}`, 'finish trade'));
    } else tx.append(el('span', null, 'feed price'));
    li.append(tx);
    li.append(el('span', 'act', activityLine(x)));
    ol.append(li);
  }
  ui.result.append(ol);

  const v = el('div', 'verdicts');
  const place = (lane) => res.places[lane] ?? null;
  const finished = (who, lane) => (place(lane) ? `${who}, #${lane}, finished ${f.ordinal(place(lane))}.` : `${who}, #${lane}, has no result.`);
  const m = race.monkey.lane;
  const mine = yourPick(race);
  if (mine) {
    const yp = place(mine), mp = place(m);
    let verdict = '';
    if (mine === m) verdict = 'Same horse as the Monkey.';
    else if (yp && mp) verdict = yp < mp ? 'You beat the Monkey.' : yp > mp ? 'The Monkey wins this one.' : 'Dead heat with the Monkey.';
    v.append(el('p', 'big', `${finished('Your pick', mine)} ${finished("The Monkey's pick", m)} ${verdict}`.trim()));
  } else {
    v.append(el('p', 'big', finished("The Monkey's pick", m)));
  }
  v.append(el('p', null, finished('The form favourite', res.favouriteLane)));
  if (res.crowdLane) v.append(el('p', null, finished(`The crowd's pick (${f.plural(res.pickCount, 'pick')})`, res.crowdLane)));
  if (view.kind === 'replay') {
    const again = el('button', 'btn btn-small btn-ghost', 'Watch again');
    again.type = 'button';
    again.addEventListener('click', replayAgain);
    v.append(again);
  }
  ui.result.append(v);
}

function renderClock() {
  let big = '', small = '';
  const phase = state?.phase;
  if (view?.kind === 'live') {
    const race = view.race;
    if (phase === 'paddock') { big = f.clock(race.paddockEndsAt - serverNow()); small = 'to the bell'; }
    else if (phase === 'running') { big = f.clock(race.finishAt - serverNow()); small = 'to go'; }
    else if (phase === 'photo') {
      const p = race.photo;
      big = 'Photo';
      small = p ? `reading the chain ${p.checked}/${p.total}` : 'reading the chain';
    }
    else { big = 'Final'; small = 'official'; }
  } else if (view?.kind === 'replay') {
    const t = (performance.now() - view.started) * REPLAY_SPEED;
    big = view.done ? 'Final' : f.clock(raceLength(view.race) - t);
    small = 'replay';
  } else if (phase === 'gathering') {
    big = '…';
    small = 'picking the field';
  }
  const text = `${big}|${small}`;
  if (ui.clock.dataset.text === text) return;
  ui.clock.dataset.text = text;
  ui.clock.replaceChildren(big, el('small', null, small));
}

function tick() {
  if (view?.kind === 'replay' && !view.done) {
    const race = view.race;
    const t = (performance.now() - view.started) * REPLAY_SPEED;
    if (t >= raceLength(race)) {
      view.done = true;
      track.setTargets(officialTargets(race));
      addCall(officialLine(race));
      renderRace();
    } else {
      const p = interp(view.frames, t);
      if (p) track.setTargets(p);
      const sec = Math.floor(t / 1000);
      if (p && sec !== view.lastSec) {
        view.lastSec = sec;
        for (const line of view.caller.sample(t, p)) addCall(line);
      }
    }
  }
  renderClock();
  requestAnimationFrame(tick);
}

// ---- side panels

function stat(dt, dd, small) {
  const d = el('dl', 'stat');
  d.append(el('dt', null, dt), el('dd', null, dd));
  if (small) d.append(el('small', null, small));
  return d;
}

function renderStats(s) {
  ui.stats.replaceChildren();
  if (!s.races) {
    ui.stats.append(el('p', 'sub', 'No races recorded yet. Every race is kept, and these numbers update after each one.'));
    return;
  }
  const rate = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '–');
  const heats = s.players.deadHeat ? `, ${f.plural(s.players.deadHeat, 'dead heat')}` : '';
  const grid = el('div', 'stat-grid');
  grid.append(
    stat('Races run', String(s.races), `a random pick wins ${s.randomWinRate}%`),
    stat('Form favourite won', `${s.favourite.wins} (${rate(s.favourite.wins, s.favourite.races)})`, `average place ${s.favourite.avgPlace ?? '–'}`),
    stat('The Monkey won', `${s.monkey.wins} (${rate(s.monkey.wins, s.monkey.races)})`, `average place ${s.monkey.avgPlace ?? '–'}`),
    stat("Crowd's pick won", s.crowd.races ? `${s.crowd.wins} of ${s.crowd.races}` : '–', s.crowd.races ? `average place ${s.crowd.avgPlace}` : 'needs picks'),
    stat('Players vs the Monkey', `${s.players.beatMonkey}–${s.players.lostToMonkey}`, `${f.plural(s.players.picks, 'pick')}, ${s.players.sameHorse} same horse${heats}`),
    stat('Ended higher than at the bell', rate(s.moves.up, s.moves.runners), `${rate(s.moves.fellOver20, s.moves.runners)} fell 20% or more`),
  );
  ui.stats.append(grid);
  ui.stats.append(el('p', 'fine', 'Small samples swing a lot. Every race is recorded and replayable, so the numbers can be checked.'));
}

function renderRecord(you, noCallReason) {
  if (!you?.races) {
    ui.record.textContent = noCallReason === 'replay-only'
      ? 'This server shows replays only, so there are no picks to record.'
      : 'Pick a horse in the paddock to start your record against the Monkey.';
    return;
  }
  const heats = you.deadHeat ? `, ${f.plural(you.deadHeat, 'dead heat')}` : '';
  ui.record.textContent = `You against the Monkey: ${f.plural(you.beatMonkey, 'win')}, ${f.plural(you.lostToMonkey, 'loss', 'losses')}, ${you.sameHorse} same horse${heats}, over ${f.plural(you.races, 'race')}.`;
}

function renderHistory(list) {
  ui.history.replaceChildren();
  if (!list.length) {
    ui.history.append(el('li', 'sub', 'Nothing yet.'));
    return;
  }
  for (const x of list) {
    const li = el('li');
    const a = el('a');
    a.href = `/race/${x.id}`;
    a.append(el('span', 'when', f.timeUtc(x.bellAt).replace(' UTC', '')));
    const w = x.winners?.length ? x.winners : x.winner ? [x.winner] : [];
    a.append(el('span', null, w.length > 1 ? `Dead heat: ${w.map((y) => y.symbol).join(', ')}` : w.length ? `${w[0].symbol} won, ${f.pct(w[0].pct, 0)}` : 'No winner'));
    // Races shorter than the 3-minute default were test races (one so far: 90 s on 6 Dec 2026).
    // A server set to shorter races does not call its own races tests.
    const secs = Math.round((x.finishAt - x.bellAt) / 1000);
    const test = secs < Math.min(180, state?.settings?.raceSeconds ?? 180) ? `test race, ${secs} s · ` : '';
    a.append(el('span', 'meta', `${test}form ${f.ordinal(x.favourite.place)} · Monkey ${f.ordinal(x.monkey.place)}`));
    li.append(a);
    ui.history.append(li);
  }
}

async function refreshPanels() {
  try {
    const [stats, races, mine] = await Promise.all([
      getJson('/api/stats'),
      getJson('/api/races'),
      getJson(`/api/state?guest=${GUEST}`),
    ]);
    renderStats(stats);
    renderHistory(races.races);
    renderRecord(mine.you, mine.noCallReason);
  } catch {
    // Panels stay as they are; the next result retries.
  }
}

// ---- actions

async function doPick(lane) {
  const race = view?.race;
  if (!race) return;
  try {
    await postJson('/api/pick', { guest: GUEST, lane });
    rememberPick(race.id, lane);
    if (state?.race?.id === race.id) state.race.yourPick = lane;
    localNotice = null;
  } catch (e) {
    localNotice = e.message;
  }
  renderRace();
}

ui.call.addEventListener('click', async () => {
  const watchOnly = ui.call.dataset.action === 'watch';
  if (!followLive) {
    followLive = true;
    missingReplay = false;
    history.replaceState(null, '', '/');
    syncStream();
    if (state) onState(state);
  }
  if (watchOnly) return;
  ui.call.disabled = true;
  try {
    await postJson('/api/race');
    localNotice = null;
  } catch (e) {
    localNotice = e.message;
  }
  renderRace();
});

// ---- start

async function boot() {
  try {
    const s = await getJson(`/api/state?guest=${GUEST}`);
    renderRecord(s.you, s.noCallReason);
    onState(s);
  } catch {
    localNotice = 'Could not reach the server.';
    renderRace();
  }
  refreshPanels();
  syncStream();
  document.addEventListener('visibilitychange', syncStream);
  window.addEventListener('pagehide', closeStream);
  window.addEventListener('pageshow', syncStream);
  requestAnimationFrame(tick);
}

// ---- updates from the server
// A visible page following the live race keeps one event stream open. A pinned replay,
// or a page whose stream was refused, reads the state every few seconds instead.

let es = null;
let streamOpen = false;
let pollTimer = null;
let pollEvery = 0;
let retryTimer = null;

function openStream() {
  if (es) return;
  const source = new EventSource('/api/events');
  es = source;
  source.addEventListener('open', () => { streamOpen = true; schedulePoll(); });
  source.addEventListener('state', (e) => onState(JSON.parse(e.data)));
  source.addEventListener('frame', (e) => onFrame(JSON.parse(e.data)));
  source.addEventListener('error', () => {
    streamOpen = false;
    if (source.readyState === EventSource.CLOSED && es === source) {
      // Refused, not dropped: the browser will not retry by itself.
      es = null;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(syncStream, 30_000);
    }
    schedulePoll();
  });
}

function closeStream() {
  if (es) es.close();
  es = null;
  streamOpen = false;
}

function syncStream() {
  if (document.visibilityState !== 'hidden' && followLive) openStream();
  else closeStream();
  schedulePoll();
}

function schedulePoll() {
  const every = document.visibilityState === 'hidden' || streamOpen ? 0 : followLive ? 3000 : 10_000;
  if (every === pollEvery) return;
  clearInterval(pollTimer);
  pollTimer = null;
  pollEvery = every;
  if (!every) return;
  pollTimer = setInterval(async () => {
    try {
      onState(await getJson(`/api/state?guest=${GUEST}`));
    } catch {
      // Try again next round.
    }
  }, every);
}

boot();
