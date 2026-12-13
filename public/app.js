import { Track, avatar, clothBadge, CLOTH, CLOTH_TEXT } from './track.js';
import { ASSET_VERSION } from './stage.js';
import { duelLine, winnerLine, finishValues, postLeader, FINISH_HOLD_MS } from './view.js';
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
// A replay opens with the 3-2-1, so its bell comes this long after it starts.
const PREROLL_MS = 3000;
// The paddock gives way to the track this long before the bell, so the 3-2-1 plays on a stage
// that has already settled.
const TRACK_BEFORE_BELL_MS = 5000;
// The caller calls a new leader at most this often.
const LEAD_CALL_GAP_MS = 3000;
// The result screen comes this long after the official line goes up.
const RESULT_AFTER_MS = 1600;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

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
  status: $('#status'), barRace: $('#bar-race'), call: $('#call'), notice: $('#notice'),
  title: $('#race-title'), sub: $('#race-sub'), clock: $('#clock'),
  stageMsg: $('#stage-msg'), stageMsgTitle: $('#stage-msg-title'), stageMsgSub: $('#stage-msg-sub'),
  wait: $('#wait'), callerBox: $('#caller-box'), caller: $('#caller'), duel: $('#duel'),
  fieldTitle: $('#field-title'), fieldSub: $('#field-sub'), monkey: $('#monkey'), cards: $('#cards'),
  pickbar: $('#pickbar'), pickNow: $('#pick-now'), pickClock: $('#pick-clock'), justWatch: $('#just-watch'),
  result: $('#result'), stats: $('#stats'), record: $('#record'), history: $('#history'),
  race: $('#race'), field: $('#field'), numbers: $('#numbers'), toast: $('#toast'),
};
const track = new Track($('#track'), { board: $('#board'), strip: $('#strip') });

let state = null;
let offset = 0;
let view = null;
let localNotice = null;
let replayLoading = false;
let replayRetryAt = 0;
let missingReplay = false;
const pinnedReplay = location.pathname.match(/^\/race\/(\d{8}-\d{6}-[0-9a-f]{4})$/)?.[1] || null;
let followLive = !pinnedReplay;
// Which screen leads the page: 'empty', 'gathering', 'pick', 'race' or 'result' (style.css orders the sections).
let screen = document.body.dataset.screen;
let cardsKey = '';
let crowdEls = new Map();
let resultKey = '';
let duelKey = '';

const serverNow = () => Date.now() + offset;
const raceLength = (race) => (race.bellAt && race.finishAt ? race.finishAt - race.bellAt : race.settings.raceSeconds * 1000);
const runnerAt = (race, lane) => race.runners.find((r) => r.lane === lane);
// Same-name runners are common, so the caller adds the first 4 characters of the token address.
const label = (r) => `${r.symbol} ${f.tag(r.mint)} (#${r.lane})`;
const raceTime = (race) => (view?.kind === 'live' ? race.paddockEndsAt : race.bellAt);
const raceName = (race) => `Race of ${f.dayUtc(raceTime(race))} ${f.timeUtc(raceTime(race))}`;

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

// Calls about who is in front come from the board as it shows (track.snapshot()), so the caller
// never names a leader the board does not show. A lead call names no %: the board beside it
// has the % as it moves. Calls about big moves come from the price frames.
class Caller {
  constructor(race) {
    this.race = race;
    this.total = raceLength(race);
    this.leader = null;
    this.leadAt = -Infinity;
    this.hist = [];
    this.said = new Set();
  }

  // t: ms since the bell; pcts: the % change per runner in the latest price frame.
  sample(t, pcts) {
    const out = [];
    const say = (key, text) => { if (!this.said.has(key)) { this.said.add(key); out.push(text); } };
    const runners = this.race.runners;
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
    return out;
  }

  // t: ms since the bell; snap: track.snapshot(); now: performance.now(). A new leader is
  // called when the board has put it on top, at most once every LEAD_CALL_GAP_MS.
  board(t, snap, now) {
    const out = [];
    const say = (key, text) => { if (!this.said.has(key)) { this.said.add(key); out.push(text); } };
    if (!(snap.b > 0) || snap.b >= 1) return out;
    const runners = this.race.runners;
    const lead = snap.leader === null ? -1 : runners.findIndex((r) => r.lane === snap.leader);
    // A page opened after the start joins the race with who leads, not the start.
    if (t <= 10000) say('off', 'And they are off.');
    else if (lead >= 0) say('off', `${label(runners[lead])} leads.`);
    if (lead >= 0) {
      if (this.leader === null) { this.leader = lead; this.leadAt = now; }
      else if (lead !== this.leader && t > 4000 && now - this.leadAt >= LEAD_CALL_GAP_MS) {
        this.leader = lead;
        this.leadAt = now;
        out.push(`${label(runners[lead])} takes the lead.`);
      }
    }
    snap.values.forEach((v, i) => { if (v !== null && v <= -50) say(`cliff${i}`, `${label(runners[i])} has fallen off a cliff, ${f.pct(v, 0)}.`); });
    const left = this.total - t;
    if (lead >= 0 && left <= 60000 && left > 20000 && this.total > 90000) {
      const [a, b] = snap.order;
      const margin = b !== undefined && snap.values[b] !== null ? snap.values[a] - snap.values[b] : 0;
      say('minute', `One minute to go. ${label(runners[lead])} leads by ${margin.toFixed(1)} points.`);
    }
    if (lead >= 0 && left <= 15000 && left > 0) say('final', `Into the last fifteen seconds. ${label(runners[lead])} in front.`);
    return out;
  }
}

