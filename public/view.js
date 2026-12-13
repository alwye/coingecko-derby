// Pure rules for the race screen: where each horse stands, the board's order, which number pins
// show, and the lines in the duel box, on the winner card and in the result rows. No DOM, so node:test imports them.
// Runner arrays (values, places, lanes) are in race.runners order.
import * as f from './format.js';

const priced = (v) => typeof v === 'number' && Number.isFinite(v);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const sameList = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);

// ---- places

// Runner indices from the highest % change to the lowest. Runners with no price come last;
// equal values keep race order. This is the official order at the finish.
function rankOf(values) {
  return values
    .map((v, i) => ({ v: priced(v) ? v : null, i }))
    .sort((a, b) => (a.v === null) - (b.v === null) || (b.v ?? 0) - (a.v ?? 0) || a.i - b.i)
    .map((o) => o.i);
}

// Place of each runner, 1 = in front. Exactly equal values share a place (1st, 2nd, 2nd, 4th),
// as in the official result (src/settle.js placings) and on the board at the finish. Runners
// with no price come last, each with its own place.
export function placesOf(values) {
  return placesFor(rankOf(values), values.map(exact));
}

// Place labels for the board and the duel box: '–' for everyone before the bell (b <= 0),
// then 1st, 2nd... When values (as the board shows them) are given, a runner with no price
// shows '–', and so does everyone while all priced runners show the same value.
export function prebellPlaces(places, b, values = null) {
  const level = values ? allLevel(values) : false;
  return places.map((p, i) => (b > 0 && p && !level && (!values || priced(values[i])) ? f.ordinal(p) : '–'));
}

// ---- the track

// Gaps are scaled by the field's spread in % points, but never by less than this,
// so a quiet race does not look like a rout.
export const MIN_SPREAD = 20;
// Share of the pack span kept behind the last priced horse for runners with no price.
export const NO_PRICE_GAP = 0.04;

// The leader's nose moves from the start line to its running spot in the first 9% of the race.
// layout: { startX, leadX, packSpan } in px; b is race progress, 0 at the bell, 1 at the finish.
export function leaderX(b, { startX, leadX }) {
  return startX + (leadX - startX) * smooth(0, 0.09, b);
}

// Where each horse's nose should be, in px. A horse's distance behind the leader is a
// straight-line function of its % change: its gap to the leader over the spread (at least
// 20 points) times the pack span. So the order on the track is the order of the values.
// Runners with no price stand at the back of the pack span. The gaps open over the first 7%.
export function noseTargets(values, b, layout) {
  const lead = leaderX(b, layout);
  const span = layout.packSpan * smooth(0, 0.07, b);
  const live = values.filter(priced);
  const max = live.length ? Math.max(...live) : 0;
  const min = live.length ? Math.min(...live) : 0;
  const spread = Math.max(MIN_SPREAD, max - min);
  return values.map((v) => (priced(v) ? lead - ((max - v) / spread) * (1 - NO_PRICE_GAP) * span : lead - span));
}

// The track never shows a pass before the board does. targets are nose x in race order, order
// is the board's (top first). Going down the board, a horse that would be ahead of the horse
// above it is held level with it until the board takes the new order (within a second, see
// boardOrder). When the board is up to date this changes nothing, except for horses whose %
// changes round to the same 0.1%.
export function holdToBoard(targets, order) {
  const out = targets.slice();
  for (let k = 1; k < order.length; k++) {
    const i = order[k], above = order[k - 1];
    if (out[i] > out[above]) out[i] = out[above];
  }
  return out;
}

// The finish band. runPx is how far the ground scrolls in the whole race at the current
// gallop. The band comes in from the right and reaches the leader's nose exactly at b = 1.
export function finishLineX(b, layout, runPx) {
  const k = Math.min(1, Math.max(0, b));
  return leaderX(k, layout) + (1 - k) * runPx;
}

// ---- the board

export const HOLD_MS = 300;
// The value as the board shows it, to 0.1%.
const shown = (v) => (priced(v) ? Number(v.toFixed(1)) : null);
const exact = (v) => (priced(v) ? v : null);

// Rows by value, highest first, no price last. Equal values keep the order of base.
const sortBy = (base, s) => [...base].sort((a, b) => (s[a] === null) - (s[b] === null) || (s[b] ?? 0) - (s[a] ?? 0));

// Place of each runner on the board. Rows showing the same value share a place (1st, 2nd, 2nd,
// 4th). A runner with no price gets the place of its row; the board shows it as '–'.
function placesFor(order, s) {
  const place = new Array(order.length);
  order.forEach((i, k) => {
    const above = order[k - 1];
    place[i] = k > 0 && s[i] !== null && s[i] === s[above] ? place[above] : k + 1;
  });
  return place;
}

