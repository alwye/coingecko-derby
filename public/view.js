// Pure rules for the race screen: where each horse stands, the board's order, which number pins
// show, and the lines in the duel box and on the winner card. No DOM, so node:test imports them.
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

function placesFrom(order) {
  const place = new Array(order.length);
  order.forEach((i, k) => { place[i] = k + 1; });
  return place;
}

// Place of each runner, 1 = in front. Every runner gets its own place.
export function placesOf(values) {
  return placesFrom(rankOf(values));
}

// Place labels for the board and the duel box: '–' for everyone before the bell (b <= 0),
// then 1st, 2nd... A runner with no price shows '–' too, when values are given.
export function prebellPlaces(places, b, values = null) {
  return places.map((p, i) => (b > 0 && p && (!values || priced(values[i])) ? f.ordinal(p) : '–'));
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
export const MAX_LAG_MS = 1000;
// A row showing this many % points more than the row above it is a clear pass, not a near tie.
export const CLEAR_GAP = 0.5;
// The value as the board shows it, to 0.1%.
const shown = (v) => (priced(v) ? Number(v.toFixed(1)) : null);

// Board order, top row first, as runner indices. prev is the last result (null at first);
// now is a clock in ms.
// Rows sort by the value the board shows, to 0.1%; rows showing the same value keep their
// previous order. A new order goes up only after it has held for 300 ms, so rows do not swap
// back and forth. In a busy stretch the wanted order can change before it has held that long;
// once the board has been out of date for a second it takes the current order anyway. A clear
// pass (a row CLEAR_GAP or more above the row over it) does not wait for the hold: it goes up
// as soon as 300 ms have passed since the last change. Every way, a change comes at least
// 300 ms after the last one, so no row moves twice in 300 ms.
// At the finish (final) the order goes up at once and follows placesOf.
// Returns { order, places, rising, committedAt, pending, pendingSince, staleSince }: rising
// lists the rows that moved up at the last change, to draw on top while they slide.
export function boardOrder(prev, values, now, { final = false, holdMs = HOLD_MS, maxLagMs = MAX_LAG_MS } = {}) {
  const fresh = !prev || prev.order.length !== values.length;
  let want;
  if (final) want = rankOf(values);
  else {
    const s = values.map(shown);
    const base = fresh ? values.map((_, i) => i) : prev.order;
    want = [...base].sort((a, b) => (s[a] === null) - (s[b] === null) || (s[b] ?? 0) - (s[a] ?? 0));
  }
  if (fresh) return commit(null, want, now);
  if (sameList(want, prev.order)) return prev.pending ? { ...prev, pending: null, pendingSince: null, staleSince: null } : prev;
  if (final) return commit(prev, want, now);
  const staleSince = prev.staleSince ?? now;
  if (now - staleSince >= Math.max(maxLagMs, holdMs)) return commit(prev, want, now);
  if (now - prev.committedAt >= holdMs && clearPass(prev.order, values)) return commit(prev, want, now);
  if (prev.pending && sameList(want, prev.pending)) {
    return now - prev.pendingSince >= holdMs ? commit(prev, want, now) : prev;
  }
  return { ...prev, pending: want, pendingSince: now, staleSince };
}

function clearPass(order, values) {
  const s = values.map(shown);
  return order.some((i, k) => k > 0 && s[i] !== null && (s[order[k - 1]] === null || s[i] - s[order[k - 1]] >= CLEAR_GAP - 1e-9));
}

function commit(prev, order, now) {
  const places = placesFrom(order);
  const rising = prev ? order.filter((i) => places[i] < prev.places[i]) : [];
  return { order, places, rising, committedAt: now, pending: null, pendingSince: null, staleSince: null };
}

// ---- number pins over the horses

const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// pins: one box per horse, { lane, x, y, w, h } in px (x, y = top left), sitting just above its
// own horse's head. cloths: each horse's saddle cloth, same shape.
// YOU, MONKEY and the leader's pin always show. When one would cover a pin already placed or
// another horse's cloth, it moves straight up until it is clear; its stem gets longer and it
// stays over its own horse. Any other pin that would cover a placed pin or another horse's cloth
// is hidden, since it would read as that horse's. Kept pins go first (you, monkey, leader), then
// the rest from the front of the pack. The leader's box includes the crown (crownH px above
// its pin), so the crown sits on its own horse and nothing covers it.
// Returns { pins: [{ lane, x, y, w, h, show, lift }] in input order, crown: { lane, x, y } | null }:
// crown x is the centre of the leader's pin and y its top.
export function declutterPins(pins, cloths, { you = null, monkey = null, leader = null, crownH = 0, gap = 2 } = {}) {
  const rank = (p) => (p.lane === you ? 0 : p.lane === monkey ? 1 : p.lane === leader ? 2 : 3);
  const queue = pins.map((p, k) => ({ p, k })).sort((a, b) => rank(a.p) - rank(b.p) || b.p.x - a.p.x || a.p.lane - b.p.lane);
  const out = new Array(pins.length);
  const placed = [];
  for (const { p, k } of queue) {
    const kept = rank(p) < 3;
    const top = p.lane === leader ? crownH : 0;
    const others = cloths.filter((c) => c.lane !== p.lane);
    const boxAt = (y) => ({ x: p.x, y: y - top, w: p.w, h: p.h + top });
    let y = p.y;
    let hit = [...placed, ...others].filter((q) => meets(boxAt(y), q));
    if (hit.length && !kept) {
      out[k] = { ...p, show: false, lift: 0 };
      continue;
    }
    // Each step puts the pin's bottom above every box it met and y only goes up, so this ends.
    while (hit.length) {
      y = Math.min(...hit.map((q) => q.y)) - p.h - gap;
      hit = [...placed, ...others].filter((q) => meets(boxAt(y), q));
    }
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