// Past the post: the caller starts again with who is in front. values are the last live % per
// runner, the values the board lands on, so the call names the board's leader at the post even
// when the lead changes in the race's last second.
function postCall(values) {
  const lead = postLeader(values);
  const r = lead >= 0 ? view.race.runners[lead] : null;
  clearCalls();
  addCall(r ? `Past the post. ${label(r)} is in front.` : 'Past the post.');
}

function addCall(text) {
  const li = el('li', null, text);
  ui.caller.prepend(li);
  while (ui.caller.children.length > 4) ui.caller.lastChild.remove();
  ui.callerBox.hidden = false;
}

function clearCalls() {
  ui.caller.replaceChildren();
  ui.callerBox.hidden = true;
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
  return streamValues();
}

// The last values from the price stream: where the horses stood at the post.
function streamValues() {
  const last = view.frames[view.frames.length - 1];
  return last ? last.slice(1) : view.race.runners.map(() => 0);
}

function liveProgress() {
  const race = view.race;
  if (!race.bellAt) return 0;
  if (race.result || (state && ['photo', 'result', 'idle', 'gathering'].includes(state.phase))) return 1;
  return (serverNow() - race.bellAt) / (race.finishAt - race.bellAt);
}

// ---- views

function startLive(race) {
  view = { kind: 'live', race, frames: (race.frames || []).slice(), caller: new Caller(race), announced: new Set(), finish: null, showResult: false, intro: null };
  track.setField(race.runners);
  track.progressFn = liveProgress;
  track.setTargets(liveTargets());
  track.snap();
  clearCalls();
  // A page opened on a finished race goes straight to the result.
  if (race.result) {
    view.announced.add('result');
    view.showResult = true;
  }
  renderRace();
}

function mergeLive(race) {
  const frames = view.frames;
  const hadResult = !!view.race.result;
  view.race = race;
  if ((race.frames?.length || 0) > frames.length) view.frames = race.frames.slice();
  // The official result has just come in: the board eases to it instead of jumping.
  if (race.result && !hadResult && !view.showResult) startFinish(streamValues(), true);
  if (!view.finish) track.setTargets(liveTargets());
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
  view = { kind: 'replay', race, frames: race.frames || [], caller: new Caller(race), started: performance.now() + PREROLL_MS, lastSec: -1, done: false, finish: null, showResult: false, intro: null };
  track.setField(race.runners);
  track.progressFn = () => (view.done ? 1 : Math.min(1, ((performance.now() - view.started) * REPLAY_SPEED) / raceLength(view.race)));
  track.setTargets(race.runners.map(() => 0));
  track.snap();
  clearCalls();
  renderRace();
}