// The board: its order (top row first, as runner indices), the value each row shows and the
// place labels, all from one moment, so a row never shows a higher value than the row above it.
// prev is the last result (null at first); values are the eased % changes; now is a clock in ms.
// Rows sort by the value the board shows, to 0.1%. Rows showing the same value keep their
// previous order and share a place. A new order goes up at most once every HOLD_MS, so rows do
// not swap back and forth; until it can go up, every row keeps the value it was sorted by.
// So the board is never out of order, and it runs at most HOLD_MS behind the race.
// At the finish (final) a new order goes up at once, sorted by the full official figures; only
// exactly equal figures share a place, and they keep race order.
// Returns { order, values, places, rising, committedAt, pending }: values are the shown values
// per runner (null = no price); rising lists the rows that moved up at the last change, to draw
// on top while they slide; pending is true while a new order waits.
export function boardOrder(prev, values, now, { final = false, holdMs = HOLD_MS } = {}) {
  const s = values.map(final ? exact : shown);
  const fresh = !prev || prev.order.length !== values.length;
  const want = final ? rankOf(values) : sortBy(fresh ? values.map((_, i) => i) : prev.order, s);
  if (fresh) return commit(null, want, s, now);
  if (sameList(want, prev.order)) return { ...prev, values: s, places: placesFor(want, s), pending: false };
  if (final || now - prev.committedAt >= holdMs) return commit(prev, want, s, now);
  return prev.pending ? prev : { ...prev, pending: true };
}

function commit(prev, order, s, now) {
  const slot = (o) => { const k = []; o.forEach((i, n) => { k[i] = n; }); return k; };
  const was = prev ? slot(prev.order) : null;
  const is = slot(order);
  const rising = was ? order.filter((i) => is[i] < was[i]) : [];
  return { order, values: s, places: placesFor(order, s), rising, committedAt: now, pending: false };
}

// True when every priced row shows the same value (the first seconds of a race).
export function allLevel(values) {
  const live = values.filter(priced);
  return live.length > 1 && live.every((v) => v === live[0]);
}

// The runner index in front on the board, or -1: none while the top two rows show the same
// value, or no row has a price.
export function boardLeader(st) {
  if (!st) return -1;
  const [a, b] = st.order;
  if (a === undefined || st.values[a] === null) return -1;
  if (b !== undefined && st.values[b] !== null && st.values[b] === st.values[a]) return -1;
  return a;
}

// The runner index the board lands on at the post, or -1, from the values it lands on (the last
// live % per runner). The board's own rule at the finish: full figures, no leader while all
// priced runners are level or the top two are equal. The caller names this horse at the post,
// so it never names a horse the board is about to drop to 2nd.
export function postLeader(values) {
  if (allLevel(values)) return -1;
  return boardLeader(boardOrder(null, values, 0, { final: true }));
}

// ---- number pins over the horses

const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// pins: one box per horse, { lane, x, y, w, h } in px (x, y = top left), sitting just above its
// own horse's head. cloths: each horse's saddle cloth, same shape.
// YOU, MONKEY, the leader's pin and the lanes in keep always show. When one would cover a pin
// already placed or another horse's cloth, it moves straight up until it is clear; its stem gets
// longer and it stays over its own horse. If that would lift it more than maxLift px, it only
// clears the pins and may cover a cloth, so it stays by its own horse. Any other pin that would
// cover a placed pin or another horse's cloth is hidden, since it would read as that horse's;
// so is any lane in hide. Kept pins go first (you, monkey, leader, keep), then the rest from the
// front of the pack. The leader's box includes the crown (crownH px above its pin), so the crown
// sits on its own horse and nothing covers it.
// Returns { pins: [{ lane, x, y, w, h, show, lift }] in input order, crown: { lane, x, y } | null }:
// crown x is the centre of the leader's pin and y its top.
export function declutterPins(pins, cloths, {
  you = null, monkey = null, leader = null, keep = [], hide = [], crownH = 0, gap = 2, maxLift = Infinity,
} = {}) {
  const held = new Set(keep);
  const gone = new Set(hide);
  const rank = (p) => (p.lane === you ? 0 : p.lane === monkey ? 1 : p.lane === leader ? 2 : held.has(p.lane) ? 3 : 4);
  const queue = pins.map((p, k) => ({ p, k })).sort((a, b) => rank(a.p) - rank(b.p) || b.p.x - a.p.x || a.p.lane - b.p.lane);
  const out = new Array(pins.length);
  const placed = [];
  for (const { p, k } of queue) {
    const kept = rank(p) < 4;
    const top = p.lane === leader ? crownH : 0;
    const others = cloths.filter((c) => c.lane !== p.lane);
    const boxAt = (y) => ({ x: p.x, y: y - top, w: p.w, h: p.h + top });
    // Each step puts the pin's bottom above every box it met and y only goes up, so this ends.
    const clear = (boxes) => {
      let y = p.y;
      let hit = boxes.filter((q) => meets(boxAt(y), q));
      while (hit.length) {
        y = Math.min(...hit.map((q) => q.y)) - p.h - gap;
        hit = boxes.filter((q) => meets(boxAt(y), q));
      }
      return y;
    };
    const hit = [...placed, ...others].some((q) => meets(boxAt(p.y), q));
    if (!kept && (hit || gone.has(p.lane))) {
      out[k] = { ...p, show: false, lift: 0 };
      continue;
    }
    let y = clear([...placed, ...others]);
    if (p.y - y > maxLift) y = clear(placed);
    placed.push(boxAt(y));
    out[k] = { ...p, y, show: true, lift: p.y - y };
  }
  const lead = out.find((p) => p.lane === leader && p.show);
  return { pins: out, crown: lead ? { lane: leader, x: lead.x + lead.w / 2, y: lead.y } : null };
}