function replayAgain() {
  if (view?.kind !== 'replay') return;
  view.started = performance.now() + PREROLL_MS;
  view.done = false;
  view.lastSec = -1;
  view.caller = new Caller(view.race);
  view.finish = null;
  view.showResult = false;
  view.intro = null;
  track.setTargets(view.race.runners.map(() => 0));
  track.snap();
  clearCalls();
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

// ---- the finish
// The board holds the last live % while the banner shows, eases to the official %, and the
// official line goes up once it has landed. The result screen follows. On a live race the
// result comes in after the photo, so a banner says so.

// On a replay the board holds the live % while the Photo finish banner shows. A live race had its
// photo already, so its board eases at once. Everything official goes up in one frame, once the
// board has landed: the board label, the banner, the clock, the chip and the caller line.
function startFinish(from, live = false) {
  view.finish = { from: from.slice(), at: performance.now() - (live ? FINISH_HOLD_MS : 0), official: false, officialAt: 0, live };
}

function stepFinish(now) {
  const fin = view?.finish;
  if (!fin || view.showResult) return;
  if (!fin.official) {
    const { values, official } = finishValues(fin.from, officialTargets(view.race), now - fin.at);
    track.setTargets(values);
    if (official && track.disp.every((v, i) => v === track.target[i])) {
      fin.official = true;
      fin.officialAt = now;
      track.flush();
      if (!view.announced?.has('result')) {
        clearCalls();
        announce('result', officialLine(view.race));
      }
      if (fin.live) track.moment('Official result', FINISH_HOLD_MS, 'official');
      renderRace();
      renderClock();
    }
  } else if (now - fin.officialAt >= RESULT_AFTER_MS) {
    view.showResult = true;
    renderRace();
  }
}

// A live race whose official result is in but not yet on the board: it still reads as the photo.
const awaitingOfficial = () => view?.kind === 'live' && (state?.phase === 'photo' || !!(view.finish && !view.finish.official));

// A live race that ended with no official result: the server called it off.
const calledOff = () => view?.kind === 'live' && !view.race.result && state?.phase === 'idle';

// ---- the 3-2-1 at the bell. A page opened after the bell gets none.

function msToBell() {
  if (view?.kind === 'live') return view.race.paddockEndsAt - serverNow();
  if (view?.kind === 'replay') return view.started - performance.now();
  return null;
}

function runIntro() {
  const ms = msToBell();
  if (ms === null || view.done || view.finish) return;
  const intro = view.intro || (view.intro = { armed: ms > 0, last: null });
  if (!intro.armed) return;
  // A live race starts when the server rings the bell (bellAt), which can come a few seconds
  // after the paddock ends. Until then the horses wait at the gate.
  const live = view.kind === 'live';
  const rung = !live || !!view.race.bellAt;
  const since = live && rung ? serverNow() - view.race.bellAt : -ms;
  const step = ms > 3000 ? null : ms > 2000 ? '3' : ms > 1000 ? '2' : ms > 0 ? '1'
    : !rung ? (ms > -600 ? '1' : 'gate')
    : since < 1300 ? 'go' : 'over';
  if (!step || step === intro.last) return;
  intro.last = step;
  if (step === 'go') track.moment('And they are off', 1300, 'go');
  else if (step === 'gate') track.moment('At the gate', 60_000, 'go');
  else if (step === 'over') track.hideMoment();
  else track.moment(step, 950, 'count');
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
    if (s.phase === 'photo' && !view.announced.has('photo')) {
      view.announced.add('photo');
      postCall(streamValues());
    }
    if (s.phase === 'result' && view.race.result && prevPhase && prevPhase !== 'result') refreshPanels();
  } else if (s.phase === 'gathering' && followLive) {
    // The next race is being called: the track stays empty until its field is in.
    if (view) {
      view = null;
      track.setField([]);
      clearCalls();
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

// ---- screens

function yourPick(race) {
  if (view?.kind === 'live' && state?.race?.id === race.id && state.race.yourPick) return state.race.yourPick;
  return myPicks[race.id] ?? null;
}

function screenFor() {
  if (!view) return state?.phase === 'gathering' && followLive ? 'gathering' : 'empty';
  if (view.showResult || calledOff()) return 'result';
  if (view.kind === 'live' && state?.phase === 'paddock' && view.race.paddockEndsAt - serverNow() > TRACK_BEFORE_BELL_MS) return 'pick';
  return 'race';
}

function setScreen(next) {
  if (next === screen) return;
  screen = next;
  document.body.dataset.screen = next;
  // Keyboard and screen-reader order follow the screen: the field first on the pick screen.
  const main = ui.race.parentNode;
  if (next === 'pick') { if (ui.field.nextElementSibling !== ui.race) main.insertBefore(ui.field, ui.race); }
  else if (ui.field.nextElementSibling !== ui.numbers) main.insertBefore(ui.field, ui.numbers);
  // The new screen comes in at the top. A visitor reading the stats further down stays put.
  if (window.scrollY > 0 && window.scrollY + innerHeight / 2 < ui.numbers.offsetTop) window.scrollTo(0, 0);
}

// ---- rendering

function renderRace() {
  setScreen(screenFor());
  const race = view?.race;
  const phase = state?.phase;
  const live = view?.kind === 'live';

  // status chip
  let status = 'Idle', cls = '';
  if (phase === 'gathering') { status = 'Picking the field'; cls = 'paddock'; }
  else if (live && phase === 'paddock') { status = 'Paddock'; cls = 'paddock'; }
  else if (live && phase === 'running') { status = 'Live'; cls = 'live'; }
  else if (live && awaitingOfficial()) { status = 'Photo finish'; cls = 'live'; }
  else if (live && calledOff()) { status = 'No result'; cls = 'void'; }
  else if (live && (phase === 'result' || phase === 'idle')) { status = 'Result'; cls = 'result'; }
  else if (view?.kind === 'replay') { status = `Replay ${REPLAY_SPEED}x`; cls = 'replay'; }
  ui.status.textContent = status;
  ui.status.className = `chip${cls ? ` chip-${cls}` : ''}`;
  ui.barRace.textContent = race ? raceName(race) : '';
  document.body.dataset.kind = view?.kind || 'none';

  // call button
  const canWatchLive = !followLive && state?.race && ['paddock', 'running', 'photo'].includes(phase);
  if (canWatchLive) {
    ui.call.hidden = false;
    ui.call.disabled = false;
    ui.call.dataset.action = 'watch';
    ui.call.dataset.text = 'Watch the live race';
    ui.call.textContent = 'Watch the live race';
  } else if (phase === 'idle') {
    ui.call.hidden = false;
    ui.call.disabled = !state.canCall;
    ui.call.dataset.action = 'call';
    // A phone gets the short text; the race line under the title says why.
    const [full, short] = state.canCall ? ['Call the next race', 'Call the next race']
      : state.noCallReason === 'replay-only' ? ['Replays only: no API key on this server', 'Replays only']
      : ['No more races today', 'No more races today'];
    if (ui.call.dataset.text !== full) {
      ui.call.dataset.text = full;
      ui.call.replaceChildren(el('span', 'call-full', full), el('span', 'call-short', short));
    }
  } else if (live && phase === 'result') {
    // The next race can be called once this result closes.
    ui.call.hidden = false;
    ui.call.disabled = true;
    ui.call.dataset.action = 'call';
    ui.call.dataset.text = 'Call the next race';
    ui.call.textContent = 'Call the next race';
  } else {
    ui.call.hidden = true;
  }

  // A race that was called off says why in the result panel, not up here too.
  const notice = localNotice || (phase === 'idle' ? state?.notice : null);
  const shown = notice && !(screen === 'result' && calledOff() && notice === state?.notice) ? notice : null;
  ui.notice.hidden = !shown;
  ui.notice.textContent = shown || '';

  renderWait();
  renderCards();
  renderResult();
  renderDuel();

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
    } else {
      const text = f.noRaceText(state);
      ui.title.textContent = text.title;
      ui.sub.textContent = text.sub;
    }
    renderStageMsg();
    return;
  }
  ui.stageMsg.hidden = true;

  if (live) {
    ui.title.textContent = `Race ${f.dayUtc(race.paddockEndsAt)} ${f.timeUtc(race.paddockEndsAt)}`;
    ui.sub.textContent = {
      paddock: 'Picks close at the bell. Read the cards below and pick a horse.',
      running: 'Live. Positions are price changes since the bell, from the Coingecko price stream.',
      // The photo finish has its own strip under the stage.
      photo: '',
      result: 'Official result below.',
      idle: 'Official result below.',
      gathering: 'Official result below.',
    }[phase] || '';
  } else {
    ui.title.textContent = `Replay: race of ${f.dayUtc(race.bellAt)} ${f.timeUtc(race.bellAt)}`;
    const next = f.replayNextStep(state, canWatchLive);
    ui.sub.textContent = `A recorded race, at ${REPLAY_SPEED}x speed.${next ? ` ${next}` : ''}`;
  }
  track.setGallop((live && phase === 'running') || (view.kind === 'replay' && !view.done));
  track.setMarks({ favourite: race.favouriteLane, monkey: race.monkey.lane, you: yourPick(race) });
  // Live % come from the stream; the board says so until the official % have landed.
  track.setNote(live && (phase === 'running' || awaitingOfficial()) ? 'Live, not official' : '');
}

// The message on an empty stage: the next field being picked, a missing race, or no races yet.
function renderStageMsg() {
  if (screen === 'gathering') {
    ui.stageMsgTitle.textContent = 'Picking the field';
    ui.stageMsgSub.textContent = 'Reading new Solana pools and checking which are still trading. The paddock opens in a few seconds.';
  } else {
    ui.stageMsgTitle.textContent = ui.title.textContent;
    ui.stageMsgSub.replaceChildren(...[...ui.sub.childNodes].map((n) => n.cloneNode(true)));
  }
  ui.stageMsg.hidden = !(screen === 'gathering' || screen === 'empty');
}

function photoLine(race) {
  return race.photo?.lagSec > 20
    ? `Waiting for each pool's trades to come through the API, which is running about ${race.photo.lagSec} s behind right now. If they don't arrive in time, the result uses feed prices.`
    : 'Waiting for each pool\'s trades to come through the API.';
}

// The strip under the stage while the server reads the trades for the official result: one pip
// per pool, filled as each is read.
function renderWait() {
  const race = view?.race;
  const on = view?.kind === 'live' && awaitingOfficial();
  ui.wait.hidden = !on;
  if (!on) return;
  const p = race.photo;
  const total = p?.total || race.runners.length;
  const checked = race.result ? total : p?.checked ?? 0;
  const head = `Reading the trades on Solana: ${checked} of ${total}`;
  const line = photoLine(race);
  if (ui.wait.dataset.text === head + line) return;
  ui.wait.dataset.text = head + line;
  const pips = el('span', 'pips');
  pips.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < total; i++) pips.append(el('i', i < checked ? 'on' : null));
  const top = el('span', 'wait-head');
  top.append(el('b', null, head), pips);
  ui.wait.replaceChildren(top, el('span', 'wait-line', line));
}

// Your pick against the Monkey's, under the board.
function renderDuel() {
  const race = view?.race;
  if (!race) {
    if (duelKey) ui.duel.replaceChildren();
    duelKey = '';
    return;
  }
  const snap = track.snapshot();
  const lanes = race.runners.map((r) => r.lane);
  const pick = yourPick(race);
  const monkey = race.monkey.lane;
  const d = duelLine({ pick, monkey, lanes, places: snap.places, values: snap.values, b: snap.b });
  const at = (lane) => snap.labels[lanes.indexOf(lane)] ?? '–';
  // Replays take no picks: the visitor's side says where picks happen instead.
  const closed = view.kind === 'replay' && !pick;
  const key = [race.id, pick, closed, pick ? at(pick) : '', at(monkey), d.text].join('|');
  if (key === duelKey) return;
  duelKey = key;
  const side = (cls, who, lane) => {
    if (cls === 'duel-you' && closed) {
      const c = el('div', 'duel-side duel-you duel-closed');
      c.append(el('span', 'duel-who', who), el('span', 'duel-closed-text', 'Picks open in the live paddock'));
      return c;
    }
    const s = el('div', `duel-side ${cls}`);
    s.append(el('span', 'duel-who', who), el('span', 'duel-place', lane ? at(lane) : '–'));
    const h = el('span', 'duel-horse');
    if (lane) h.append(clothBadge(lane), el('span', 'r-sym', runnerAt(race, lane).symbol));
    else h.append(el('span', 'duel-none', 'No pick'));
    s.append(h);
    return s;
  };
  ui.duel.replaceChildren(
    side('duel-you', 'Your pick', pick),
    el('span', 'duel-vs', 'vs'),
    side('duel-monkey', 'Monkey', monkey),
    el('p', `duel-line${d.tone ? ` ${d.tone}` : ''}`, d.text),
  );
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

function facts(lines) {
  const ul = el('ul', 'facts');
  for (const [text, cls] of lines) ul.append(el('li', cls, text));
  return ul;
}

function portrait(lane) {
  const img = new Image(340, 280);
  img.alt = '';
  img.decoding = 'async';
  img.src = `/assets/sprites/portrait-${lane}.webp?v=${ASSET_VERSION}`;
  // No portrait: the card keeps its number on the turf.
  img.addEventListener('error', () => img.remove());
  return img;
}

function card(r, race, { pickable, picked }) {
  const k = (r.lane - 1) % 8;
  const c = el('article', `card${picked ? ' picked' : ''}`);
  c.style.setProperty('--cloth', CLOTH[k]);
  c.style.setProperty('--cloth-text', CLOTH_TEXT[k]);

  const art = el('div', 'card-art');
  art.append(el('span', 'cloth-big', String(r.lane)), portrait(r.lane));

  const body = el('div', 'card-body');
  const id = el('div', 'card-id');
  const names = el('div');
  const sym = el('div', 'card-sym', r.symbol);
  sym.append(el('small', null, f.tag(r.mint)));
  names.append(sym, el('div', 'card-name', r.name || ' '));
  id.append(avatar(r, 'md'), names);
  body.append(id);

  const tags = el('div', 'tags');
  if (r.lane === race.favouriteLane) tags.append(el('span', 'tag tag-form', 'Form favourite'));
  if (r.lane === race.monkey.lane) tags.append(el('span', 'tag tag-monkey', "Monkey's pick"));
  if (picked) tags.append(el('span', 'tag tag-you', 'Your pick'));
  if (tags.childElementCount) body.append(tags);

  const form = el('div', 'form');
  const score = el('span');
  score.append('Form ', el('b', null, r.form.score.toFixed(1)), ' / 10');
  const bar = el('div', 'form-bar');
  bar.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 10; i++) bar.append(el('i', r.form.score >= i + 1 ? 'on' : r.form.score >= i + 0.5 ? 'half' : null));
  form.append(score, bar);
  body.append(form);

  // The first lines and any warning show; the rest fold away.
  const lines = cardLines(r);
  const top = lines.filter(([, cls], i) => i < 3 || cls === 'warn');
  const rest = lines.filter((x) => !top.includes(x));
  body.append(facts(top));
  if (rest.length) {
    const more = el('details', 'more');
    more.append(el('summary', null, 'More about this token'), facts(rest));
    body.append(more);
  }

  const links = el('div', 'card-links');
  links.append(link(`${GECKOTERMINAL}/${r.pool}`, 'Pool'), link(`${SOLSCAN}/token/${r.mint}`, 'Token'));
  if (r.creator) links.append(link(`${SOLSCAN}/account/${r.creator.address}`, 'Creator'));
  body.append(links);

  const foot = el('div', 'card-foot');
  const crowd = el('span', 'crowd');
  crowdEls.set(r.lane, crowd);
  foot.append(crowd);
  if (pickable) {
    const b = el('button', `btn ${picked ? 'btn-ghost' : 'btn-gold'}`, picked ? 'Your pick' : `Pick #${r.lane}`);
    b.type = 'button';
    b.setAttribute('aria-label', picked ? `Your pick, #${r.lane} ${r.symbol}` : `Pick #${r.lane} ${r.symbol}`);
    b.addEventListener('click', () => doPick(r.lane));
    foot.append(b);
  }
  body.append(foot);
  c.append(art, body);
  return c;
}