// At the gate the horses stand in one column. Pins lifted straight up would stack above the pack
// with their stems through every horse, so there each pin may go in front of its own horse's
// nose instead, level with its head. pins: the boxes in that spot, { lane, x, y, w, h }; cloths
// as above. True when they can all go there: none leaves the stage (0 to width, below 0), none
// covers another horse's cloth, and no two come within gap px (the leader's box includes its crown).
export function pinsFitBeside(pins, cloths, { leader = null, crownH = 0, width = Infinity, gap = 2 } = {}) {
  const box = (p) => (p.lane === leader ? { ...p, y: p.y - crownH, h: p.h + crownH } : p);
  const grow = (b) => ({ x: b.x - gap, y: b.y - gap, w: b.w + gap * 2, h: b.h + gap * 2 });
  return pins.every((p, a) => {
    const b = box(p);
    if (b.x < 0 || b.y < 0 || b.x + b.w > width) return false;
    if (cloths.some((c) => c.lane !== p.lane && meets(b, c))) return false;
    return pins.every((q, k) => k <= a || !meets(grow(b), box(q)));
  });
}

// ---- the duel box: your pick against the Monkey's

// The line under both places. lanes[i], places[i] and values[i] are runner i's lane, board place
// and shown % change; b is race progress (0 before the bell). pick is null when the visitor has
// not picked. Returns { text, tone }, tone one of 'ahead', 'behind', 'even' or ''.
export function duelLine({ pick, monkey, lanes, places, values, b }) {
  if (pick && pick === monkey) return { text: 'Same horse as the Monkey.', tone: 'even' };
  const at = (lane) => lanes.indexOf(lane);
  const m = at(monkey);
  if (!pick) {
    if (!(b > 0)) return { text: `The Monkey picked #${monkey}.`, tone: '' };
    if (!priced(values[m])) return { text: "The Monkey's pick has no price.", tone: '' };
    return { text: `The Monkey's pick is ${f.ordinal(places[m])}.`, tone: '' };
  }
  if (!(b > 0)) return { text: 'Beat the Monkey: finish ahead of its pick.', tone: '' };
  const y = at(pick);
  const yours = priced(values[y]);
  const its = priced(values[m]);
  if (!yours && !its) return { text: "Your pick and the Monkey's pick have no price.", tone: '' };
  if (!yours) return { text: 'Your pick has no price.', tone: '' };
  if (!its) return { text: "The Monkey's pick has no price.", tone: '' };
  if (shown(values[y]) === shown(values[m])) return { text: 'Level with the Monkey.', tone: 'even' };
  return places[y] < places[m]
    ? { text: 'You are ahead of the Monkey.', tone: 'ahead' }
    : { text: 'The Monkey is ahead.', tone: 'behind' };
}

// ---- the finish and the winner card

export const FINISH_HOLD_MS = 1500;
export const FINISH_EASE_MS = 800;

// The board's values after the post. It holds the last live % while the finish banner shows,
// then eases to the official % and lands on it exactly. official turns true when it has landed:
// post the official line then. A runner with no official result shows no value from the ease on.
export function finishValues(live, official, sinceMs) {
  if (sinceMs < FINISH_HOLD_MS) return { values: live.map((v) => (priced(v) ? v : null)), official: false };
  const k = (sinceMs - FINISH_HOLD_MS) / FINISH_EASE_MS;
  const fix = (v) => (priced(v) ? v : null);
  if (k >= 1) return { values: official.map(fix), official: true };
  const e = smooth(0, 1, k);
  return {
    values: official.map((o, i) => (priced(o) && priced(live[i]) ? live[i] + (o - live[i]) * e : fix(o))),
    official: false,
  };
}