// The Monkey's draw comes from a Solana block unless none could be read in time.
const blockDraw = (m) => !!(m?.slot && m.blockhash);

function renderMonkey(race) {
  const m = race.monkey;
  for (const s of document.querySelectorAll('.src-block')) s.hidden = !blockDraw(m);
  const text = el('div');
  text.append(el('b', null, `The Monkey picked #${m.lane}`));
  const p = el('p');
  if (blockDraw(m)) {
    p.append(
      'Drawn from Solana block ',
      link(`${SOLSCAN}/block/${m.slot}`, m.slot.toLocaleString()),
      ', hash ',
      el('code', 'hash-full', m.blockhash),
      el('code', 'hash-short', f.short(m.blockhash, 6)),
      '.',
    );
  } else {
    p.textContent = 'No Solana block could be read in time, so this draw was made on the server and cannot be checked.';
  }
  text.append(p);
  const face = el('span', 'monkey-face');
  face.setAttribute('aria-hidden', 'true');
  ui.monkey.replaceChildren(face, text);
  ui.monkey.hidden = false;
}

function renderCards() {
  const race = view?.race;
  const picking = screen === 'pick';
  ui.pickbar.hidden = !picking;
  ui.fieldTitle.textContent = picking ? 'Pick your horse' : 'The field';
  if (!race) {
    if (cardsKey) {
      ui.cards.replaceChildren();
      ui.monkey.replaceChildren();
      crowdEls = new Map();
    }
    ui.monkey.hidden = true;
    ui.fieldSub.textContent = '';
    cardsKey = '';
    return;
  }
  const pickable = view.kind === 'live' && state?.phase === 'paddock';
  const crowd = race.result?.crowd || race.crowd || {};
  const mine = yourPick(race);
  ui.fieldSub.textContent = pickable ? 'Picks close at the bell. Read the cards below and pick a horse.'
    : view.kind === 'replay' ? 'Picks are closed on replays.'
    : 'Picks closed at the bell.';
  // Cards are built once per field and pick; the pick counts change in place.
  const key = JSON.stringify([race.id, pickable, mine, race.favouriteLane, race.monkey.lane]);
  if (key !== cardsKey) {
    cardsKey = key;
    crowdEls = new Map();
    // A pick rebuilds the cards; keyboard focus moves to the picked card's button.
    const hadFocus = ui.cards.contains(document.activeElement);
    ui.cards.replaceChildren(...race.runners.map((r) => card(r, race, { pickable, picked: mine === r.lane })));
    if (hadFocus) ui.cards.querySelector('.card.picked .btn')?.focus({ preventScroll: true });
    renderMonkey(race);
  }
  for (const r of race.runners) {
    const n = crowd[r.lane] || 0;
    const text = n ? f.plural(n, 'pick') : pickable ? 'No picks yet' : 'No picks';
    const span = crowdEls.get(r.lane);
    if (span && span.textContent !== text) span.textContent = text;
  }
  if (picking) {
    renderPickbar(race, mine);
    queueBarCheck();
  }
}

// The sticky bar on the pick screen: your pick or a reminder, the time to the bell, and a way to the track.
function renderPickbar(race, mine) {
  const key = `${race.id}|${mine}`;
  if (ui.pickNow.dataset.key === key) return;
  ui.pickNow.dataset.key = key;
  if (mine) {
    ui.pickNow.replaceChildren(el('span', 'pick-label', 'Your pick'), clothBadge(mine), el('span', 'r-sym', runnerAt(race, mine).symbol));
  } else {
    ui.pickNow.replaceChildren('Picks close at the bell');
  }
  renderJustWatch(mine);
}

// The bar's button goes to the stage, or back to the cards once the stage is in view.
let stageInView = false;
function renderJustWatch(mine = view?.race ? yourPick(view.race) : null) {
  const text = stageInView ? 'Back to the cards' : mine ? 'Watch the race' : 'Just watch';
  if (ui.justWatch.textContent !== text) ui.justWatch.textContent = text;
}

// The bar fades out and lets taps through while a Pick button is under it, so it never covers one.
let barCheckQueued = false;
function queueBarCheck() {
  if (barCheckQueued) return;
  barCheckQueued = true;
  requestAnimationFrame(() => {
    barCheckQueued = false;
    const bar = ui.pickbar;
    if (bar.hidden) return;
    const b = bar.getBoundingClientRect();
    const under = [...ui.cards.querySelectorAll('.card-foot .btn')].some((x) => {
      const r = x.getBoundingClientRect();
      return r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right;
    });
    bar.classList.toggle('yield', under);
  });
}

function renderPickClock() {
  if (screen !== 'pick' || view?.kind !== 'live') return;
  const text = f.clock(view.race.paddockEndsAt - serverNow());
  if (ui.pickClock.dataset.text === text) return;
  ui.pickClock.dataset.text = text;
  ui.pickClock.replaceChildren(text, el('small', null, 'to the bell'));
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

const pctClass = (p) => (p === null || p === undefined ? 'none' : p > 0 ? 'up' : p < 0 ? 'down' : '');

function placeEl(n) {
  const s = el('span', 'pos');
  const o = f.ordinal(n);
  const m = o.match(/^(\d+)(\D+)$/);
  if (m) s.append(m[1], el('sup', null, m[2]));
  else s.append(o);
  return s;
}

function marksOf(race, lane, mine) {
  const marks = el('span', 'r-marks');
  if (lane === mine) marks.append(el('span', 'tag tag-you', 'You'));
  if (lane === race.monkey.lane) marks.append(el('span', 'tag tag-monkey', 'Monkey'));
  if (lane === race.result.favouriteLane) marks.append(el('span', 'tag tag-form', 'Form'));
  return marks;
}

// Top three on the podium. Runners on the same place share one wide step, each at full size,
// so a dead heat for 1st shows two winners on a double gold step. Three steps go 2nd, 1st, 3rd;
// fewer go in place order.
function podium(race) {
  const res = race.result;
  const groups = [...new Set(res.runners.map((x) => x.place).filter((p) => p && p <= 3))].sort((a, b) => a - b)
    .map((place) => ({ place, xs: res.runners.filter((x) => x.place === place).sort((a, b) => a.lane - b.lane) }));
  const order = groups.length === 3 ? [groups[1], groups[0], groups[2]] : groups;
  const box = el('div', 'podium');
  box.style.setProperty('--cols', order.map((g) => `${g.xs.length * (g.place === 1 ? 1.15 : 1)}fr`).join(' '));
  for (const { place, xs } of order) {
    const step = el('div', `step s${place}`);
    step.style.setProperty('--m', xs.length);
    const who = el('div', 'step-who');
    const horses = el('div', 'step-horses');
    for (const x of xs) {
      const r = runnerAt(race, x.lane);
      horses.append(portrait(r.lane));
      const h = el('span', 'horse');
      h.append(clothBadge(r.lane), avatar(r), el('span', 'r-sym', r.symbol));
      who.append(h);
    }
    const block = el('div', 'step-block');
    block.append(f.ordinal(place), el('small', null, f.pct(xs[0].pct)));
    step.append(who, horses, block);
    box.append(step);
  }
  return box;
}

// The winner card: the winner's portrait, its official %, where the prices came from, and Share.
function winnerCard(race, share) {
  const w = winnerLine(race);
  const box = el('div', 'winner');
  if (!w) return box;
  const pics = el('div', `winner-art${w.lanes.length > 1 ? ' many' : ''}`);
  for (const lane of w.lanes) pics.append(portrait(lane));
  box.append(pics);
  const text = el('div', 'winner-text');
  text.append(el('span', 'winner-head', w.heading));
  for (const lane of w.lanes) {
    const r = runnerAt(race, lane);
    const who = el('div', 'winner-who');
    who.append(clothBadge(lane), avatar(r, 'md'), el('span', 'winner-sym', r.symbol), el('span', 'r-tag', f.tag(r.mint)));
    text.append(who);
  }
  text.append(el('div', `winner-pct ${pctClass(w.pct)}`, f.pct(w.pct)));
  text.append(el('p', 'winner-line', w.line));
  if (share) text.append(share);
  box.append(text);
  return box;
}

function verdictBox(race, mine) {
  const res = race.result;
  const v = el('div', 'verdict');
  const place = (lane) => res.places[lane] ?? null;
  const finished = (who, lane) => (place(lane) ? `${who}, #${lane}, finished ${f.ordinal(place(lane))}.` : `${who}, #${lane}, has no result.`);
  const m = race.monkey.lane;
  let verdict = '';
  if (mine) {
    const yp = place(mine), mp = place(m);
    if (mine === m) verdict = 'Same horse as the Monkey.';
    else if (yp && mp) verdict = yp < mp ? 'You beat the Monkey.' : yp > mp ? 'The Monkey wins this one.' : 'Dead heat with the Monkey.';
  }
  const lines = [];
  if (mine) lines.push([mine, finished('Your pick', mine)]);
  lines.push([m, finished("The Monkey's pick", m)]);
  lines.push([res.favouriteLane, finished('The form favourite', res.favouriteLane)]);
  if (res.crowdLane) lines.push([res.crowdLane, finished(`The crowd's pick (${f.plural(res.pickCount, 'pick')})`, res.crowdLane)]);
  // With no verdict, the first line leads. The trophy is for a win over the Monkey, the Monkey
  // for its win; anything else gets the flag.
  const tone = verdict === 'You beat the Monkey.' ? '' : verdict === 'The Monkey wins this one.' ? ' lost' : ' even';
  const stamp = el('p', `stamp${tone}`);
  const icon = el('span', 'stamp-icon');
  icon.setAttribute('aria-hidden', 'true');
  stamp.append(icon, el('b', null, verdict || lines[0][1]));
  v.append(stamp);
  for (const [lane, text] of verdict ? lines : lines.slice(1)) {
    const r = runnerAt(race, lane);
    const p = el('p', 'vline');
    const horse = el('span', 'horse');
    horse.append(clothBadge(lane), el('span', 'r-sym', r.symbol), el('span', 'r-tag', f.tag(r.mint)));
    p.append(horse, el('span', 'vtext', text));
    const pct = res.pct[lane];
    if (pct !== null && pct !== undefined) p.append(el('span', `vpct ${pctClass(pct)}`, f.pct(pct)));
    v.append(p);
  }
  return v;
}

function placings(race, mine) {
  const res = race.result;
  const wrap = el('div', 'placings-wrap');
  const head = el('div', 'placings-head');
  const src = el('span', 'src');
  src.append(link('https://www.coingecko.com/en/api/', 'Powered by Coingecko API', 'attrib'));
  if (blockDraw(race.monkey)) src.append(" · Monkey's block from Solana");
  head.append(el('h3', null, 'All runners'), src);
  const ol = el('ol', 'placings');
  const rows = [...res.runners].sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || a.lane - b.lane);
  for (const x of rows) {
    const r = runnerAt(race, x.lane);
    const li = el('li', `placing${x.lane === mine ? ' you' : ''}`);
    const name = el('span', 'r-name');
    name.append(el('span', 'r-sym', r.symbol), el('span', 'r-tag', f.tag(r.mint)), marksOf(race, x.lane, mine));
    li.append(placeEl(x.place), clothBadge(r.lane), avatar(r), name);
    li.append(el('span', `r-pct ${pctClass(x.pct)}`, x.pct === null ? 'no result' : f.pct(x.pct)));
    const tx = el('span', 'tx');
    if (x.pct === null) tx.append(el('span', null, 'no price'));
    else if (sameTrade(x)) tx.append(link(`${SOLSCAN}/tx/${x.start.tx}`, 'last trade'));
    else if (x.start?.tx && x.finish?.tx) {
      tx.append(link(`${SOLSCAN}/tx/${x.start.tx}`, 'start trade'), link(`${SOLSCAN}/tx/${x.finish.tx}`, 'finish trade'));
    } else tx.append(el('span', null, 'feed price'));
    li.append(tx, el('span', 'act', activityLine(x)));
    ol.append(li);
  }
  wrap.append(head, ol);
  return wrap;
}