const winnersOf = (res) => res?.winners || (res?.winnerLane ? [res.winnerLane] : []);

// The winner card: the winning lane or lanes, the official %, a heading and the line under the
// big %, which says where the prices came from. null when the race has no official result.
export function winnerLine(race) {
  const res = race?.result;
  const lanes = winnersOf(res).filter((lane) => race.runners.some((r) => r.lane === lane));
  if (!lanes.length) return null;
  const rows = lanes.map((lane) => res.runners?.find((x) => x.lane === lane));
  const feed = rows.map((x) => x?.start?.source === 'feed' || x?.finish?.source === 'feed');
  const from = feed.every(Boolean) ? "Coingecko's price feed"
    : feed.some(Boolean) ? "Solana trades and Coingecko's price feed"
    : 'Solana trades';
  return {
    lanes,
    pct: res.pct[lanes[0]],
    heading: lanes.length > 1 ? 'Dead heat' : 'Winner',
    line: `Price change from the bell to the finish, from ${from}.`,
  };
}

// ---- the race's name and its official line, on the page, in the shared text and in the link
// preview (src/og.js)

// Same-name runners are common, so a runner's label adds the first 4 characters of its token address.
export const runnerLabel = (r) => `${r.symbol} ${f.tag(r.mint)} (#${r.lane})`;

// ms is the bell (on a live race the end of the paddock, the same moment).
export const raceNameAt = (ms) => `Race of ${f.dayUtc(ms)} ${f.timeUtc(ms)}`;

export function officialLine(race) {
  const res = race.result;
  const lanes = winnersOf(res).map((lane) => race.runners.find((r) => r.lane === lane)).filter(Boolean);
  if (!lanes.length) return 'No official result.';
  if (lanes.length > 1) return `Official: dead heat between ${lanes.map(runnerLabel).join(' and ')} at ${f.pct(res.pct[lanes[0].lane])}.`;
  return `Official: ${runnerLabel(lanes[0])} wins at ${f.pct(res.pct[lanes[0].lane])}.`;
}

// ---- the result rows

// The % change each result row and verdict line shows, by lane: to 0.1%, unless two rows next to
// each other at different places would show the same text (+0.01 and 0.00 both read 0.0%). Then
// both places show two decimals ('+0.01%' and '0.00%'), which the stored figures have, so the
// rows do not look tied. Rows that share a place are a real tie and keep 0.1%; a place shows the
// same way for all its rows. rows: the result's runners, { lane, place, pct }. Returns a Map.
export function resultPcts(rows) {
  const ranked = rows.filter((x) => priced(x.pct)).sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || a.lane - b.lane);
  const fine = new Set();
  for (let k = 1; k < ranked.length; k++) {
    const a = ranked[k - 1], b = ranked[k];
    if (a.place !== b.place && f.pct(a.pct) === f.pct(b.pct)) fine.add(a.place).add(b.place);
  }
  return new Map(ranked.map((x) => [x.lane, f.pct(x.pct, fine.has(x.place) ? 2 : 1)]));
}

// No trade between the bell and the finish: both ends pinned the same trade.
export const sameTrade = (x) => !!x?.start?.tx && x.start.tx === x.finish?.tx;

// The pool did not trade during the race: its finish trade is from before the bell, the rule the
// server settles by (src/settle.js), which now pins the bell's trade at both ends. The races saved
// up to 13 Dec 2026 pinned two trades from before the bell for 3 such runners, so they show a
// small move; their results are kept as recorded.
export const noTradeInRace = (x, race) => sameTrade(x)
  || (Number.isFinite(x?.finish?.at) && Number.isFinite(race?.bellAt) && x.finish.at <= Math.floor(race.bellAt / 1000) * 1000);

// Trades in the pool during the race, for a result row. On a feed-price result the trade pages
// never caught up with the finish, so the counts would be short; races saved before 12 Dec 2026
// still mark them complete.
export function activityLine(x, race) {
  const a = x.activity;
  if (x.start?.source === 'feed') return 'Trades during the race: not available, the trade API was behind';
  if (sameTrade(x)) return 'No trades during the race';
  if (noTradeInRace(x, race)) return 'No trades during the race. Both trades are from before the bell.';
  if (!a) return '';
  return `${a.complete ? '' : 'at least '}${f.plural(a.trades, 'trade')} by ${f.plural(a.wallets, 'wallet')} during the race; bought ${f.usd(a.buyUsd)}, sold ${f.usd(a.sellUsd)}`;
}