function renderResult() {
  const race = view?.race;
  const show = screen === 'result' && !!race;
  ui.result.hidden = !show;
  if (!show) {
    resultKey = '';
    return;
  }
  const res = race.result;
  const mine = yourPick(race);
  const why = res ? null : state?.notice || null;
  const key = JSON.stringify([race.id, view.kind, mine, !!res, why]);
  const note = () => {
    const n = ui.result.querySelector('.next-note');
    if (n) n.hidden = !(view.kind === 'live' && state?.phase === 'result');
  };
  if (key === resultKey) return note();
  resultKey = key;

  const box = el('div', `result-card${res ? '' : ' void'}`);
  const ribbon = el('div', 'ribbon');
  const h = el('h2', null, res ? 'Official result' : 'No official result');
  h.id = 'result-title';
  ribbon.append(h);
  const meta = el('p', 'result-meta');
  if (view.kind === 'replay') meta.append(el('span', 'chip chip-replay', `Replay ${REPLAY_SPEED}x`));
  meta.append(raceName(race));
  box.append(ribbon, meta);
  if (!res) {
    // Called off: fewer than half the field settled, or the race stopped. The server says which.
    if (why) box.append(el('p', 'result-void', why));
    ui.result.replaceChildren(box);
    return;
  }
  box.append(el('p', 'result-void', officialLine(race)));
  const share = el('button', 'btn btn-gold btn-share', 'Share this result');
  share.type = 'button';
  share.addEventListener('click', () => shareResult(race));
  const top = el('div', 'result-top');
  top.append(podium(race), winnerCard(race, share));
  box.append(top, verdictBox(race, mine), placings(race, mine));
  box.append(el('p', 'result-sub', 'Each price is a Solana trade, linked, unless marked feed price. For each end the server takes the last few trades before the bell or the finish and uses the one nearest their median price.'));

  const actions = el('div', 'result-actions');
  if (view.kind === 'replay') {
    const again = el('button', 'btn btn-ghost', 'Watch again');
    again.type = 'button';
    again.addEventListener('click', replayAgain);
    actions.append(again);
  } else {
    actions.append(el('p', 'next-note', 'You can call the next race once this result closes.'));
  }
  box.append(actions);
  ui.result.replaceChildren(box);
  note();
}

// Share: the text and the race's own link. Falls back to the clipboard.
async function shareResult(race) {
  const res = race.result;
  const end = (lane) => (res.places[lane] ? `finished ${f.ordinal(res.places[lane])}` : 'has no result');
  const mine = yourPick(race);
  const m = race.monkey.lane;
  const lines = [`Long Tail Derby. ${raceName(race)}.`, officialLine(race)];
  if (mine) lines.push(`My pick, #${mine}, ${end(mine)}. The Monkey's pick, #${m}, ${end(m)}.`);
  else lines.push(`The Monkey's pick, #${m}, ${end(m)}.`);
  lines.push('Prices and trades: Powered by Coingecko API. No money involved.');
  const text = lines.join('\n');
  const url = `${location.origin}/race/${race.id}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Long Tail Derby', text, url });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast('Result copied.');
  } catch {
    toast('Could not copy here.');
  }
}

let toastTimer = 0;
function toast(text) {
  ui.toast.textContent = text;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast.hidden = true; }, 3200);
}

function renderClock() {
  let big = '', small = '', urgent = false;
  const phase = state?.phase;
  if (view?.kind === 'live') {
    const race = view.race;
    if (phase === 'paddock') { big = f.clock(race.paddockEndsAt - serverNow()); small = 'to the bell'; }
    else if (phase === 'running') {
      big = f.clock(race.finishAt - serverNow());
      small = 'to go';
      urgent = race.finishAt - serverNow() < 15000;
    }
    else if (awaitingOfficial()) {
      const p = race.photo;
      const total = p?.total || race.runners.length;
      big = 'Photo';
      small = `trades ${race.result ? total : p?.checked ?? 0} of ${total}`;
    }
    else if (calledOff()) { big = 'Void'; small = 'no result'; }
    else { big = 'Final'; small = 'official'; }
  } else if (view?.kind === 'replay') {
    const t = Math.max(0, (performance.now() - view.started) * REPLAY_SPEED);
    // The clock reads Final once the official % are on the board.
    big = view.finish?.official || view.showResult ? 'Final' : view.done ? f.clock(0) : f.clock(raceLength(view.race) - t);
    small = 'replay';
    urgent = !view.done && t > 0 && raceLength(view.race) - t < 15000;
  }
  // While the field is picked the stage message says so; no clock runs yet.
  const text = `${big}|${small}|${urgent}`;
  if (ui.clock.dataset.text === text) return;
  ui.clock.dataset.text = text;
  ui.clock.classList.toggle('urgent', urgent);
  if (!big) {
    ui.clock.replaceChildren();
    return;
  }
  const icon = el('span', 'clock-icon');
  icon.setAttribute('aria-hidden', 'true');
  ui.clock.replaceChildren(icon, el('span', 'clock-big', big), el('span', 'clock-small', small));
}

// The caller's calls about who is in front, from the board, four times a second.
let lastBoardCall = 0;
function callBoard(now) {
  if (!view || view.finish || now - lastBoardCall < 250) return;
  lastBoardCall = now;
  const snap = track.snapshot();
  if (snap.phase !== 'run') return;
  const t = view.kind === 'live' ? (view.race.bellAt ? serverNow() - view.race.bellAt : null) : (now - view.started) * REPLAY_SPEED;
  if (t === null) return;
  for (const line of view.caller.board(t, snap, now)) addCall(line);
}

let lastSlow = 0;
function tick() {
  const now = performance.now();
  if (view?.kind === 'replay' && !view.done) {
    const race = view.race;
    const t = (now - view.started) * REPLAY_SPEED;
    if (t >= raceLength(race)) {
      view.done = true;
      const end = interp(view.frames, raceLength(race)) || race.runners.map(() => 0);
      startFinish(end);
      postCall(end);
      renderRace();
    } else if (t >= 0) {
      const p = interp(view.frames, t);
      if (p) track.setTargets(p);
      const sec = Math.floor(t / 1000);
      if (p && sec !== view.lastSec) {
        view.lastSec = sec;
        for (const line of view.caller.sample(t, p)) addCall(line);
      }
    }
  }
  callBoard(now);
  stepFinish(now);
  runIntro();
  if (screenFor() !== screen) renderRace();
  renderClock();
  renderPickClock();
  if (now - lastSlow > 150) {
    lastSlow = now;
    renderDuel();
  }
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

// s is an /api/state reply: it carries the player's record and whether races can be called.
function renderRecord(s) {
  const you = s.you;
  if (!you?.races) {
    ui.record.textContent = f.noRecordText(s);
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
    // Fields often hold two tokens with the same symbol, so the lane goes with it.
    const who = (y) => `${y.symbol} (#${y.lane})`;
    a.append(el('span', null, w.length > 1 ? `Dead heat: ${w.map(who).join(', ')}` : w.length ? `${who(w[0])} won, ${f.pct(w[0].pct, 0)}` : 'No winner'));
    const test = f.testRaceNote(Math.round((x.finishAt - x.bellAt) / 1000), state?.settings?.raceSeconds);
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
    renderRecord(mine);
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

ui.justWatch.addEventListener('click', () => {
  const to = stageInView ? ui.field : ui.race;
  to.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
});
new IntersectionObserver(([e]) => {
  stageInView = e.isIntersecting;
  renderJustWatch();
}, { threshold: 0.5 }).observe($('#track'));

// ---- start

async function boot() {
  try {
    const s = await getJson(`/api/state?guest=${GUEST}`);
    renderRecord(s);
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
  window.addEventListener('scroll', queueBarCheck, { passive: true });
  window.addEventListener('resize', queueBarCheck);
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
